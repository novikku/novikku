//! Part of the build script: no app is built without Novikku's Tauri overlay.
//!
//! `tauri.conf.json` keeps Readest's updater key, updater addresses and link
//! schemes, so that merges stay clean. `tauri.novikku.conf.json` replaces them,
//! and the Tauri CLI has to be told to merge it (`--config`, which
//! `scripts/tauri.mjs` adds). The CLI passes what it merged in `TAURI_CONFIG`.
//!
//! It also passes on what the updater is built with, from the channel's variables
//! (`scripts/nvk-build-env.mjs`): whether it is there at all, the key, and the serial
//! of the release index at the time of the build (`NVK_RELEASE_SERIAL`).
//!
//! Every native build compiles this crate, so the check is here. `cargo test`
//! and `cargo clippy` run without the CLI and merge nothing: they get the overlay
//! from here instead.
use std::{env, fs, path::Path};

const BASE: &str = "tauri.conf.json";
const OVERLAY: &str = "tauri.novikku.conf.json";
const OUR_RELEASES: &str = "https://github.com/novikku/novikku/";
/// Readest's updater key, from `tauri.conf.json`.
const READEST_KEY: &str = "dW50cnVzdGVkIGNvbW1lbnQ6IG1pbmlzaWduIHB1YmxpYyBrZXk6IEJFMEQ1QjE2OEU1NEIzNTEKUldSUnMxU09GbHNOdmpEaWFMT1crRFpEV2VORzQ2MklxaFc0M1R0ci9xY2c1bENXS0xhM1R1L2sK";
/// Keys of signed test data. Whoever made them may have kept the private half.
const TEST_KEYS: [&str; 4] = [
    include_str!("fixtures/release-index/throwaway-test-key.pub"),
    include_str!("fixtures/release-index/other-test-key.pub"),
    include_str!("fixtures/release-index/legacy-test-key.pub"),
    // In the tests of nightly_update.rs.
    "dW50cnVzdGVkIGNvbW1lbnQ6IG1pbmlzaWduIHB1YmxpYyBrZXk6IEZFQTAxMjIzNUEwRkE0OUIKUldTYnBBOWFJeEtnL2x4Q3dKR3dSWVJCY3dLNXdCR1l4d1YyVkhaZUppOVVNVm1kOGprbU85bTMK",
];
/// Each under two names. An iOS build runs cargo from Xcode, and the Tauri CLI hands
/// that only variables that start with `TAURI`. `scripts/nvk-build-env.mjs` sets both.
const CHANNEL_FLAG: [&str; 2] = ["NEXT_PUBLIC_NVK_UPDATER", "TAURI_NVK_UPDATER"];
const SERIAL: [&str; 2] = ["NVK_RELEASE_SERIAL", "TAURI_NVK_RELEASE_SERIAL"];
/// Serials are times in seconds. This is 2100: a larger one is in milliseconds, or a
/// slip, and no index could ever reach it.
const LAST_SERIAL: u64 = 4_102_444_800;
/// Any published index is above this, and it can be told from a floor left out.
const DEVELOPMENT_SERIAL: u64 = 1;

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

    let read = |names: [&str; 2]| {
        for name in names {
            println!("cargo:rerun-if-env-changed={name}");
        }
        names.into_iter().find_map(|name| env::var(name).ok())
    };
    let flag = read(CHANNEL_FLAG);
    let serial = read(SERIAL);
    let release = env::var("PROFILE").as_deref() == Ok("release");
    let ios = env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("ios");
    let updater = Updater::new(flag.as_deref(), serial.as_deref(), &key, release, ios)
        .unwrap_or_else(|reason| panic!("\n\nThis build cannot have an updater: {reason}.\n\n"));
    if let Some(warning) = updater.warning {
        println!("cargo:warning={warning}");
    }
    println!("cargo:rustc-env=NVK_UPDATER_PUBKEY={key}");
    println!("cargo:rustc-env=NVK_INDEX_FLOOR={}", updater.floor);
    println!("cargo:rustc-check-cfg=cfg(nvk_updater, nvk_installer)");
    if updater.reads_index {
        println!("cargo:rustc-cfg=nvk_updater");
    }
    if updater.installs {
        println!("cargo:rustc-cfg=nvk_installer");
    }
}

/// What the native side gets of the updater.
#[derive(Debug, PartialEq)]
struct Updater {
    reads_index: bool,
    installs: bool,
    floor: u64,
    warning: Option<&'static str>,
}

