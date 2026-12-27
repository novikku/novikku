//! What the article clipper and the page's own downloads may connect to: public
//! addresses only. Neither an address written in the link nor one its name resolves
//! to may be private, and each redirect is checked again. Kotlin and Swift have the
//! same rule for the mobile web views (`NvkPublicAddress`).

// The mobile controllers decide navigations themselves.
#![cfg_attr(mobile, allow(dead_code))]

use std::collections::HashMap;
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr, SocketAddr, ToSocketAddrs};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{mpsc, Arc, Mutex};
use std::time::Duration;
use tauri::Url;

// Shown by the page, which translates these (`src/novikku/clipErrors.ts`).
pub const REFUSED: &str = "Cannot import from a private network URL";
pub const UNKNOWN_HOST: &str = "Could not find the address of this page";
const INSECURE: &str = "This page has no secure address";
const LOOKUP_TIMEOUT: Duration = Duration::from_secs(3);

/// A tunnelling proxy on the device (fake-IP mode) answers every name with an address
/// from here, and nothing on a local network uses them.
fn is_fake_ip(ip: IpAddr) -> bool {
    matches!(ip, IpAddr::V4(ip) if ip.octets()[0] == 198 && matches!(ip.octets()[1], 18 | 19))
}

fn is_public_v4(ip: Ipv4Addr) -> bool {
    let [a, b, c, _] = ip.octets();
    !(ip.is_private()
        || ip.is_loopback()
        || ip.is_link_local()
        || ip.is_documentation()
        || a == 0
        || a >= 224
        || (a == 100 && (64..=127).contains(&b))
        || (a == 192 && b == 0 && c == 0)
        || (a == 198 && (b == 18 || b == 19)))
}

fn is_public_v6(ip: Ipv6Addr) -> bool {
    let s = ip.segments();
    let v4 = |high: u16, low: u16| Ipv4Addr::from((u32::from(high) << 16) | u32::from(low));
    match s {
        // IPv4-compatible and IPv4-mapped, `::` and `::1` among them.
        [0, 0, 0, 0, 0, 0 | 0xffff, high, low] => is_public_v4(v4(high, low)),
        // NAT64 and 6to4 lead to the IPv4 address inside.
        [0x64, 0xff9b, 0, 0, 0, 0, high, low] => is_public_v4(v4(high, low)),
        [0x2002, high, low, ..] => is_public_v4(v4(high, low)),
        // Teredo and documentation.
        [0x2001, 0 | 0xdb8, ..] => false,
        // Global unicast. Local, link-local, multicast and the rest are outside it.
        [first, ..] => first & 0xe000 == 0x2000,
    }
}

pub fn is_public(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(ip) => is_public_v4(ip),
        IpAddr::V6(ip) => is_public_v6(ip),
    }
}

/// Whether every address a name resolved to may be connected to.
fn all_public(ips: impl IntoIterator<Item = IpAddr>) -> Result<(), &'static str> {
    let mut any = false;
    for ip in ips {
        if !is_public(ip) && !is_fake_ip(ip) {
            return Err(REFUSED);
        }
        any = true;
    }
    any.then_some(()).ok_or(UNKNOWN_HOST)
}

/// The rule for what is written in the link. Returns the host.
fn check_written(url: &Url) -> Result<String, String> {
    let url = crate::browser_fetch::resource_url(url.as_str())?;
    let host = url.host_str().unwrap_or_default().to_string();
    let bare = host.trim_start_matches('[').trim_end_matches(']');
    match bare.parse::<IpAddr>() {
        Ok(ip) if !is_public(ip) => Err(REFUSED.into()),
        _ => Ok(bare.to_string()),
    }
}

fn look_up(host: &str) -> Vec<IpAddr> {
    (host, 0)
        .to_socket_addrs()
        .map(|found| found.map(|address| address.ip()).collect())
        .unwrap_or_default()
}

