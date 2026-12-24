//! What the page may ask of the updater. It hands over an index and its signature,
//! and later names a version. It can name no key, address, file or serial.

use std::{path::PathBuf, sync::Mutex};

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
    let config = app.path().app_config_dir()?;
    #[cfg(target_os = "android")]
    let config = config.join("no_backup");
    Ok(config.join("novikku-updater"))
}

/// Where a verified update waits for Android's installer, which reads it later. The
/// native bridge writes to no folder of this name (UpdaterFolder.kt).
#[cfg(target_os = "android")]
pub fn download_folder<R: Runtime>(app: &impl Manager<R>) -> tauri::Result<PathBuf> {
    let folder = app.path().app_cache_dir()?.join("novikku-updater");
    std::fs::create_dir_all(&folder)?;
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
    let folders = [
        config_folder(app)?,
        #[cfg(target_os = "android")]
        download_folder(app)?,
    ];
    for folder in folders {
        // It has to be there for the scope to see through links above it.
        std::fs::create_dir_all(&folder)?;
        app.fs_scope().forbid_directory(&folder, true)?;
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
    let index = IndexStore::new(folder).accept(index, &signature)?;
    *ACCEPTED.lock().map_err(|error| error.to_string())? = Some(index);
    Ok(Accepted {
        platform: platform::key(),
        can_install: can_install(),
    })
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

    #[test]
    fn does_without_the_updater_where_its_folder_cannot_be() {
        let (app, folder) = app();
        std::fs::write(&folder.0, "a file where the folder should be").unwrap();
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
