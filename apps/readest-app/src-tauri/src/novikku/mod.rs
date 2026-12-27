//! Novikku's own native code. `build_config.rs` is not listed here: it belongs
//! to the build script, which also sets the two flags below from the channel.
//! `portable_flag.rs` belongs there too, and is here for its tests.
//!
//! `nvk_updater`: the app reads the release index (channels `on` and `notice`).
//! `nvk_installer`: it installs updates itself (`on`, and never on iOS).

#[cfg(nvk_updater)]
mod accepted_index;
pub mod backup_entries;
#[cfg(nvk_installer)]
pub mod install;
#[cfg(any(desktop, target_os = "ios"))]
pub mod log_link;
pub mod page_paths;
pub mod path_check;
#[cfg(nvk_updater)]
mod platform;
#[cfg(test)]
#[allow(dead_code)]
mod portable_flag;
pub mod program_folder;
pub mod public_address;
#[cfg(nvk_updater)]
pub mod release_index;
#[cfg(nvk_updater)]
pub mod updater;
#[cfg(desktop)]
pub mod web_address;

/// Called once, before a window exists. The app starts without its updater rather than
/// not at all.
#[allow(unused_variables)]
pub fn setup<R: tauri::Runtime>(app: &tauri::App<R>) {
    #[cfg(nvk_updater)]
    if let Err(error) = updater::setup(app) {
        log::error!("The updater is off for this run: {error}");
    }
}
