//! The key under which this installation finds its update, in the release index and
//! in a release's `latest.json`: one for each kind of installer, because the index
//! has one hash for each. `PLATFORM_KEYS` in `scripts/nvk-release-index.mjs` is the
//! same list.

#[cfg(any(target_os = "windows", test))]
use tauri::utils::config::BundleType;

/// How the app got onto the device, where a system has more than one way.
#[derive(Clone, Copy, Debug, PartialEq)]
#[allow(dead_code)] // No system has all of them.
enum Package {
    AppImage,
    Deb,
    Rpm,
    Nsis,
    Portable,
    /// The system has one way only, or this one is not released by us.
    Other,
}

/// `os` and `arch` as in `std::env::consts`.
fn key_for(os: &str, arch: &str, package: Package) -> Option<String> {
    let suffix = match (os, package) {
        // One APK for each group of ABIs. The arch is that of the loaded library.
        ("android", _) => {
            let abi = match arch {
                "aarch64" => "arm64",
                "arm" => "armv7",
                "x86" | "x86_64" => "legacy",
                _ => return None,
            };
            return Some(format!("android-{abi}"));
        }
        ("macos", _) => "",
        ("ios", _) => "-ipa",
        ("linux", Package::AppImage) => "-appimage",
        ("linux", Package::Deb) => "-deb",
        ("linux", Package::Rpm) => "-rpm",
        ("windows", Package::Nsis) => "-nsis",
        ("windows", Package::Portable) => "-portable",
        _ => return None,
    };
    let os = if os == "macos" { "darwin" } else { os };
    match (os, arch) {
        (_, "aarch64") | ("darwin" | "linux" | "windows", "x86_64") => {
            Some(format!("{os}-{arch}{suffix}"))
        }
        _ => None,
    }
}

/// The key of this installation, or none if we release nothing for it.
pub fn key() -> Option<String> {
    key_for(std::env::consts::OS, std::env::consts::ARCH, package())
}

#[cfg(target_os = "windows")]
fn package() -> Package {
    let portable = super::program_folder::portable();
    windows_package(portable, tauri::utils::platform::bundle_type())
}

/// One that neither is built as the portable app nor says which installer it came from
/// is only told about updates.
#[cfg(any(target_os = "windows", test))]
fn windows_package(portable: bool, installer: Option<BundleType>) -> Package {
    match installer {
        _ if portable => Package::Portable,
        Some(BundleType::Nsis) => Package::Nsis,
        _ => Package::Other,
    }
}

#[cfg(target_os = "linux")]
fn package() -> Package {
    use tauri::utils::{config::BundleType, platform::bundle_type};
    let mounted = || {
        std::env::current_exe().is_ok_and(|path| path.to_string_lossy().contains("/tmp/.mount_"))
    };
    if std::env::var_os("APPIMAGE").is_some() || mounted() {
        return Package::AppImage;
    }
    match bundle_type() {
        Some(BundleType::Deb) => Package::Deb,
        Some(BundleType::Rpm) => Package::Rpm,
        _ => Package::Other,
    }
}

#[cfg(not(any(target_os = "windows", target_os = "linux")))]
fn package() -> Package {
    Package::Other
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::BTreeSet;

    // release-index-script.test.ts reads this list and compares it with the script's.
    const KEYS: [&str; 16] = [
        "android-arm64",
        "android-armv7",
        "android-legacy",
        "darwin-aarch64",
        "darwin-x86_64",
        "ios-aarch64-ipa",
        "linux-aarch64-appimage",
        "linux-aarch64-deb",
        "linux-aarch64-rpm",
        "linux-x86_64-appimage",
        "linux-x86_64-deb",
        "linux-x86_64-rpm",
        "windows-aarch64-nsis",
        "windows-aarch64-portable",
        "windows-x86_64-nsis",
        "windows-x86_64-portable",
    ];

    #[test]
    fn names_exactly_the_keys_of_the_index() {
        use Package::*;
        let mut found = BTreeSet::new();
        for os in ["android", "ios", "linux", "macos", "windows", "freebsd"] {
            for arch in ["aarch64", "arm", "x86", "x86_64", "riscv64"] {
                for package in [AppImage, Deb, Rpm, Nsis, Portable, Other] {
                    found.extend(key_for(os, arch, package));
                }
            }
        }
        assert_eq!(found.iter().map(String::as_str).collect::<Vec<_>>(), KEYS);
    }

    #[test]
    fn only_the_build_decides_that_the_app_is_portable() {
        let nsis = Some(BundleType::Nsis);
        assert_eq!(windows_package(false, None), Package::Other);
        assert_eq!(windows_package(false, nsis.clone()), Package::Nsis);
        assert_eq!(
            windows_package(false, Some(BundleType::Msi)),
            Package::Other
        );
        for installer in [None, nsis] {
            assert_eq!(windows_package(true, installer), Package::Portable);
        }
    }

    #[test]
    fn keeps_the_installers_apart() {
        let key = |package| key_for("linux", "x86_64", package);
        assert_eq!(key(Package::Deb).as_deref(), Some("linux-x86_64-deb"));
        assert_eq!(key(Package::Rpm).as_deref(), Some("linux-x86_64-rpm"));
        assert_eq!(key(Package::Other), None);
        assert_eq!(key_for("windows", "x86_64", Package::Other), None);
        assert_eq!(key_for("windows", "x86", Package::Nsis), None);
    }
}
