//! Installs a release that the last accepted index offers. The page names the
//! version. Everything else is decided here: the address, the file, and whether its
//! bytes are the ones the index names.
//!
//! Nothing of a download is written to disk, made executable or handed on before its
//! SHA-256 is the index's and its signature is ours, and then the same bytes in
//! memory are installed. `latest.json` is not signed. It only says where the file is
//! and brings its signature.

use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

use reqwest::{header, redirect, Client, StatusCode, Url};
use tauri::{ipc::Channel, AppHandle, Runtime};

use super::{
    accepted_index::release_folder,
    platform,
    release_index::{verify_signature, UPDATER_KEY},
    updater::{accepted, can_install},
};
use crate::transfer_file::{CONNECT_TIMEOUT, READ_TIMEOUT};

/// Where tauri-action's `latest.json` says that a file of a release is.
const ASSETS: &str = "https://api.github.com/repos/novikku/novikku/releases/assets/";

const MAX_MANIFEST_BYTES: usize = 1024 * 1024;
/// The largest installer, with Chromium in it, is a few hundred megabytes.
const MAX_UPDATE_BYTES: usize = 1024 * 1024 * 1024;
const MANIFEST_TIMEOUT: Duration = Duration::from_secs(30);
const PROGRESS_INTERVAL: Duration = Duration::from_millis(100);

#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Progress {
    downloaded: usize,
    /// None if the server doesn't say.
    total: Option<u64>,
}

/// One install at a time.
struct Installing;
static INSTALLING: AtomicBool = AtomicBool::new(false);
impl Installing {
    fn start() -> Result<Self, String> {
        match INSTALLING.swap(true, Ordering::SeqCst) {
            true => Err("an update is being installed already".into()),
            false => Ok(Self),
        }
    }
}
impl Drop for Installing {
    fn drop(&mut self) {
        INSTALLING.store(false, Ordering::SeqCst);
    }
}

#[tauri::command]
pub async fn install_release<R: Runtime>(
    app: AppHandle<R>,
    version: String,
    on_progress: Channel<Progress>,
) -> Result<(), String> {
    let _installing = Installing::start()?;
    if !can_install() {
        return Err("this installation is not updated by the app".into());
    }
    let platform = platform::key().ok_or("there are no releases for this platform")?;
    let index = accepted().ok_or("no release index was accepted yet")?;
    let build = index.build_to_install(&version, &app.package_info().version, &platform)?;

    let client = client().map_err(|error| error.to_string())?;
    let manifest = client.get(&build.manifest).timeout(MANIFEST_TIMEOUT);
    let manifest = fetch(manifest, "application/json", MAX_MANIFEST_BYTES, |_, _| ()).await?;
    let file = UpdateFile::find(&manifest, &version, &platform)?;

    let mut last = Instant::now();
    let request = client.get(file.url);
    let bytes = fetch(
        request,
        "application/octet-stream",
        MAX_UPDATE_BYTES,
        |downloaded, total| {
            if last.elapsed() >= PROGRESS_INTERVAL || Some(downloaded as u64) == total {
                last = Instant::now();
                let _ = on_progress.send(Progress { downloaded, total });
            }
        },
    )
    .await?;
    let bytes = tauri::async_runtime::spawn_blocking(move || {
        check(&bytes, &build.sha256, &file.signature, UPDATER_KEY).map(|()| bytes)
    })
    .await
    .map_err(|error| error.to_string())??;

    install(&app, &version, &platform, &build.manifest, bytes).await
}

/// A stalled server fails, and a redirect stays with GitHub, over TLS.
fn client() -> reqwest::Result<Client> {
    Client::builder()
        // GitHub's API refuses a request without one.
        .user_agent("Novikku")
        .connect_timeout(CONNECT_TIMEOUT)
        .read_timeout(READ_TIMEOUT)
        .redirect(redirect::Policy::custom(|attempt| {
            match may_follow(attempt.previous().len(), attempt.url()) {
                true => attempt.follow(),
                false => attempt.error(ELSEWHERE),
            }
        }))
        .build()
}

const ELSEWHERE: &str = "the update was redirected to another place";

fn may_follow(redirects: usize, url: &Url) -> bool {
    redirects <= 5 && is_github(url)
}

