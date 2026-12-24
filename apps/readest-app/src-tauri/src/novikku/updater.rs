//! What the page may ask of the updater. It hands over an index and its signature,
//! and later names a version. It can name no key, address, file or serial.

use std::{path::PathBuf, sync::Mutex};

use tauri::{AppHandle, Manager, Runtime};
use tauri_plugin_fs::FsExt;

use super::{
    accepted_index::{Index, SerialStore},
    platform,
    release_index::{verify, UPDATER_KEY},
};

/// The serial published when this app was built. Set by `build_config.rs`.
const FLOOR: &str = env!("NVK_INDEX_FLOOR");

/// The last index accepted since the app started: what `install_release` reads.
static ACCEPTED: Mutex<Option<Index>> = Mutex::new(None);

#[cfg(nvk_installer)]
pub fn accepted() -> Option<Index> {
    ACCEPTED.lock().ok()?.clone()
}

/// Where the updater keeps its serial. On Android it is below the folder that the
/// system leaves out of its backups.
fn config_folder<R: Runtime>(app: &impl Manager<R>) -> tauri::Result<PathBuf> {
    let config = app.path().app_config_dir()?;
    #[cfg(target_os = "android")]
    let config = config.join("no_backup");
    Ok(config.join("novikku-updater"))
}

/// Where a verified update waits for Android's installer, which reads it later.
pub fn download_folder<R: Runtime>(app: &impl Manager<R>) -> tauri::Result<PathBuf> {
    Ok(app.path().app_cache_dir()?.join("novikku-updater"))
}

pub fn setup<R: Runtime>(app: &tauri::App<R>) -> tauri::Result<()> {
    app.add_capability(include_str!("updater-capability.json"))?;
    // The page may write in both parent folders. A forbidden folder wins over that,
    // for the file plugin and for the app's own commands (transfer_file.rs).
    let scope = app.fs_scope();
    for folder in [config_folder(app)?, download_folder(app)?] {
        // It has to be there for the scope to see through links above it.
        std::fs::create_dir_all(&folder)?;
        scope.forbid_directory(&folder, true)?;
    }
    Ok(())
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Accepted {
    /// The key of this installation in the index, if we release anything for it.
    platform: Option<String>,
    /// Whether `install_release` can install here. If not, the page only tells.
    can_install: bool,
}

/// Verifies an index again, and accepts it if it is not older than the last one. The
/// page calls this once it has read the whole index, and uses none before.
#[tauri::command]
pub async fn accept_release_index<R: Runtime>(
    app: AppHandle<R>,
    index: Vec<u8>,
    signature: String,
) -> Result<Accepted, String> {
    let folder = config_folder(&app).map_err(|error| error.to_string())?;
    let store = SerialStore::new(folder, floor()?);
    let mut accepted = ACCEPTED.lock().map_err(|error| error.to_string())?;
    *accepted = Some(accept(&store, index, &signature, UPDATER_KEY)?);
    Ok(Accepted {
        platform: platform::key(),
        can_install: can_install(),
    })
}

fn floor() -> Result<u64, &'static str> {
    FLOOR.parse().map_err(|_| "the build has a broken serial")
}

fn accept(
    store: &SerialStore,
    index: Vec<u8>,
    signature: &str,
    key: &str,
) -> Result<Index, &'static str> {
    let index = Index::parse(&verify(index, signature, key)?)?;
    store.accept(&index)?;
    Ok(index)
}

/// Whether the app may replace itself: not where a package manager does it, nor
/// where the user switched it off (`updater_disabled` in lib.rs).
pub fn can_install() -> bool {
    #[cfg(all(nvk_installer, desktop))]
    return !crate::updater_disabled();
    #[cfg(all(nvk_installer, not(desktop)))]
    return true;
    #[cfg(not(nvk_installer))]
    return false;
}

#[cfg(test)]
mod tests {
    use super::super::accepted_index::tests::Folder;
    use super::*;

    const INDEX: &[u8] = include_bytes!("fixtures/release-index/index.json.txt");
    const SIGNATURE: &str = include_str!("fixtures/release-index/index.json.sig");
    const KEY: &str = include_str!("fixtures/release-index/throwaway-test-key.pub");
    const SERIAL: u64 = 1_766_563_200;

    #[test]
    fn stores_a_serial_only_from_verified_bytes() {
        let folder = Folder::new();
        let store = SerialStore::new(folder.0.clone(), 0);
        let stored = || std::fs::read_to_string(folder.0.join("release-index-serial")).ok();

        let mut changed = INDEX.to_vec();
        let at = String::from_utf8_lossy(INDEX).find("1766563200").unwrap();
        changed[at] = b'9';
        assert!(accept(&store, changed, SIGNATURE, KEY).is_err());
        assert!(accept(&store, INDEX.to_vec(), "", KEY).is_err());
        assert!(accept(&store, INDEX.to_vec(), SIGNATURE, UPDATER_KEY).is_err());
        assert_eq!(stored(), None);

        let index = accept(&store, INDEX.to_vec(), SIGNATURE, KEY).unwrap();
        assert_eq!(index.serial, SERIAL);
        assert_eq!(stored(), Some(SERIAL.to_string()));
    }

    #[test]
    fn refuses_an_older_index_with_its_good_signature() {
        let folder = Folder::new();
        let store = SerialStore::new(folder.0.clone(), SERIAL + 1);
        let refused = accept(&store, INDEX.to_vec(), SIGNATURE, KEY).unwrap_err();
        assert_eq!(refused, "the release index is older than one already seen");
    }

    #[test]
    fn has_a_serial_to_start_from() {
        assert!(floor().is_ok());
    }

    #[test]
    fn is_granted_to_two_windows_only() {
        let capability: serde_json::Value =
            serde_json::from_str(include_str!("updater-capability.json")).unwrap();
        assert_eq!(
            capability["windows"],
            serde_json::json!(["main", "updater"])
        );
    }
}
