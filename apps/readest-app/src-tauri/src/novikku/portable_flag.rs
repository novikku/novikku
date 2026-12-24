//! Part of the build script: tells the native code whether the page is built as the
//! Windows portable app. Only the value `true` makes it one, as in nativeAppService.ts.

use std::{env, fs, path::Path};

const FLAG: &str = "NEXT_PUBLIC_PORTABLE_APP";
/// Where the page's build reads it when the environment doesn't have it, the strongest
/// first: `pnpm build` passes on `.env.tauri`, and Next.js reads the others.
const FILES: [&str; 5] = [
    ".env.tauri",
    ".env.production.local",
    ".env.local",
    ".env.production",
    ".env",
];

pub fn apply() {
    let app_dir = Path::new(&env::var("CARGO_MANIFEST_DIR").unwrap()).join("..");
    let is = |name: &str, value: &str| env::var(name).as_deref() == Ok(value);
    let release = is("CARGO_CFG_TARGET_OS", "windows") && is("PROFILE", "release");
    for line in instructions(&app_dir, env::var(FLAG).ok(), release) {
        println!("{line}");
    }
}

/// What to print for cargo.
fn instructions(app_dir: &Path, from_env: Option<String>, windows_release: bool) -> Vec<String> {
    let mut lines = vec![format!("cargo:rerun-if-env-changed={FLAG}")];
    let mut flag = from_env;
    for file in FILES.map(|name| app_dir.join(name)) {
        // Cargo takes a missing file for a changed one, and compiles the app again in
        // every build. That is needed where the portable app is made: a file that comes
        // after the first build would go unseen. Elsewhere it is only slow.
        if windows_release || file.exists() {
            lines.push(format!("cargo:rerun-if-changed={}", file.display()));
        }
        flag = flag.or_else(|| read_flag(&fs::read_to_string(&file).ok()?));
    }
    let flag = flag.unwrap_or_default();
    lines.push(format!("cargo:rustc-env=NVK_PORTABLE_APP={flag}"));
    lines
}

/// The last value counts, as in dotenv.
fn read_flag(text: &str) -> Option<String> {
    text.lines().rev().find_map(|line| {
        let line = line.trim();
        let line = line.strip_prefix("export ").unwrap_or(line).trim_start();
        let value = line.strip_prefix(FLAG)?.trim_start().strip_prefix('=')?;
        let value = value.split('#').next()?.trim();
        Some(value.trim_matches(['"', '\'', '`']).to_string())
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    const WATCH: &str = "cargo:rerun-if-changed=";

    #[test]
    fn sees_a_file_that_comes_after_the_first_build() {
        let app = env::temp_dir().join(format!("nvk-flag-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&app).unwrap();
        let file = app.join(".env.local");
        let watched = format!("{WATCH}{}", file.display());
        let flag = |lines: &[String]| lines.last().unwrap().clone();

        let first = instructions(&app, None, true);
        assert_eq!(flag(&first), "cargo:rustc-env=NVK_PORTABLE_APP=");
        assert!(first.contains(&watched));
        // Not in other builds: they would compile the app every time.
        assert!(!instructions(&app, None, false).contains(&watched));

        fs::write(&file, "A=1\nNEXT_PUBLIC_PORTABLE_APP=true\n").unwrap();
        for release in [true, false] {
            let then = instructions(&app, None, release);
            assert_eq!(flag(&then), "cargo:rustc-env=NVK_PORTABLE_APP=true");
            assert!(then.contains(&watched));
        }
        // The environment wins, as for the page.
        let off = instructions(&app, Some("false".into()), true);
        assert_eq!(flag(&off), "cargo:rustc-env=NVK_PORTABLE_APP=false");
        fs::remove_dir_all(&app).unwrap();
    }

    #[test]
    fn reads_the_flag_as_dotenv_does() {
        for (text, value) in [
            ("NEXT_PUBLIC_PORTABLE_APP=true", Some("true")),
            (
                " export NEXT_PUBLIC_PORTABLE_APP = \"true\" # yes",
                Some("true"),
            ),
            (
                "NEXT_PUBLIC_PORTABLE_APP=false\nNEXT_PUBLIC_PORTABLE_APP=true",
                Some("true"),
            ),
            ("NEXT_PUBLIC_PORTABLE_APP=", Some("")),
            (
                "# NEXT_PUBLIC_PORTABLE_APP=true\nNEXT_PUBLIC_PORTABLE_APPS=true",
                None,
            ),
        ] {
            assert_eq!(read_flag(text).as_deref(), value, "{text}");
        }
    }
}
