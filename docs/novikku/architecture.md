# Novikku architecture

Paths are relative to `apps/readest-app/` unless they start with `/`. `F/` is `packages/foliate-js/` (a git submodule of `readest/foliate-js`). Section numbers such as "3.6" without "§" refer to [prompt.md](prompt.md) Part B, the planning prompt. "§" refers to this plan, which is split over four files: §0–§2 and §5–§8 are in [plan.md](plan.md), §3 in [architecture.md](architecture.md), §4 (D1–D14) in [decisions.md](decisions.md) and §9 in [backlog.md](backlog.md). "NV" marks what nobody verified.

## 3.1 Where new code lives

New code goes in new folders, so upstream merges rarely touch it:

| Folder | Holds |
|---|---|
| `src/novikku/` | All TypeScript: `flags`, `source`, `fetch`, `novel`, `jobs`, `library`, `updater`, `entitlements`, `i18n`, `ui` |
| `src/app/sources/`, `src/app/novel/`, `src/app/updates/` | New routes (browse, novel page, updates feed) |
| `src-tauri/src/novikku/` | Rust: source fetch, hidden solver window, release-index install |
| `src-tauri/plugins/tauri-plugin-novikku/` | Kotlin and Swift: solver view, installer session, later the background runner. A new plugin, so `tauri-plugin-native-bridge` is not edited |
| `public/locales/<lang>/novikku.json` | Our strings, read through `_nvk()` |
| `/docs/novikku/` | Plan, architecture, decisions, backlog, `upstream-services.md`, reviewed source list |

Edits inside upstream files are small hooks that call into these folders, each inside `NVK` markers (3.6).

```mermaid
flowchart TB
  subgraph UI["UI (Next.js)"]
    LIB["Library and Updates"]
    BRW["Browse and Search"]
    RDR["Reader (upstream)"]
    EDT["Source editor (Phase 3)"]
  end
  subgraph NVK["src/novikku (main thread)"]
    NOVEL["novel: record, chapter list, lazy book"]
    REG["source registry"]
    JOBS["jobs: one scheduler"]
    BROKER["fetch broker: domains, rate limit, challenge chain"]
    UPD["updater: release index"]
    ENT["entitlements and server modes"]
  end
  subgraph ENG["Source engine (Web Worker, our code)"]
    BI["built-in sources"]
    RULES["rules interpreter (Phase 3)"]
    SBX["QuickJS sandbox: plugins and JS sources (not in iOS builds)"]
  end
  subgraph NAT["Rust and native"]
    FETCH["nvk_fetch + webview cookies"]
    SOLVER["hidden-webview solver (flagged)"]
    BROWSER["in-app browser (upstream)"]
  end
  BRW --> REG
  LIB --> NOVEL
  RDR --> NOVEL
  NOVEL --> REG
  JOBS --> NOVEL
  REG --> ENG
  ENG -- "host calls only" --> BROKER
  BROKER --> FETCH
  BROKER --> SOLVER
  BROKER --> BROWSER
  FETCH --> SITE["source site"]
  BROKER -. "user's own address" .-> FS["FlareSolverr"]
```

## 3.2 Source contract

One interface for all four kinds. The library, updates and reader see only this (3.2).

```ts
type SourceKind = 'builtin' | 'rules' | 'js' | 'plugin';

interface SourceInfo {
  id: string; kind: SourceKind; name: string; lang: string; version: string;
  site?: string;
  domains: string[];                        // the only hosts the broker will contact
  rateLimit?: { requests: number; perMs: number };
  features: { search: boolean; listings: string[]; filters?: FilterSpec; pagedChapters?: boolean; login?: boolean };
}

interface Source extends SourceInfo {
  list(listing: string, page: number, filters?: FilterValues): Promise<Page<NovelSummary>>;
  search(query: string, page: number, filters?: FilterValues): Promise<Page<NovelSummary>>;
  getNovel(novelKey: string): Promise<NovelDetail>;       // includes rights and attribution when known
  getChapters(novelKey: string, page?: string): Promise<ChapterPage>;
  getChapterContent(novelKey: string, chapterKey: string): Promise<ChapterContent>;  // HTML, sanitised by the host
  resolveUrl?(key: string, isNovel: boolean): string;
}
```

