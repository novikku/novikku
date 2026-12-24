//! The release index on the native side: read from the bytes whose signature was
//! verified, and remembered as the newest one accepted.
//!
//! The rules are those of `src/novikku/updater/releaseIndex.ts`. They are here a
//! second time because the page must not be able to say what an index holds: the
//! serial is stored, and a release installed, from what is read here.

use std::{
    collections::BTreeMap,
    fmt, fs,
    io::{ErrorKind, Write},
    path::PathBuf,
};

use semver::Version;
use serde::{
    de::{Error as _, MapAccess, Visitor},
    Deserialize, Deserializer,
};

type Result<T> = std::result::Result<T, &'static str>;

/// `releaseIndex.ts` has the same address.
const RELEASES: &str = "https://github.com/novikku/novikku/releases/download";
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

/// The highest serial accepted so far, in a file of its own. `updater::setup` keeps
/// the page out of its folder, and the app's own backup and sync don't know it.
pub struct SerialStore {
    folder: PathBuf,
    /// The serial published when this app was built: what a new installation starts
    /// from.
    floor: u64,
}

impl SerialStore {
    pub fn new(folder: PathBuf, floor: u64) -> Self {
        Self { folder, floor }
    }

    fn file(&self) -> PathBuf {
        self.folder.join("release-index-serial")
    }

    /// A file that is there but can't be read is an error. Counted as "none yet", it
    /// would let every old index in again.
    fn last(&self) -> Result<u64> {
        const BROKEN: &str = "the serial of the last release index can't be read";
        let text = match fs::read(self.file()) {
            Ok(bytes) => String::from_utf8(bytes).map_err(|_| BROKEN)?,
            Err(error) if error.kind() == ErrorKind::NotFound => return Ok(self.floor),
            Err(_) => return Err(BROKEN),
        };
        let digits = !text.is_empty() && text.bytes().all(|b| b.is_ascii_digit());
        let stored = text.parse::<u64>().ok().filter(|_| digits).ok_or(BROKEN)?;
        Ok(stored.max(self.floor))
    }

    /// Accepts the serial of a verified index and remembers it, or refuses one that
    /// is lower than the last. The same serial is the same index fetched again.
    pub fn accept(&self, index: &Index) -> Result<()> {
        const NOT_KEPT: &str = "the serial of the release index can't be stored";
        let last = self.last()?;
        if index.serial < last {
            return Err("the release index is older than one already seen");
        }
        if index.serial == last && self.file().exists() {
            return Ok(());
        }
        // Whole or not at all: a file cut off by a crash would be unreadable.
        let part = self.folder.join("release-index-serial.part");
        let write = || -> std::io::Result<()> {
            fs::create_dir_all(&self.folder)?;
            let mut file = fs::File::create(&part)?;
            file.write_all(index.serial.to_string().as_bytes())?;
            file.sync_all()?;
            fs::rename(&part, self.file())
        };
        write().map_err(|_| NOT_KEPT)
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

    fn with_serial(serial: u64) -> Index {
        parse(&index(serial, vec![])).unwrap()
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
        }
    }

    const OLDER: Result<()> = Err("the release index is older than one already seen");
    const BROKEN: Result<()> = Err("the serial of the last release index can't be read");

    #[test]
    fn remembers_the_highest_serial() {
        let folder = Folder::new();
        let store = SerialStore::new(folder.0.clone(), 0);
        assert_eq!(store.accept(&with_serial(100)), Ok(()));
        assert_eq!(store.accept(&with_serial(100)), Ok(()));
        assert_eq!(store.accept(&with_serial(200)), Ok(()));
        // Also after a restart.
        let store = SerialStore::new(folder.0.clone(), 0);
        assert_eq!(store.accept(&with_serial(199)), OLDER);
        assert_eq!(store.accept(&with_serial(200)), Ok(()));
    }

    #[test]
    fn starts_from_the_serial_of_the_build() {
        let folder = Folder::new();
        let store = SerialStore::new(folder.0.clone(), 150);
        assert_eq!(store.accept(&with_serial(149)), OLDER);
        assert!(!store.file().exists());
        assert_eq!(store.accept(&with_serial(150)), Ok(()));
        // A newer app over an old file.
        let store = SerialStore::new(folder.0.clone(), 300);
        assert_eq!(store.accept(&with_serial(299)), OLDER);
        assert_eq!(store.accept(&with_serial(300)), Ok(()));
    }

    #[test]
    fn does_not_take_a_broken_file_for_none() {
        let folder = Folder::new();
        let store = SerialStore::new(folder.0.clone(), 0);
        store.accept(&with_serial(200)).unwrap();
        let large = "9".repeat(30);
        for text in [
            "",
            " ",
            "200\n",
            "+200",
            "-1",
            "2e2",
            "zero",
            large.as_str(),
        ] {
            fs::write(store.file(), text).unwrap();
            assert_eq!(store.accept(&with_serial(300)), BROKEN, "{text:?}");
            assert_eq!(fs::read_to_string(store.file()).unwrap(), text);
        }
        fs::write(store.file(), [0xff]).unwrap();
        assert_eq!(store.accept(&with_serial(300)), BROKEN);
        fs::remove_file(store.file()).unwrap();
        fs::create_dir(store.file()).unwrap();
        assert_eq!(store.accept(&with_serial(300)), BROKEN);
    }
}
