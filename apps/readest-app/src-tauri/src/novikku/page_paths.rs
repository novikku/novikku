//! Four plugins take paths from the page and don't ask the file plugin's scope: they have
//! no access to it, and two of them are not ours to change. Here their commands are
//! checked before the plugin gets them. A command keeps its name and its permission, so
//! nothing changes for the page.
//!
//! The arguments are read with the plugin's own types, so that both read them alike. What
//! can't be read is refused.

use std::{borrow::Cow, io::ErrorKind, path::Path};

use percent_encoding::percent_decode_str;
use serde::de::DeserializeOwned;
use serde_json::Value;
use tauri::{
    ipc::{Invoke, InvokeBody},
    plugin::Plugin,
    webview::PageLoadPayload,
    AppHandle, Manager, RunEvent, Runtime, Url, Webview, Window,
};
use tauri_plugin_fs::FsExt;
use tauri_plugin_native_bridge::{
    BookshelfWidgetItem, CopyURIRequest, SaveImageToGalleryRequest, UpdateBookshelfWidgetRequest,
    UpdateReadingWidgetRequest,
};
use tauri_plugin_native_tts::{PlayoutControlRequest, UpdateMediaLibraryRequest};
use tauri_plugin_turso::LoadOptions;

use super::path_check::{is_forbidden, is_test_sandbox, readable};
use crate::transfer_file::{ensure_path_allowed, resolve_request, Error};

/// A command that this file doesn't know may take a path, so the plugin doesn't get it. A
/// test finds the commands that a merge adds.
const UNKNOWN: &str = "not available: this command is not classified in page_paths.rs";

/// The folder of `updater.rs`, wherever it is.
const UPDATER_FOLDER: &str = "novikku-updater";

type Check<R> = fn(&AppHandle<R>, &str, &Value) -> Result<(), String>;

/// A plugin whose commands go through `check` first.
pub struct Checked<R: Runtime, P> {
    plugin: P,
    check: Check<R>,
}

/// The database plugin: a database is a file that the page may write.
pub fn databases<R: Runtime, P: Plugin<R>>(plugin: P) -> Checked<R, P> {
    let check = check_database;
    Checked { plugin, check }
}

/// The native bridge: copies on Android and iOS, the gallery, iCloud and widget covers.
pub fn bridge<R: Runtime, P: Plugin<R>>(plugin: P) -> Checked<R, P> {
    let check = check_bridge;
    Checked { plugin, check }
}

/// Read Aloud's native player, which plays files.
pub fn speech<R: Runtime, P: Plugin<R>>(plugin: P) -> Checked<R, P> {
    let check = check_speech;
    Checked { plugin, check }
}

/// The share sheet, which on a phone also copies the file into the app's cache.
pub fn share<R: Runtime, P: Plugin<R>>(plugin: P) -> Checked<R, P> {
    let check = check_share;
    Checked { plugin, check }
}

impl<R: Runtime, P: Plugin<R>> Plugin<R> for Checked<R, P> {
    fn extend_api(&mut self, invoke: Invoke<R>) -> bool {
        let message = &invoke.message;
        let arguments = match message.payload() {
            InvokeBody::Json(arguments) => arguments,
            InvokeBody::Raw(_) => &Value::Null,
        };
        let app = message.webview_ref().app_handle();
        if let Err(error) = (self.check)(app, message.command(), arguments) {
            log::warn!("Refused {}: {error}", message.command());
            invoke.resolver.reject(error);
            return true;
        }
        self.plugin.extend_api(invoke)
    }

    // The rest is the plugin's own. Its script for the page is of a type that Tauri keeps
    // to itself, so it can't be passed on: none of the four has one, as a test checks.
    fn name(&self) -> &'static str {
        self.plugin.name()
    }
    fn initialize(
        &mut self,
        app: &AppHandle<R>,
        config: Value,
    ) -> Result<(), Box<dyn std::error::Error>> {
        self.plugin.initialize(app, config)
    }
    fn window_created(&mut self, window: Window<R>) {
        self.plugin.window_created(window)
    }
    fn webview_created(&mut self, webview: Webview<R>) {
        self.plugin.webview_created(webview)
    }
    fn on_navigation(&mut self, webview: &Webview<R>, url: &Url) -> bool {
        self.plugin.on_navigation(webview, url)
    }
    fn on_page_load(&mut self, webview: &Webview<R>, payload: &PageLoadPayload<'_>) {
        self.plugin.on_page_load(webview, payload)
    }
    fn on_event(&mut self, app: &AppHandle<R>, event: &RunEvent) {
        self.plugin.on_event(app, event)
    }
}

