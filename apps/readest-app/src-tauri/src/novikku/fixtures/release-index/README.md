# Test data: a signed release index

Used by the tests in `src-tauri/src/novikku/release_index.rs` and `src/__tests__/novikku/release-index-script.test.ts`. Nothing here is a real release, and `build_config.rs` refuses to build an app with one of these keys. Their private keys were made for these files, never committed, and deleted after signing.

| File | What it is |
|---|---|
| `index.json.txt` | An index as `scripts/nvk-release-index.mjs` writes it. The script's test shows how it was made. The name ends in `.txt` so that Biome does not reformat it |
| `index.json.sig` | Its signature by the first throwaway key (`tauri signer sign`) |
| `throwaway-test-key.pub` | That key's public half, in the form of `updater.pubkey` |
| `index.json.other-key.sig`, `other-test-key.pub` | A good signature of the same file by another throwaway key |
| `newer.json.txt`, `newer.json.sig` | The same index with a higher serial, and its good signature by the first key |
| `other-kind.txt`, `other-kind.txt.sig` | The same index with another `kind`, and its good signature by the first key |
| `index.json.legacy.sig`, `legacy-test-key.pub` | A good signature in minisign's old form (not pre-hashed), which the index check refuses |

The serial was set by hand, so that the bytes can be written again. After a change to one of the three signed files, sign all of it again with new throwaway keys, kept outside the repository, and delete them. The bytes are signed: `.gitattributes` keeps git from changing line ends.
