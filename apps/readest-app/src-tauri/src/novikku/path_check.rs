//! A command that takes a path from the page reads and writes only where the file plugin
//! would let the page do it. `transfer_file::ensure_path_allowed` is that check. This has
//! what it needs beside the scope, and the check for commands that only read.

use std::path::Path;

use tauri::{
    fs::{Pattern, Scope},
    AppHandle, Manager, Runtime,
};
use tauri_plugin_fs::FsExt;

use crate::dir_scanner::ScannedFile;
use crate::transfer_file::{ensure_path_allowed, resolve_request};

/// Whether the scope forbids `path`, which is resolved. The scope's own answer leaves out
/// names that start with a dot on macOS and Linux. That is right for what is allowed: here
/// it would open such a name in a folder that is closed.
pub fn is_forbidden(scope: &Scope, path: &Path) -> bool {
    scope.is_forbidden(path) || closed_folders(scope).any(|folder| is_below(&folder, path))
}

fn closed_folders(scope: &Scope) -> impl Iterator<Item = Pattern> {
    let patterns = scope.forbidden_patterns().into_iter();
    patterns.filter(|pattern| pattern.as_str().ends_with("**"))
}

/// In any case where the volume mostly takes `A` for `a`. The default options are that.
fn is_below(folder: &Pattern, path: &Path) -> bool {
    match cfg!(any(target_os = "macos", target_os = "ios", windows)) {
        true => folder.matches_path_with(path, Default::default()),
        false => folder.matches_path(path),
    }
}

/// The files found below `root`, a real path that the page calls `requested`, without
/// those in a folder that is closed. A scan doesn't follow links, so the paths are real.
pub fn without_closed<R: Runtime>(
    app: &AppHandle<R>,
    root: &str,
    requested: &str,
    mut files: Vec<ScannedFile>,
) -> Vec<ScannedFile> {
    let closed: Vec<_> = closed_folders(&app.fs_scope()).collect();
    files.retain(|file| {
        let below = Path::new(&file.path).strip_prefix(requested);
        let real = below.map(|below| Path::new(root).join(below));
        real.is_ok_and(|real| !closed.iter().any(|folder| is_below(folder, &real)))
    });
    files
}

/// The real path of a file that the page asks to read, or the refusal. The page may also
/// read in the temp folder and in the app's container on iOS (`capabilities/default.json`):
/// packs to send, files to share and what the iOS picker hands over are there. A name that
/// starts with a dot is like any other, as for the file plugin (`tauri.conf.json`).
pub fn readable<R: Runtime>(app: &AppHandle<R>, path: &str) -> Result<String, String> {
    let allowed = ensure_path_allowed(app, path).or_else(|refused| {
        let real = resolve_request(path)?;
        let scope = app.fs_scope();
        let open = is_granted(&scope, &real) || in_temp(app, &real) || fixture(&real);
        let open = open && !is_forbidden(&scope, &real);
        open.then_some(real).ok_or(refused)
    });
    allowed
        .map(|path| path.to_string_lossy().into_owned())
        .map_err(|error| error.to_string())
}

/// Whether the scope allows `path`, which is resolved, but for its rule on names with a
/// dot. A folder that is allowed without what is below it ends in one `*`.
fn is_granted(scope: &Scope, path: &Path) -> bool {
    let depth = path.components().count();
    scope.allowed_patterns().iter().any(|pattern| {
        let text = pattern.as_str();
        let deep = text.ends_with("**") || Path::new(text).components().count() == depth;
        deep && pattern.matches_path(path)
    })
}

/// Below the temp folder, or on iOS the app's documents, where the system puts what is
/// opened with the app.
fn in_temp<R: Runtime>(app: &AppHandle<R>, path: &Path) -> bool {
    let documents = cfg!(target_os = "ios").then(|| app.path().document_dir());
    let folders = [Some(app.path().temp_dir()), documents];
    let folders = folders.into_iter().flatten().flatten();
    folders
        .filter_map(|folder| folder.canonicalize().ok())
        .any(|folder| path != folder && path.starts_with(folder))
}

/// The books of the WebDriver tests, as in `capabilities-extra/webdriver.json`.
fn fixture(path: &Path) -> bool {
    cfg!(feature = "webdriver")
        && path
            .components()
            .any(|name| name.as_os_str() == "__tests__")
}

