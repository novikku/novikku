//! The program is closed to the page: forbidden in the file and the asset scope, which
//! wins over whatever allows it. Only the Windows portable app may use its folder, and
//! there only the data that it keeps beside the program.
//!
//! Readest allows the whole folder on every desktop system. The persisted-scope plugin
//! saves both what is allowed and what is forbidden, and restores it at the next start,
//! for every build that uses the same app data. A scope can't take an entry back once it
//! has it, so what no longer holds is dropped from the saved file before that plugin
//! reads it.

use std::{
    collections::BTreeSet,
    io::{ErrorKind, Write},
    path::{Path, PathBuf},
};

use serde_json::json;
use tauri::{
    fs::Pattern,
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

/// A saved scope with nothing in it, as bincode writes that plugin's `Scope`: two lists, each
/// with its length first (see `without`).
const EMPTY: [u8; 16] = [0; 16];

/// Has to be registered after the fs plugin, which has the scope, and before the
/// persisted-scope plugin. Plugins are set up before the app is, and so before any
/// window or the updater, which closes its own folder in `updater::setup`.
pub fn init<R: Runtime>() -> TauriPlugin<R> {
    plugin(std::env::current_exe().ok(), portable())
}

/// Whether this is the Windows portable app. That is decided when the app is built, for
/// the page and here alike: portable_flag.rs. A file beside the program doesn't count.
pub fn portable() -> bool {
    is_portable(std::env::consts::OS, env!("NVK_PORTABLE_APP"))
}

fn is_portable(os: &str, flag: &str) -> bool {
    os == "windows" && flag == "true"
}

fn plugin<R: Runtime>(program: Option<PathBuf>, portable: bool) -> TauriPlugin<R> {
    Builder::new("nvk-program-folder")
        .setup(move |app, _api| {
            keep_saved(app);
            if !cfg!(desktop) {
                return Ok(());
            }
            let Some(program) = program else {
                log::error!("The program can't be closed to the page: where is it?");
                return Ok(());
            };
            clean_saved(app, &program, portable);
            if portable {
                allow_data(app, &program);
            }
            close(app, &program, portable);
            keep_in_place(app, &program);
            Ok(())
        })
        .build()
}

fn close<R: Runtime>(app: &AppHandle<R>, program: &Path, portable: bool) {
    for scope in [app.fs_scope(), app.asset_protocol_scope()] {
        let mut closed = vec![match portable {
            // One file is all of the portable app: it ships no library of its own.
            true => scope.forbid_file(program),
            false => scope.forbid_directory(root(program), true),
        }];
        // A mounted AppImage runs from a folder of its own. The program is this file.
        if let Some(image) = image_file() {
            closed.push(scope.forbid_file(image));
        }
        for error in closed.drain(..).filter_map(Result::err) {
            log::error!("Failed to close the program to the page: {error}");
        }
    }
}

/// The file of a running AppImage.
fn image_file() -> Option<PathBuf> {
    let image = std::env::var_os("APPIMAGE").filter(|_| cfg!(target_os = "linux"));
    image.map(PathBuf::from)
}

/// The windows of `capabilities/default.json`.
const WINDOWS: [&str; 3] = ["main", "updater", "reader-*"];
/// More than the build's own capabilities have permissions with a scope.
const SPACER: usize = 64;

/// A forbidden path is closed only while it is there. So the page can't rename or remove
/// a folder above the program, whatever allows that folder. All else in it stays as it
/// is allowed: the scope's own `forbid` would close its list of files too.
fn keep_in_place<R: Runtime>(app: &AppHandle<R>, program: &Path) {
    let files = [Some(program.to_path_buf()), image_file()];
    let above: BTreeSet<String> = files
        .iter()
        .flatten()
        .flat_map(|file| [file.clone(), resolve(file)])
        .flat_map(|file| file.ancestors().skip(1).map(escape).collect::<Vec<_>>())
        .collect();
    let deny: Vec<_> = above.iter().map(|path| json!({ "path": path })).collect();
    // Tauri counts the scopes of an added capability from one again, and puts each into
    // the one of the build that has its number, which is another command's. These take
    // the numbers that are in use. They are empty, and for a window that doesn't exist.
    let spacer = vec![json!({ "identifier": "fs:allow-rename", "deny": [] }); SPACER];
    let capability = json!({ "capabilities": [
        { "identifier": "nvk-program-0", "windows": ["nvk-none"], "permissions": spacer },
        { "identifier": "nvk-program-1", "windows": WINDOWS, "permissions": [
            { "identifier": "fs:allow-rename", "deny": deny },
            { "identifier": "fs:allow-remove", "deny": deny },
        ] },
    ] });
    if let Err(error) = app.add_capability(capability.to_string()) {
        log::error!("Failed to keep the program in its place: {error}");
    }
}

/// The path as a pattern that matches nothing else.
fn escape(path: &Path) -> String {
    Pattern::escape(&path.to_string_lossy())
}

/// All that belongs to an installed program: the `.app` on macOS, the whole tree of an
/// AppImage, mounted or unpacked, and else the folder that the program is in. For a deb
/// or an rpm that is a system folder, from which the page reads nothing.
fn root(program: &Path) -> &Path {
    let folder = program.parent().unwrap_or(program);
    let top = folder.parent().and_then(Path::parent);
    let bundle = top.filter(|top| {
        let app = top
            .extension()
            .is_some_and(|ext| ext.eq_ignore_ascii_case("app"));
        app && folder.ends_with("Contents/MacOS")
    });
    let image = || {
        let mut above = folder.ancestors();
        above.find(|above| cfg!(any(target_os = "linux", test)) && above.join("AppRun").is_file())
    };
    bundle.or_else(image).unwrap_or(folder)
}

fn allow_data<R: Runtime>(app: &AppHandle<R>, program: &Path) {
    let Some(folder) = program.parent() else {
        return;
    };
    let files = app.fs_scope();
    let allowed = FOLDERS
        .iter()
        .map(|name| files.allow_directory(folder.join(name), true))
        .chain(FILES.iter().map(|name| files.allow_file(folder.join(name))));
    for error in allowed.filter_map(Result::err) {
        log::error!("Failed to allow the portable app's data: {error}");
    }
}

/// Both files are there before the page is, and closed to it. A file that is missing can be
/// made by the page in another spelling, which some volumes take for the same name; one
/// that is there is known by its own. The persisted-scope plugin closes only the files that
/// it uses, and makes them only when something is allowed.
fn keep_saved<R: Runtime>(app: &AppHandle<R>) {
    let Ok(app_data) = app.path().app_data_dir() else {
        return;
    };
    let mut made = std::fs::create_dir_all(&app_data);
    for file in SAVED.map(|name| app_data.join(name)) {
        let new = std::fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&file);
        made = made.and(match new {
            Ok(mut new) => new.write_all(&EMPTY),
            Err(error) if error.kind() == ErrorKind::AlreadyExists => Ok(()),
            Err(error) => Err(error),
        });
        if let Err(error) = app.fs_scope().forbid_file(&file) {
            log::error!("Failed to close the saved scope to the page: {error}");
        }
    }
    if let Err(error) = made {
        log::error!("Failed to make the saved scope: {error}");
    }
}

