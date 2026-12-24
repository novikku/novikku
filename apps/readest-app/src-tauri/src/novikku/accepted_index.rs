//! The release index on the native side: read from the bytes whose signature was
//! verified, and remembered as the newest one accepted.
//!
//! The rules are those of `src/novikku/updater/releaseIndex.ts`. They are here a
//! second time because the page must not be able to say what an index holds: the
//! serial is stored, and a release installed, from what is read here.

use std::{
    collections::BTreeMap,
    fmt, fs,
    io::{Read, Write},
    path::PathBuf,
};

use semver::Version;
use serde::{
    de::{Error as _, MapAccess, Visitor},
    Deserialize, Deserializer,
};

use super::release_index::{verify, MAX_INDEX_BYTES, MAX_SIGNATURE_BYTES, UPDATER_KEY};

type Result<T> = std::result::Result<T, &'static str>;

/// `releaseIndex.ts` has the same address.
const RELEASES: &str = "https://github.com/novikku/novikku/releases/download";
/// The serial published when this app was built. Set by `build_config.rs`.
const FLOOR: &str = env!("NVK_INDEX_FLOOR");
/// The largest number that JavaScript counts with.
const MAX_SERIAL: u64 = (1 << 53) - 1;

// serde refuses a field that is there twice, a number that is no whole one, and an
// unknown status. Other fields are ignored.
#[derive(Clone, Debug, Deserialize)]
pub struct Index {
    kind: String,
    format: u64,
    pub serial: u64,
    releases: Vec<Release>,
}

#[derive(Clone, Debug, Deserialize)]
struct Release {
    version: String,
    status: Status,
    #[serde(deserialize_with = "without_repeats")]
    platforms: BTreeMap<String, Build>,
}

#[derive(Clone, Copy, Debug, Deserialize, PartialEq)]
#[serde(rename_all = "lowercase")]
enum Status {
    Normal,
    Withdrawn,
    Urgent,
}

#[derive(Clone, Debug, Deserialize, PartialEq)]
pub struct Build {
    /// The address of the release's `latest.json`.
    pub manifest: String,
    /// The SHA-256 of the update file, in lower-case hex.
    pub sha256: String,
}

/// A map that refuses a key it has seen, where serde's would keep the last one.
fn without_repeats<'de, D>(input: D) -> std::result::Result<BTreeMap<String, Build>, D::Error>
where
    D: Deserializer<'de>,
{
    struct Platforms;
    impl<'de> Visitor<'de> for Platforms {
        type Value = BTreeMap<String, Build>;

        fn expecting(&self, f: &mut fmt::Formatter) -> fmt::Result {
            f.write_str("an object of platforms")
        }

        fn visit_map<A: MapAccess<'de>>(
            self,
            mut entries: A,
        ) -> std::result::Result<Self::Value, A::Error> {
            let mut platforms = BTreeMap::new();
            while let Some((key, build)) = entries.next_entry()? {
                if platforms.insert(key, build).is_some() {
                    return Err(A::Error::custom("a platform is there twice"));
                }
            }
            Ok(platforms)
        }
    }
    input.deserialize_map(Platforms)
}

pub fn release_folder(version: &str) -> String {
    format!("{RELEASES}/v{version}/")
}

/// X.Y.Z, at most 9999.999.999, and nothing else.
fn release_version(text: &str) -> Option<Version> {
    let version = Version::parse(text).ok()?;
    let plain = version.pre.is_empty() && version.build.is_empty();
    let small = version.major <= 9999 && version.minor <= 999 && version.patch <= 999;
    (plain && small).then_some(version)
}

fn is_sha256(text: &str) -> bool {
    text.len() == 64 && text.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
}

