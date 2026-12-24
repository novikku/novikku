//! The signature check of the release index, the signed file that lists every
//! release. Its shape, and what a caller does with an error, are described in
//! `src/novikku/updater/releaseIndex.ts`.
//!
//! The key is the updater key of `tauri.novikku.conf.json`, which the build script
//! compiles in after checking it (`build_config.rs`). No caller can pass one.
//! While that file holds a placeholder, every index is refused.
//!
//! The check itself is Readest's `verify_signature_impl`. What this module relies
//! on, each held by a test below:
//! - It returns `true` only if the signature is by this key, over exactly these
//!   bytes, and the signature's trusted comment is signed too. The untrusted
//!   comment, and anything after the fourth line, is not checked and not used.
//! - Anything that does not decode returns `false`: the key or the signature being
//!   empty, cut off or not Base64, a line break after the Base64 included.
//!
//! The same key signs the app's update files, so a good signature does not say that
//! a file is an index. The file has to start with the first bytes that
//! `scripts/nvk-release-index.mjs` writes, which name its kind. The Maintainer's key
//! must therefore never sign a test index.
//!
//! Readest's function also accepts minisign's old form, which signs the bytes
//! instead of their hash. Our signer never writes that form, so it is refused here.
//!
//! A signature does not say that an index is the newest one: an older index still
//! passes with its own signature. The index's serial stops one that is older than
//! the last accepted index. Nothing shows that the last accepted one is the newest.

use base64::Engine;

use crate::nightly_update::verify_signature_impl;

/// Set by `build_config.rs`.
pub const UPDATER_KEY: &str = env!("NVK_UPDATER_PUBKEY");

/// `src/novikku/updater/releaseIndex.ts` has the same limits, here and below.
pub const MAX_INDEX_BYTES: usize = 1_048_576;

/// The Tauri CLI writes about 400 bytes.
pub const MAX_SIGNATURE_BYTES: usize = 4096;

/// How `scripts/nvk-release-index.mjs` starts every index.
const INDEX_START: &[u8] = b"{\n  \"kind\": \"novikku-release-index\",\n";

/// Returns the text of an index if `signature`, the contents of its `.sig` file, is
/// ours. Callers parse what this returns and not what they passed in.
#[tauri::command]
pub async fn verify_release_index(index: Vec<u8>, signature: String) -> Result<String, String> {
    verify(index, &signature, UPDATER_KEY).map_err(String::from)
}

pub fn verify(index: Vec<u8>, signature: &str, key: &str) -> Result<String, &'static str> {
    if index.len() > MAX_INDEX_BYTES {
        return Err("the release index is too large");
    }
    if signature.len() > MAX_SIGNATURE_BYTES {
        return Err("the release index's signature is too long");
    }
    if !verify_signature(&index, signature, key) {
        return Err("the release index has no valid signature");
    }
    if !index.starts_with(INDEX_START) {
        return Err("the signed file is not a release index");
    }
    String::from_utf8(index).map_err(|_| "the release index is not UTF-8")
}

/// Whether `bytes`, an index or an update file, have a signature by `key` in the form
/// that our signer writes.
pub fn verify_signature(bytes: &[u8], signature: &str, key: &str) -> bool {
    signature.len() <= MAX_SIGNATURE_BYTES
        && verify_signature_impl(bytes, signature, key)
        && is_prehashed(signature)
}

/// Whether a signature is in minisign's current form. Its second line starts with
/// the algorithm, `ED` (or `Ed` for the old form), which is `RU` in Base64.
fn is_prehashed(signature: &str) -> bool {
    base64::engine::general_purpose::STANDARD
        .decode(signature)
        .ok()
        .and_then(|text| String::from_utf8(text).ok())
        .is_some_and(|text| {
            text.lines()
                .nth(1)
                .is_some_and(|line| line.starts_with("RU"))
        })
}

#[cfg(test)]
mod tests {
    use super::*;

    // Test data only; see the README in that folder.
    const INDEX: &[u8] = include_bytes!("fixtures/release-index/index.json.txt");
    const SIGNATURE: &str = include_str!("fixtures/release-index/index.json.sig");
    const KEY: &str = include_str!("fixtures/release-index/throwaway-test-key.pub");
    const OTHER_SIGNATURE: &str = include_str!("fixtures/release-index/index.json.other-key.sig");
    const OTHER_KEY: &str = include_str!("fixtures/release-index/other-test-key.pub");
    const LEGACY_SIGNATURE: &str = include_str!("fixtures/release-index/index.json.legacy.sig");
    const LEGACY_KEY: &str = include_str!("fixtures/release-index/legacy-test-key.pub");

    const OTHER_KIND: &[u8] = include_bytes!("fixtures/release-index/other-kind.txt");
    const OTHER_KIND_SIGNATURE: &str = include_str!("fixtures/release-index/other-kind.txt.sig");

    const REFUSED: Result<String, &str> = Err("the release index has no valid signature");

