//! What is handed to another program to open is a web address, and nothing else.

use tauri::Url;

/// The address in `text` as the parser writes it, so that it starts with its scheme.
pub fn parse(text: &str) -> Result<Url, String> {
    let address = Url::parse(text).map_err(|error| format!("not a web address: {error}"))?;
    match address.scheme() {
        "http" | "https" => Ok(address),
        scheme => Err(format!("not a web address: {scheme}")),
    }
}
