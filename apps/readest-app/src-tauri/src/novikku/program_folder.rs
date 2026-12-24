//! The program's own folder is in the file scope only for the Windows portable app,
//! and there only as far as that app keeps its data beside the program.
//!
//! Readest allows the whole folder on every desktop system, and the persisted-scope
//! plugin saves what is allowed and restores it at the next start. Novikku drops the
//! folder from what was saved, before that plugin reads it. A scope can't take a grant
//! back once it has it.

use std::path::{Path, PathBuf};

use tauri::{
    plugin::{Builder, TauriPlugin},
    AppHandle, Manager, Runtime,
};
use tauri_plugin_fs::FsExt;

/// What the portable app keeps beside the program: `DATA_SUBDIR`, and all that the page
/// stores under the base `Settings`. portable-app.test.ts compares these with the page.
const FOLDERS: [&str; 2] = ["Readest", "obsidian"];
const FILES: [&str; 4] = [
    "settings.json",
    "settings.json.bak",
    "feeds.json",
    "feeds.json.bak",
];

/// The files of the persisted-scope plugin. It writes the second one only with its
/// feature `protocol-asset`.
const SAVED: [&str; 2] = [".persisted-scope", ".persisted-scope-asset"];

/// Has to be registered after the fs plugin, which has the scope, and before the
/// persisted-scope plugin.
pub fn init<R: Runtime>() -> TauriPlugin<R> {
    // Set by build.rs from what makes the page a portable one.
    let portable = is_portable(std::env::consts::OS, env!("NVK_PORTABLE_APP"));
    plugin(std::env::current_exe().ok(), portable)
}

fn plugin<R: Runtime>(program: Option<PathBuf>, portable: bool) -> TauriPlugin<R> {
    Builder::new("nvk-program-folder")
        .setup(move |app, _api| {
            if let Some(program) = program.filter(|_| cfg!(desktop)) {
                forget_saved(app, &program, portable);
                if portable {
                    allow_data(app, &program);
                }
            }
            Ok(())
        })
        .build()
}

/// Decided when the app is built. A file beside the program doesn't count. As for the
/// page, any value but an empty one turns the flag on.
fn is_portable(os: &str, flag: &str) -> bool {
    os == "windows" && !flag.is_empty()
}

fn allow_data<R: Runtime>(app: &AppHandle<R>, program: &Path) {
    let Some(folder) = program.parent() else {
        return;
    };
    let files = app.fs_scope();
    let allowed = FOLDERS
        .iter()
        .map(|name| files.allow_directory(folder.join(name), true))
        .chain(FILES.iter().map(|name| files.allow_file(folder.join(name))))
        // Books, covers and fonts are shown through the asset protocol.
        .chain([app
            .asset_protocol_scope()
            .allow_directory(folder.join(FOLDERS[0]), true)]);
    for error in allowed.filter_map(Result::err) {
        log::error!("Failed to allow the portable app's data: {error}");
    }
}

fn forget_saved<R: Runtime>(app: &AppHandle<R>, program: &Path, portable: bool) {
    let Ok(app_data) = app.path().app_data_dir() else {
        return;
    };
    let program = resolve(program);
    let Some(folder) = program.parent() else {
        return;
    };
    let forget = |path: &Path| match portable {
        // The rest in the folder is data, or was picked by the user.
        true => path == folder || path == program,
        false => path.starts_with(folder),
    };
    for file in SAVED.map(|name| app_data.join(name)) {
        let Ok(saved) = std::fs::read(&file) else {
            continue;
        };
        let Some(kept) = without(&saved, |entry| forget(&resolve(&granted_path(entry)))) else {
            continue;
        };
        if let Err(error) = std::fs::write(&file, kept) {
            log::error!("Failed to drop the program's folder from the saved scope: {error}");
            let _ = std::fs::remove_file(&file);
        }
    }
}

/// `saved` without the allowed entries that `forget` names, or None if it has none.
///
/// The file is bincode's: the allowed entries, then the forbidden ones, each list with
/// its length first and each entry with its own, as little-endian 64-bit numbers. One
/// that can't be read like that can't be read by the plugin either, and grants nothing.
fn without(saved: &[u8], forget: impl Fn(&str) -> bool) -> Option<Vec<u8>> {
    let (count, mut rest) = split_length(saved)?;
    let mut kept = Vec::new();
    let mut kept_count = 0u64;
    for _ in 0..count {
        let entry_start = rest;
        let (length, text) = split_length(rest)?;
        let (text, after) = text.split_at_checked(length)?;
        rest = after;
        if !forget(std::str::from_utf8(text).ok()?) {
            kept_count += 1;
            kept.extend_from_slice(&entry_start[..entry_start.len() - rest.len()]);
        }
    }
    (kept_count != count as u64).then(|| [&kept_count.to_le_bytes()[..], &kept, rest].concat())
}