/// Where a database or a copy may be written in a build for the WebDriver tests, beside what
/// `ensure_path_allowed` allows: their own folder, as in `capabilities-extra/webdriver.json`.
/// `app.fs_scope()` doesn't have what a capability allows.
pub fn is_test_sandbox<R: Runtime>(app: &AppHandle<R>, path: &str, test_build: bool) -> bool {
    let Some(path) = test_build.then(|| resolve_request(path).ok()).flatten() else {
        return false;
    };
    let mut above = path.ancestors().skip(1);
    above.any(|folder| folder.ends_with(".readest-test-sandbox-tauri"))
        && !is_forbidden(&app.fs_scope(), &path)
}

/// A folder for one test, in the build folder: not in the temp folder, which the page may
/// read, and not below one named `Readest`, as the build script's own is.
#[cfg(all(test, desktop))]
pub fn new_test_folder() -> std::path::PathBuf {
    let script = Path::new(env!("OUT_DIR"));
    let mut above = script.ancestors();
    let build = above.find(|above| above.ends_with("build")).unwrap();
    build.with_file_name(format!("nvk-test-{}", uuid::Uuid::new_v4()))
}

#[cfg(all(test, desktop))]
mod tests {
    use super::*;
    use std::{fs, path::PathBuf};
    use tauri::{
        async_runtime::block_on,
        test::{mock_builder, mock_context, noop_assets, MockRuntime},
        App,
    };

    use crate::localsend::{commands::localsend_send_files, events::SendFileInput};
    use crate::{comic_parser::*, epub_parser::*, mobi_parser::*};

    const REFUSED: &str = "not in filesystem scope";