impl Updater {
    /// A debug build and the tests get all of it when no channel is named.
    fn new(
        flag: Option<&str>,
        serial: Option<&str>,
        key: &str,
        release: bool,
        ios: bool,
    ) -> Result<Self, String> {
        let (reads_index, installs) = match flag {
            Some("on") => (true, !ios),
            Some("notice") => (true, false),
            Some("off") => (false, false),
            None if !release => (true, !ios),
            _ => {
                return Err(format!(
                    "{} is {flag:?}. Build through scripts/nvk-build-env.mjs",
                    CHANNEL_FLAG[0]
                ))
            }
        };
        let strict = release && reads_index;
        let placeholder = is_placeholder(key);
        if strict && placeholder {
            return Err(PLACEHOLDER.into());
        }
        let digits = serial.filter(|text| text.bytes().all(|b| b.is_ascii_digit()));
        let floor = match (serial, digits.and_then(|text| text.parse().ok())) {
            (Some(_), Some(floor)) if !strict || (1..=LAST_SERIAL).contains(&floor) => floor,
            (Some(_), _) => return Err(format!("{} is not a serial", SERIAL[0])),
            (None, _) if strict => {
                return Err(format!(
                    "{} is not set. It is the serial of the release index as published now",
                    SERIAL[0]
                ))
            }
            (None, _) => DEVELOPMENT_SERIAL,
        };
        Ok(Self {
            reads_index,
            installs,
            floor,
            warning: (reads_index && placeholder).then_some(PLACEHOLDER),
        })
    }
}

const PLACEHOLDER: &str = "the updater key in tauri.novikku.conf.json is a placeholder: \
     updates cannot work until the Maintainer's key is set";

