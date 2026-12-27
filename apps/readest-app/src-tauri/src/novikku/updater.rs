//! What the page may ask of the updater. It hands over an index and its signature,
//! and later names a version. It can name no key, address, file or serial.

use std::{
    path::{Path, PathBuf},
    sync::Mutex,
};

use tauri::{AppHandle, Manager, Runtime};
use tauri_plugin_fs::FsExt;

use super::{
    accepted_index::{Index, IndexStore},
    platform,
};

/// The last index accepted since the app started: what `install_release` reads.
static ACCEPTED: Mutex<Option<Index>> = Mutex::new(None);

#[cfg(nvk_installer)]
pub fn accepted() -> Option<Index> {
    ACCEPTED.lock().ok()?.clone()
}

/// Where the updater keeps its serial. On Android it is below the folder that the
/// system leaves out of its backups.
fn config_folder<R: Runtime>(app: &impl Manager<R>) -> tauri::Result<PathBuf> {
    Ok(Kept::below(app.path().app_config_dir()?, ANDROID).folder)
}

const ANDROID: bool = cfg!(target_os = "android");

/// The updater's folder, and what the page is kept out of for it.
struct Kept {
    folder: PathBuf,
    closed: PathBuf,
}

impl Kept {
    fn below(config: PathBuf, android: bool) -> Self {
        let parent = match android {
            true => config.join("no_backup"),
            false => config,
        };
        let folder = parent.join("novikku-updater");
        Self {
            // Nothing of the page's is in `no_backup`. Left open, the page could remove
            // it and put a file in its place.
            closed: match android {
                true => parent,
                false => folder.clone(),
            },
            folder,
        }
    }
}

/// Where a verified update waits for Android's installer, which reads it later. The
/// native bridge writes to no folder of this name (UpdaterFolder.kt).
#[cfg(target_os = "android")]
pub fn download_folder<R: Runtime>(app: &impl Manager<R>) -> tauri::Result<PathBuf> {
    let folder = app.path().app_cache_dir()?.join("novikku-updater");
    make_folder(&folder)?;
    Ok(folder)
}

/// Grants the page our commands. Without this, a check fails and no more: the folder
/// first has to be out of the page's reach.
pub fn setup<R: Runtime>(app: &tauri::App<R>) -> tauri::Result<()> {
    keep_page_out(app)?;
    app.add_capability(include_str!("updater-capability.json"))
}

/// The page may write in the folders above these. A forbidden folder wins over that,
/// for the file plugin and for the app's own commands (transfer_file.rs).
fn keep_page_out<R: Runtime>(app: &tauri::App<R>) -> tauri::Result<()> {
    let kept = Kept::below(app.path().app_config_dir()?, ANDROID);
    close(app, &kept)?;
    #[cfg(target_os = "android")]
    {
        let folder = download_folder(app)?;
        let closed = folder.clone();
        close(app, &Kept { folder, closed })?;
    }
    Ok(())
}

fn close<R: Runtime>(app: &tauri::App<R>, kept: &Kept) -> tauri::Result<()> {
    // It has to be there for the scope to see through links above it.
    make_folder(&kept.folder)?;
    app.fs_scope().forbid_directory(&kept.closed, true)
}

/// Makes the updater's folder. A file in its place, or in that of the folder above it,
/// goes: it would switch the updater off for good. A link to a folder stays.
fn make_folder(folder: &Path) -> std::io::Result<()> {
    for path in folder.parent().into_iter().chain([folder]) {
        if std::fs::metadata(path).is_ok_and(|entry| !entry.is_dir()) {
            std::fs::remove_file(path)?;
        }
    }
    std::fs::create_dir_all(folder)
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
    accept_into(&ACCEPTED, &IndexStore::new(folder), index, &signature)?;
    Ok(Accepted {
        platform: platform::key(),
        can_install: can_install(),
    })
}

