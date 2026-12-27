//! What a log may say of a link or a file from outside the app: the TypeScript, Kotlin
//! and Swift helpers do the same (`logUrl`, `nvkLogUrl`, `nvkLogURL`).

use std::path::Path;

/// Scheme, host and path of an address, or a file's path. A link can carry a sign-in
/// answer in its query or its fragment, or a login before the host.
pub fn log_link(link: &Path) -> String {
    let text = link.to_string_lossy();
    let kept = text.split(['?', '#']).next().unwrap_or_default();
    let Some((scheme, rest)) = kept.split_once(':').filter(|(s, _)| s.len() > 1) else {
        return kept.to_string();
    };
    match rest.strip_prefix("//") {
        Some(rest) => {
            let (authority, path) = rest.split_at(rest.find('/').unwrap_or(rest.len()));
            let host = authority.rsplit('@').next().unwrap_or_default();
            format!("{scheme}://{host}{path}")
        }
        None if rest.starts_with('/') => format!("{scheme}:{rest}"),
        // `scheme:text`: the text can be anything.
        None => format!("{scheme}:"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_scheme_host_and_path_only() {
        for (link, line) in [
            (
                "opds://authorize/?state=SECRET#access_token=SECRET",
                "opds://authorize/",
            ),
            (
                "novikku://neodb-callback?code=SECRET",
                "novikku://neodb-callback",
            ),
            (
                "com.example.app:/oauthredirect?code=SECRET",
                "com.example.app:/oauthredirect",
            ),
            (
                "https://user:SECRET@example.com/a?b",
                "https://example.com/a",
            ),
            ("mailto:SECRET", "mailto:"),
            ("/books/a.epub", "/books/a.epub"),
            ("C:\\books\\a.epub", "C:\\books\\a.epub"),
        ] {
            assert_eq!(log_link(Path::new(link)), line);
        }
    }
}
