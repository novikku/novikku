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
    let windows = env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("windows");
    for line in instructions(&app_dir, env::var(FLAG).ok(), windows) {
        println!("{line}");
    }
}

/// What to print for cargo.
fn instructions(app_dir: &Path, from_env: Option<String>, windows: bool) -> Vec<String> {
    if !windows {
        // Nothing to watch either: a change would compile the app again for no reason.
        return vec!["cargo:rustc-env=NVK_PORTABLE_APP=".into()];
    }
    let mut lines = vec![format!("cargo:rerun-if-env-changed={FLAG}")];
    let mut flag = from_env;
    for file in FILES.map(|name| app_dir.join(name)) {
        // Cargo takes a missing file for a changed one, and would compile the app again in
        // every build. The workflows write `.env.local` before their first build.
        if file.exists() {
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

    #[test]
    fn only_a_windows_build_reads_and_watches_the_files() {
        let app = env::temp_dir().join(format!("nvk-flag-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&app).unwrap();
        let file = app.join(".env.local");
        fs::write(&file, "A=1\nNEXT_PUBLIC_PORTABLE_APP=true\n").unwrap();
        let of = |from_env: Option<&str>, windows| {
            instructions(&app, from_env.map(str::to_string), windows)
        };

        let env = "cargo:rerun-if-env-changed=NEXT_PUBLIC_PORTABLE_APP";
        let watched = format!("cargo:rerun-if-changed={}", file.display());
        let flag = |value: &str| format!("cargo:rustc-env=NVK_PORTABLE_APP={value}");
        assert_eq!(of(None, true), [env, &watched, &flag("true")]);
        // The environment wins, as for the page.
        assert_eq!(of(Some("false"), true), [env, &watched, &flag("false")]);
        for from_env in [None, Some("true")] {
            assert_eq!(of(from_env, false), [flag("")]);
        }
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