    /// An app with its storage in `storage`, the folder `picked` picked, and
    /// `picked/Readest/Prog.app` closed. It is not in the temp folder, which the page
    /// may read.
    struct Computer(PathBuf);
    impl Computer {
        fn new() -> (Self, App<MockRuntime>) {
            let root = new_test_folder();
            for name in ["storage", "picked/Readest/Prog.app", "elsewhere"] {
                fs::create_dir_all(root.join(name)).unwrap();
            }
            let computer = Self(root.canonicalize().unwrap());
            let mut context = mock_context(noop_assets());
            context.config_mut().identifier = computer.path("storage");
            let app = mock_builder()
                .plugin(tauri_plugin_fs::init())
                .manage(crate::localsend::LocalSendState::default())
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
    fn the_parsers_read_only_where_the_scope_allows() {
        let (computer, app) = Computer::new();
        let app = app.handle();
        let read = |name: &str| {
            let path = computer.path(name);
            fs::write(&path, "no book").unwrap();
            let refused = |error: Option<String>| error.unwrap().contains(REFUSED);
            [
                refused(block_on(parse_epub_metadata(app.clone(), path.clone())).err()),
                refused(block_on(extract_epub_cover_full(app.clone(), path.clone())).err()),
                refused(block_on(parse_epub_full(app.clone(), path.clone())).err()),
                refused(block_on(get_comic_page_sizes(app.clone(), path.clone())).err()),
                refused(block_on(parse_mobi_metadata(app.clone(), path.clone())).err()),
                refused(block_on(extract_mobi_cover_full(app.clone(), path)).err()),
            ]
        };
        assert_eq!(read("elsewhere/a.epub"), [true; 6]);
        assert_eq!(read("picked/Readest/Prog.app/a.epub"), [true; 6]);
        // They get as far as the file, which is no book.
        assert_eq!(read("picked/a.epub"), [false; 6]);
    }

    #[test]
    fn only_a_test_build_writes_in_the_folder_of_the_tests() {
        let (computer, app) = Computer::new();
        let sandbox = "elsewhere/.readest-test-sandbox-tauri";
        let ask = |name: &str, build| is_test_sandbox(app.handle(), &computer.path(name), build);
        let database = format!("{sandbox}/db/a.db");
        assert!(ask(&database, true));
        assert!(!ask(&database, false));
        assert_eq!(cfg!(feature = "webdriver"), {
            let path = computer.path(&database);
            crate::novikku::page_paths::writable(app.handle(), &path).is_ok()
        });
        // Closed ones stay closed, and no other folder is opened.
        let scope = app.fs_scope();
        let closed = format!("{sandbox}/closed");
        scope
            .forbid_directory(computer.path(&closed), true)
            .unwrap();
        let saved = format!("{sandbox}/.persisted-scope");
        scope.forbid_file(computer.path(&saved)).unwrap();
        for name in [
            &format!("{closed}/a"),
            &format!("{closed}/.a"),
            &saved,
            &format!("{sandbox}/../a"),
            "elsewhere/__tests__/a",
            "elsewhere/x.readest-test-sandbox-tauri/a",
            "elsewhere/a",
        ] {
            assert!(!ask(name, true) && !ask(name, false), "{name}");
        }
    }

    /// What was checked is what is opened.
    #[cfg(unix)]
    #[test]
    fn the_parsers_open_the_real_path() {
        let (computer, app) = Computer::new();
        let link = computer.0.join("picked/link");
        std::os::unix::fs::symlink(computer.0.join("picked/Readest"), link).unwrap();
        let path = computer.path("picked/link/missing.epub");
        let real = computer.path("picked/Readest/missing.epub");
        let app = app.handle();
        for error in [
            block_on(parse_epub_metadata(app.clone(), path.clone())).err(),
            block_on(parse_epub_full(app.clone(), path.clone())).err(),
            block_on(parse_mobi_metadata(app.clone(), path)).err(),
        ] {
            assert_eq!(error, Some(format!("file not found: {real}")));
        }
    }

    #[test]
    fn sends_only_files_that_the_page_may_read() {
        let (computer, app) = Computer::new();
        let send = |name: &str| {
            let file = SendFileInput {
                path: computer.path(name),
                file_name: "a".into(),
                mime_type: "a".into(),
                preview: None,
            };
            fs::write(&file.path, "a").unwrap();
            let sent = localsend_send_files(
                app.handle().clone(),
                app.state(),
                "device".into(),
                vec![file],
            );
            block_on(sent).unwrap_err()
        };
        assert!(send("elsewhere/a").contains(REFUSED));
        assert_eq!(send("picked/a"), "LocalSend is not running");
    }

    #[test]
    fn reads_in_the_temp_folder_what_the_page_may_read_there() {
        let (_computer, app) = Computer::new();
        let folder = std::env::temp_dir().join(format!("nvk-read-{}", uuid::Uuid::new_v4()));
        fs::create_dir(&folder).unwrap();
        let ask = |path: &Path| readable(app.handle(), &path.to_string_lossy()).is_ok();
        assert!(ask(&folder.join("pack")));
        // The title of a book can start with a dot.
        assert!(ask(&folder.join(".hack - notes.md")));
        assert!(ask(&folder.join(".a/.hack - notes.md")));
        assert!(!ask(&std::env::temp_dir()));
        app.fs_scope().forbid_directory(&folder, true).unwrap();
        assert!(!ask(&folder.join("pack")));
        assert!(!ask(&folder.join(".hack - notes.md")));
        fs::remove_dir(&folder).unwrap();
    }

    /// As the file plugin does with `requireLiteralLeadingDot: false`.
    #[test]
    fn reads_a_name_with_a_dot_where_any_other_is_read() {
        let (computer, app) = Computer::new();
        let ask = |name: &str| readable(app.handle(), &computer.path(name)).is_ok();
        assert!(ask("picked/.hack 1.epub"));
        assert!(ask("picked/.hack/1.epub"));
        assert!(!ask("elsewhere/.hack 1.epub"));
        // Only the files of a folder that is allowed without what is below it.
        let scope = app.fs_scope();
        scope
            .allow_directory(computer.path("elsewhere"), false)
            .unwrap();
        assert!(ask("elsewhere/.hack 1.epub"));
        assert!(!ask("elsewhere/below/.hack 1.epub"));
        // Closed ones stay closed, by whatever name.
        scope.forbid_file(computer.path("picked/.saved")).unwrap();
        scope
            .forbid_directory(computer.path("picked/.updater"), true)
            .unwrap();
        for name in [".saved", ".updater/a", ".updater/.a", "Readest/Prog.app/.a"] {
            assert!(!ask(&format!("picked/{name}")), "{name}");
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

    #[cfg(any(target_os = "macos", windows))]
    #[test]
    fn a_folder_that_is_not_there_yet_is_closed_in_any_case() {
        let (computer, app) = Computer::new();
        let later = computer.path("picked/Readest/Later.app");
        app.fs_scope().forbid_directory(later, true).unwrap();
        for name in ["Later.app/.a", "LATER.app/a", "LATER.app/.a"] {
            let path = computer.path(&format!("picked/Readest/{name}"));
            assert!(ensure_path_allowed(app.handle(), &path).is_err(), "{name}");
        }
    }

    #[test]
    fn a_scan_leaves_out_what_is_closed() {
        let (computer, app) = Computer::new();
        for name in [
            "a.epub",
            "Readest/Prog.app/b.epub",
            "Readest/Prog.app/.c.epub",
        ] {
            fs::write(computer.0.join("picked").join(name), "").unwrap();
        }
        let picked = computer.path("picked");
        let scan = crate::dir_scanner::read_dir(
            app.handle().clone(),
            picked.clone(),
            true,
            vec!["epub".into()],
        );
        let found = block_on(scan).unwrap().into_iter().map(|file| file.path);
        assert_eq!(found.collect::<Vec<_>>(), [computer.path("picked/a.epub")]);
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
