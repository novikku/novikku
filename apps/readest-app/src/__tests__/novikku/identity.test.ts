// @vitest-environment jsdom
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// What a Novikku build registers with an operating system. A link scheme, an app
// link or a team ID of Readest's in one of these files would let Novikku receive
// Readest's links and sign-in answers, or fail to sign. Every file is parsed, so
// one that is commented out counts as gone.

const APP = join(import.meta.dirname, '../../..');
const TAURI = join(APP, 'src-tauri');
const read = (file: string) => readFileSync(join(TAURI, file), 'utf8');
const xml = (file: string) => {
  const parsed = new DOMParser().parseFromString(read(file), 'text/xml');
  if (parsed.querySelector('parsererror')) throw new Error(`${file} is not valid XML`);
  return parsed;
};

/** Files under src-tauri that are ours to build from, by the end of their name. */
const find = (ending: string, dir = TAURI): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    if (['target', 'build', 'node_modules', '.gradle', '.tauri', '.build'].includes(entry.name))
      return [];
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return find(ending, path);
    return entry.name.endsWith(ending) ? [path.slice(TAURI.length + 1)] : [];
  });

type Json = string | number | boolean | null | Json[] | { [key: string]: Json };
type JsonObject = { [key: string]: Json };
const isObject = (value: Json | undefined): value is JsonObject =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** RFC 7396, as Tauri applies `--config`: objects merge, `null` deletes. */
const mergePatch = (target: Json | undefined, patch: Json): Json => {
  if (!isObject(patch)) return patch;
  const result: JsonObject = isObject(target) ? { ...target } : {};
  for (const [key, value] of Object.entries(patch)) {
    if (value === null) delete result[key];
    else result[key] = mergePatch(result[key], value);
  }
  return result;
};
const config = (...files: string[]) =>
  files
    .map((file) => JSON.parse(read(file)) as Json)
    .reduce((merged, patch) => mergePatch(merged, patch)) as {
    identifier: string;
    mainBinaryName: string;
    plugins: {
      'deep-link': {
        mobile: { scheme: string[]; host?: string; appLink?: boolean }[];
        desktop: { schemes: string[] };
      };
    };
    bundle: { iOS: JsonObject; macOS: JsonObject };
  };
const OVERLAY = ['tauri.conf.json', 'tauri.novikku.conf.json'];

/** The value elements of a property list's top-level keys. */
const plist = (file: string): Record<string, Element> => {
  const entries = [...xml(file).querySelector('plist > dict')!.children];
  return Object.fromEntries(
    entries.flatMap((element, i) =>
      element.tagName === 'key' ? [[element.textContent, entries[i + 1]!]] : [],
    ),
  );
};
const strings = (element?: Element) =>
  [...(element?.querySelectorAll('string') ?? [])].map((node) => node.textContent);

// The name audit of a merge is the only other thing that sees these go back.
describe("the app's identity", () => {
  it('is our app ID and binary name in the Tauri config', () => {
    const { identifier, mainBinaryName } = config(...OVERLAY);
    expect({ identifier, mainBinaryName }).toEqual({
      identifier: 'app.novikku',
      mainBinaryName: 'novikku',
    });
  });
});

describe('the links Novikku opens', () => {
  it('are its own and the OPDS sign-in in the Tauri config', () => {
    const { mobile, desktop } = config(...OVERLAY).plugins['deep-link'];
    expect(mobile).toEqual([{ scheme: ['novikku'], appLink: false }]);
    expect(desktop.schemes).toEqual(['novikku', 'opds']);
  });

  it('are its own and the OPDS sign-in on Android', () => {
    const manifests = find('AndroidManifest.xml');
    expect(manifests).toContain('gen/android/app/src/main/AndroidManifest.xml');
    const attributes = (name: string) =>
      manifests.flatMap((file) =>
        [...xml(file).querySelectorAll('intent-filter data')].flatMap(
          (data) => data.getAttribute(`android:${name}`) ?? [],
        ),
      );
    const links = attributes('scheme').filter((name) => !['file', 'content'].includes(name));
    expect(links.sort()).toEqual(['novikku', 'opds']);
    expect(attributes('host').filter((host) => host !== '*')).toEqual(['authorize']);
  });

  it('are not checked against a web site by Android', () => {
    const verified = find('AndroidManifest.xml').flatMap((file) =>
      [...xml(file).querySelectorAll('intent-filter')].filter((filter) =>
        filter.hasAttribute('android:autoVerify'),
      ),
    );
    expect(verified).toEqual([]);
  });

  // An Android build takes each generated block out of the manifest and writes it
  // again just before `</activity>`. A port of `insert_into_xml` in
  // packages/tauri/crates/tauri-utils/src/build.rs and of `intent_filter` in the
  // deep-link plugin's build.rs, so that a build changes nothing we committed:
  // neither what it registers nor where our markers are.
  it('stay as they are committed when an Android build writes the manifest again', () => {
    const committed = read('gen/android/app/src/main/AndroidManifest.xml');
    const comment = (id: string) => `<!-- ${id}. AUTO-GENERATED. DO NOT REMOVE. -->`;
    const insert = (text: string, id: string, contents: string) => {
      const written: string[] = [];
      let inBlock = false;
      for (const line of text.split('\n')) {
        if (line.includes(comment(id))) {
          inBlock = !inBlock;
          continue;
        }
        if (inBlock) continue;
        const at = line.indexOf('</activity>');
        if (at >= 0) {
          const block = [comment(id), ...contents.split('\n'), comment(id)];
          written.push(...block.map((content) => ' '.repeat(at + 4) + content));
        }
        written.push(line);
      }
      return written.join('\n');
    };
    const filters = config(...OVERLAY).plugins['deep-link'].mobile.map(
      ({ scheme, host, appLink }) =>
        [
          `<intent-filter ${appLink ? 'android:autoVerify="true" ' : ''}>`,
          '    <action android:name="android.intent.action.VIEW" />',
          '    <!-- ChromeOS ARC++ uses a different action for deep links -->',
          '    <action android:name="org.chromium.arc.intent.action.VIEW" />',
          '    <category android:name="android.intent.category.DEFAULT" />',
          '    <category android:name="android.intent.category.BROWSABLE" />',
          ...scheme.map((name) => `    <data android:scheme="${name}" />`),
          `    ${host ? `<data android:host="${host}" />` : ''}`,
          // No path, pattern, prefix or suffix.
          ...Array.from({ length: 4 }, () => '    '),
          '</intent-filter>',
        ].join('\n'),
    );
    const files = 'tauri-file-associations';
    const associations = committed
      .split(comment(files))[1]!
      .split('\n')
      .slice(1, -1)
      .map((line) => line.slice(12));

    let built = insert(committed, 'DEEP LINK PLUGIN', filters.join('\n'));
    built = insert(built, files, associations.join('\n'));
    expect(built).toBe(committed);

    const ours = built.slice(built.lastIndexOf('<!-- NVK -->'), built.lastIndexOf('<!-- /NVK -->'));
    expect(ours).toContain('android:scheme="novikku"');
  });

  it.each(['Info-ios.plist', 'gen/apple/Readest_iOS/Info.plist'])('are its own in %s', (file) => {
    const types = [...(plist(file)['CFBundleURLTypes']?.children ?? [])];
    expect(types.map((type) => strings(type.querySelector('array')!))).toEqual([['novikku']]);
  });

  it('are in no other property list', () => {
    const others = find('.plist').filter((file) => plist(file)['CFBundleURLTypes']);
    expect(others.sort()).toEqual(['Info-ios.plist', 'gen/apple/Readest_iOS/Info.plist']);
  });
});