fn clean_saved<R: Runtime>(app: &AppHandle<R>, program: &Path, portable: bool) {
    let Ok(app_data) = app.path().app_data_dir() else {
        return;
    };
    let storage: Vec<PathBuf> = [Ok(app_data.clone()), app.path().app_config_dir()]
        .into_iter()
        .flatten()
        .map(|folder| resolve(&folder))
        .collect();
    let program = resolve(program);
    let root = root(&program);
    let grant = |entry: &str| {
        let path = resolve(&saved_path(entry));
        match portable {
            // The rest in the folder is data, or was picked by the user.
            true => Some(&*path) == program.parent() || path == program,
            false => path.starts_with(root),
        }
    };
    // Every start forbids again what it has to. What another build or an older place of
    // the program left here could cover this one's data. The app's own storage is where
    // the updater's folder is: that one stays closed even if the updater is off.
    let forbid = |entry: &str| {
        let path = resolve(&saved_path(entry));
        !storage.iter().any(|folder| path.starts_with(folder))
    };
    for file in SAVED.map(|name| app_data.join(name)) {
        let Ok(saved) = std::fs::read(&file) else {
            continue;
        };
        let Some(clean) = without(&saved, [&grant, &forbid]) else {
            continue;
        };
        if let Err(error) = std::fs::write(&file, clean) {
            log::error!("Failed to clean the saved scope, so it goes: {error}");
            let _ = std::fs::remove_file(&file);
        }
    }
}