fn split_length(bytes: &[u8]) -> Option<(usize, &[u8])> {
    let (length, rest) = bytes.split_first_chunk()?;
    Some((u64::from_le_bytes(*length).try_into().ok()?, rest))
}

/// The path that the plugin allows for a saved entry: it takes the escapes of a glob
/// pattern out, over and over, and the `*` or `**` that stands for a folder's contents.
fn granted_path(entry: &str) -> PathBuf {
    // `PATTERNS` and `REPLACE_WITH` in tauri-plugin-persisted-scope.
    const ESCAPES: [(&str, &str); 7] = [
        ("[[]", "["),
        ("[]]", "]"),
        ("[?]", "?"),
        ("[*]", "*"),
        (r"\?\?", r"\?"),
        (r"\\?\\?\", r"\\?\"),
        (r"\\?\\\?\", r"\\?\"),
    ];
    let mut path = entry.to_string();
    while let Some((from, to)) = ESCAPES.iter().find(|(from, _)| path.contains(from)) {
        path = path.replace(from, to);
    }
    let path = Path::new(&path);
    match path.file_name().and_then(|name| name.to_str()) {
        Some("*" | "**") => path.parent().unwrap_or(path).to_path_buf(),
        _ => path.to_path_buf(),
    }
}

/// The real path, as far as it exists.
fn resolve(path: &Path) -> PathBuf {
    path.ancestors()
        .find_map(|existing| {
            let real = existing.canonicalize().ok()?;
            Some(real.join(path.strip_prefix(existing).ok()?))
        })
        .unwrap_or_else(|| path.to_path_buf())
}

#[cfg(all(test, desktop))]
mod tests {
    use super::*;
    use tauri::{
        test::{mock_builder, mock_context, noop_assets, MockRuntime},
        App,
    };

    /// A program in a folder of its own, a book elsewhere, and the app's own storage.
    struct Computer(PathBuf);
    impl Computer {
        fn new() -> Self {
            let root = std::env::temp_dir().join(format!("nvk-program-{}", uuid::Uuid::new_v4()));
            for folder in ["program/Readest/Books", "picked"] {
                std::fs::create_dir_all(root.join(folder)).unwrap();
            }
            for file in ["program/app", "program/library", "picked/book.epub"] {
                std::fs::write(root.join(file), "").unwrap();
            }
            Self(root)
        }

        fn path(&self, name: &str) -> PathBuf {
            self.0.join(name)
        }

        /// Starts an app with the plugins in the order of lib.rs. `ours` is None for a
        /// build from before this file.
        fn start(&self, ours: Option<TauriPlugin<MockRuntime>>) -> App<MockRuntime> {
            let mut context = mock_context(noop_assets());
            // An absolute one replaces the user's data folder.
            context.config_mut().identifier = self.path("storage").to_string_lossy().into_owned();
            let mut builder = mock_builder().plugin(tauri_plugin_fs::init());
            if let Some(ours) = ours {
                builder = builder.plugin(ours);
            }
            builder
                .plugin(tauri_plugin_persisted_scope::init())
                .build(context)
                .unwrap()
        }

        fn start_new(&self, portable: bool) -> App<MockRuntime> {
            self.start(Some(plugin(Some(self.path("program/app")), portable)))
        }

        /// A run of an older build, in which the user also picked a folder.
        fn run_older_build(&self) {
            let app = self.start(None);
            for folder in ["program", "picked"] {
                crate::allow_dir_in_scopes(app.handle(), &self.path(folder));
            }
            // Restored as it is, so that the tests below prove something.
            assert_eq!(self.allowed(&self.start(None)), ALL);
        }

        fn allowed(&self, app: &App<MockRuntime>) -> Vec<&'static str> {
            let scope = app.fs_scope();
            let allowed = |name: &&str| scope.is_allowed(self.path(name));
            ALL.into_iter().filter(allowed).collect()
        }
    }
    impl Drop for Computer {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    const ALL: [&str; 8] = [
        "program",
        "program/app",
        "program/library",
        "program/new",
        "program/settings.json",
        "program/Readest/Books/library.json",
        "picked",
        "picked/book.epub",
    ];
    const DATA: [&str; 2] = [ALL[4], ALL[5]];
    const PICKED: [&str; 2] = [ALL[6], ALL[7]];

    #[test]
    fn only_a_windows_build_with_the_flag_is_portable() {
        assert!(is_portable("windows", "true"));
        assert!(!is_portable("windows", ""));
        for os in ["macos", "linux", "ios", "android"] {
            assert!(!is_portable(os, "true"), "{os}");
        }
    }

    #[test]
    fn the_program_folder_is_not_in_the_scope() {
        let computer = Computer::new();
        assert!(computer.allowed(&computer.start_new(false)).is_empty());
    }

    #[test]
    fn a_saved_grant_of_the_program_folder_is_not_restored() {
        let computer = Computer::new();
        computer.run_older_build();
        assert_eq!(computer.allowed(&computer.start_new(false)), PICKED);
        // Nor by what the plugin saved in that run.
        assert_eq!(computer.allowed(&computer.start(None)), PICKED);
    }

    #[test]
    fn the_portable_app_gets_its_data_and_not_the_program() {
        let computer = Computer::new();
        let app = computer.start_new(true);
        assert_eq!(computer.allowed(&app), DATA);
        let assets = app.asset_protocol_scope();
        assert!(assets.is_allowed(computer.path("program/Readest/Books/a/cover.png")));
        assert!(!assets.is_allowed(computer.path("program/app")));
        assert!(!assets.is_allowed(computer.path("program/settings.json")));
    }

    #[test]
    fn a_saved_grant_does_not_give_the_portable_app_more() {
        let computer = Computer::new();
        computer.run_older_build();
        let expected = [&DATA[..], &PICKED].concat();
        assert_eq!(computer.allowed(&computer.start_new(true)), expected);
    }

    #[test]
    fn a_single_file_of_the_program_is_forgotten_too() {
        for portable in [false, true] {
            let computer = Computer::new();
            let old = computer.start(None);
            old.fs_scope()
                .allow_file(computer.path("program/app"))
                .unwrap();
            assert_eq!(computer.allowed(&computer.start(None)), ["program/app"]);
            let app = computer.start_new(portable);
            assert!(!app.fs_scope().is_allowed(computer.path("program/app")));
        }
    }

    #[test]
    fn keeps_the_rest_of_the_saved_scope_byte_for_byte() {
        let list = |entries: &[&str]| {
            let mut bytes = (entries.len() as u64).to_le_bytes().to_vec();
            for entry in entries {
                bytes.extend((entry.len() as u64).to_le_bytes());
                bytes.extend(entry.as_bytes());
            }
            bytes
        };
        let file = |allowed: &[&str]| [list(allowed), list(&["/x"])].concat();
        let saved = file(&["/a", "/x", "/\u{e9}/**"]);
        let forget = |entry: &str| entry == "/x";
        assert_eq!(without(&saved, forget), Some(file(&["/a", "/\u{e9}/**"])));
        assert_eq!(without(&file(&["/a"]), forget), None);
        for broken in [&saved[..20], &[0xff; 24], b""] {
            assert_eq!(without(broken, |_| true), None);
        }
    }

    #[test]
    fn reads_a_saved_entry_as_the_plugin_does() {
        for (entry, path) in [
            ("/a/book.epub", "/a/book.epub"),
            ("/a/**", "/a"),
            ("/a/*", "/a"),
            ("/a [[]1[]]/**", "/a [1]"),
            (r"\\[?]\C:\a", r"\\?\C:\a"),
            (r"\\[[]?[]]\C:\a", r"\\?\C:\a"),
            (r"\\?\\\?\C:\a", r"\\?\C:\a"),
        ] {
            assert_eq!(granted_path(entry), Path::new(path), "{entry}");
        }
    }

    #[test]
    fn lib_rs_grants_nothing_itself_and_registers_the_plugin_in_time() {
        let lines: Vec<&str> = include_str!("../lib.rs").lines().map(str::trim).collect();
        let at = |line: &str| lines.iter().position(|found| *found == line);
        let ours = at(".plugin(novikku::program_folder::init())");
        assert!(ours.is_some(), "the plugin is not registered");
        assert!(at(".plugin(tauri_plugin_fs::init())") < ours);
        assert!(ours < at(".plugin(tauri_plugin_persisted_scope::init())"));
        let live = lines.iter().filter(|line| !line.starts_with("//"));
        let grants: Vec<_> = live
            .filter(|line| line.contains("get_executable_dir()") && !line.starts_with("fn "))
            .collect();
        assert!(grants.is_empty(), "{grants:?}");
    }
}
