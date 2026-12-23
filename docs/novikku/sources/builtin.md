# Built-in sources: reviewed list

Last checked: **2026-12-24**, by a research agent reading each site's public terms. Terms are paraphrased. This is not legal advice. "NV" marks what was not verified.

A built-in source is compiled into the app, so it must have terms that clearly allow app access (prompt section 6). Anything else is "ask first" or "rejected". Re-check a source's terms before its adapter ships and at least once a year, and update the date above.

## 1. New built-in sources (Phase 2)

| | Project Gutenberg | Wikisource (vi, zh, fr, en) | Aozora Bunko | Wolne Lektury |
|---|---|---|---|---|
| Licence | Mostly US public domain; some copyrighted titles ([licence](https://www.gutenberg.org/policy/license.html)) | Site text CC BY-SA 4.0; each work has its own status ([terms](https://foundation.wikimedia.org/wiki/Policy:Terms_of_Use)) | Expired works: free reuse. Index: CC BY 4.0 ([rules](https://www.aozora.gr.jp/guide/kijyunn.html)) | Public domain, CC BY-SA or Free Art Licence ([rules](https://wolnelektury.pl/info/zasady-wykorzystania/)) |
| Rights per work | Yes, `<rights>` in OPDS | Yes, as templates and categories that vary by language | Yes: copyright flag, role and death date in the CSV index | Not in the OPDS or API seen; `dc:rights` in the book XML (one book checked) |
| App access | OPDS; catalogue data; mirrors | MediaWiki API; dumps | CSV index plus files | [OPDS](https://wolnelektury.pl/opds/), [API](https://wolnelektury.pl/api/) |
| Limits | Browser-like request volume; fetch the next page only on scroll | Contact in the User-Agent; at most 3 at once; 200 a minute identified, 10 unidentified ([limits](https://www.mediawiki.org/wiki/Wikimedia_APIs/Rate_limits)) | None found; cache the index | None found |
| Languages | English and others. Coverage in Vietnamese, Chinese and Japanese NV | One adapter per language edition | Japanese | Polish |
| Formats | EPUB, HTML, text | HTML through the API | Text, XHTML | EPUB, HTML, text, FB2, PDF |
| Credit | See below | Link to the source page and licence; note changes | Keep each file's credit block | Author, title, source sentence, link and licence |
| Commercial use | Yes, with trademark limits | Yes, subject to each work's status | Yes for expired works | Yes, under share-alike |
| Shape | Whole book | Often chapter subpages | Whole work | Whole book |

### Project Gutenberg
- The website blocks automated use. OPDS is the allowed route. Bulk downloads must use mirrors ([robot policy](https://www.gutenberg.org/policy/robot_access.html)).
- Every OPDS app must send a contact address in its User-Agent ([terms](https://www.gutenberg.org/policy/terms_of_use.html)). Ours has none today (`apps/readest-app/src/services/constants.ts:1101`). Task P0-10 fixes it.
- The XML OPDS feed is expected to be retired in 2027; an OPDS 2 test feed is available on request ([catalogues](https://www.gutenberg.org/ebooks/offline_catalogs.html)). The Maintainer decides whether to ask.
- Charging for copies under its name costs a royalty; crediting it as the source needs no permission ([permissions](https://www.gutenberg.org/policy/permission.html)). Keep the name out of any paid-app marketing.
- Exclude its copyrighted titles. Do not ship the public Gutendex instance: its author asks long-term users to run their own.

### Wikisource
- Use the MediaWiki API. The export tool's `robots.txt` disallows automated use ([robot policy](https://wikitech.wikimedia.org/wiki/Robot_policy)).
- Vietnamese and Chinese need a curated title list: the novel categories are small or uneven.
- Fair-use works are not allowed there ([vi policy](https://vi.wikisource.org/wiki/Wikisource:Quyền_tác_giả)). Do not imply Wikimedia's endorsement or use its logos.

### Aozora Bunko
- The official [index](https://www.aozora.gr.jp/index_pages/list_person_all_extended_utf8.zip) had 19,502 work–person rows; 928 were flagged as still in copyright. Filter those out. A translation still in copyright counts as in copyright.
- No official API was found. Use the official site, not a mirror.

### Wolne Lektury
- Keep files free of DRM and exportable; its rules warn against platforms that restrict copying.
- Skip audiobooks at first: narrators' rights are separate.

## 2. Catalogues Readest suggests (kept as they are)

Decided by the Maintainer on 2026-12-24: keep all five, unchanged. They are OPDS links the user chooses to add (`apps/readest-app/src/app/opds/components/CatalogManager.tsx:62-98`), not built-in sources, and upstream already hides them on App Store builds. The notes are for later decisions only.

| Catalogue | Note |
|---|---|
| Project Gutenberg | Allowed for OPDS apps, with the User-Agent fix above |
| Standard Ebooks | The full OPDS feed answered 401; it is for patrons ([feeds](https://standardebooks.org/feeds)). A user needs their own login |
| ManyBooks | The feed and the terms page answered with a bot check, so the terms were not read. NV |
| Unglue.it | Terms limit the service to personal, non-commercial use, libraries and non-profits ([terms](https://unglue.it/terms/)). Matters only if a paid version shows it |
| Fireside Folio | A third-party aggregator with mixed rights ([terms](https://firesidefolio.com/terms)); terms read only in part |

## 3. Ask permission first

Not shipped. Each needs an answer from the site before an adapter is written.

| Source | Finding |
|---|---|
| Internet Archive, Open Library | The [API guidance](https://openlibrary.org/developers/api) welcomes open-source apps but not high-traffic commercial backends. Its OPDS mixes in loans. Main terms NV |
| Feedbooks | Answered 403; terms NV |
| Faded Page | Allows any use, but works are cleared only for Canada. No API found |
| Project Gutenberg Australia | Cleared for Australia only; no feed found |
| Project Runeberg | No reuse licence or API found. NV |
| Kanripo | Own content CC BY-SA. Classical texts, not mainly novels |
| Baen Free Library | Redistribution terms NV |
| SCP Foundation | CC BY-SA 3.0 with per-author credit ([guide](https://scp-wiki.wikidot.com/licensing-guide)). No official API verified |
| Global Digital Library | States all content is Creative Commons. Mostly children's books. API NV |

## 4. Rejected

| Source | Reason |
|---|---|
| Syosetu | The API is non-commercial only and gives metadata, not a right to redistribute. Other automated access is banned ([guideline](https://dev.syosetu.com/site/guideline/)) |
| Kakuyomu | Terms bar use beyond private copying ([terms](https://kakuyomu.jp/legal/tos)) |
| Wattpad | Bans scraping and commercial use ([terms](https://policies.wattpad.com/terms)) |
| Scribble Hub | No app licence or API ([terms](https://www.scribblehub.com/terms-of-service/)). No permission means no |
| Royal Road | Terms answered 403. NV. No permission found |
| Archive of Our Own | Refused the request. Primary terms NV. No permission found |
| Gallica (BnF) | Commercial use needs authorisation and a fee |
| Chinese Text Project | Scraping breaches its terms; API access is tied to a subscription |
| Projekt Gutenberg-DE | Private use only, per a search extract of its terms. NV |

No Creative Commons web-serial collection with a verified feed was found.

## 5. Rights per work

"Public domain" depends on the reader's country, and a translation has its own term.

Record for each work, where the source provides it:
- source, source URL, work ID, retrieval date
- author and translator, with death years
- first-publication year
- the source's raw rights statement, and a normalised licence with its URL
- countries where it is confirmed free
- the required credit

Show on the novel's page: author, translator, a link to the source, the licence, "Public domain in: …", and a note to check local law when the reader's country is not confirmed. Publish a contact for rights complaints.

Hide a work whose rights field is missing, unknown or "in copyright".