/// A lookup for a caller that cannot await, given up after a few seconds.
fn look_up_in_time(host: &str) -> Vec<IpAddr> {
    let (answer, found) = mpsc::channel();
    let host = host.to_string();
    std::thread::spawn(move || {
        let _ = answer.send(look_up(&host));
    });
    found.recv_timeout(LOOKUP_TIMEOUT).unwrap_or_default()
}

/// A clip that a link from outside the app started. Its name could lead the web view
/// elsewhere than it led our lookup, but a private device has no certificate for it.
fn check_scheme(url: &Url, https_only: bool) -> Result<(), &'static str> {
    if https_only && url.scheme() != "https" {
        return Err(INSECURE);
    }
    Ok(())
}

/// Whether a page may be loaded, before anything is.
pub async fn check(url: &Url, https_only: bool) -> Result<(), String> {
    check_scheme(url, https_only)?;
    let host = check_written(url)?;
    let found = tauri::async_runtime::spawn_blocking(move || look_up_in_time(&host))
        .await
        .map_err(|e| e.to_string())?;
    Ok(all_public(found)?)
}

/// Decides each navigation of a page that is being clipped, redirects included. The
/// web view asks before it connects, but looks the name up again itself, so a name
/// that changes its answer in between is not caught.
pub struct NavigationGuard<L = fn(&str) -> Vec<IpAddr>> {
    /// Where the page's text is handed over, on this device.
    capture: String,
    https_only: bool,
    look_up: L,
    known: Mutex<HashMap<String, Result<(), &'static str>>>,
}

impl NavigationGuard {
    pub fn new(capture: String, https_only: bool) -> Self {
        Self::with_lookup(capture, https_only, look_up_in_time)
    }

    /// Puts the guard on the window of a clip. The receiver gets the reason when the
    /// page itself is refused, which it can be until it has started to show.
    pub fn watch<'a, R: tauri::Runtime, M: tauri::Manager<R>>(
        self,
        window: tauri::WebviewWindowBuilder<'a, R, M>,
    ) -> (
        tauri::WebviewWindowBuilder<'a, R, M>,
        tokio::sync::mpsc::UnboundedReceiver<&'static str>,
    ) {
        let (refuse, refused) = tokio::sync::mpsc::unbounded_channel();
        let shown = Arc::new(AtomicBool::new(false));
        let is_shown = shown.clone();
        let window = window
            .on_navigation(move |url| {
                let answer = self.check(url);
                if let (Err(reason), false) = (answer, is_shown.load(Ordering::Relaxed)) {
                    let _ = refuse.send(reason);
                }
                answer.is_ok()
            })
            .on_page_load(move |_, _| shown.store(true, Ordering::Relaxed));
        (window, refused)
    }
}

impl<L: Fn(&str) -> Vec<IpAddr>> NavigationGuard<L> {
    fn with_lookup(capture: String, https_only: bool, look_up: L) -> Self {
        Self {
            capture,
            https_only,
            look_up,
            known: Mutex::default(),
        }
    }

    pub fn check(&self, url: &Url) -> Result<(), &'static str> {
        if matches!(url.scheme(), "about" | "blob" | "data") {
            return Ok(());
        }
        let mut address = url.clone();
        address.set_query(None);
        if address.as_str() == self.capture {
            return Ok(());
        }
        let host = check_written(url).map_err(|_| REFUSED)?;
        check_scheme(url, self.https_only)?;
        let mut known = self.known.lock().unwrap_or_else(|e| e.into_inner());
        *known
            .entry(host)
            .or_insert_with_key(|host| all_public((self.look_up)(host)))
    }
}

/// For a client whose requests went through `resource_url`: connects only to the
/// addresses checked here, so there is no second lookup to answer differently.
pub struct PublicResolver(fn(&str) -> Vec<IpAddr>);

impl Default for PublicResolver {
    fn default() -> Self {
        Self(look_up)
    }
}

fn connectable(host: &str, found: Vec<IpAddr>) -> Result<Vec<IpAddr>, &'static str> {
    // A private name is no target of such a client: it is the user's own proxy.
    if Url::parse(&format!("http://{host}/")).is_ok_and(|url| check_written(&url).is_err()) {
        return Ok(found);
    }
    all_public(found.iter().copied())?;
    Ok(found)
}