/// Accepts an index if it is not older than the last one: in memory, or on the disk.
/// The lock is held from the comparison until both have it, or else the older of two
/// that arrive together could be the one that stays.
fn accept_into(
    accepted: &Mutex<Option<Index>>,
    store: &IndexStore,
    index: Vec<u8>,
    signature: &str,
) -> Result<(), String> {
    let mut accepted = accepted.lock().map_err(|error| error.to_string())?;
    let seen = accepted.as_ref().map_or(0, |index| index.serial);
    *accepted = Some(store.accept(index, signature, seen)?);
    Ok(())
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
pub mod tests {
    use super::super::accepted_index::tests::Folder;
    use super::*;
    use tauri::test::{mock_builder, mock_context, noop_assets, MockRuntime};

    /// An app with folders of its own, which `Folder` removes.
    pub fn app() -> (tauri::App<MockRuntime>, Folder) {
        let mut context = mock_context(noop_assets());
        let config = context.config_mut();
        config.identifier = format!("app.novikku.test.{}", uuid::Uuid::new_v4());
        config.version = Some("0.1.0".into());
        let updater = serde_json::json!({ "pubkey": "", "endpoints": [] });
        config.plugins.0.insert("updater".into(), updater);
        let app = mock_builder()
            .plugin(tauri_plugin_fs::init())
            .plugin(tauri_plugin_updater::Builder::new().build())
            .build(context)
            .unwrap();
        let folder = Folder(app.path().app_config_dir().unwrap());
        (app, folder)
    }

    #[test]
    fn keeps_the_page_out_of_its_folder() {
        let (app, folder) = app();
        // The mock app knows no permissions, so the grant panics. That comes last.
        let set_up = std::panic::AssertUnwindSafe(|| setup(&app));
        assert!(std::panic::catch_unwind(set_up).is_err());
        let file = folder.0.join("novikku-updater/accepted-index.signed");
        std::fs::write(&file, "").unwrap();
        assert!(app.fs_scope().is_forbidden(&file));
        assert!(app.fs_scope().is_forbidden(file.parent().unwrap()));
        let allowed = |path: PathBuf| {
            crate::transfer_file::ensure_path_allowed(app.handle(), &path.to_string_lossy())
        };
        assert!(allowed(file).is_err());
        assert!(allowed(folder.0.join("settings.json")).is_ok());
    }

    /// On Android the parent is ours too: removed, it could come back as a file.
    #[test]
    fn keeps_the_page_out_of_the_folder_without_backups() {
        let (app, folder) = app();
        close(&app, &Kept::below(folder.0.clone(), true)).unwrap();
        let parent = folder.0.join("no_backup");
        assert!(parent.join("novikku-updater").is_dir());
        for path in [parent.join("novikku-updater/a"), parent.join("a"), parent] {
            assert!(app.fs_scope().is_forbidden(&path), "{path:?}");
        }
    }

    /// One bad entry must not switch the updater off for good.
    #[test]
    fn puts_its_folder_where_a_file_is() {
        for android in [false, true] {
            let (app, folder) = app();
            let kept = Kept::below(folder.0.clone(), android);
            for bad in [&kept.folder, kept.folder.parent().unwrap()] {
                let _ = std::fs::remove_dir_all(bad);
                std::fs::create_dir_all(bad.parent().unwrap()).unwrap();
                std::fs::write(bad, "a file where a folder should be").unwrap();
                close(&app, &kept).unwrap();
                assert!(kept.folder.is_dir(), "{bad:?}");
            }
        }
    }

    // A folder that someone moved elsewhere and linked to stays as it is.
    #[cfg(unix)]
    #[test]
    fn follows_a_link_to_its_folder() {
        let (app, folder) = app();
        let elsewhere = Folder::new();
        std::fs::create_dir_all(&elsewhere.0).unwrap();
        std::os::unix::fs::symlink(&elsewhere.0, &folder.0).unwrap();
        close(&app, &Kept::below(folder.0.clone(), false)).unwrap();
        assert!(folder.0.is_symlink());
        assert!(elsewhere.0.join("novikku-updater").is_dir());
        std::fs::remove_file(&folder.0).unwrap();
    }

    const INDEX: &str = include_str!("fixtures/release-index/index.json.txt");
    const SIGNATURE: &str = include_str!("fixtures/release-index/index.json.sig");
    const NEWER: &str = include_str!("fixtures/release-index/newer.json.txt");
    const NEWER_SIGNATURE: &str = include_str!("fixtures/release-index/newer.json.sig");
    const KEY: &str = include_str!("fixtures/release-index/throwaway-test-key.pub");
    const NEWER_SERIAL: u64 = 1_766_563_300;
    const OLDER: &str = "the release index is older than one already seen";

    #[test]
    fn keeps_the_newer_of_two_indexes_accepted_at_once() {
        for _ in 0..200 {
            let folder = Folder::new();
            let accepted = Mutex::new(None);
            let start = std::sync::Barrier::new(2);
            let accept = |index: &str, signature| {
                let store = IndexStore::of_test(folder.0.clone(), KEY, 0);
                start.wait();
                accept_into(&accepted, &store, index.into(), signature)
            };
            let (older, newer) = std::thread::scope(|scope| {
                let older = scope.spawn(|| accept(INDEX, SIGNATURE));
                let newer = scope.spawn(|| accept(NEWER, NEWER_SIGNATURE));
                (older.join().unwrap(), newer.join().unwrap())
            });
            assert_eq!(newer, Ok(()));
            // In time, or refused.
            assert!(older.is_ok() || older == Err(OLDER.into()), "{older:?}");
            let kept = accepted.lock().unwrap().as_ref().unwrap().serial;
            assert_eq!(kept, NEWER_SERIAL);
            let stored = IndexStore::of_test(folder.0.clone(), KEY, 0).last();
            assert_eq!(stored, NEWER_SERIAL);
        }
    }

    #[test]
    fn refuses_an_older_index_also_where_nothing_can_be_stored() {
        let folder = Folder::new();
        // A file in the folder's place.
        std::fs::write(&folder.0, "").unwrap();
        let store = IndexStore::of_test(folder.0.clone(), KEY, 0);
        let accepted = Mutex::new(None);
        let accept =
            |index: &str, signature| accept_into(&accepted, &store, index.into(), signature);
        assert_eq!(accept(NEWER, NEWER_SIGNATURE), Ok(()));
        assert_eq!(accept(INDEX, SIGNATURE), Err(OLDER.into()));
        assert_eq!(accept(NEWER, NEWER_SIGNATURE), Ok(()));
        let kept = accepted.lock().unwrap().as_ref().unwrap().serial;
        assert_eq!(kept, NEWER_SERIAL);
    }

    #[cfg(unix)]
    #[test]
    fn does_without_the_updater_where_its_folder_cannot_be() {
        let (app, folder) = app();
        // A link to nothing is not ours to remove.
        std::os::unix::fs::symlink("/nowhere/at/all", &folder.0).unwrap();
        assert!(keep_page_out(&app).is_err());
        // Neither an error for the app, nor a grant.
        super::super::setup(&app);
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