/// `saved` without the entries to forget, or None if there are none. The first of
/// `forget` is asked for the allowed ones, the second for the forbidden ones.
///
/// The file is bincode's: the allowed entries, then the forbidden ones, each list with
/// its length first and each entry with its own, as little-endian 64-bit numbers. One
/// that can't be read like that can't be read by the plugin either, and restores nothing.
fn without(saved: &[u8], forget: [&dyn Fn(&str) -> bool; 2]) -> Option<Vec<u8>> {
    let mut rest = saved;
    let mut clean = Vec::new();
    for forget in forget {
        let (count, entries) = split_length(rest)?;
        rest = entries;
        let mut kept = Vec::new();
        let mut kept_count = 0u64;
        for _ in 0..count {
            let entry = rest;
            let (length, text) = split_length(entry)?;
            let (text, after) = text.split_at_checked(length)?;
            rest = after;
            if !forget(std::str::from_utf8(text).ok()?) {
                kept_count += 1;
                kept.extend_from_slice(&entry[..entry.len() - rest.len()]);
            }
        }
        clean.extend(kept_count.to_le_bytes());
        clean.extend(kept);
    }
    clean.extend(rest);
    (clean != saved).then_some(clean)
}

fn split_length(bytes: &[u8]) -> Option<(usize, &[u8])> {
    let (length, rest) = bytes.split_first_chunk()?;
    Some((u64::from_le_bytes(*length).try_into().ok()?, rest))
}