fn argument<T: DeserializeOwned>(arguments: &Value, name: &str) -> Result<T, String> {
    let value = arguments.get(name).cloned().unwrap_or_default();
    serde_json::from_value(value).map_err(|error| format!("invalid {name}: {error}"))
}

pub(super) fn writable<R: Runtime>(app: &AppHandle<R>, path: &str) -> Result<(), String> {
    match ensure_path_allowed(app, path) {
        Err(_) if is_test_sandbox(app, path, cfg!(feature = "webdriver")) => Ok(()),
        allowed => allowed.map(|_| ()).map_err(|error| error.to_string()),
    }
}

fn check_database<R: Runtime>(
    app: &AppHandle<R>,
    command: &str,
    arguments: &Value,
) -> Result<(), String> {
    match command {
        "load" => {
            let options: LoadOptions = argument(arguments, "options")?;
            // It opens files that a statement names, and nothing here uses it.
            if options.experimental.iter().any(|name| name == "attach") {
                return Err("not available: attach".into());
            }
            match options
                .path
                .strip_prefix("sqlite:")
                .unwrap_or(&options.path)
            {
                ":memory:" => Ok(()),
                // One that is not absolute is refused too: the app names none.
                path => writable(app, path),
            }
        }
        "execute" | "select" => check_statement(&argument::<String>(arguments, "query")?),
        "batch" => argument::<Vec<String>>(arguments, "queries")?
            .iter()
            .try_for_each(|query| check_statement(query)),
        "close" | "ping" | "get_config" => Ok(()),
        _ => Err(UNKNOWN.into()),
    }
}

/// VACUUM can write the database to a file that the statement names. The app has no use
/// for it. The plugin runs only the first statement of a text.
fn check_statement(query: &str) -> Result<(), String> {
    let mut rest = query;
    loop {
        rest = rest.trim_start_matches(|c: char| c.is_whitespace() || c == ';');
        rest = if let Some(comment) = rest.strip_prefix("--") {
            comment.split_once('\n').map_or("", |(_, rest)| rest)
        } else if let Some(comment) = rest.strip_prefix("/*") {
            comment.split_once("*/").map_or("", |(_, rest)| rest)
        } else {
            break;
        };
    }
    let word = rest.as_bytes().get(.."VACUUM".len());
    match word.is_some_and(|word| word.eq_ignore_ascii_case(b"VACUUM")) {
        true => Err("not available: VACUUM".into()),
        false => Ok(()),
    }
}