fn is_github(url: &Url) -> bool {
    url.scheme() == "https"
        && url.port().is_none()
        && url
            .host_str()
            .is_some_and(|host| host == "github.com" || host.ends_with(".githubusercontent.com"))
}

/// The body of a response, unless it is over `limit`.
async fn fetch(
    request: reqwest::RequestBuilder,
    accept: &str,
    limit: usize,
    mut progress: impl FnMut(usize, Option<u64>),
) -> Result<Vec<u8>, String> {
    let request = request.header(header::ACCEPT, accept);
    let mut response = request.send().await.map_err(|error| error.to_string())?;
    if response.status() != StatusCode::OK {
        return Err(format!("the server answered {}", response.status()));
    }
    const TOO_LARGE: &str = "the download is too large";
    let total = response.content_length();
    if total.is_some_and(|total| total > limit as u64) {
        return Err(TOO_LARGE.into());
    }
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|error| error.to_string())? {
        if bytes.len() + chunk.len() > limit {
            return Err(TOO_LARGE.into());
        }
        bytes.extend_from_slice(&chunk);
        progress(bytes.len(), total);
    }
    Ok(bytes)
}

/// The file for one platform, as a release's `latest.json` names it.
#[derive(Debug, PartialEq)]
struct UpdateFile {
    url: String,
    signature: String,
}

impl UpdateFile {
    fn find(manifest: &[u8], version: &str, platform: &str) -> Result<Self, &'static str> {
        const BROKEN: &str = "the release's latest.json is broken";
        let manifest: serde_json::Value = serde_json::from_slice(manifest).map_err(|_| BROKEN)?;
        if manifest["version"] != version {
            return Err("the release's latest.json is that of another version");
        }
        // This key and no other: the hash in the index is that of one file.
        let entry = manifest["platforms"]
            .get(platform)
            .ok_or("the release's latest.json has no file for this platform")?;
        let text = |name: &str| entry[name].as_str().map(str::to_string).ok_or(BROKEN);
        let (url, signature) = (text("url")?, text("signature")?);
        if !is_release_file(&url, version) {
            return Err("the update is at an address that is not ours");
        }
        Ok(Self { url, signature })
    }
}

/// A plain name in the release's own files, or a file's number in GitHub's API.
fn is_release_file(url: &str, version: &str) -> bool {
    if let Some(name) = url.strip_prefix(&release_folder(version)) {
        let plain = |b: u8| b.is_ascii_alphanumeric() || b"._-".contains(&b);
        return !name.is_empty() && !name.starts_with('.') && name.bytes().all(plain);
    }
    url.strip_prefix(ASSETS)
        .is_some_and(|id| !id.is_empty() && id.bytes().all(|b| b.is_ascii_digit()))
}

fn check(bytes: &[u8], sha256: &str, signature: &str, key: &str) -> Result<(), &'static str> {
    if localsend::crypto::hash::sha256_hex(bytes) != sha256 {
        return Err("the download is not the file that the release index names");
    }
    if !verify_signature(bytes, signature, key) {
        return Err("the download has no valid signature");
    }
    Ok(())
}

/// Writes a verified update as a file of its own, then makes it visible at once.
#[cfg(any(
    target_os = "windows",
    target_os = "linux",
    target_os = "android",
    test
))]
fn write_whole(file: &std::path::Path, bytes: &[u8], executable: bool) -> std::io::Result<()> {
    use std::io::Write;
    let part = file.with_extension(format!("{}.part", uuid::Uuid::new_v4()));
    let write = || {
        // Not over a file, or through a link, that someone put there.
        let mut open = std::fs::OpenOptions::new();
        let mut target = open.write(true).create_new(true).open(&part)?;
        target.write_all(bytes)?;
        #[cfg(unix)]
        if executable {
            use std::os::unix::fs::PermissionsExt;
            target.set_permissions(std::fs::Permissions::from_mode(0o755))?;
        }
        #[cfg(not(unix))]
        let _ = executable;
        target.sync_all()?;
        drop(target);
        std::fs::rename(&part, file)
    };
    write().inspect_err(|_| {
        let _ = std::fs::remove_file(&part);
    })
}