/// The path that the plugin restores for a saved entry: it takes the escapes of a glob
/// pattern out, over and over, and the `*` or `**` that stands for a folder's contents.
fn saved_path(entry: &str) -> PathBuf {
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
    use serde_json::Value;
    use std::collections::BTreeMap;
    use tauri::{
        ipc::{CallbackFn, InvokeBody},
        test::{get_ipc_response, mock_builder, MockRuntime, INVOKE_KEY},
        utils::{
            acl::{capability::Capability, manifest::Manifest, resolved::Resolved},
            config::FsScope,
            platform::Target,
        },
        webview::InvokeRequest,
        App, Context, WebviewWindow, WebviewWindowBuilder,
    };

    /// The app's own settings and permissions.
    fn context() -> Context<MockRuntime> {
        tauri::generate_context!(test = true)
    }

    /// Calls the file plugin as a window's page does.
    fn call(window: &WebviewWindow<MockRuntime>, command: &str, args: Value) -> Result<(), String> {
        let request = InvokeRequest {
            cmd: format!("plugin:fs|{command}"),
            callback: CallbackFn(0),
            error: CallbackFn(1),
            url: window.url().unwrap(),
            body: InvokeBody::Json(args),
            headers: Default::default(),
            invoke_key: INVOKE_KEY.to_string(),
        };
        let answer = get_ipc_response(window, request);
        answer.map(|_| ()).map_err(|error| error.to_string())
    }

    /// A program in a folder of its own, one in a macOS bundle, a book elsewhere, and
    /// the app's own storage.
    struct Computer(PathBuf);
    impl Computer {
        fn new() -> Self {
            let root = std::env::temp_dir().join(format!("nvk-program-{}", uuid::Uuid::new_v4()));
            for file in [
                PROGRAM,
                "program/library",
                "picked/book.epub",
                BUNDLED,
                PLIST,
                SIBLING,
            ] {
                std::fs::create_dir_all(root.join(file).parent().unwrap()).unwrap();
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
            let mut context = context();
            let config = context.config_mut();
            // An absolute one replaces the user's data folder.
            config.identifier = self.path("storage").to_string_lossy().into_owned();
            let patterns = ["**/Readest/**/*", "**/last-book-cover.png"];
            config.app.security.asset_protocol.scope =
                FsScope::AllowedPaths(patterns.map(PathBuf::from).to_vec());
            let mut builder = mock_builder().plugin(tauri_plugin_fs::init());
            if let Some(ours) = ours {
                builder = builder.plugin(ours);
            }
            builder
                .plugin(tauri_plugin_persisted_scope::init())
                .build(context)
                .unwrap()
        }

        fn start_new(&self, program: &str, portable: bool) -> App<MockRuntime> {
            self.start(Some(plugin(Some(self.path(program)), portable)))
        }

        /// A run of an older build, with these folders allowed. They are restored as
        /// they are, or the tests would prove nothing.
        fn run_older_build(&self, folders: &[&str]) {
            let app = self.start(None);
            for folder in folders {
                crate::allow_dir_in_scopes(app.handle(), &self.path(folder));
            }
            let restored = self.start(None);
            for folder in folders {
                assert!(restored.fs_scope().is_allowed(self.path(folder)));
            }
        }

        fn allowed(&self, app: &App<MockRuntime>) -> Vec<&'static str> {
            let scope = app.fs_scope();
            let allowed = |name: &&str| scope.is_allowed(self.path(name));
            ALL.into_iter().filter(allowed).collect()
        }

        fn is_saved(&self, file: &str, path: &str) -> bool {
            let saved = std::fs::read(self.path("storage").join(file)).unwrap();
            let path = self.path(path).to_string_lossy().into_owned();
            String::from_utf8_lossy(&saved).contains(&path)
        }
    }
    impl Drop for Computer {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    const PROGRAM: &str = "program/app";
    const BUNDLED: &str = "apps/Prog.app/Contents/MacOS/app";
    const PLIST: &str = "apps/Prog.app/Contents/Info.plist";
    const SIBLING: &str = "apps/other/book.epub";
    const ALL: [&str; 8] = [
        "program",
        PROGRAM,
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
        for flag in ["", "false", "0"] {
            assert!(!is_portable("windows", flag), "{flag}");
        }
        for os in ["macos", "linux", "ios", "android"] {
            assert!(!is_portable(os, "true"), "{os}");
        }
    }

    #[test]
    fn the_program_folder_is_not_in_the_scope() {
        let computer = Computer::new();
        let app = computer.start_new(PROGRAM, false);
        assert!(computer.allowed(&app).is_empty());
    }

    #[test]
    fn a_saved_grant_of_the_program_folder_is_not_restored() {
        let computer = Computer::new();
        computer.run_older_build(&["program", "picked"]);
        let app = computer.start_new(PROGRAM, false);
        assert_eq!(computer.allowed(&app), PICKED);
        // Nor by what the plugin saved in that run.
        assert_eq!(computer.allowed(&computer.start(None)), PICKED);
    }

    #[test]
    fn a_grant_above_the_program_does_not_allow_it() {
        // Of what is above it, of the bundle, and of its Contents.
        for granted in ["apps", "apps/Prog.app", "apps/Prog.app/Contents"] {
            let computer = Computer::new();
            computer.run_older_build(&[granted]);
            let app = computer.start_new(BUNDLED, false);
            // Picked again in this run.
            crate::allow_dir_in_scopes(app.handle(), &computer.path(granted));
            for scope in [app.fs_scope(), app.asset_protocol_scope()] {
                for closed in [
                    BUNDLED,
                    PLIST,
                    "apps/Prog.app",
                    "apps/Prog.app/Contents/new",
                ] {
                    let path = computer.path(closed);
                    assert!(!scope.is_allowed(&path), "{closed} by {granted}");
                    assert!(scope.is_forbidden(&path), "{closed} by {granted}");
                }
                assert_eq!(scope.is_allowed(computer.path(SIBLING)), granted == "apps");
            }
        }
    }

    #[test]
    fn a_folder_above_the_program_stays_in_its_place() {
        // The portable app is a file in the folder that is picked.
        for (program, portable) in [(BUNDLED, false), ("apps/portable.exe", true)] {
            let computer = Computer::new();
            // A name that is a pattern too.
            let top = computer.path("a [1]");
            std::fs::create_dir(&top).unwrap();
            std::fs::rename(computer.path("apps"), top.join("apps")).unwrap();
            let app = computer.start_new(&format!("a [1]/{program}"), portable);
            let picked = top.join("apps");
            crate::allow_dir_in_scopes(app.handle(), &top);
            for label in ["main", "reader-1"] {
                let window = WebviewWindowBuilder::new(&app, label, Default::default());
                let window = window.build().unwrap();
                let rename = |from: &Path, to: &Path| {
                    call(&window, "rename", json!({ "oldPath": from, "newPath": to }))
                };
                let remove = |path: &Path| {
                    let options = json!({ "recursive": true });
                    call(
                        &window,
                        "remove",
                        json!({ "path": path, "options": options }),
                    )
                };
                for above in [&picked, &top] {
                    for refused in [rename(above, &top.join("moved")), remove(above)] {
                        assert!(refused.unwrap_err().contains("forbidden path"), "{above:?}");
                    }
                    call(&window, "read_dir", json!({ "path": above })).unwrap();
                }
                assert!(picked.join("other/book.epub").exists());

                // A book beside the program, and a folder of books.
                let (book, folder) = (picked.join("new.epub"), picked.join("books"));
                call(&window, "create", json!({ "path": book })).unwrap();
                call(&window, "mkdir", json!({ "path": folder })).unwrap();
                rename(&book, &folder.join("b.epub")).unwrap();
                assert!(folder.join("b.epub").exists());
                remove(&folder).unwrap();
                assert!(!folder.exists());
            }
        }
    }

    /// `keep_in_place` relies on both.
    #[test]
    fn knows_the_windows_and_the_scopes_of_the_build() {
        let default: Value =
            serde_json::from_str(include_str!("../../capabilities/default.json")).unwrap();
        assert_eq!(default["windows"], json!(WINDOWS));
        let acl = include_str!(concat!(env!("OUT_DIR"), "/acl-manifests.json"));
        let acl: BTreeMap<String, Manifest> = serde_json::from_str(acl).unwrap();
        let built = include_str!(concat!(env!("OUT_DIR"), "/capabilities.json"));
        let built: BTreeMap<String, Capability> = serde_json::from_str(built).unwrap();
        let resolved = Resolved::resolve(&acl, built, Target::current()).unwrap();
        let last = *resolved.command_scope.keys().last().unwrap() as usize;
        assert!(last > 0 && last < SPACER, "{last}");
    }

    #[test]
    fn a_pattern_that_matches_in_the_program_does_not_allow_it() {
        let computer = Computer::new();
        let allowed = |app: &App<MockRuntime>, path: &str| {
            let path = computer.path(path);
            let command =
                crate::transfer_file::ensure_path_allowed(app.handle(), &path.to_string_lossy());
            [
                app.asset_protocol_scope().is_allowed(&path),
                command.is_ok(),
            ]
        };
        let old = computer.start(None);
        let new = computer.start_new(BUNDLED, false);
        let inside = "apps/Prog.app/Contents/Readest/a/b";
        assert_eq!(allowed(&old, inside), [true, true]);
        assert_eq!(allowed(&new, inside), [false, false]);
        assert_eq!(allowed(&new, "apps/Readest/a/b"), [true, true]);
        let cover = "apps/Prog.app/last-book-cover.png";
        assert_eq!(allowed(&old, cover), [true, false]);
        assert_eq!(allowed(&new, cover), [false, false]);
    }

    #[test]
    fn closes_all_that_belongs_to_the_program() {
        let computer = Computer::new();
        let of = |program: &str| root(&computer.path(program)).to_path_buf();
        assert_eq!(of(PROGRAM), computer.path("program"));
        assert_eq!(of(BUNDLED), computer.path("apps/Prog.app"));
        assert_eq!(of("apps/x.app/app"), computer.path("apps/x.app"));
        assert_eq!(
            of("apps/x/Contents/MacOS/app"),
            computer.path("apps/x/Contents/MacOS")
        );
        assert_eq!(root(Path::new("/usr/bin/novikku")), Path::new("/usr/bin"));
        let image = computer.path(".mount_x");
        for folder in ["usr/bin", "usr/lib/novikku"] {
            std::fs::create_dir_all(image.join(folder)).unwrap();
            std::fs::write(image.join("AppRun"), "").unwrap();
            assert_eq!(root(&image.join(folder).join("app")), image);
        }
    }

    #[test]
    fn the_portable_app_gets_its_data_and_not_the_program() {
        let computer = Computer::new();
        let app = computer.start_new(PROGRAM, true);
        assert_eq!(computer.allowed(&app), DATA);
        let assets = app.asset_protocol_scope();
        assert!(assets.is_allowed(computer.path("program/Readest/Books/a/cover.png")));
        assert!(!assets.is_allowed(computer.path("program/settings.json")));
        // Not either when the user picks the folder. The rest of it is then theirs.
        crate::allow_dir_in_scopes(app.handle(), &computer.path("program"));
        for scope in [app.fs_scope(), app.asset_protocol_scope()] {
            assert!(scope.is_forbidden(computer.path(PROGRAM)));
            assert!(scope.is_allowed(computer.path("program/library")));
        }
    }

    #[test]
    fn a_saved_grant_does_not_give_the_portable_app_more() {
        let computer = Computer::new();
        computer.run_older_build(&["program", "picked"]);
        let expected = [&DATA[..], &PICKED].concat();
        let app = computer.start_new(PROGRAM, true);
        assert_eq!(computer.allowed(&app), expected);
    }

    #[test]
    fn the_portable_app_is_not_kept_out_by_an_installed_one() {
        let computer = Computer::new();
        // The same folder, and one above it.
        for installed in [PROGRAM, "app"] {
            let app = computer.start_new(installed, false);
            // Saved, as the plugin does when something is allowed.
            app.fs_scope()
                .allow_directory(computer.path("storage/x"), true)
                .unwrap();
            assert!(computer
                .start(None)
                .fs_scope()
                .is_forbidden(computer.path(DATA[0])));
            assert_eq!(computer.allowed(&computer.start_new(PROGRAM, true)), DATA);
        }
    }

    #[test]
    fn what_the_updater_closed_stays_closed() {
        let computer = Computer::new();
        let updater = computer.path("storage/novikku-updater");
        std::fs::create_dir_all(&updater).unwrap();
        let app = computer.start(None);
        app.fs_scope().forbid_directory(&updater, true).unwrap();
        app.fs_scope()
            .allow_directory(computer.path("picked"), true)
            .unwrap();
        for portable in [false, true] {
            let app = computer.start_new(PROGRAM, portable);
            assert!(app.fs_scope().is_forbidden(updater.join("a")));
        }
    }

    #[test]
    fn forgets_every_saved_entry_of_the_program_and_no_other() {
        let grants = [PROGRAM, "program/library", "picked/book.epub"];
        for (portable, kept) in [(false, &grants[2..]), (true, &grants[1..])] {
            let computer = Computer::new();
            let old = computer.start(None);
            for file in grants {
                old.fs_scope().allow_file(computer.path(file)).unwrap();
            }
            // The plugin writes the second file only with a feature that is off.
            let files = SAVED.map(|name| computer.path("storage").join(name));
            std::fs::copy(&files[0], &files[1]).unwrap();
            computer.start_new("program/app", portable);
            let app = computer.start(None);
            let allowed = app.fs_scope().allowed_patterns();
            for file in grants {
                let path = computer.path(file).to_string_lossy().into_owned();
                let restored = allowed.iter().any(|pattern| pattern.as_str() == path);
                assert_eq!(restored, kept.contains(&file), "{file}, {portable}");
                assert_eq!(
                    computer.is_saved(SAVED[1], file),
                    kept.contains(&file),
                    "{file}"
                );
            }
        }
    }

    #[cfg(unix)]
    #[test]
    fn a_saved_scope_that_cannot_be_cleaned_is_removed() {
        use std::os::unix::fs::PermissionsExt;
        let computer = Computer::new();
        computer.run_older_build(&["program", "picked"]);
        let file = computer.path("storage").join(SAVED[0]);
        std::fs::set_permissions(&file, std::fs::Permissions::from_mode(0o444)).unwrap();
        let app = computer.start_new(PROGRAM, false);
        let allowed = app.fs_scope().allowed_patterns();
        assert!(allowed.is_empty(), "{allowed:?}");
    }

    /// While a file is missing, its name can be made in another spelling, on a volume that
    /// takes the two for one.
    #[test]
    fn the_saved_scope_is_there_from_the_first_start() {
        let computer = Computer::new();
        let app = computer.start_new(PROGRAM, false);
        let storage = computer.path("storage");
        for name in SAVED {
            assert!(storage.join(name).is_file(), "{name}");
            assert!(app.fs_scope().is_forbidden(storage.join(name)), "{name}");
        }
        let write = |name: &str| {
            let path = storage.join(name).to_string_lossy().into_owned();
            let write =
                crate::atomic_write::write_file_atomic(app.handle().clone(), path, "page".into());
            tauri::async_runtime::block_on(write)
        };
        // Another case, and a letter that has an "s" as its other case.
        for name in [".PERSISTED-scope", ".per\u{17f}isted-scope"] {
            if storage.join(name).exists() {
                assert!(write(name).is_err(), "{name}");
            }
        }
        for name in SAVED {
            assert!(write(name).is_err(), "{name}");
            let saved = std::fs::read(storage.join(name)).unwrap();
            assert!(!String::from_utf8_lossy(&saved).contains("page"));
        }

        // The plugin reads the file, and saves in it what is picked.
        crate::allow_dir_in_scopes(app.handle(), &computer.path("picked"));
        assert!(computer.is_saved(SAVED[0], "picked"));
        let app = computer.start_new(PROGRAM, false);
        assert_eq!(computer.allowed(&app), PICKED);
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
        let file = |allowed: &[&str], forbidden: &[&str]| [list(allowed), list(forbidden)].concat();
        let saved = file(&["/a", "/x", "/\u{e9}/**"], &["/x", "/y", "/b"]);
        let (x, y) = (|entry: &str| entry == "/x", |entry: &str| entry == "/y");
        let clean = file(&["/a", "/\u{e9}/**"], &["/x", "/b"]);
        assert_eq!(without(&saved, [&x, &y]), Some(clean.clone()));
        assert_eq!(without(&clean, [&x, &y]), None);
        for broken in [&saved[..20], &saved[..saved.len() - 1], &[0xff; 24], b""] {
            assert_eq!(without(broken, [&x, &y]), None);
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
            assert_eq!(saved_path(entry), Path::new(path), "{entry}");
        }
    }

    #[test]
    fn a_path_through_a_parent_folder_adds_nothing_to_the_scopes() {
        let computer = Computer::new();
        let app = computer.start_new(PROGRAM, false);
        crate::allow_dir_in_scopes(app.handle(), &computer.path("picked"));
        let ask = |path: &str| {
            let path = computer.path(path).to_string_lossy().into_owned();
            crate::allow_paths_in_scopes(app.handle().clone(), vec![path], true);
        };
        let before = app.asset_protocol_scope().allowed_patterns();
        // The scope allows the first: it is there, and is `picked`.
        for path in ["program/../picked", "picked/missing/../../elsewhere"] {
            ask(path);
            assert_eq!(app.asset_protocol_scope().allowed_patterns(), before);
        }
        ask("picked/folder");
        assert_ne!(app.asset_protocol_scope().allowed_patterns(), before);
    }

    #[test]
    fn lib_rs_registers_the_plugin_in_time_and_grants_no_folder_of_its_own() {
        let lines: Vec<&str> = include_str!("../lib.rs").lines().map(str::trim).collect();
        let at = |line: &str| lines.iter().position(|found| *found == line);
        let ours = at(".plugin(novikku::program_folder::init())");
        assert!(ours.is_some(), "the plugin is not registered");
        assert!(at(".plugin(tauri_plugin_fs::init())") < ours);
        assert!(ours < at(".plugin(tauri_plugin_persisted_scope::init())"));
        let live = lines.iter().filter(|line| !line.starts_with("//"));
        let grants: Vec<_> = live.filter(|line| line.contains("allow_dir")).collect();
        let known = [
            "fn allow_dir_in_scopes<R: tauri::Runtime>(app: &AppHandle<R>, dir: &PathBuf) {",
            "if let Err(e) = fs_scope.allow_directory(dir, true) {",
            "if let Err(e) = asset_protocol_scope.allow_directory(dir, true) {",
            // What the page picked, on desktop and on iOS, and Android's picker.
            "allow_dir_in_scopes(&_app, &path);",
            "allow_dir_in_scopes(&_app, &path);",
            "allow_dir_in_scopes(app, path);",
        ];
        assert_eq!(grants, known.iter().collect::<Vec<_>>());
    }
}
