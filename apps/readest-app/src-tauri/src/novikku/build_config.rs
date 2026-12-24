//! Part of the build script: no app is built without Novikku's Tauri overlay.
//!
//! `tauri.conf.json` keeps Readest's updater key, updater addresses and link
//! schemes, so that merges stay clean. `tauri.novikku.conf.json` replaces them,
//! and the Tauri CLI has to be told to merge it (`--config`, which
//! `scripts/tauri.mjs` adds). The CLI passes what it merged in `TAURI_CONFIG`.
//!
//! Every native build compiles this crate, so the check is here. `cargo test`
//! and `cargo clippy` run without the CLI and merge nothing: they get the overlay
//! from here instead.
use std::{env, fs, path::Path};

const BASE: &str = "tauri.conf.json";
const OVERLAY: &str = "tauri.novikku.conf.json";
const OUR_RELEASES: &str = "https://github.com/novikku/novikku/";
/// How Readest's updater key ends. The whole key is in `tauri.conf.json`.
const READEST_KEY_END: &str = "ci9xY2c1bENXS0xhM1R1L2sK";

/// Keys of the signed test data. Their private halves are deleted.
const TEST_KEYS: [&str; 3] = [
    include_str!("fixtures/release-index/throwaway-test-key.pub"),
    include_str!("fixtures/release-index/other-test-key.pub"),
    include_str!("fixtures/release-index/legacy-test-key.pub"),
];

pub fn apply() {
    let dir = env::var("CARGO_MANIFEST_DIR").unwrap();
    let read = |name: &str| {
        let path = Path::new(&dir).join(name);
        println!("cargo:rerun-if-changed={}", path.display());
        fs::read_to_string(&path).unwrap_or_else(|error| panic!("{}: {error}", path.display()))
    };
    let (base, overlay) = (read(BASE), read(OVERLAY));
    println!("cargo:rerun-if-env-changed=TAURI_CONFIG");
    // The CLI sets this for every command, with an overlay or without.
    println!("cargo:rerun-if-env-changed=TAURI_CLI_VERBOSITY");

    let mut merged = env::var("TAURI_CONFIG").ok();
    if merged.is_none() && env::var_os("TAURI_CLI_VERBOSITY").is_none() {
        // A line break would end the instruction to cargo. JSON strings hold none.
        let config = overlay.replace(['\r', '\n'], " ");
        env::set_var("TAURI_CONFIG", &config);
        println!("cargo:rustc-env=TAURI_CONFIG={config}");
        merged = Some(config);
    }
    if let Err(reason) = check(&base, merged.as_deref(), &overlay) {
        panic!(
            "\n\nThis build does not use Novikku's Tauri settings: {reason}.\n\
             Build with `pnpm tauri <command>`, or add \
             `--config src-tauri/{OVERLAY}` to the Tauri command.\n\n"
        );
    }
    // For release_index.rs. The check has just shown that the updater has this key.
    let key = updater_strings(&overlay, "pubkey")
        .unwrap_or_default()
        .concat();
    println!("cargo:rustc-env=NVK_UPDATER_PUBKEY={key}");
    if let Some(warning) = placeholder_warning(&key) {
        println!("cargo:warning={warning}");
    }
}

/// Whether the config that the build ends up with has Novikku's updater.
fn check(base: &str, merged: Option<&str>, overlay: &str) -> Result<(), String> {
    let resolve = |key| {
        merged
            .and_then(|config| updater_strings(config, key))
            .or_else(|| updater_strings(base, key))
            .unwrap_or_default()
    };
    let key = resolve("pubkey");
    if key.iter().all(|key| key.trim().is_empty())
        || key.iter().any(|key| key.ends_with(READEST_KEY_END))
    {
        return Err("it has Readest's updater key, or none".into());
    }
    if key.iter().any(|key| TEST_KEYS.contains(&key.trim())) {
        return Err("its updater key is one of the signed test data".into());
    }
    if Some(&key) != updater_strings(overlay, "pubkey").as_ref() {
        return Err(format!("its updater key is not the one in {OVERLAY}"));
    }
    let endpoints = resolve("endpoints");
    if endpoints.is_empty() || !endpoints.iter().all(|url| url.starts_with(OUR_RELEASES)) {
        return Err(format!(
            "its updater asks {endpoints:?}, not {OUR_RELEASES}"
        ));
    }
    Ok(())
}

