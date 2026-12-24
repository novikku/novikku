//! Novikku's own native code. `build_config.rs` is not listed here: it belongs
//! to the build script, which also sets the two flags below from the channel.
//!
//! `nvk_updater`: the app reads the release index (channels `on` and `notice`).
//! `nvk_installer`: it installs updates itself (`on`, and never on iOS).

#[cfg(nvk_updater)]
mod accepted_index;
#[cfg(nvk_installer)]
pub mod install;
#[cfg(nvk_updater)]
mod platform;
#[cfg(nvk_updater)]
pub mod release_index;
#[cfg(nvk_updater)]
pub mod updater;

/// Called once, before a window exists.
#[allow(unused_variables)]
pub fn setup<R: tauri::Runtime>(app: &tauri::App<R>) -> tauri::Result<()> {
    #[cfg(nvk_updater)]
    updater::setup(app)?;
    Ok(())
}