fn check_bridge<R: Runtime>(
    app: &AppHandle<R>,
    command: &str,
    arguments: &Value,
) -> Result<(), String> {
    match command {
        "copy_uri_to_path" => {
            let copy: CopyURIRequest = argument(arguments, "payload")?;
            check_source(app, &copy.uri, cfg!(target_os = "android"))?;
            writable(app, &copy.dst)?;
            // The copy may take the place of what is there.
            match Path::new(&copy.dst).is_dir() {
                true => Err(format!("is a folder: {}", copy.dst)),
                false => Ok(()),
            }
        }
        "save_image_to_gallery" => {
            let image: SaveImageToGalleryRequest = argument(arguments, "payload")?;
            readable(app, &image.src_path).map(|_| ())
        }
        "icloud_ensure_downloaded" => {
            let file: tauri_plugin_native_bridge::ICloudEnsureDownloadedRequest =
                argument(arguments, "payload")?;
            readable(app, &file.path).map(|_| ())
        }
        "update_bookshelf_widget" => {
            let widget: UpdateBookshelfWidgetRequest = argument(arguments, "payload")?;
            widget.items.iter().try_for_each(|item| match item {
                BookshelfWidgetItem::Book(book) => {
                    // iOS names the thumbnail after it.
                    if book.hash.contains(['/', '\\']) {
                        return Err(format!("not a file name: {}", book.hash));
                    }
                    check_cover(app, &book.cover_path)
                }
                BookshelfWidgetItem::Group(group) => {
                    let mut covers = group.cover_paths.iter();
                    covers.try_for_each(|cover| check_cover(app, cover))
                }
            })
        }
        "update_reading_widget" => {
            let widget: UpdateReadingWidgetRequest = argument(arguments, "payload")?;
            check_cover(app, &widget.cover_path)
        }
        // They name a file or a folder, and only the app's own code calls them.
        "install_package" | "open_web_browser" | "render_pdf_cover" => {
            Err(format!("not for the page: {command}"))
        }
        // The first one takes a file name, which the plugin checks.
        "read_share_clip_html"
        | "anki_add_notes"
        | "anki_list_decks"
        | "anki_list_note_types"
        | "anki_note_type"
        | "anki_read_deck"
        | "anki_request_permission"
        | "anki_set_entries"
        | "anki_status"
        | "anki_update_tags"
        | "anki_upgrade_note_type"
        | "auth_with_custom_tab"
        | "auth_with_safari"
        | "capture_webview_region"
        | "checkPermissions"
        | "check_permissions"
        | "clear_secure_item"
        | "clear_sync_passphrase"
        | "clip_url"
        | "cover_webview_region"
        | "get_bookshelf_widget_instances"
        | "get_external_sdcard_path"
        | "get_lookup_apps"
        | "get_reading_widget_instances"
        | "get_safe_area_insets"
        | "get_screen_brightness"
        | "get_secure_item"
        | "get_status_bar_height"
        | "get_storefront_region_code"
        | "get_sync_passphrase"
        | "get_sys_fonts_list"
        | "get_system_color_scheme"
        | "has_ambient_light_sensor"
        | "iap_fetch_products"
        | "iap_initialize"
        | "iap_is_available"
        | "iap_purchase_product"
        | "iap_restore_purchases"
        | "icloud_container_status"
        | "intercept_keys"
        | "is_eink_refresh_supported"
        | "is_sync_keychain_available"
        | "lock_screen_orientation"
        | "on_device_llm_cancel"
        | "on_device_llm_generate"
        | "on_device_llm_status"
        | "open_external_url"
        | "paper_curl"
        | "query_pen_capabilities"
        | "refresh_eink_screen"
        | "register_listener"
        | "remove_listener"
        | "requestPermissions"
        | "request_manage_storage_permission"
        | "request_permissions"
        | "select_directory"
        | "set_bookshelf_widget_catalog"
        | "set_lookup_app"
        | "set_multicast_lock"
        | "set_reading_widget_catalog"
        | "set_screen_brightness"
        | "set_screen_wake_lock"
        | "set_secure_item"
        | "set_selection_suppressed"
        | "set_sync_passphrase"
        | "set_system_ui_visibility"
        | "set_web_browser_status"
        | "show_file_picker"
        | "show_lookup_popover"
        | "start_ambient_light_updates"
        | "start_raw_drawing"
        | "stop_ambient_light_updates"
        | "stop_raw_drawing"
        | "uncover_webview_region"
        | "use_background_audio" => Ok(()),
        _ => Err(UNKNOWN.into()),
    }
}

/// A widget with no book has no cover.
fn check_cover<R: Runtime>(app: &AppHandle<R>, path: &str) -> Result<(), String> {
    match path {
        "" => Ok(()),
        path => readable(app, path).map(|_| ()),
    }
}

/// What the system's picker or another app gave us, which is mostly in no scope: the
/// system decides whether the app may read it. On Android that is a content address, and
/// a file is never read this way. On iOS it is a file, which must not be a closed one, nor
/// a folder. The system may let the app look it up only once the copy starts.
fn check_source<R: Runtime>(app: &AppHandle<R>, uri: &str, android: bool) -> Result<(), String> {
    let refused = || format!("not a source to copy: {uri}");
    if android {
        // The app's own provider, which other apps get files from, has the cache too.
        let path = percent_decode_str(uri).decode_utf8_lossy().to_lowercase();
        let open = uri.starts_with("content://") && !path.contains(UPDATER_FOLDER);
        return open.then_some(()).ok_or_else(refused);
    }
    let path = uri.strip_prefix("file://").ok_or_else(refused)?;
    let path = decode(path)?;
    let open = !is_closed(app, &path) && !Path::new(&*path).is_dir();
    open.then_some(()).ok_or_else(refused)
}

/// Whether the scope forbids `path`, or it is no path to ask about. One that the app is not
/// permitted to look up is not among the closed ones: those are the app's own.
fn is_closed<R: Runtime>(app: &AppHandle<R>, path: &str) -> bool {
    match resolve_request(path) {
        Ok(path) => is_forbidden(&app.fs_scope(), &path),
        Err(Error::Io(error)) => error.kind() != ErrorKind::PermissionDenied,
        Err(_) => true,
    }
}

fn decode(path: &str) -> Result<Cow<'_, str>, String> {
    let decoded = percent_decode_str(path).decode_utf8();
    decoded.map_err(|error| error.to_string())
}