impl Index {
    /// Reads the text that `release_index::verify` returned.
    pub fn parse(text: &str) -> Result<Self> {
        let index: Self = serde_json::from_str(text).map_err(|_| "the release index is broken")?;
        if index.kind != "novikku-release-index" || index.format != 1 {
            return Err("the release index is of another kind or format");
        }
        if index.serial > MAX_SERIAL {
            return Err("the release index's serial is too large");
        }
        for (i, release) in index.releases.iter().enumerate() {
            let manifest = release_folder(&release.version) + "latest.json";
            let good = release_version(&release.version).is_some()
                && !release.platforms.is_empty()
                && release
                    .platforms
                    .values()
                    .all(|build| build.manifest == manifest && is_sha256(&build.sha256));
            let repeated = index.releases[..i]
                .iter()
                .any(|other| other.version == release.version);
            if !good || repeated {
                return Err("the release index has a broken entry");
            }
        }
        Ok(index)
    }

    /// The build to install when the page asks for `version`. The page only names
    /// a version: whether it may be installed is decided here.
    #[cfg_attr(not(nvk_installer), allow(dead_code))]
    pub fn build_to_install(
        &self,
        version: &str,
        installed: &Version,
        platform: &str,
    ) -> Result<Build> {
        let release = self
            .releases
            .iter()
            .find(|release| release.version == version)
            .ok_or("the release is not in the release index")?;
        if release.status == Status::Withdrawn {
            return Err("the release was withdrawn");
        }
        let version = release_version(version).ok_or("the release's version is broken")?;
        // A nightly (X.Y.Z-YYYYMMDDHH) is built after X.Y.Z.
        let mut installed = installed.clone();
        let stamp = installed.pre.as_str();
        if stamp.len() == 10 && stamp.bytes().all(|b| b.is_ascii_digit()) {
            installed.pre = semver::Prerelease::EMPTY;
        }
        // Without build metadata, which this order would count.
        installed.build = semver::BuildMetadata::EMPTY;
        if version <= installed {
            return Err("the release is not newer than this app");
        }
        release
            .platforms
            .get(platform)
            .cloned()
            .ok_or("the release has no build for this platform")
    }
}

/// The last index accepted, kept as the signed file itself: the signature's line, then
/// the index. Its serial is the lowest that is accepted next. Because the file is
/// verified each time it is read, no one without the key can make one, so a file that
/// was tampered with can do no more than a missing one: the build's floor holds.
/// `updater::setup` keeps the page out of its folder, and the app's own backup and
/// sync don't know it.
pub struct IndexStore<'a> {
    folder: PathBuf,
    key: &'a str,
    /// The serial published when this app was built: what a new installation starts
    /// from.
    floor: u64,
}

impl IndexStore<'static> {
    /// With what the app was built with. No caller chooses the key or the floor.
    pub fn new(folder: PathBuf) -> Self {
        Self {
            folder,
            key: UPDATER_KEY,
            // build_config.rs writes a number.
            floor: FLOOR.parse().unwrap_or(MAX_SERIAL),
        }
    }
}

impl<'a> IndexStore<'a> {
    #[cfg(test)]
    pub fn of_test(folder: PathBuf, key: &'a str, floor: u64) -> Self {
        Self { folder, key, floor }
    }

    fn file(&self) -> PathBuf {
        self.folder.join("accepted-index.signed")
    }

    /// The lowest serial that is not older.
    pub fn last(&self) -> u64 {
        self.stored()
            .map_or(self.floor, |index| index.serial.max(self.floor))
    }

    fn stored(&self) -> Option<Index> {
        let file = fs::File::open(self.file()).ok()?;
        let mut bytes = Vec::new();
        // One byte more than the largest that was ever written.
        let most = (MAX_SIGNATURE_BYTES + 1 + MAX_INDEX_BYTES + 1) as u64;
        file.take(most).read_to_end(&mut bytes).ok()?;
        let end = bytes.iter().position(|byte| *byte == b'\n')?;
        let index = bytes.split_off(end + 1);
        let signature = std::str::from_utf8(&bytes[..end]).ok()?;
        self.read(index, signature).ok()
    }

    fn read(&self, index: Vec<u8>, signature: &str) -> Result<Index> {
        Index::parse(&verify(index, signature, self.key)?)
    }

