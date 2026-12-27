//! A command that takes a path from the page reads and writes only where the file plugin
//! would let the page do it. `transfer_file::ensure_path_allowed` is that check. This has
//! what it needs beside the scope.

use std::path::Path;

use tauri::fs::{Pattern, Scope};

/// Whether the scope forbids `path`, which is resolved. The scope's own answer leaves out
/// names that start with a dot on macOS and Linux. That is right for what is allowed: here
/// it would open such a name in a folder that is closed.
pub fn is_forbidden(scope: &Scope, path: &Path) -> bool {
    scope.is_forbidden(path) || closed_folders(scope).any(|folder| folder.matches_path(path))
}

fn closed_folders(scope: &Scope) -> impl Iterator<Item = Pattern> {
    let patterns = scope.forbidden_patterns().into_iter();
    patterns.filter(|pattern| pattern.as_str().ends_with("**"))
}

#[cfg(all(test, desktop))]
mod tests {
    use crate::transfer_file::ensure_path_allowed;
    use std::{fs, path::PathBuf};
    use tauri::{
        async_runtime::block_on,
        test::{mock_builder, mock_context, noop_assets, MockRuntime},
        App,
    };
    use tauri_plugin_fs::FsExt;

    /// An app with its storage in `storage`, the folder `picked` picked, and
    /// `picked/Readest/Prog.app` closed. Below a name with a dot, so the rule for the temp
    /// folder doesn't cover it.
    struct Computer(PathBuf);
    impl Computer {
        fn new() -> (Self, App<MockRuntime>) {
            let root = std::env::temp_dir().join(format!(".nvk-paths-{}", uuid::Uuid::new_v4()));
            for name in ["storage", "picked/Readest/Prog.app", "elsewhere"] {
                fs::create_dir_all(root.join(name)).unwrap();
            }
            let computer = Self(root.canonicalize().unwrap());
            let mut context = mock_context(noop_assets());
            context.config_mut().identifier = computer.path("storage");
            let app = mock_builder()
                .plugin(tauri_plugin_fs::init())
                .build(context)
                .unwrap();
            let scope = app.fs_scope();
            scope
                .allow_directory(computer.path("picked"), true)
                .unwrap();
            let closed = computer.path("picked/Readest/Prog.app");
            scope.forbid_directory(closed, true).unwrap();
            (computer, app)
        }

        fn path(&self, name: &str) -> String {
            self.0.join(name).to_string_lossy().into_owned()
        }
    }
    impl Drop for Computer {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn a_name_with_a_dot_is_as_closed_as_any_other() {
        let (computer, app) = Computer::new();
        let allowed = |name: &str| ensure_path_allowed(app.handle(), &computer.path(name)).is_ok();
        for name in ["new", ".new", ".new/file", "folder/.new"] {
            assert!(
                !allowed(&format!("picked/Readest/Prog.app/{name}")),
                "{name}"
            );
        }
        // Elsewhere the app's commands may use such names, as before.
        assert!(allowed("picked/Readest/Books/.new"));
        assert!(allowed("storage/.new"));
    }

    #[cfg(unix)]
    #[test]
    fn a_new_file_through_a_link_is_judged_by_where_it_will_be() {
        let (computer, app) = Computer::new();
        let link = computer.0.join("picked/Readest/link");
        let write = |name: &str| {
            let path = computer.path(name);
            let contents = "new".to_string();
            block_on(crate::atomic_write::write_file_atomic(
                app.handle().clone(),
                path,
                contents,
            ))
        };
        for (to, open) in [
            ("picked/Readest/Prog.app", false),
            ("elsewhere", false),
            ("picked", true),
        ] {
            std::os::unix::fs::symlink(computer.0.join(to), &link).unwrap();
            for name in ["new", ".new"] {
                let written = write(&format!("picked/Readest/link/{name}"));
                assert_eq!(written.is_ok(), open && name == "new", "{to}/{name}");
                assert_eq!(computer.0.join(to).join(name).exists(), written.is_ok());
            }
            fs::remove_file(&link).unwrap();
        }
    }
}