#[cfg(target_os = "android")]
async fn install<R: Runtime>(
    app: &AppHandle<R>,
    version: &str,
    platform: &str,
    _manifest: &str,
    bytes: Vec<u8>,
) -> Result<(), String> {
    use tauri_plugin_native_bridge::{InstallPackageRequest, NativeBridgeExt};

    let text = |error: std::io::Error| error.to_string();
    let folder = super::updater::download_folder(app).map_err(|error| error.to_string())?;
    // The APK of an earlier update, which the system had no use for any more.
    let _ = std::fs::remove_dir_all(&folder);
    std::fs::create_dir_all(&folder).map_err(text)?;
    let abi = platform.trim_start_matches("android-");
    let file = folder.join(format!("Novikku_{version}_{abi}.apk"));
    write_whole(&file, &bytes, false).map_err(text)?;
    drop(bytes);
    let path = file.to_string_lossy().into_owned();
    let answer = app
        .native_bridge()
        .install_package(InstallPackageRequest { path })
        .map_err(|error| error.to_string())?;
    match answer.success {
        true => Ok(()),
        false => Err(answer.error.unwrap_or_default()),
    }
}

#[cfg(desktop)]
async fn install<R: Runtime>(
    app: &AppHandle<R>,
    version: &str,
    platform: &str,
    manifest: &str,
    bytes: Vec<u8>,
) -> Result<(), String> {
    #[cfg(target_os = "linux")]
    if platform.ends_with("-appimage") {
        // As Readest does: beside the running one, which may be anywhere.
        use tauri::Manager;
        let folder = app.path().desktop_dir().map_err(|e| e.to_string())?;
        let arch = std::env::consts::ARCH;
        let file = folder.join(format!("Novikku_{version}_{arch}.AppImage"));
        write_whole(&file, &bytes, true).map_err(|e| e.to_string())?;
        // Out of this process's session, so that it outlives it.
        let mut command = std::process::Command::new("setsid");
        command.arg(&file).spawn().map_err(|e| e.to_string())?;
        app.exit(0);
        return Ok(());
    }
    #[cfg(target_os = "windows")]
    if platform.ends_with("-portable") {
        let exe = std::env::current_exe().map_err(|e| e.to_string())?;
        let folder = exe.parent().ok_or("the app has no folder")?;
        let arch = match std::env::consts::ARCH {
            "x86_64" => "x64",
            _ => "arm64",
        };
        let file = folder.join(format!("Novikku_{version}_{arch}-portable.exe"));
        write_whole(&file, &bytes, true).map_err(|e| e.to_string())?;
        let mut command = std::process::Command::new(&file);
        command.spawn().map_err(|e| e.to_string())?;
        app.exit(0);
        return Ok(());
    }
    with_plugin(app, version, platform, manifest, bytes).await
}

/// macOS and the Windows installer: Tauri's updater replaces the app. It hands out
/// its installer only after a check of its own, whose answer is used for nothing: the
/// bytes to install are the ones verified above. The exact platform key keeps it from
/// looking for another entry, and the range keeps a huge answer out of memory.
#[cfg(desktop)]
async fn with_plugin<R: Runtime>(
    app: &AppHandle<R>,
    version: &str,
    platform: &str,
    manifest: &str,
    bytes: Vec<u8>,
) -> Result<(), String> {
    use tauri_plugin_updater::UpdaterExt;

    let text = |error: tauri_plugin_updater::Error| error.to_string();
    let endpoint = Url::parse(manifest).map_err(|error| error.to_string())?;
    let wanted = version.to_string();
    let update = app
        .updater_builder()
        .endpoints(vec![endpoint])
        .map_err(text)?
        .target(platform)
        .header("Range", format!("bytes=0-{}", MAX_MANIFEST_BYTES - 1))
        .map_err(text)?
        .timeout(MANIFEST_TIMEOUT)
        // As in `client`, but for the plugin's own version of reqwest.
        .configure_client(|client| {
            use localsend::reqwest::redirect::Policy;
            client
                .connect_timeout(CONNECT_TIMEOUT)
                .read_timeout(READ_TIMEOUT)
                .redirect(Policy::custom(|attempt| {
                    match may_follow(attempt.previous().len(), attempt.url()) {
                        true => attempt.follow(),
                        false => attempt.error(ELSEWHERE),
                    }
                }))
        })
        .version_comparator(move |_, release| release.version.to_string() == wanted)
        .build()
        .map_err(text)?
        .check()
        .await
        .map_err(text)?
        .ok_or("the release's latest.json is that of another version")?;
    update.install(bytes).map_err(text)?;
    app.restart()
}