    /// Verifies and reads an index, refuses one that is older than the last, and
    /// remembers it. The same serial is the same index fetched again. `seen` is the
    /// serial of the last one in memory, which counts where nothing can be stored. The
    /// caller holds a lock: two at once would each compare with what was there before.
    pub fn accept(&self, index: Vec<u8>, signature: &str, seen: u64) -> Result<Index> {
        let accepted = self.read(index.clone(), signature)?;
        let last = self.last().max(seen);
        if accepted.serial < last {
            return Err("the release index is older than one already seen");
        }
        if self.stored().is_none_or(|stored| stored.serial < last) || accepted.serial > last {
            if let Err(error) = self.store(&index, signature) {
                // Not a failed check: whoever can spoil the file could then stop them all.
                log::warn!("The accepted release index could not be stored: {error}");
            }
        }
        Ok(accepted)
    }

    /// Whole or not at all: a file cut off by a crash would not verify.
    fn store(&self, index: &[u8], signature: &str) -> std::io::Result<()> {
        fs::create_dir_all(&self.folder)?;
        let part = self.folder.join("accepted-index.part");
        let mut file = fs::File::create(&part)?;
        file.write_all(signature.as_bytes())?;
        file.write_all(b"\n")?;
        file.write_all(index)?;
        file.sync_all()?;
        fs::rename(&part, self.file())
    }
}

#[cfg(test)]
pub mod tests {
    use super::*;
    use serde_json::{json, Value};

    const HASH: &str = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
    const FIXTURE: &str = include_str!("fixtures/release-index/index.json.txt");

    fn release(version: &str, status: &str) -> Value {
        let manifest = format!("{RELEASES}/v{version}/latest.json");
        json!({
            "version": version, "date": "2026-12-24", "status": status, "notes": [],
            "platforms": { "darwin-aarch64": { "manifest": manifest, "sha256": HASH } },
        })
    }

    fn index(serial: u64, releases: Vec<Value>) -> Value {
        json!({ "kind": "novikku-release-index", "format": 1, "serial": serial, "releases": releases })
    }

    fn parse(value: &Value) -> Result<Index> {
        Index::parse(&value.to_string())
    }

    #[test]
    fn reads_what_the_script_writes() {
        let index = Index::parse(FIXTURE).unwrap();
        assert_eq!(index.serial, 1_766_563_200);
        assert_eq!(index.releases.len(), 3);
        assert_eq!(index.releases[1].status, Status::Withdrawn);
    }

    #[test]
    fn refuses_what_the_page_refuses() {
        let good = index(
            1,
            vec![release("0.1.0", "normal"), release("0.1.1", "urgent")],
        );
        assert!(parse(&good).is_ok());
        let with = |path: &str, value: Value| {
            let mut changed = good.clone();
            *changed.pointer_mut(path).unwrap() = value;
            assert!(parse(&changed).is_err(), "{path}");
        };
        with("/kind", json!("novikku-release-index-test"));
        with("/format", json!(2));
        with("/serial", json!(1.5));
        with("/serial", json!(-1));
        with("/serial", json!("1"));
        with("/serial", json!(MAX_SERIAL + 1));
        with("/releases/1/status", json!("recalled"));
        with("/releases/1/version", json!("0.1.0"));
        with("/releases/1/platforms", json!({}));
        with(
            "/releases/1/platforms/darwin-aarch64/sha256",
            json!(HASH.to_uppercase()),
        );
        with("/releases/1/platforms/darwin-aarch64/sha256", json!(""));
        let other =
            json!("https://github.com/novikku/novikku/releases/download/v0.1.0/latest.json");
        with("/releases/1/platforms/darwin-aarch64/manifest", other);
        for version in [
            "v0.1.2",
            "0.1.2-rc.1",
            "0.1.2+7",
            "0.1.1000",
            "10000.0.0",
            "0.01.2",
            "",
        ] {
            let entry = release(version, "normal");
            assert!(parse(&index(1, vec![entry])).is_err(), "{version}");
        }
    }