- **Built-in** sources implement it directly in TypeScript and are compiled in.
- **Plugins** (LNReader contract, §2.7) and **JS sources** are adapted to it by shims inside the sandbox.
- **Rules** sources are adapted by the rules interpreter.
- `registry.canRun(source)` decides from the platform and build flags. A source that cannot run stays stored and synced untouched (3.4).
- Every error is one of a fixed set (`network`, `blocked`, `challenge`, `parse`, `timeout`, `not-found`, `unsupported`) with the stage and URL, which is what the failure report shows.

## 3.3 Source engine and isolation

- The engine is one bundle that depends only on a narrow host interface: `fetch`, key-value storage, log, clock. It has no DOM, Tauri or Next imports. Today it runs in a Web Worker. Later the same bundle can run in an Android headless runner or an iOS `JSContext` for background checks (§4 D6).
- Trusted engine code (built-in sources, rules interpreter) runs directly in the worker. HTML is parsed with a pure-JS parser (cheerio's parser stack), because `DOMParser` is not available in workers or in `JSContext`.
- Untrusted code (plugins, JS sources) runs inside a QuickJS interpreter compiled to WebAssembly, inside that worker. It sees only the functions we inject. It gets no `fetch`, storage, IPC or file access of its own (§4 D3).
- Limits per call: time (interrupt handler, then worker termination), memory (interpreter limit), response size, request count. Storage is a per-source key-value snapshot loaded before the call and written back after.

## 3.4 Fetching and Cloudflare

All source traffic goes through the fetch broker, then one new Rust command (`nvk_fetch` in `src-tauri/src/novikku/`), which reuses upstream's webview-cookie bridge (§2.4). It adds what `browserFetch` lacks: POST and bodies, request and response headers, gzip and brotli, a shared client per source, and cancellation.

- **Allowed domains.** The broker refuses any host not in the source's `domains`, and any private address on every redirect hop (reusing `isBlockedHost`).
- **Rate limit.** Per source, from the source's declaration or a default of 2 requests per second; the user can lower it.
- **Identity.** One User-Agent per device: the real webview User-Agent, used by native fetch, the in-app browser and the solver view, so a solved session matches (§4 D5).
- **Secrets.** Cookies stay in the webview store. Logins and tokens stay in the OS keychain (`setSecureItem`). None are synced, and none are visible to source code.

```mermaid
sequenceDiagram
  participant E as Source engine
  participant B as Fetch broker
  participant N as nvk_fetch (Rust)
  participant S as Solver chain
  E->>B: fetch(url, options)
  B->>B: check domain, wait for rate limit
  B->>N: request with webview cookies and User-Agent
  N-->>B: response
  alt challenge detected (cf-mitigated header)
    B->>S: solve(host), one at a time per host
    Note over S: preferred of solver / FlareSolverr,<br/>then the other, then by hand in the in-app browser
    S-->>B: cleared, or failed
    B->>N: retry once
  end
  B-->>E: response, or a typed error
```

After three failed solves for a host the broker stops, reports, and waits for the user. The solver and FlareSolverr code sits behind `NEXT_PUBLIC_NVK_CF_SOLVER` and is absent when the flag is off (§4 D7). On the web build, sources are unavailable until a server phase provides a proxy.

## 3.5 Novel data model

A followed novel is an ordinary upstream `Book` plus files in its folder:

| Part | Where | Notes |
|---|---|---|
| Library row | `Book` in `library.json` (unchanged type) | Format `EPUB`. `metadata.novel = { v, sourceId, novelKey, url, status }`; unknown `metadata` keys survive older clients |
| Carrier file | `Books/<hash>/<title>.epub` | A tiny generated EPUB: cover, title page, and the novel reference in `dc:identifier`. It never changes, so the hash never changes. Importing it on another device re-creates the followed novel |
| Novel record | `Books/<hash>/novel/novel.json` | Source references, per-novel settings, rights and attribution |
| Chapter list | `Books/<hash>/novel/chapters/*.json` | Append-only snapshot files written per device and merged on read. Each chapter has a permanent id (hash of its key), title, number, order, times, size estimate, and a "removed at source" mark |
| Chapter text | `Books/<hash>/novel/text/<chapterId>-<contentHash>.html` | Saved after clean-up. Packed into bundles for sync |
| Read state | `Books/<hash>/novel/read/<deviceId>.json` | Per-device, merged by latest time |
| Positions, notes | `config.json` (unchanged) | Saved with the chapter id in place of the spine number (§4 D2) |
| Sources | `Settings/novikku/sources/<sourceId>.json` | Definition and settings; no secrets |

- Subfolders are used because a loose file in `Books/<hash>/` can be mistaken for the book (§2.2). Backups include the folder automatically.
- The reader opens a novel through a new branch in `readerStore.ts` that builds a lazy `BookDoc` (`src/novikku/novel/makeNovelBook.ts`), modelled on `src/utils/htmlBook.ts` so transformers and proofread rules apply.
- `load()` for display fetches the chapter if needed and always resolves: to content, or to an error page with a retry link. `createDocument()` and `loadText()` return saved text or an empty document, so search, AI and X-Ray never trigger downloads and need no upstream edits.
- The chapter list has one contents entry per chapter. Sizes are estimates fixed at open. New chapters appear on the next open, or through "N new chapters – reload", which calls `recreateViewer`. Foliate is not edited.

## 3.6 Jobs

One scheduler in `src/novikku/jobs/` owns all periodic work. Each job has a kind, a setting, conditions (unmetered network, charging, battery not low, read from the device-info plugin) and a resource key. Two jobs with the same resource key never run together.

| Job | Resource key | MVP | Later |
|---|---|---|---|
| Chapter check | `novel:<hash>` | While open, catch-up at launch | Android and iOS background |
| Chapter download | `novel:<hash>` | While open; resumes at launch | Android user-initiated transfer job; iOS continued task |
| Sync (library, progress, sources) | `library` | Upstream triggers as today | Joins the scheduler in Phase 3 |
| Source updates | `sources` | – | Phase 5; a new domain or permission waits for approval; the previous version is kept |
| App update check | `app` | While open, once per 24 h | Background download in Phase 5 |

The queue is stored in a file, not in localStorage.

## 3.7 Updater

- A signed **release index** lists every release: version, date, status (`normal`, `withdrawn`, `urgent`), notes, and per platform the URL of that release's own `latest.json`. It lives on an `updates` branch of `novikku/novikku`, so withdrawing or marking a release is a one-line change, and a release appears only after all its platforms are built.
- `selectNextRelease(installed, index, platform)` is one pure function used by every flow: among releases newer than the installed one that have this platform and are not withdrawn, take the newest urgent one if any, otherwise the oldest. No candidate means "up to date", never an error.
- Desktop passes the chosen release's `latest.json` to the Tauri updater through a Rust command (as the nightly path already does). Android, Windows portable and AppImage fetch that same file, and now verify the signature before installing.
- One offer per check. The window shows only the offered release's notes. Our notes live in the index, not in `release-notes.json`.
- The index address is a build setting, so a test index can prove the three scenarios before any public release.
- Since D16: the index also carries `kind`, a `serial` that only goes up, and each platform's artifact SHA-256. The app refuses a serial lower than the highest it has accepted, checks the downloaded artifact against the hash and its signature before installing, and treats every failed request, a 404 included, as a failed check. A signed empty index exists before the first release. The index type, `parseReleaseIndex` and `selectNextRelease` are in `src/novikku/updater/index.ts`; the signature check is `src-tauri/src/novikku/release_index.rs`; `scripts/nvk-release-index.mjs` edits an index file.

## 3.8 Build flags

Every flag is set explicitly in every build by one script (`scripts/nvk-build-env.mjs`), from the channel. The build fails if one is missing.

| Channel | Plugin runtime | CF solver | iOS user sources | iOS web import | Updater | Purchase |
|---|---|---|---|---|---|---|
| GitHub Android, desktop | on | on | – | – | on | off |
| FOSS store Android | on | on | – | – | off | off |
| iOS IPA | off | on | full | on | notice only | off |
| iOS TestFlight | off | off | full | on | off | off |
| iOS App Store | off | off | off | on | off | later |

The variables are `NEXT_PUBLIC_NVK_` plus `CHANNEL`, `PLUGIN_RUNTIME`, `CF_SOLVER`, `IOS_USER_SOURCES` (`full`, `off`), `IOS_WEB_IMPORT`, `UPDATER` (`on`, `notice`, `off`) and `PURCHASE`; a "–" above is `off`. The channels are `github`, `foss`, `ios-ipa`, `ios-testflight`, `ios-appstore` and `web`, which leaves everything out (a browser has no sources or updater). The table itself is in `scripts/nvk-channels.mjs`, and `src/novikku/flags.ts` is the only reader in the app.

`next build` fails unless every variable is its channel's and the channel fits the target: `node scripts/nvk-build-env.mjs <channel> -- <command>`, for example `-- pnpm tauri android build`. `pnpm build-web` does this itself for `web`; every other build needs the channel named. `next dev` with no variable set takes the channel of its platform. After a build, `scripts/nvk-check-absent.mjs <channel> out` (for `web`, `.next`) and `scripts/nvk-check-built.mjs out <unpacked app>` (or `out --web-only`) check the result.

A disabled feature's module is replaced by a stub at build time, and a check on the built app proves its marker strings are absent. A module is left out unless its flag is exactly an enabled value. Turbopack does it with a `resolveAlias` of one exact specifier; webpack swaps the resolved file with `NormalModuleReplacementPlugin`, because Next's compiler rewrites `@/…` specifiers before webpack sees them. So each module folder listed in `MODULES` (`scripts/nvk-channels.mjs`) keeps three rules, held by `src/__tests__/novikku/build-modules.test.ts`:

1. Code outside the folder names it only by its exact specifier, such as `@/novikku/source/sandbox`: no deep or relative import, `new URL(...)` or template literal into it. Workers of the module are created inside the folder.
2. Every code file in the folder sets the module's marker in a top-level statement with a side effect, the marker's text written out in one piece and unescaped.
3. The folder holds code only; a JSON, CSS or wasm file needs its own entry in `MODULES` with its own way of being left out.

`nvk-check-absent.mjs` searches for the marker; fails on a file with the same bytes as one in a left-out folder, which needs the source tree the script is in; and, where there are source maps, fails on a map that lists a file of such a folder.

Known limits:
- The `vinext` package scripts bypass this mechanism.
- Files in `public/` and native code are not covered by `MODULES`.
- The door test does not see a path assembled from parts or by glob (a constant joined to a path, a template with a variable, `require.context`, `import.meta.glob`, a symlinked folder, CSS `url()`); in compiled chunks the marker catches these, and a file copied as it stands is caught by comparing bytes.

## 3.9 Server boundaries

Design only, no server code in early phases (3.5):
- `src/novikku/entitlements/` exposes `mode` (`none`, `selfHosted`, `novikku`) and `can(feature)`. The app asks a server what it offers at a documented discovery address instead of hard-coding it.
- Mode `none` is Phase 0: Readest's hosts are dead addresses, sign-in is hidden, and `NEXT_PUBLIC_SELF_HOSTED=true` unlocks every on-device feature.
- Self-hosted mode runs Readest's open server code from this repo (AGPL-3.0), with the source offered to its users.
- Novikku Services is a separate private repository for features Readest's code does not have, reached only through a documented web API. The client stays AGPL-3.0 in this repo.
- AI and speech provider lists get three slots from one interface: own key, on-device, hosted (empty until the server exists).