#[cfg(test)]
mod tests {
    use super::super::accepted_index::tests::Folder;
    use super::*;
    use serde_json::json;
    use std::io::{Read, Write};
    use std::net::TcpListener;

    // Any signed bytes will do as an update: the test index and its signature.
    const FILE: &[u8] = include_bytes!("fixtures/release-index/index.json.txt");
    const SIGNATURE: &str = include_str!("fixtures/release-index/index.json.sig");
    const OTHER_SIGNATURE: &str = include_str!("fixtures/release-index/index.json.other-key.sig");
    const OTHER_FILE: &[u8] = include_bytes!("fixtures/release-index/other-kind.txt");
    const OTHER_FILE_SIGNATURE: &str = include_str!("fixtures/release-index/other-kind.txt.sig");
    const KEY: &str = include_str!("fixtures/release-index/throwaway-test-key.pub");

    fn sha256(bytes: &[u8]) -> String {
        localsend::crypto::hash::sha256_hex(bytes)
    }

    #[test]
    fn hashes_as_the_script_writes_it() {
        assert_eq!(
            sha256(b"abc"),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
    }

    #[test]
    fn takes_a_file_only_with_the_hash_and_a_signature() {
        assert_eq!(check(FILE, &sha256(FILE), SIGNATURE, KEY), Ok(()));
        // An older build, which has a good signature of its own.
        assert_eq!(
            check(OTHER_FILE, &sha256(FILE), OTHER_FILE_SIGNATURE, KEY),
            Err("the download is not the file that the release index names")
        );
        let unsigned = Err("the download has no valid signature");
        for signature in ["", OTHER_SIGNATURE, OTHER_FILE_SIGNATURE] {
            assert_eq!(check(FILE, &sha256(FILE), signature, KEY), unsigned);
        }
        assert_eq!(check(FILE, &sha256(FILE), SIGNATURE, UPDATER_KEY), unsigned);
    }

    fn manifest(version: &str, url: &str) -> Vec<u8> {
        let entry = json!({ "url": url, "signature": "c2ln" });
        json!({ "version": version, "platforms": { "windows-x86_64-nsis": entry } })
            .to_string()
            .into_bytes()
    }

    #[test]
    fn finds_the_file_under_the_exact_key_and_version() {
        let url = release_folder("0.1.1") + "Novikku_0.1.1_x64-setup.exe";
        let good = manifest("0.1.1", &url);
        let find = |platform| UpdateFile::find(&good, "0.1.1", platform);
        assert_eq!(find("windows-x86_64-nsis").unwrap().url, url);
        for other in ["windows-x86_64", "windows-x86_64-portable", ""] {
            assert_eq!(
                find(other),
                Err("the release's latest.json has no file for this platform")
            );
        }
        assert_eq!(
            UpdateFile::find(&good, "0.1.2", "windows-x86_64-nsis"),
            Err("the release's latest.json is that of another version")
        );
        let elsewhere = manifest("0.1.1", "https://updates.invalid/a.exe");
        assert_eq!(
            UpdateFile::find(&elsewhere, "0.1.1", "windows-x86_64-nsis"),
            Err("the update is at an address that is not ours")
        );
        for broken in ["", "[]", "<html>", r#"{"version":"0.1.1"}"#] {
            let found = UpdateFile::find(broken.as_bytes(), "0.1.1", "windows-x86_64-nsis");
            assert!(found.is_err(), "{broken}");
        }
    }

    #[test]
    fn takes_files_of_our_releases_only() {
        let folder = release_folder("0.1.1");
        let good = [
            format!("{folder}Novikku_0.1.1_arm64.apk"),
            format!("{ASSETS}123456"),
        ];
        for url in &good {
            assert!(is_release_file(url, "0.1.1"), "{url}");
        }
        for url in [
            folder.clone(),
            format!("{folder}../v0.1.0/a.apk"),
            format!("{folder}..%2fv0.1.0%2fa.apk"),
            format!("{folder}a.apk?x"),
            format!("{folder}.hidden"),
            release_folder("0.1.0") + "a.apk",
            folder.replace("https", "http") + "a.apk",
            folder.replace("github.com", "github.com@updates.invalid") + "a.apk",
            "https://updates.invalid/a.apk".to_string(),
            ASSETS.to_string(),
            format!("{ASSETS}12/../../../../other/other/releases/assets/1"),
        ] {
            assert!(!is_release_file(&url, "0.1.1"), "{url}");
        }
    }

    #[test]
    fn follows_redirects_to_github_only() {
        let allowed = |url: &str| may_follow(1, &Url::parse(url).unwrap());
        assert!(allowed("https://release-assets.githubusercontent.com/a"));
        assert!(allowed("https://github.com/novikku/novikku"));
        for url in [
            "http://github.com/a",
            "https://github.com:8443/a",
            "https://updates.invalid/a",
            "https://evilgithubusercontent.com/a",
            "https://github.com.updates.invalid/a",
            "https://github.com@updates.invalid/a",
        ] {
            assert!(!allowed(url), "{url}");
        }
        assert!(!may_follow(6, &Url::parse("https://github.com/a").unwrap()));
    }

    /// Answers one request with `response`, on this machine.
    fn serve(response: Vec<u8>) -> String {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let address = format!("http://{}", listener.local_addr().unwrap());
        std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let _ = stream.read(&mut [0; 4096]);
            let _ = stream.write_all(&response);
        });
        address
    }

    fn get(head: &str, body: &[u8], limit: usize) -> Result<Vec<u8>, String> {
        let response = [format!("HTTP/1.1 {head}\r\n\r\n").as_bytes(), body].concat();
        let request = client().unwrap().get(serve(response));
        tauri::async_runtime::block_on(fetch(request, "*/*", limit, |_, _| ()))
    }

    #[test]
    fn stops_a_download_that_is_too_large() {
        let too_large = Err("the download is too large".to_string());
        let body = [b'a'; 100];
        assert_eq!(
            get("200 OK\r\ncontent-length: 100", &body, 100),
            Ok(body.to_vec())
        );
        assert_eq!(get("200 OK\r\ncontent-length: 100", &body, 99), too_large);
        // The server says nothing about the length.
        assert_eq!(get("200 OK\r\nconnection: close", &body, 99), too_large);
        assert_eq!(
            get("200 OK\r\nconnection: close", &body, 100),
            Ok(body.to_vec())
        );
    }

    #[test]
    fn fails_on_any_other_answer() {
        for head in ["404 Not Found\r\ncontent-length: 0", "204 No Content"] {
            assert!(get(head, b"", 100).is_err(), "{head}");
        }
        // Refused as a redirect, and not because nobody answers there.
        for elsewhere in ["https://updates.invalid/", "http://127.0.0.1:9/"] {
            let head = format!("302 Found\r\nlocation: {elsewhere}\r\ncontent-length: 0");
            let error = get(&head, b"", 100).unwrap_err();
            assert!(error.contains("redirect"), "{error}");
        }
        // Cut off before its end.
        assert!(get("200 OK\r\ncontent-length: 100", b"half", 100).is_err());
    }

    #[test]
    fn writes_the_file_whole() {
        let folder = Folder::new();
        std::fs::create_dir_all(&folder.0).unwrap();
        let file = folder.0.join("Novikku_0.1.1_arm64.apk");
        std::fs::write(&file, "older").unwrap();
        write_whole(&file, FILE, true).unwrap();
        assert_eq!(std::fs::read(&file).unwrap(), FILE);
        assert_eq!(std::fs::read_dir(&folder.0).unwrap().count(), 1);
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = std::fs::metadata(&file).unwrap().permissions().mode();
            assert_eq!(mode & 0o111, 0o111);
        }
        // Nothing is left of a write that failed.
        assert!(write_whole(&folder.0.join("missing/a"), FILE, false).is_err());
        assert_eq!(std::fs::read_dir(&folder.0).unwrap().count(), 1);
    }

    #[test]
    fn installs_one_update_at_a_time() {
        let first = Installing::start().unwrap();
        assert!(Installing::start().is_err());
        drop(first);
        assert!(Installing::start().is_ok());
    }
}