    #[test]
    fn refuses_a_field_or_platform_that_is_there_twice() {
        let text = index(5, vec![release("0.1.0", "normal")]).to_string();
        assert!(Index::parse(&text).is_ok());
        for (once, twice) in [
            (r#""serial":5"#, r#""serial":9,"serial":5"#),
            (
                r#""status":"normal""#,
                r#""status":"withdrawn","status":"normal""#,
            ),
            (
                r#""platforms":{"#,
                r#""platforms":{"darwin-aarch64":{"manifest":"","sha256":""},"#,
            ),
        ] {
            assert!(text.contains(once), "{once}");
            assert!(
                Index::parse(&text.replacen(once, twice, 1)).is_err(),
                "{twice}"
            );
        }
    }

    #[test]
    fn installs_only_what_the_index_allows() {
        let index = parse(&index(
            1,
            vec![
                release("0.1.0", "normal"),
                release("0.1.1", "withdrawn"),
                release("0.1.2", "urgent"),
            ],
        ))
        .unwrap();
        let build = |version: &str, installed: &str, platform: &str| {
            index.build_to_install(version, &Version::parse(installed).unwrap(), platform)
        };
        let mac = "darwin-aarch64";
        assert!(build("0.1.2", "0.1.0", mac)
            .unwrap()
            .manifest
            .contains("/v0.1.2/"));
        assert_eq!(
            build("0.1.3", "0.1.0", mac),
            Err("the release is not in the release index")
        );
        assert_eq!(
            build("0.1.1", "0.1.0", mac),
            Err("the release was withdrawn")
        );
        let not_newer = Err("the release is not newer than this app");
        assert_eq!(build("0.1.0", "0.1.0", mac), not_newer);
        assert_eq!(build("0.1.0", "0.1.2", mac), not_newer);
        assert_eq!(build("0.1.2", "0.1.2+build", mac), not_newer);
        assert_eq!(build("0.1.2", "0.1.2-2026122406", mac), not_newer);
        assert!(build("0.1.2", "0.1.2-rc.1", mac).is_ok());
        assert_eq!(
            build("0.1.2", "0.1.0", "windows-x86_64-nsis"),
            Err("the release has no build for this platform")
        );
    }

    /// A folder of its own that is removed afterwards.
    pub struct Folder(pub PathBuf);
    impl Folder {
        pub fn new() -> Self {
            Self(std::env::temp_dir().join(format!("nvk-updater-{}", uuid::Uuid::new_v4())))
        }
    }
    impl Drop for Folder {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
            let _ = fs::remove_file(&self.0);
        }
    }

    const SIGNATURE: &str = include_str!("fixtures/release-index/index.json.sig");
    const KEY: &str = include_str!("fixtures/release-index/throwaway-test-key.pub");
    const OTHER_SIGNATURE: &str = include_str!("fixtures/release-index/index.json.other-key.sig");
    /// Signed by the same key: the fixture with a higher serial.
    const NEWER: &str = include_str!("fixtures/release-index/newer.json.txt");
    const NEWER_SIGNATURE: &str = include_str!("fixtures/release-index/newer.json.sig");
    const SERIAL: u64 = 1_766_563_200;
    const NEWER_SERIAL: u64 = SERIAL + 100;