fn check_speech<R: Runtime>(
    app: &AppHandle<R>,
    command: &str,
    arguments: &Value,
) -> Result<(), String> {
    match command {
        "update_media_library" => {
            let library: UpdateMediaLibraryRequest = argument(arguments, "payload")?;
            check_car_library(app, &library.books_json)
        }
        "playout_control" => check_player(app, argument(arguments, "payload")?),
        "checkPermissions"
        | "check_permissions"
        | "get_all_voices"
        | "init"
        | "pause"
        | "playout_enqueue"
        | "playout_position"
        | "register_listener"
        | "remove_listener"
        | "requestPermissions"
        | "request_permissions"
        | "resume"
        | "set_media_session_active"
        | "set_pitch"
        | "set_rate"
        | "set_voice"
        | "speak"
        | "stop"
        | "take_cold_playback"
        | "update_carplay_state"
        | "update_media_session_metadata"
        | "update_media_session_state" => Ok(()),
        _ => Err(UNKNOWN.into()),
    }
}

fn check_player<R: Runtime>(
    app: &AppHandle<R>,
    control: PlayoutControlRequest,
) -> Result<(), String> {
    // Audiobooks are also streamed from the user's server.
    let remote = |path: &str| {
        let scheme = path.split_once("://").map(|(scheme, _)| scheme);
        scheme.is_some_and(|scheme| {
            scheme.eq_ignore_ascii_case("http") || scheme.eq_ignore_ascii_case("https")
        })
    };
    let paths = control.path.iter().chain(control.paths.iter().flatten());
    paths
        .filter(|path| !remote(path))
        .try_for_each(|path| readable(app, path).map(|_| ()))
}

/// The books that Android Auto can play while the app is closed. One list has them all, so
/// one book in a folder that is no longer allowed must not take the others away: only what
/// is closed is refused.
fn check_car_library<R: Runtime>(app: &AppHandle<R>, books: &str) -> Result<(), String> {
    let books: Vec<Value> = serde_json::from_str(books).map_err(|error| error.to_string())?;
    for book in &books {
        for name in ["sourcePath", "configPath"] {
            let path = match book.get(name) {
                None | Some(Value::Null) => continue,
                Some(path) => path.as_str().ok_or_else(|| format!("invalid {name}"))?,
            };
            let path = path.trim();
            if path.is_empty() || path == "null" || path.starts_with("content://") {
                continue;
            }
            if is_closed(app, path) {
                return Err(Error::Forbidden(path.into()).to_string());
            }
        }
    }
    Ok(())
}

fn check_share<R: Runtime>(
    app: &AppHandle<R>,
    command: &str,
    arguments: &Value,
) -> Result<(), String> {
    match command {
        "share_file" => {
            let url: String = argument(arguments, "url")?;
            readable(app, &shared_path(&url, cfg!(target_os = "ios"))?).map(|_| ())
        }
        "share_text" => Ok(()),
        _ => Err(UNKNOWN.into()),
    }
}

/// The path that the share plugin takes out of `url`: iOS always reads it as an address,
/// Android if it says so, and the desktop systems never do. One that starts with two
/// slashes names a host to one and a folder to the other.
fn shared_path(url: &str, ios: bool) -> Result<Cow<'_, str>, String> {
    let address = url.strip_prefix("file://");
    let path = match address {
        None if !ios => url.into(),
        _ => {
            let path = address.unwrap_or(url);
            decode(path.split(['?', '#']).next().unwrap_or(path))?
        }
    };
    match path.starts_with("//") {
        true => Err(format!("not a file to share: {url}")),
        false => Ok(path),
    }
}

#[cfg(all(test, desktop))]
mod tests {
    use super::*;
    use serde_json::json;
    use std::{
        fs,
        path::PathBuf,
        sync::{Arc, Mutex},
    };
    use tauri::{
        ipc::CallbackFn,
        plugin::Builder,
        test::{get_ipc_response, mock_builder, MockRuntime, INVOKE_KEY},
        webview::InvokeRequest,
        App, WebviewWindow, WebviewWindowBuilder,
    };

    const REFUSED: &str = "not in filesystem scope";