/// What to say about a key that lets the app be built but not updated.
fn placeholder_warning(key: &str) -> Option<&'static str> {
    key.starts_with("REPLACE_WITH").then_some(
        "the updater key in tauri.novikku.conf.json is a placeholder: updates \
         cannot work until the Maintainer's key is set",
    )
}

/// The strings under `key` (one, or an array of them) in the `updater` object.
/// The build script has no JSON parser. None of these strings holds a quote or a
/// bracket, and anything unexpected fails the build.
fn updater_strings(json: &str, key: &str) -> Option<Vec<String>> {
    let updater = &json[json.find("\"updater\"")?..];
    let updater = &updater[..updater.find('}')?];
    let name = format!("\"{key}\"");
    let value = updater[updater.find(&name)? + name.len()..]
        .trim_start()
        .strip_prefix(':')?
        .trim_start();
    let quoted = |text: &str| -> Vec<String> {
        let parts = text.split('"').skip(1).step_by(2);
        parts.map(str::to_string).collect()
    };
    match value.strip_prefix('[') {
        Some(list) => Some(quoted(&list[..list.find(']')?])),
        None => Some(quoted(value).into_iter().take(1).collect()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const BASE: &str = include_str!("../../tauri.conf.json");
    const OVERLAY: &str = include_str!("../../tauri.novikku.conf.json");

    #[test]
    fn rejects_a_build_without_the_overlay() {
        let error = check(BASE, None, OVERLAY).unwrap_err();
        assert!(error.contains("Readest's updater key"), "{error}");
        let other = r#"{"bundle":{"macOS":{}}}"#;
        assert!(check(BASE, Some(other), OVERLAY).is_err());
    }

    #[test]
    fn accepts_the_overlay_merged_by_the_cli_or_into_the_file() {
        assert_eq!(check(BASE, Some(OVERLAY), OVERLAY), Ok(()));
        let compact: serde_json::Value = serde_json::from_str(OVERLAY).unwrap();
        let compact = compact.to_string();
        assert_eq!(check(BASE, Some(&compact), OVERLAY), Ok(()));
        assert_eq!(check(OVERLAY, None, OVERLAY), Ok(()));
    }

    #[test]
    fn rejects_a_later_config_that_puts_readest_back() {
        let key = &updater_strings(BASE, "pubkey").unwrap()[0];
        let ours = &updater_strings(OVERLAY, "pubkey").unwrap()[0];
        assert!(key.ends_with(READEST_KEY_END));
        assert!(check(BASE, Some(&OVERLAY.replace(ours, key)), OVERLAY).is_err());

        let theirs = "https://updates.invalid/latest.json";
        let added = OVERLAY.replace(
            "\"endpoints\": [",
            &format!("\"endpoints\": [\"{theirs}\", "),
        );
        assert_ne!(added, OVERLAY);
        let error = check(BASE, Some(&added), OVERLAY).unwrap_err();
        assert!(error.contains(theirs), "{error}");
    }

    fn with_key(key: &str) -> Result<(), String> {
        let ours = &updater_strings(OVERLAY, "pubkey").unwrap()[0];
        let overlay = OVERLAY.replace(ours, key);
        check(BASE, Some(&overlay), &overlay)
    }

    #[test]
    fn rejects_an_empty_key() {
        for key in ["", "  "] {
            assert!(with_key(key).is_err(), "{key:?}");
        }
        assert_eq!(with_key("bm90IGEga2V5"), Ok(()));
    }

    #[test]
    fn rejects_the_keys_of_the_test_data() {
        for key in TEST_KEYS {
            let error = with_key(key).unwrap_err();
            assert!(error.contains("test data"), "{error}");
        }
    }

    #[test]
    fn says_that_the_placeholder_cannot_update() {
        let warning = placeholder_warning("REPLACE_WITH_NOVIKKU_UPDATER_PUBLIC_KEY").unwrap();
        assert!(warning.contains("cannot work until the Maintainer's key"));
        assert_eq!(placeholder_warning("bm90IGEga2V5"), None);
    }

    #[test]
    fn rejects_an_overlay_with_readests_key() {
        let key = &updater_strings(BASE, "pubkey").unwrap()[0];
        let ours = &updater_strings(OVERLAY, "pubkey").unwrap()[0];
        let overlay = OVERLAY.replace(ours, key);
        assert!(check(BASE, Some(&overlay), &overlay).is_err());
    }
}