    fn store(folder: &Folder, floor: u64) -> IndexStore<'static> {
        IndexStore::of_test(folder.0.clone(), KEY, floor)
    }

    fn accept(store: &IndexStore, index: &str, signature: &str) -> Result<u64> {
        store
            .accept(index.as_bytes().to_vec(), signature, 0)
            .map(|index| index.serial)
    }

    const OLDER: Result<u64> = Err("the release index is older than one already seen");

    #[test]
    fn remembers_the_last_index() {
        let folder = Folder::new();
        assert_eq!(accept(&store(&folder, 0), FIXTURE, SIGNATURE), Ok(SERIAL));
        assert_eq!(accept(&store(&folder, 0), FIXTURE, SIGNATURE), Ok(SERIAL));
        let newer = accept(&store(&folder, 0), NEWER, NEWER_SIGNATURE);
        assert_eq!(newer, Ok(NEWER_SERIAL));
        // A new store: also after a restart.
        assert_eq!(store(&folder, 0).last(), NEWER_SERIAL);
        assert_eq!(accept(&store(&folder, 0), FIXTURE, SIGNATURE), OLDER);
        assert_eq!(
            accept(&store(&folder, 0), NEWER, NEWER_SIGNATURE),
            Ok(NEWER_SERIAL)
        );
    }

    #[test]
    fn starts_from_the_serial_of_the_build() {
        let folder = Folder::new();
        assert_eq!(
            accept(&store(&folder, SERIAL + 1), FIXTURE, SIGNATURE),
            OLDER
        );
        assert!(!store(&folder, 0).file().exists());
        assert_eq!(
            accept(&store(&folder, SERIAL), FIXTURE, SIGNATURE),
            Ok(SERIAL)
        );
        // A newer app over an older file.
        assert_eq!(store(&folder, SERIAL + 50).last(), SERIAL + 50);
        assert_eq!(
            accept(&store(&folder, SERIAL + 50), FIXTURE, SIGNATURE),
            OLDER
        );
        let newer = accept(&store(&folder, SERIAL + 50), NEWER, NEWER_SIGNATURE);
        assert_eq!(newer, Ok(NEWER_SERIAL));
    }

    // The page is kept out of the folder, but could move the one above it.
    #[test]
    fn takes_a_forged_or_broken_file_for_none() {
        let folder = Folder::new();
        let store = store(&folder, 7);
        assert_eq!(accept(&store, NEWER, NEWER_SIGNATURE), Ok(NEWER_SERIAL));
        let good = fs::read(store.file()).unwrap();
        let huge = NEWER.replace(&NEWER_SERIAL.to_string(), &MAX_SERIAL.to_string());
        assert_ne!(huge, NEWER);
        let forged = [
            MAX_SERIAL.to_string(),
            huge.clone(),
            format!("{NEWER_SIGNATURE}\n{huge}"),
            format!("{OTHER_SIGNATURE}\n{FIXTURE}"),
            format!("{SIGNATURE}\n{NEWER}"),
            String::new(),
            "\n".into(),
            format!("{NEWER_SIGNATURE}\n"),
            String::from_utf8(good[..good.len() - 1].to_vec()).unwrap(),
        ];
        for text in &forged {
            fs::write(store.file(), text).unwrap();
            assert_eq!(store.last(), 7, "{text}");
            // And the check goes on, and mends the file.
            assert_eq!(accept(&store, FIXTURE, SIGNATURE), Ok(SERIAL));
            assert_eq!(store.last(), SERIAL);
        }
        fs::write(store.file(), [0xff, b'\n', 0xff]).unwrap();
        assert_eq!(store.last(), 7);
        // Back to an older file of ours: no more than its own serial.
        fs::write(store.file(), format!("{SIGNATURE}\n{FIXTURE}")).unwrap();
        assert_eq!(store.last(), SERIAL);
    }

    #[test]
    fn checks_go_on_where_nothing_can_be_stored() {
        let folder = Folder::new();
        // A file in the folder's place.
        fs::write(&folder.0, "").unwrap();
        assert_eq!(accept(&store(&folder, 7), FIXTURE, SIGNATURE), Ok(SERIAL));
        assert_eq!(store(&folder, 7).last(), 7);
        fs::remove_file(&folder.0).unwrap();
        fs::create_dir_all(store(&folder, 7).file()).unwrap();
        assert_eq!(accept(&store(&folder, 7), FIXTURE, SIGNATURE), Ok(SERIAL));
    }

    #[test]
    fn stores_only_what_was_verified() {
        let folder = Folder::new();
        let store = store(&folder, 0);
        let changed = FIXTURE.replacen("1766563200", "1966563200", 1);
        assert_ne!(changed, FIXTURE);
        for (index, signature) in [(changed.as_str(), SIGNATURE), (FIXTURE, "")] {
            assert!(accept(&store, index, signature).is_err());
        }
        // The key of the build, which did not sign this.
        let built = IndexStore::new(folder.0.clone());
        assert!(accept(&built, FIXTURE, SIGNATURE).is_err());
        assert!(!folder.0.exists());
    }

    #[test]
    fn has_the_key_and_the_floor_of_the_build() {
        let folder = Folder::new();
        let built = IndexStore::new(folder.0.clone());
        // 1 in a development build, so that a 0 written here would show.
        assert_eq!(FLOOR, "1");
        assert_eq!((built.key, built.last()), (UPDATER_KEY, 1));
    }
}