    /// An app with the permissions of the real one, its storage in `storage`, the folder
    /// `picked` picked and `picked/Readest/Prog.app` closed. It is not
    /// in the temp folder, which the page may read.
    struct Computer {
        root: PathBuf,
        window: WebviewWindow<MockRuntime>,
        _app: App<MockRuntime>,
        /// The commands that got to a plugin that only stands in.
        reached: Arc<Mutex<Vec<String>>>,
    }
    impl Computer {
        fn new() -> Self {
            let root = super::super::path_check::new_test_folder();
            for name in [
                "storage/Readest",
                "storage/tts-cache",
                "picked/Readest/Prog.app",
                "elsewhere",
            ] {
                fs::create_dir_all(root.join(name)).unwrap();
            }
            let root = root.canonicalize().unwrap();
            let mut context: tauri::Context<MockRuntime> = tauri::generate_context!(test = true);
            context.config_mut().identifier = root.join("storage").to_string_lossy().into_owned();
            let reached = Arc::new(Mutex::new(Vec::new()));
            let stand_in = |name: &'static str| {
                let reached = reached.clone();
                Builder::<MockRuntime>::new(name)
                    .invoke_handler(move |invoke| {
                        let command = invoke.message.command().to_string();
                        reached.lock().unwrap().push(command);
                        invoke.resolver.resolve(());
                        true
                    })
                    .build()
            };
            let app = mock_builder()
                .plugin(tauri_plugin_fs::init())
                .plugin(databases(tauri_plugin_turso::init()))
                .plugin(bridge(stand_in("native-bridge")))
                .plugin(speech(stand_in("native-tts")))
                .plugin(share(stand_in("sharekit")))
                .build(context)
                .unwrap();
            let scope = app.fs_scope();
            scope.allow_directory(root.join("picked"), true).unwrap();
            let closed = root.join("picked/Readest/Prog.app");
            scope.forbid_directory(closed, true).unwrap();
            let window = WebviewWindowBuilder::new(&app, "reader-1", Default::default());
            let window = window.build().unwrap();
            Self {
                root,
                window,
                _app: app,
                reached,
            }
        }

        fn path(&self, name: &str) -> String {
            self.root.join(name).to_string_lossy().into_owned()
        }

        /// Calls a command as the window's page does.
        fn call(&self, command: &str, args: Value) -> Result<(), String> {
            let request = InvokeRequest {
                cmd: format!("plugin:{command}"),
                callback: CallbackFn(0),
                error: CallbackFn(1),
                url: self.window.url().unwrap(),
                body: InvokeBody::Json(args),
                headers: Default::default(),
                invoke_key: INVOKE_KEY.to_string(),
            };
            let answer = get_ipc_response(&self.window, request);
            answer.map(|_| ()).map_err(|error| error.to_string())
        }