fn is_placeholder(key: &str) -> bool {
    key.starts_with("REPLACE_WITH")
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
    check_key(&key.concat())?;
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

/// Refuses a key that is not one, which would only show when no update installs, and
/// a key that is not the Maintainer's, however it is wrapped.
fn check_key(key: &str) -> Result<(), String> {
    if key.trim().is_empty() {
        return Err("it has no updater key".into());
    }
    if is_placeholder(key) {
        return Ok(());
    }
    let Some(ours) = PublicKey::decode(key) else {
        return Err("its updater key is not a minisign public key in Base64".into());
    };
    let is = |other: &str| {
        let other = PublicKey::decode(other).expect("a listed key is broken");
        ours.id == other.id || ours.key == other.key
    };
    if is(READEST_KEY) {
        return Err("it has Readest's updater key".into());
    }
    if TEST_KEYS.into_iter().any(is) {
        return Err("its updater key is one of the test data".into());
    }
    Ok(())
}

struct PublicKey {
    id: [u8; 8],
    key: [u8; 32],
}

impl PublicKey {
    /// From the form of `updater.pubkey`: the Base64 of a minisign file, whose second
    /// line is the Base64 of `Ed`, the key's ID and the key.
    fn decode(text: &str) -> Option<Self> {
        let file = String::from_utf8(base64(text.trim())?).ok()?;
        let line = base64(file.lines().nth(1)?)?;
        let rest = line.strip_prefix(b"Ed")?;
        let (id, key) = rest.split_at_checked(8)?;
        Some(Self {
            id: id.try_into().ok()?,
            key: key.try_into().ok()?,
        })
    }
}

/// The build script has no Base64 crate either.
fn base64(text: &str) -> Option<Vec<u8>> {
    let digits = text.trim_end_matches('=');
    if !text.len().is_multiple_of(4) || text.len() - digits.len() > 2 {
        return None;
    }
    let (mut bytes, mut buffer, mut bits) = (Vec::new(), 0u32, 0);
    for digit in digits.bytes() {
        let value = match digit {
            b'A'..=b'Z' => digit - b'A',
            b'a'..=b'z' => digit - b'a' + 26,
            b'0'..=b'9' => digit - b'0' + 52,
            b'+' => 62,
            b'/' => 63,
            _ => return None,
        };
        buffer = (buffer << 6 | u32::from(value)) & 0xffff;
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            bytes.push((buffer >> bits) as u8);
        }
    }
    Some(bytes)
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
        assert_eq!(key, READEST_KEY);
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

    /// A key as `updater.pubkey` holds it.
    fn wrapped(comment: &str, algorithm: &str, id: [u8; 8], key: &[u8]) -> String {
        use base64::Engine;
        let encode = |bytes: &[u8]| base64::engine::general_purpose::STANDARD.encode(bytes);
        let line = encode(&[algorithm.as_bytes(), &id, key].concat());
        encode(format!("untrusted comment: {comment}\n{line}\n").as_bytes())
    }

    #[test]
    fn accepts_a_key_that_is_one_and_the_placeholder() {
        assert_eq!(with_key(&wrapped("ours", "Ed", [7; 8], &[9; 32])), Ok(()));
        assert_eq!(with_key("REPLACE_WITH_NOVIKKU_UPDATER_PUBLIC_KEY"), Ok(()));
    }

    #[test]
    fn rejects_a_key_that_could_never_verify() {
        let good = wrapped("ours", "Ed", [7; 8], &[9; 32]);
        let cut = &good[..good.len() - 4];
        let bare = "RWQHBwcHBwcHBwkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJ";
        for key in ["", "  ", "bm90IGEga2V5", "aGVsbG8=", "no key", bare, cut] {
            assert!(with_key(key).is_err(), "{key:?}");
        }
        assert!(with_key(&wrapped("ours", "ED", [7; 8], &[9; 32])).is_err());
        assert!(with_key(&wrapped("ours", "Ed", [7; 8], &[9; 31])).is_err());
    }

    #[test]
    fn rejects_readests_key_and_the_keys_of_test_data_however_wrapped() {
        for other in TEST_KEYS.into_iter().chain([READEST_KEY]) {
            assert!(with_key(other.trim()).is_err());
            let PublicKey { id, key } = PublicKey::decode(other).unwrap();
            assert!(with_key(&wrapped("another comment", "Ed", id, &key)).is_err());
            // Either half gives it away.
            assert!(with_key(&wrapped("ours", "Ed", [7; 8], &key)).is_err());
            assert!(with_key(&wrapped("ours", "Ed", id, &[9; 32])).is_err());
        }
    }

    const PLACEHOLDER_KEY: &str = "REPLACE_WITH_NOVIKKU_UPDATER_PUBLIC_KEY";
    const KEY: &str = "a key";

    #[test]
    fn leaves_the_updater_out_as_the_channel_says() {
        let parts = |flag, ios| {
            let updater = Updater::new(Some(flag), Some("5"), KEY, true, ios).unwrap();
            assert_eq!(updater.floor, 5);
            (updater.reads_index, updater.installs)
        };
        assert_eq!(parts("on", false), (true, true));
        assert_eq!(parts("on", true), (true, false));
        assert_eq!(parts("notice", true), (true, false));
        assert_eq!(parts("off", false), (false, false));
        assert!(Updater::new(Some("yes"), Some("5"), KEY, true, false).is_err());
    }

    #[test]
    fn wants_a_real_key_a_serial_and_a_channel_in_a_release() {
        let release = |flag, serial, key| Updater::new(flag, serial, key, true, false);
        for flag in ["on", "notice"] {
            let error = release(Some(flag), Some("5"), PLACEHOLDER_KEY).unwrap_err();
            assert!(error.contains("cannot work until the Maintainer's key"));
            assert!(release(Some(flag), None, KEY).is_err());
        }
        for serial in [
            "",
            "-1",
            "1.5",
            "x",
            "99999999999999999999999",
            "0",
            "4102444801",
            // Milliseconds, and the largest there is.
            "1766563200000",
            "18446744073709551615",
        ] {
            assert!(release(Some("on"), Some(serial), KEY).is_err(), "{serial}");
        }
        assert!(release(Some("on"), Some("1766563200"), KEY).is_ok());
        assert!(release(None, Some("5"), KEY).is_err());
        // Xcode's builds too.
        for ios in [true, false] {
            assert!(Updater::new(None, Some("5"), KEY, true, ios).is_err());
        }
        // A build without the updater needs neither.
        assert!(release(Some("off"), None, PLACEHOLDER_KEY).is_ok());
    }

    #[test]
    fn builds_for_development_with_the_placeholder_and_a_warning() {
        let debug = Updater::new(None, None, PLACEHOLDER_KEY, false, false).unwrap();
        assert!(debug.reads_index && debug.installs);
        assert_eq!(debug.floor, DEVELOPMENT_SERIAL);
        assert_eq!(debug.warning, Some(PLACEHOLDER));
        let real = Updater::new(None, None, KEY, false, false).unwrap();
        assert_eq!(real.warning, None);
        let ios = Updater::new(None, None, PLACEHOLDER_KEY, false, true).unwrap();
        assert!(ios.reads_index && !ios.installs);
        assert_eq!(ios.warning, Some(PLACEHOLDER));
    }

    #[test]
    fn rejects_an_overlay_with_readests_key() {
        let key = &updater_strings(BASE, "pubkey").unwrap()[0];
        let ours = &updater_strings(OVERLAY, "pubkey").unwrap()[0];
        let overlay = OVERLAY.replace(ours, key);
        assert!(check(BASE, Some(&overlay), &overlay).is_err());
    }
}
