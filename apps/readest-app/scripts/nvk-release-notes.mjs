#!/usr/bin/env node
/**
 * Novikku's release notes, from src/novikku/release-notes.json
 * (`{ "<version>": ["one line", …] }`), which the Maintainer writes before
 * tagging. The index, latest.json and appdata.xml take them from there.
 *
 *   node scripts/nvk-release-notes.mjs args <version> <notes.json>
 *   node scripts/nvk-release-notes.mjs appdata <version> <notes.json> <date> <appdata.xml>
 *
 * `args` prints one `--note=` argument a line, for nvk-release-index.mjs.
 * `appdata` writes the version's <release> element, in place of the one that is
 * there or as the first one, and the checksum file beside it. Don't use `pnpm update-metadata`: it takes Readest's notes.
 */
import { createHash } from 'node:crypto';
import { readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const notesOf = (file, version) => {
  const notes = JSON.parse(readFileSync(file, 'utf8'))[version];
  const line = (note) => typeof note === 'string' && note.trim() && !/[\r\n]/.test(note);
  if (!Array.isArray(notes) || !notes.length || !notes.every(line)) {
    throw new Error(`no release notes of one line each for ${version} in ${file}`);
  }
  return notes;
};

const xmlText = (text) =>
  text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

const appdata = (version, notes, date, file) => {
  const element = [
    `<release version="${version}" date="${date}">`,
    '      <description>',
    '        <ul>',
    ...notes.map((note) => `          <li>${xmlText(note)}</li>`),
    '        </ul>',
    '      </description>',
    '    </release>',
  ].join('\n');
  // The version goes into a pattern and into the file: it is a plain release version,
  // and every character that means something in a pattern is escaped.
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error(`${version} is not a release version`);
  const escaped = version.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const own = new RegExp(`<release version="${escaped}"[^>]*?(/>|>[\\s\\S]*?</release>)`);
  const xml = readFileSync(file, 'utf8');
  // A version that is not listed yet goes first, in markers of its own.
  const added = `<releases>\n    <!-- NVK -->\n    ${element}\n    <!-- /NVK -->`;
  if (!own.test(xml) && !xml.includes('<releases>')) throw new Error(`${file} has no <releases>`);
  const written = own.test(xml)
    ? xml.replace(own, () => element)
    : xml.replace('<releases>', () => added);
  writeFileSync(file, written);
  const sum = createHash('sha256').update(written).digest('hex');
  writeFileSync(`${file}.sha256`, `${sum}  ${file}\n`);
};

const main = () => {
  const [command, version, file, date, xml] = process.argv.slice(2);
  if (command === 'args' && file) {
    console.log(
      notesOf(file, version)
        .map((note) => `--note=${note}`)
        .join('\n'),
    );
  } else if (command === 'appdata' && /^\d{4}-\d{2}-\d{2}$/.test(date ?? '') && xml) {
    appdata(version, notesOf(file, version), date, xml);
  } else {
    throw new Error('usage: args <version> <notes> | appdata <version> <notes> <date> <xml>');
  }
};

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main();
  } catch (error) {
    console.error(`nvk-release-notes: ${error.message}`);
    process.exitCode = 1;
  }
}