        /// Whether the command got to the plugin. A refusal is ours, and the plugin
        /// doesn't hear of it.
        fn passes(&self, command: &str, args: Value) -> bool {
            self.reached.lock().unwrap().clear();
            let answer = self.call(command, args);
            let reached = !self.reached.lock().unwrap().is_empty();
            assert_eq!(answer.is_ok(), reached, "{answer:?}");
            reached
        }
    }
    impl Drop for Computer {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.root);
        }
    }

    /// Where a file is closed to the page: in no scope, in a closed folder, and there by
    /// a name with a dot.
    const CLOSED: [&str; 3] = [
        "elsewhere/a",
        "picked/Readest/Prog.app/a",
        "picked/Readest/Prog.app/.a",
    ];

    #[test]
    fn a_database_is_opened_only_where_the_scope_allows() {
        let computer = Computer::new();
        let load =
            |path: String| computer.call("turso|load", json!({ "options": { "path": path } }));
        for name in CLOSED {
            for prefix in ["", "sqlite:"] {
                let refused = load(format!("{prefix}{}", computer.path(name)));
                assert!(refused.unwrap_err().contains(REFUSED), "{name}");
                assert!(!computer.root.join(name).exists(), "{name}");
            }
        }
        for path in ["a.db", "sqlite:a.db", "sqlite:sqlite:/a.db"] {
            assert!(load(path.into()).unwrap_err().contains(REFUSED), "{path}");
        }
        // What the plugin would read from a list, too.
        let list = json!({ "options": [computer.path(CLOSED[0]), null, []] });
        assert!(computer.call("turso|load", list).is_err());
        assert!(!computer.root.join(CLOSED[0]).exists());

        // The app's data, a book's audio, and a library folder that was picked.
        for name in [
            "storage/Readest/statistics.db",
            "storage/tts-cache/cache.db",
            "picked/Readest/opds.db",
        ] {
            let db = format!("sqlite:{}", computer.path(name));
            load(db.clone()).unwrap();
            let run = |command: &str, query: &str| {
                let args = json!({ "db": db, "query": query, "values": [] });
                computer.call(&format!("turso|{command}"), args)
            };
            run("execute", "CREATE TABLE t (a)").unwrap();
            run("select", "SELECT a FROM t").unwrap();
            assert!(computer.root.join(name).exists(), "{name}");
        }
        load("sqlite::memory:".into()).unwrap();
    }

    /// `check_statement` follows the grammar of turso 0.8.4, where only VACUUM INTO names a
    /// file. When the engine is upgraded, look for others and at how it reads comments.
    #[test]
    fn a_statement_names_no_other_file() {
        let computer = Computer::new();
        let db = computer.path("storage/Readest/a.db");
        let load = |feature: &str| {
            let options = json!({ "path": db, "experimental": [feature] });
            computer.call("turso|load", json!({ "options": options }))
        };
        assert!(load("attach").is_err());
        load("index_method").unwrap();
        let copy = computer.path(CLOSED[0]);
        let run = |command: &str, query: &str| {
            let args = json!({ "db": db, "query": query, "values": [], "queries": [query] });
            computer.call(&format!("turso|{command}"), args)
        };
        run("execute", "CREATE TABLE t (vacuum)").unwrap();
        for command in ["execute", "select", "batch"] {
            for before in ["", " \n;", "-- a\n", "/* a **/;"] {
                let query = format!("{before}Vacuum INTO '{copy}'");
                let refused = run(command, &query).unwrap_err();
                assert!(refused.contains("not available"), "{command}: {refused}");
            }
            assert!(!computer.root.join(CLOSED[0]).exists());
            run(command, "INSERT INTO t VALUES ('; VACUUM INTO ''a''')").unwrap();
        }
    }

    #[test]
    fn a_copy_goes_only_where_the_page_may_write() {
        let computer = Computer::new();
        let from = format!("file://{}", computer.path("elsewhere/book.epub"));
        let copy = |uri: &str, name: &str| {
            let payload = json!({ "uri": uri, "dst": computer.path(name) });
            computer.passes(
                "native-bridge|copy_uri_to_path",
                json!({ "payload": payload }),
            )
        };
        for name in CLOSED {
            assert!(!copy(&from, name), "{name}");
        }
        for name in ["storage/a.epub", "picked/Readest/Books/a/a.epub"] {
            assert!(copy(&from, name), "{name}");
        }
        // Nor does it read what is closed.
        let closed = format!("file://{}", computer.path("picked/Readest/Prog.app/%2Ea"));
        for uri in [&closed, "file:///a/%2E%2E/b", "FILE:///a", "/a"] {
            assert!(!copy(uri, "storage/a.epub"), "{uri}");
        }
    }

    #[cfg(unix)]
    #[test]
    fn a_source_that_cannot_be_looked_up_is_not_a_closed_one() {
        use std::os::unix::fs::PermissionsExt;
        let computer = Computer::new();
        let folder = computer.root.join("elsewhere/other-app");
        fs::create_dir_all(folder.join("below")).unwrap();
        let mode = |mode| fs::set_permissions(&folder, fs::Permissions::from_mode(mode)).unwrap();
        mode(0o000);
        let uri = format!("file://{}/below/a.epub", folder.to_string_lossy());
        let answer = check_source(computer.window.app_handle(), &uri, false);
        mode(0o755);
        assert_eq!(answer, Ok(()));

        // Any other failure is one: iOS drops the slash after a file's name.
        let app = computer.window.app_handle();
        let updater = computer.root.join("storage/novikku-updater");
        fs::create_dir_all(&updater).unwrap();
        app.fs_scope().forbid_directory(&updater, true).unwrap();
        let saved = computer.path("storage/.persisted-scope");
        app.fs_scope().forbid_file(&saved).unwrap();
        for file in [saved, computer.path("storage/novikku-updater/a")] {
            fs::write(&file, "").unwrap();
            for uri in [format!("file://{file}"), format!("file://{file}/")] {
                assert!(check_source(app, &uri, false).is_err(), "{uri}");
            }
        }
    }

    #[test]
    fn a_copy_is_of_a_file_and_replaces_no_folder() {
        let computer = Computer::new();
        let copy = |from: &str, to: &str| {
            let uri = format!("file://{}", computer.path(from));
            let payload = json!({ "uri": uri, "dst": computer.path(to) });
            computer.passes(
                "native-bridge|copy_uri_to_path",
                json!({ "payload": payload }),
            )
        };
        assert!(copy("elsewhere/a.epub", "storage/a.epub"));
        assert!(!copy("elsewhere", "storage/a.epub"));
        assert!(!copy("elsewhere/a.epub", "storage/Readest"));
        assert!(!copy("elsewhere/a.epub", "storage"));
        // Nor does it tell what is a folder elsewhere.
        let payload = json!({ "uri": "file:///a", "dst": computer.path("elsewhere") });
        let answer = computer.call(
            "native-bridge|copy_uri_to_path",
            json!({ "payload": payload }),
        );
        assert!(answer.unwrap_err().contains(REFUSED));
    }

    #[test]
    fn android_copies_only_from_a_content_address() {
        let computer = Computer::new();
        let app = computer.window.app_handle();
        assert!(check_source(app, "content://media/1", true).is_ok());
        // Novikku's own provider is a source too, but not of what the updater keeps.
        let own = "content://app.novikku.fileprovider/my_cache_images";
        assert!(check_source(app, &format!("{own}/shared/a.png"), true).is_ok());
        for path in [
            "novikku-updater/a.apk",
            "%6Eovikku-updater/a",
            "a/Novikku-Updater",
        ] {
            let uri = format!("{own}/{path}");
            assert!(check_source(app, &uri, true).is_err(), "{uri}");
        }
        for uri in ["file:///storage/a", "/storage/a", "android.resource://a/1"] {
            assert!(check_source(app, uri, true).is_err(), "{uri}");
        }
    }

    #[test]
    fn the_other_commands_read_only_where_the_page_may() {
        let computer = Computer::new();
        let widget = |item: Value| {
            json!({ "payload": {
                "appWidgetId": 1, "shelfId": "a", "items": [item],
                "sectionTitle": "a", "emptyTitle": "a",
            } })
        };
        let book = |hash: &str, path: &str| {
            widget(json!({
                "type": "book", "hash": hash, "title": "a", "author": "a", "percent": 1,
                "showProgress": true, "coverPath": path,
            }))
        };
        let passes = |path: &str| {
            [
                computer.passes(
                    "native-bridge|save_image_to_gallery",
                    json!({ "payload": { "srcPath": path, "fileName": "a", "mimeType": "a" } }),
                ),
                computer.passes(
                    "native-bridge|icloud_ensure_downloaded",
                    json!({ "payload": { "path": path } }),
                ),
                computer.passes("native-bridge|update_bookshelf_widget", book("a", path)),
                computer.passes(
                    "native-bridge|update_bookshelf_widget",
                    widget(json!({
                        "type": "group", "id": "a", "groupBy": "a", "value": "a",
                        "coverPaths": [path],
                    })),
                ),
                computer.passes(
                    "native-bridge|update_reading_widget",
                    json!({ "payload": { "appWidgetId": 1, "emptyTitle": "a", "coverPath": path } }),
                ),
                computer.passes(
                    "native-tts|playout_control",
                    json!({ "payload": { "action": "load", "path": path } }),
                ),
                computer.passes(
                    "native-tts|playout_control",
                    json!({ "payload": {
                        "action": "set-next", "path": "https://a.test/1", "paths": [path],
                    } }),
                ),
                computer.passes("sharekit|share_file", json!({ "url": path })),
            ]
        };
        for name in CLOSED {
            assert_eq!(passes(&computer.path(name)), [false; 8], "{name}");
        }
        for name in ["storage/a", "picked/a", "picked/Readest/Books/a/cover.png"] {
            assert_eq!(passes(&computer.path(name)), [true; 8], "{name}");
        }

        let cover = computer.path("picked/a");
        let named = book("../a", &cover);
        assert!(!computer.passes("native-bridge|update_bookshelf_widget", named));
        // No book, no file, and a stream.
        for (command, payload) in [
            (
                "native-bridge|update_reading_widget",
                json!({ "appWidgetId": 1, "emptyTitle": "a" }),
            ),
            ("native-tts|playout_control", json!({ "action": "pause" })),
            (
                "native-tts|playout_control",
                json!({ "action": "load", "path": "HTTPS://a.test/1" }),
            ),
        ] {
            assert!(computer.passes(command, json!({ "payload": payload })));
        }
        assert!(computer.passes("sharekit|share_text", json!({ "text": "a" })));
    }

    #[test]
    fn the_car_gets_no_book_that_is_closed() {
        let computer = Computer::new();
        let passes = |key: &str, path: Value| {
            let books = json!([{ "hash": "a" }, { "hash": "b", key: path }]).to_string();
            let args = json!({ "payload": { "booksJson": books } });
            computer.passes("native-tts|update_media_library", args)
        };
        for key in ["sourcePath", "configPath"] {
            for name in &CLOSED[1..] {
                assert!(!passes(key, json!(computer.path(name))), "{name}");
            }
            for path in [json!("a"), json!("/a/../b"), json!(["/a"])] {
                assert!(!passes(key, path.clone()), "{path}");
            }
            let book = json!(computer.path("picked/Readest/Books/a/a.epub"));
            for path in [book, json!("content://a/1"), json!(null)] {
                assert!(passes(key, path.clone()), "{path}");
            }
        }
    }

    #[test]
    fn knows_the_path_that_each_system_shares() {
        let path = |url: &str, ios: bool| shared_path(url, ios).unwrap().into_owned();
        for ios in [false, true] {
            assert_eq!(path("file:///a%20b/c%23.epub", ios), "/a b/c#.epub");
            assert_eq!(path("file:///a#/Readest/b", ios), "/a");
        }
        assert_eq!(path("/a#/100%25", false), "/a#/100%25");
        assert_eq!(path("/a/%2E%2E/b?c", true), "/a/../b");
        // iOS takes the first name for a host.
        for ios in [false, true] {
            for url in [
                "//a/Readest/b",
                "file:////a/Readest/b",
                "file:///%2Fa/Readest/b",
            ] {
                assert!(shared_path(url, ios).is_err(), "{url}");
            }
        }
    }

    /// What each plugin's own list of commands (its build script's) has, a merge included.
    #[test]
    fn every_command_of_the_plugins_is_known() {
        let computer = Computer::new();
        let app = computer.window.app_handle();
        let acl = include_str!(concat!(env!("OUT_DIR"), "/acl-manifests.json"));
        let acl: Value = serde_json::from_str(acl).unwrap();
        let checks: [(&str, Check<MockRuntime>); 4] = [
            ("turso", check_database),
            ("native-bridge", check_bridge),
            ("native-tts", check_speech),
            ("sharekit", check_share),
        ];
        for (plugin, check) in checks {
            let permissions = acl[plugin]["permissions"].as_object().unwrap();
            let commands: Vec<&str> = permissions
                .values()
                .flat_map(|permission| permission["commands"]["allow"].as_array().unwrap())
                .map(|command| command.as_str().unwrap())
                .collect();
            assert!(commands.len() > 1, "{plugin}");
            for command in commands {
                let answer = check(app, command, &Value::Null);
                assert_ne!(
                    answer,
                    Err(UNKNOWN.into()),
                    "{plugin} {command}: classify it"
                );
            }
            // The next one of a merge.
            let answer = check(app, "a_new_command", &Value::Null);
            assert_eq!(answer, Err(UNKNOWN.into()), "{plugin}");
        }
        // It names a folder to download to, and is for the app's own code.
        assert!(check_bridge(app, "open_web_browser", &json!({})).is_err());
    }

    /// Linux ends a window's speech by one.
    #[test]
    fn the_plugin_gets_the_events_of_the_app() {
        let computer = Computer::new();
        let heard = Arc::new(Mutex::new(false));
        let hears = heard.clone();
        let plugin = Builder::<MockRuntime>::new("native-tts")
            .on_event(move |_, _| *hears.lock().unwrap() = true)
            .build();
        speech(plugin).on_event(computer.window.app_handle(), &RunEvent::Ready);
        assert!(*heard.lock().unwrap());
    }

    #[test]
    fn no_plugin_has_a_script_that_would_be_lost() {
        let scripts = [
            tauri_plugin_turso::init::<MockRuntime>().initialization_script_2(),
            tauri_plugin_native_bridge::init::<MockRuntime>().initialization_script_2(),
            tauri_plugin_native_tts::init::<MockRuntime>().initialization_script_2(),
            tauri_plugin_sharekit::init::<MockRuntime>().initialization_script_2(),
        ];
        assert!(scripts.iter().all(Option::is_none));
    }

    #[test]
    fn lib_rs_registers_these_plugins_checked() {
        let lines = include_str!("../lib.rs").lines().map(str::trim);
        let live: String = lines.filter(|line| !line.starts_with("//")).collect();
        let live = live.replace(",)", ")");
        for (check, plugin) in [
            ("databases", "turso"),
            ("bridge", "native_bridge"),
            ("speech", "native_tts"),
            ("share", "sharekit"),
        ] {
            let plugin = format!("tauri_plugin_{plugin}::init()");
            let checked = format!(".plugin(novikku::page_paths::{check}({plugin}))");
            assert!(live.contains(&checked), "{plugin}");
            assert_eq!(live.matches(&plugin).count(), 1, "{plugin}");
        }
    }
}
