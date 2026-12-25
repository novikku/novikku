//! What a backup reads and a restore writes is checked file by file: a folder that is
//! allowed can hold a path that is forbidden.

use std::path::Path;

use tauri::{AppHandle, Runtime};

use crate::transfer_file::ensure_path_allowed;

/// Refuses all of `names`, which are paths below `folder`, if one of them is refused.
pub fn ensure_allowed<'a, R: Runtime>(
    app: &AppHandle<R>,
    folder: &str,
    names: impl Iterator<Item = &'a String>,
) -> Result<(), String> {
    for name in names {
        ensure_path_allowed(app, &Path::new(folder).join(name).to_string_lossy())
            .map_err(|error| format!("{name}: {error}"))?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use crate::backup_zip::{extract_backup_zip, write_backup_zip, BackupEntry};
    use std::fs;
    use std::path::PathBuf;
    use tauri::{
        async_runtime::block_on,
        ipc::Channel,
        test::{mock_builder, mock_context, noop_assets, MockRuntime},
        App,
    };
    use tauri_plugin_fs::FsExt;

    const BOOK: &str = "Readest/Books/hash/b.epub";
    /// Forbidden by the plugin that writes it.
    const SAVED_SCOPE: &str = ".persisted-scope";

    struct Folder(PathBuf);
    impl Drop for Folder {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    /// An app whose storage is `storage` in the folder, with the folder `picked` picked
    /// and `picked/Prog.app` closed.
    fn app() -> (App<MockRuntime>, Folder) {
        let name = format!("nvk-backup-{}", uuid::Uuid::new_v4());
        let folder = Folder(std::env::temp_dir().join(name));
        for name in ["storage", "picked/Prog.app"] {
            fs::create_dir_all(folder.0.join(name)).unwrap();
        }
        let mut context = mock_context(noop_assets());
        let storage = folder.0.join("storage");
        context.config_mut().identifier = storage.to_string_lossy().into_owned();
        let app = mock_builder()
            .plugin(tauri_plugin_fs::init())
            .plugin(tauri_plugin_persisted_scope::init())
            .build(context)
            .unwrap();
        let scope = app.fs_scope();
        let picked = folder.0.join("picked");
        scope.allow_directory(&picked, true).unwrap();
        scope
            .forbid_directory(picked.join("Prog.app"), true)
            .unwrap();
        (app, folder)
    }

    fn text(path: PathBuf) -> String {
        path.to_string_lossy().into_owned()
    }

    fn write(
        app: &App<MockRuntime>,
        zip: PathBuf,
        from: PathBuf,
        names: &[&str],
    ) -> Result<(), String> {
        let entry = |name: &&str| BackupEntry {
            name: name.to_string(),
            content: None,
        };
        let entries = names.iter().map(entry).collect();
        let progress = Channel::new(|_| Ok(()));
        block_on(write_backup_zip(
            app.handle().clone(),
            text(zip),
            text(from),
            entries,
            progress,
        ))
    }

    #[test]
    fn a_restore_writes_nothing_if_one_path_is_forbidden() {
        for (into, closed) in [("storage", SAVED_SCOPE), ("picked", "Prog.app/program")] {
            let (app, folder) = app();
            let path = |name: &str| folder.0.join(name);
            // An archive with both files, made elsewhere.
            for name in [BOOK, closed] {
                let file = path("storage/from").join(name);
                fs::create_dir_all(file.parent().unwrap()).unwrap();
                fs::write(file, "new").unwrap();
            }
            let zip = path("storage/a.zip");
            write(&app, zip.clone(), path("storage/from"), &[BOOK, closed]).unwrap();
            fs::write(path(into).join(closed), "old").unwrap();

            let extract = |names: &[&str]| {
                let names = names.iter().map(|name| name.to_string()).collect();
                let progress = Channel::new(|_| Ok(()));
                let (app, zip) = (app.handle().clone(), text(zip.clone()));
                block_on(extract_backup_zip(
                    app,
                    zip,
                    text(path(into)),
                    names,
                    progress,
                ))
            };
            let book = path(into).join(BOOK);
            let refused = extract(&[BOOK, closed]);
            assert!(refused.is_err(), "{closed}");
            assert!(refused.unwrap_err().contains(closed));
            assert_eq!(fs::read(path(into).join(closed)).unwrap(), b"old");
            assert!(!book.exists());

            extract(&[BOOK]).unwrap();
            assert_eq!(fs::read(book).unwrap(), b"new");
        }
    }

    #[test]
    fn a_backup_reads_nothing_if_one_path_is_forbidden() {
        for (from, closed) in [("storage", SAVED_SCOPE), ("picked", "Prog.app/program")] {
            let (app, folder) = app();
            let from = folder.0.join(from);
            for name in [BOOK, closed] {
                fs::create_dir_all(from.join(name).parent().unwrap()).unwrap();
                fs::write(from.join(name), "old").unwrap();
            }
            let zip = folder.0.join("picked/a.zip");
            let refused = write(&app, zip.clone(), from.clone(), &[BOOK, closed]);
            assert!(refused.is_err(), "{closed}");
            assert!(!zip.exists());
            write(&app, zip.clone(), from, &[BOOK]).unwrap();
            assert!(zip.exists());
        }
    }
}