impl reqwest::dns::Resolve for PublicResolver {
    fn resolve(&self, name: reqwest::dns::Name) -> reqwest::dns::Resolving {
        let look_up = self.0;
        Box::pin(async move {
            let host = name.as_str().to_string();
            let found = tauri::async_runtime::spawn_blocking(move || {
                let found = look_up(&host);
                connectable(&host, found)
            })
            .await??;
            let addresses = found.into_iter().map(|ip| SocketAddr::new(ip, 0));
            Ok(Box::new(addresses) as reqwest::dns::Addrs)
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn url(value: &str) -> Url {
        Url::parse(value).unwrap()
    }

    #[test]
    fn only_public_addresses_are_public() {
        for ip in [
            "0.0.0.0",
            "10.0.0.1",
            "100.64.0.1",
            "127.0.0.1",
            "127.9.9.9",
            "169.254.169.254",
            "172.16.0.1",
            "172.31.255.255",
            "192.0.0.1",
            "192.168.1.1",
            "198.18.0.1",
            "224.0.0.1",
            "255.255.255.255",
            "::",
            "::1",
            "::7f00:1",
            "::ffff:192.168.1.1",
            "64:ff9b::a00:1",
            "2002:c0a8:101::1",
            "2001:db8::1",
            "2001::1",
            "fc00::1",
            "fd12::1",
            "fe80::1",
            "fec0::1",
            "ff02::1",
            "64:ff9b:1::1",
        ] {
            assert!(!is_public(ip.parse().unwrap()), "{ip}");
        }
        for ip in [
            "1.1.1.1",
            "93.184.216.34",
            "172.32.0.1",
            "100.128.0.1",
            "2606:4700::1111",
            "::ffff:1.1.1.1",
            "64:ff9b::101:101",
            "2002:101:101::1",
            "2a00:1450::1",
        ] {
            assert!(is_public(ip.parse().unwrap()), "{ip}");
        }
    }

    #[test]
    fn a_name_is_refused_for_any_private_answer_and_for_none() {
        let ips = |list: &[&str]| all_public(list.iter().map(|ip| ip.parse().unwrap()));
        assert_eq!(ips(&["1.1.1.1", "2606:4700::1111"]), Ok(()));
        assert_eq!(ips(&["1.1.1.1", "192.168.1.1"]), Err(REFUSED));
        assert_eq!(ips(&[]), Err(UNKNOWN_HOST));
        // What a tunnelling proxy answers for every name.
        assert_eq!(ips(&["198.18.0.7"]), Ok(()));
    }

    #[tokio::test]
    async fn a_private_address_is_refused_before_a_page_is_loaded() {
        for link in [
            "http://127.0.0.1:8080/",
            "http://2130706433/",
            "http://0x7f.1/",
            "http://[::1]/",
            "http://localhost/",
            "http://localhost./",
            "http://router/",
            "http://nas.local/",
            "http://192.168.1.1/admin",
            "http://[64:ff9b::7f00:1]/",
        ] {
            assert_eq!(
                check(&url(link), false).await,
                Err(REFUSED.into()),
                "{link}"
            );
        }
        assert!(check(&url("file:///etc/hosts"), false).await.is_err());
        assert_eq!(check(&url("http://1.1.1.1/"), false).await, Ok(()));
    }

    #[tokio::test]
    async fn the_clipper_opens_no_window_for_a_private_address() {
        use tauri::Manager;
        let app = tauri::test::mock_app();
        let main = tauri::WebviewWindowBuilder::new(&app, "main", Default::default())
            .build()
            .unwrap();
        let clip = crate::clip_url::clip_url(
            app.handle().clone(),
            main.as_ref().window(),
            "http://127.0.0.1:9/".into(),
            None,
        );
        let answer = tokio::time::timeout(Duration::from_secs(2), clip).await;
        assert_eq!(answer, Ok(Err(REFUSED.into())));
        assert_eq!(app.webview_windows().len(), 1);
    }

    #[test]
    fn every_navigation_of_a_clip_is_checked() {
        let asked = Mutex::new(Vec::new());
        let guard =
            NavigationGuard::with_lookup("http://127.0.0.1:4000/clip/abc".into(), false, |host| {
                asked.lock().unwrap().push(host.to_string());
                vec![match host {
                    "inside.example.com" => "10.0.0.5",
                    _ => "93.184.216.34",
                }
                .parse()
                .unwrap()]
            });
        for link in [
            "https://example.com/a",
            "https://example.com/b",
            "about:blank",
            "http://127.0.0.1:4000/clip/abc?d=PGh0bWw-",
        ] {
            assert!(guard.check(&url(link)).is_ok(), "{link}");
        }
        for link in [
            "http://192.168.1.1/",
            "http://127.0.0.1:4001/clip/abc",
            "http://127.0.0.1:4000/clip/other",
            "http://127.0.0.1:4000/",
            "https://inside.example.com/",
            "https://inside.example.com/again",
            "file:///etc/hosts",
            "novikku://clip?url=x",
        ] {
            assert!(guard.check(&url(link)).is_err(), "{link}");
        }
        drop(guard);
        assert_eq!(
            asked.into_inner().unwrap(),
            ["example.com", "inside.example.com"]
        );
    }

    #[tokio::test]
    async fn a_clip_from_outside_is_loaded_over_https_only() {
        assert_eq!(check(&url("https://1.1.1.1/"), true).await, Ok(()));
        assert_eq!(
            check(&url("http://1.1.1.1/"), true).await,
            Err(INSECURE.into())
        );
        let guard =
            NavigationGuard::with_lookup("http://127.0.0.1:4000/clip/abc".into(), true, |_| {
                vec![[1, 1, 1, 1].into()]
            });
        assert_eq!(guard.check(&url("https://example.com/")), Ok(()));
        assert_eq!(guard.check(&url("http://example.com/")), Err(INSECURE));
        assert_eq!(guard.check(&url("http://192.168.1.1/")), Err(REFUSED));
        assert_eq!(
            guard.check(&url("http://127.0.0.1:4000/clip/abc?d=x")),
            Ok(())
        );
    }

    /// One pass over the addresses a link or a picture can have written in it.
    #[tokio::test]
    async fn an_address_is_refused_in_every_way_to_write_it() {
        for host in [
            "[64:ff9b::c0a8:101]",
            "[2002:c0a8:101::1]",
            "[2001:0:1::1]",
            "198.18.0.7",
        ] {
            let link = format!("http://{host}/");
            assert!(crate::browser_fetch::resource_url(&link).is_err(), "{link}");
            assert_eq!(check(&url(&link), false).await, Err(REFUSED.into()));
        }
        assert!(crate::browser_fetch::resource_url("http://[2606:4700::1111]/").is_ok());
    }

    #[tokio::test]
    async fn a_download_does_not_reach_a_private_address() {
        let server = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = server.local_addr().unwrap().port();
        let client = reqwest::Client::builder()
            .no_proxy()
            .timeout(Duration::from_secs(2))
            .dns_resolver(std::sync::Arc::new(PublicResolver(|_| {
                vec![[127, 0, 0, 1].into()]
            })))
            .build()
            .unwrap();
        let answer = client
            .get(format!("http://a.example.com:{port}/"))
            .send()
            .await;
        assert!(format!("{:?}", answer.unwrap_err()).contains(REFUSED));
        let reached = tokio::time::timeout(Duration::from_millis(50), server.accept()).await;
        assert!(reached.is_err());
    }

    #[test]
    fn a_download_connects_only_to_public_addresses() {
        let at = |ip: &str| vec![ip.parse().unwrap()];
        assert_eq!(connectable("a.example.com", at("127.0.0.1")), Err(REFUSED));
        assert!(connectable("a.example.com", at("1.1.1.1")).is_ok());
        // The user's own proxy, which no link can name.
        assert!(connectable("localhost", at("127.0.0.1")).is_ok());
    }
}