    fn check(index: &[u8], signature: &str, key: &str) -> Result<String, &'static str> {
        verify(index.to_vec(), signature, key)
    }

    fn decode(text: &str) -> Vec<u8> {
        base64::engine::general_purpose::STANDARD
            .decode(text)
            .unwrap()
    }

    fn encode(bytes: impl AsRef<[u8]>) -> String {
        base64::engine::general_purpose::STANDARD.encode(bytes)
    }

    /// The lines of a signature file.
    fn lines(signature: &str) -> Vec<String> {
        let text = String::from_utf8(decode(signature)).unwrap();
        text.lines().map(str::to_string).collect()
    }

    #[test]
    fn returns_the_signed_text() {
        let text = check(INDEX, SIGNATURE, KEY).unwrap();
        assert_eq!(text.as_bytes(), INDEX);
        assert!(check(INDEX, OTHER_SIGNATURE, OTHER_KEY).is_ok());
    }

    #[test]
    fn refuses_other_bytes() {
        let mut changed = INDEX.to_vec();
        let at = changed.len() / 2;
        changed[at] ^= 1;
        assert_eq!(check(&changed, SIGNATURE, KEY), REFUSED);
        // What is lost when a file is read as text, or cut off.
        assert_eq!(check(INDEX.trim_ascii_end(), SIGNATURE, KEY), REFUSED);
        let with_mark = [b"\xef\xbb\xbf", INDEX].concat();
        assert_eq!(check(&with_mark, SIGNATURE, KEY), REFUSED);
        assert_eq!(check(b"", SIGNATURE, KEY), REFUSED);
    }

    #[test]
    fn refuses_a_missing_or_broken_signature() {
        let cut = &SIGNATURE[..SIGNATURE.len() - 8];
        let three_lines = encode(lines(SIGNATURE)[..3].join("\n"));
        for signature in ["", " ", "no Base64 !", "aGVsbG8=", cut, &three_lines] {
            assert_eq!(check(INDEX, signature, KEY), REFUSED, "{signature}");
        }
        assert_eq!(check(INDEX, &format!("{SIGNATURE}\n"), KEY), REFUSED);
    }

    #[test]
    fn refuses_a_signature_by_another_key() {
        assert_eq!(check(INDEX, OTHER_SIGNATURE, KEY), REFUSED);
        assert_eq!(check(INDEX, SIGNATURE, OTHER_KEY), REFUSED);

        // Anyone can write our key's ID, which is public, into their signature.
        let mut forged = lines(OTHER_SIGNATURE);
        let mut signature = decode(&forged[1]);
        signature[2..10].copy_from_slice(&decode(&lines(SIGNATURE)[1])[2..10]);
        forged[1] = encode(signature);
        assert_eq!(check(INDEX, &encode(forged.join("\n")), KEY), REFUSED);
    }

    #[test]
    fn refuses_a_changed_trusted_comment() {
        let mut changed = lines(SIGNATURE);
        assert!(check(INDEX, &encode(changed.join("\n")), KEY).is_ok());
        changed[2].push('0');
        assert_eq!(check(INDEX, &encode(changed.join("\n")), KEY), REFUSED);
    }

    #[test]
    fn refuses_the_old_signature_form() {
        assert!(verify_signature_impl(INDEX, LEGACY_SIGNATURE, LEGACY_KEY));
        assert_eq!(check(INDEX, LEGACY_SIGNATURE, LEGACY_KEY), REFUSED);
    }

    #[test]
    fn refuses_a_broken_key() {
        for key in ["", "aGVsbG8=", &KEY[..KEY.len() - 8]] {
            assert_eq!(check(INDEX, SIGNATURE, key), REFUSED, "{key}");
        }
    }

    #[test]
    fn refuses_a_signed_file_of_another_kind() {
        assert!(verify_signature_impl(OTHER_KIND, OTHER_KIND_SIGNATURE, KEY));
        let refused = check(OTHER_KIND, OTHER_KIND_SIGNATURE, KEY);
        assert!(refused == Err("the signed file is not a release index"));
    }

    #[test]
    fn refuses_a_long_signature_before_reading_it() {
        // A good signature: what follows the fourth line is not read.
        let padded = |length: usize| {
            let mut text = lines(SIGNATURE).join("\n") + "\n";
            text.push_str(&" ".repeat(length / 4 * 3 - text.len()));
            encode(text)
        };
        assert_eq!(padded(4096).len(), 4096);
        assert!(check(INDEX, &padded(4096), KEY).is_ok());
        let refused = check(INDEX, &padded(4100), KEY);
        assert!(refused == Err("the release index's signature is too long"));
    }

    #[test]
    fn refuses_a_file_over_the_limit() {
        let too_large = Err("the release index is too large");
        let at_limit = vec![b' '; MAX_INDEX_BYTES];
        // Without printing the megabyte when it fails.
        assert!(check(&at_limit, SIGNATURE, KEY) == REFUSED);
        let over = vec![b' '; MAX_INDEX_BYTES + 1];
        assert_eq!(check(&over, SIGNATURE, KEY), too_large);
    }

    #[test]
    fn the_app_uses_the_key_of_the_overlay() {
        let overlay: serde_json::Value =
            serde_json::from_str(include_str!("../../tauri.novikku.conf.json")).unwrap();
        assert_eq!(overlay["plugins"]["updater"]["pubkey"], UPDATER_KEY);
        // The command takes no key, and refuses what only the test key signed.
        let verified = verify_release_index(INDEX.to_vec(), SIGNATURE.to_string());
        let refused = tauri::async_runtime::block_on(verified).unwrap_err();
        assert_eq!(Err(refused.as_str()), REFUSED);
    }
}