describe('the Apple identity', () => {
  it.each(find('.entitlements'))('%s claims no web site and no Apple sign-in', (file) => {
    const entitlements = Object.keys(plist(file));
    expect(entitlements).toContain('com.apple.security.application-groups');
    expect(entitlements).not.toContain('com.apple.developer.associated-domains');
    expect(entitlements).not.toContain('com.apple.developer.applesignin');
  });

  it('has no team in the Tauri config', () => {
    expect(config('tauri.conf.json').bundle.iOS).toHaveProperty('developmentTeam');
    // Not an empty one either, which the Tauri CLI refuses.
    expect(config(...OVERLAY).bundle.iOS).not.toHaveProperty('developmentTeam');
  });

  // The Tauri CLI writes APPLE_DEVELOPMENT_TEAM into the app's own target, so the
  // project sets nothing there. The extensions read a variable it passes on.
  it.each([
    ['gen/apple/project.yml', /^\s*["']?DEVELOPMENT_TEAM(?:\[.*?\])?["']?\s*: (.*)$/],
    [
      'gen/apple/Readest.xcodeproj/project.pbxproj',
      /^\s*"?DEVELOPMENT_TEAM(?:\[.*?\])?"?\s*= (.*);$/,
    ],
  ])('takes the team of the extensions from the environment in %s', (file, setting) => {
    const lines = read(file)
      .split('\n')
      .filter((line) => !/^\s*(#|\/\/)/.test(line));
    const teams = lines.flatMap((line) => setting.exec(line)?.[1] ?? []);
    expect(teams.length).toBeGreaterThan(0);
    expect(new Set(teams)).toEqual(new Set(['"$(TAURI_APPLE_DEVELOPMENT_TEAM)"']));
    expect(lines.filter((line) => /DevelopmentTeam/.test(line))).toEqual([]);
  });

  it('embeds no provisioning profile in a macOS build', () => {
    const configs = readdirSync(TAURI).filter((name) => /^tauri\.macos.*\.conf\.json$/.test(name));
    expect(configs).toContain('tauri.macos-nonestore.conf.json');
    for (const name of configs) {
      const { macOS } = config(...OVERLAY, name).bundle;
      expect(macOS).not.toHaveProperty('files');
      // iCloud entitlements without a profile that grants them stop the app at launch.
      expect(macOS).not.toHaveProperty('entitlements');
    }
  });
});

describe('the native HTTP client', () => {
  it('is refused every address of Readest', () => {
    const { permissions, platforms } = JSON.parse(read('capabilities/default.json')) as {
      permissions: (string | { identifier: string; allow?: unknown; deny?: { url: string }[] })[];
      platforms?: string[];
    };
    // A capability without the key holds on every platform.
    expect(platforms).toBeUndefined();
    const http = permissions.find((p) => typeof p === 'object' && p.identifier === 'http:default');
    const deny = (typeof http === 'object' ? http.deny : undefined) ?? [];
    const isDenied = (url: string) => deny.some((entry) => new URLPattern(entry.url).test(url));
    // A final dot is the same host by its full name.
    for (const scheme of ['https', 'http'])
      for (const host of ['readest.com', 'web.readest.com', 'a.b.readest.com'])
        for (const rest of ['/', '/o/book/abc?cfi=x', ':8080/', './', './feed', '.:8080/']) {
          const url = `${scheme}://${host}${rest}`;
          expect([url, isDenied(url)]).toEqual([url, true]);
        }
    expect(isDenied('https://notreadest.com/')).toBe(false);
    expect(isDenied('https://readest.com.example.com/')).toBe(false);
    expect(isDenied('https://example.com/readest.com')).toBe(false);
    expect(JSON.stringify(http)).not.toMatch(/"allow":.*readest\.com.*"deny"/);
  });
});
