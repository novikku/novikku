//! What a backup reads and a restore writes is checked file by file: a folder that is
//! allowed can hold a path that is forbidden.
//!
//! The page reads the archive's list of files itself and checks its sizes and names. The
//! extractor opens the archive again with another reader, so the page passes what it checked
//! and the extractor takes only the same entries.

use std::io::{self, ErrorKind, Read, Seek, Write};
use std::path::Path;

use tauri::{AppHandle, Runtime};
use zip::{result::ZipError, ZipArchive};

use crate::transfer_file::ensure_path_allowed;

/// Refuses all of `names`, which are paths below `folder`, if one of them is refused.
pub fn ensure_allowed<'a, R: Runtime>(
    app: &AppHandle<R>,
    folder: &str,
    names: impl Iterator<Item = &'a String>,
) -> Result<(), String> {
    for name in names {
        ensure_path_allowed(app, &Path::new(folder).join(name).to_string_lossy())
            .map_err(|error| format!("{name}: {error}"))?;
    }
    Ok(())
}

/// What the archive's list of files says of an entry, as the page read and checked it.
#[derive(Clone, Copy, Debug, PartialEq, serde::Deserialize)]
pub struct EntryCheck {
    /// Uncompressed, in bytes.
    pub size: u64,
    pub crc32: u32,
}

/// Refuses all of `names` if one of them is, in this reader, not the entry the page checked.
/// `checks` holds one for each name, in the same order.
pub fn ensure_checked<R: Read + Seek>(
    archive: &ZipArchive<R>,
    names: &[String],
    checks: &[EntryCheck],
) -> Result<(), String> {
    if names.len() != checks.len() {
        return Err("not every entry was checked".into());
    }
    for (name, check) in names.iter().zip(checks) {
        let index = archive
            .index_for_name(name)
            .ok_or_else(|| format!("{name}: not in the archive"))?;
        let entry = archive
            .by_index_data(index)
            .map_err(|error| format!("{name}: {error}"))?;
        let found = EntryCheck {
            size: entry.size(),
            crc32: entry.crc32(),
        };
        if found != *check {
            return Err(format!("{name}: not the entry that was checked"));
        }
    }
    Ok(())
}

/// Copies an entry, never more of it than the page checked. Without a check, as Readest does.
pub fn copy_entry(
    entry: &mut impl Read,
    out: &mut impl Write,
    check: Option<&EntryCheck>,
) -> io::Result<()> {
    let Some(check) = check else {
        return io::copy(entry, out).map(|_| ());
    };
    let wrong_size = || io::Error::new(ErrorKind::InvalidData, "not of its declared size");
    let mut buffer = vec![0; 64 * 1024];
    let mut left = check.size;
    // Read to the end, where the zip reader compares the checksum.
    loop {
        let read = match entry.read(&mut buffer) {
            Ok(0) => break,
            Ok(read) => read,
            Err(error) if error.kind() == ErrorKind::Interrupted => continue,
            Err(error) => return Err(error),
        };
        left = left.checked_sub(read as u64).ok_or_else(wrong_size)?;
        out.write_all(&buffer[..read])?;
    }
    if left > 0 {
        return Err(wrong_size());
    }
    Ok(())
}

/// Whether a copy failed on the bytes of the entry. An error of the drive it is read from or
/// written to has the system's code: it stops the extraction instead.
pub fn is_damage(error: &io::Error) -> bool {
    use ErrorKind::{InvalidData, InvalidInput, UnexpectedEof};
    error.raw_os_error().is_none()
        && matches!(error.kind(), InvalidData | InvalidInput | UnexpectedEof)
}

/// Deflate64, which the page reads and this reader does not.
const DEFLATE64: u16 = 9;

/// `is_damage`, for an entry that can't be opened. One that neither reader can open, such
/// as an encrypted one, counts as damaged, as it does for the page.
pub fn is_damaged_archive(error: &ZipError) -> bool {
    match error {
        ZipError::Io(error) => is_damage(error),
        ZipError::CompressionMethodNotSupported(method) => *method != DEFLATE64,
        ZipError::InvalidArchive(_)
        | ZipError::UnsupportedArchive(_)
        | ZipError::InvalidPassword => true,
        _ => false,
    }
}

#[cfg(test)]
mod tests {
    use super::{copy_entry, is_damage, EntryCheck};
    use crate::backup_zip::{extract_backup_zip, write_backup_zip, BackupEntry};
    use std::fs;
    use std::io::{Cursor, Read, Write};
    use std::path::{Path, PathBuf};
    use tauri::{
        async_runtime::block_on,
        ipc::Channel,
        test::{mock_builder, mock_context, noop_assets, MockRuntime},
        App,
    };
    use tauri_plugin_fs::FsExt;
    use zip::{write::SimpleFileOptions, CompressionMethod, ZipArchive, ZipWriter};

    const BOOK: &str = "Readest/Books/hash/b.epub";
    /// Forbidden by the plugin that writes it.
    const SAVED_SCOPE: &str = ".persisted-scope";

    struct Folder(PathBuf);
    impl Drop for Folder {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    /// An app whose storage is `storage` in the folder, with the folder `picked` picked
    /// and `picked/Prog.app` closed.
    fn app() -> (App<MockRuntime>, Folder) {
        let name = format!("nvk-backup-{}", uuid::Uuid::new_v4());
        let folder = Folder(std::env::temp_dir().join(name));
        for name in ["storage", "picked/Prog.app"] {
            fs::create_dir_all(folder.0.join(name)).unwrap();
        }
        let mut context = mock_context(noop_assets());
        let storage = folder.0.join("storage");
        context.config_mut().identifier = storage.to_string_lossy().into_owned();
        let app = mock_builder()
            .plugin(tauri_plugin_fs::init())
            .plugin(tauri_plugin_persisted_scope::init())
            .build(context)
            .unwrap();
        let scope = app.fs_scope();
        let picked = folder.0.join("picked");
        scope.allow_directory(&picked, true).unwrap();
        scope
            .forbid_directory(picked.join("Prog.app"), true)
            .unwrap();
        (app, folder)
    }

    fn text(path: PathBuf) -> String {
        path.to_string_lossy().into_owned()
    }

    fn write(
        app: &App<MockRuntime>,
        zip: PathBuf,
        from: PathBuf,
        names: &[&str],
    ) -> Result<(), String> {
        let entry = |name: &&str| BackupEntry {
            name: name.to_string(),
            content: None,
        };
        let entries = names.iter().map(entry).collect();
        let progress = Channel::new(|_| Ok(()));
        block_on(write_backup_zip(
            app.handle().clone(),
            text(zip),
            text(from),
            entries,
            progress,
        ))
    }

    /// Extracts through the command.
    fn extract(
        app: &App<MockRuntime>,
        zip: &Path,
        into: &Path,
        names: &[&str],
        checks: &[EntryCheck],
    ) -> Result<Vec<String>, String> {
        block_on(extract_backup_zip(
            app.handle().clone(),
            text(zip.to_path_buf()),
            text(into.to_path_buf()),
            names.iter().map(|name| name.to_string()).collect(),
            checks.to_vec(),
            Channel::new(|_| Ok(())),
        ))
    }

    /// An archive of these files, in this order.
    fn archive(files: &[(&str, &[u8])]) -> Vec<u8> {
        let mut writer = ZipWriter::new(Cursor::new(Vec::new()));
        for (name, content) in files {
            writer
                .start_file(*name, SimpleFileOptions::default())
                .unwrap();
            writer.write_all(content).unwrap();
        }
        writer.finish().unwrap().into_inner()
    }

    /// What the list of files says of each entry, in its order.
    fn listed(zip: &[u8]) -> Vec<EntryCheck> {
        let archive = ZipArchive::new(Cursor::new(zip)).unwrap();
        let check = |index| {
            let entry = archive.by_index_data(index).unwrap();
            EntryCheck {
                size: entry.size(),
                crc32: entry.crc32(),
            }
        };
        (0..archive.len()).map(check).collect()
    }

    /// Replaces every occurrence with as many bytes.
    fn replaced(mut bytes: Vec<u8>, from: &[u8], to: &[u8]) -> Vec<u8> {
        assert_eq!(from.len(), to.len());
        let mut found = 0;
        for at in 0..=bytes.len() - from.len() {
            if bytes[at..].starts_with(from) {
                bytes[at..at + to.len()].copy_from_slice(to);
                found += 1;
            }
        }
        assert!(found > 0);
        bytes
    }

    const A: &str = "hash/a.epub";
    const B: &str = "hash/b.epub";

    #[test]
    fn an_entry_that_is_not_the_one_checked_refuses_the_call() {
        // Two entries of one name, which differ in size, or only in their bytes.
        for second in ["another book", "the 2nd book"] {
            let (app, folder) = app();
            let into = folder.0.join("picked/books");
            let zip = folder.0.join("picked/a.zip");
            let first = "the 1st book";
            let honest = archive(&[
                (B, b"a good book"),
                (A, first.as_bytes()),
                ("hash/c.epub", second.as_bytes()),
            ]);
            let checks = listed(&honest)[..2].to_vec();
            fs::write(&zip, replaced(honest, b"hash/c.epub", A.as_bytes())).unwrap();

            let refused = extract(&app, &zip, &into, &[B, A], &checks);
            assert!(
                refused.is_err(),
                "extracted an entry the page did not check"
            );
            assert!(refused.unwrap_err().contains(A));
            assert!(!into.exists(), "nothing is written, the good book included");
        }
    }

    #[test]
    fn an_entry_of_another_size_than_the_one_checked_refuses_the_call() {
        let (app, folder) = app();
        let into = folder.0.join("picked/books");
        let zip = folder.0.join("picked/a.zip");
        let bytes = archive(&[(A, b"one")]);
        let mut checks = listed(&bytes);
        checks[0].size += 1;
        fs::write(&zip, bytes).unwrap();
        // The checksum is the same: only the size tells them apart.
        let refused = extract(&app, &zip, &into, &[A], &checks);
        assert!(refused.is_err(), "extracted an entry of another size");
        assert!(!into.exists());
    }

    /// An archive of two stored books, with the fields of A at these places in its headers
    /// changed: in the local one, and in the archive's list of files.
    fn changed_headers(local: usize, listed: usize, change: impl Fn(&mut u8)) -> Vec<u8> {
        let stored = SimpleFileOptions::default().compression_method(CompressionMethod::Stored);
        let mut writer = ZipWriter::new(Cursor::new(Vec::new()));
        for (name, content) in [(A, b"first"), (B, b"other")] {
            writer.start_file(name, stored).unwrap();
            writer.write_all(content).unwrap();
        }
        let mut bytes = writer.finish().unwrap().into_inner();
        let is_name = |at: &usize| bytes[*at..].starts_with(A.as_bytes());
        let names: Vec<usize> = (0..bytes.len()).filter(is_name).collect();
        change(&mut bytes[names[0] - 30 + local]);
        change(&mut bytes[names[1] - 46 + listed]);
        bytes
    }

    #[test]
    fn an_entry_the_reader_cannot_open_is_named_and_the_rest_extracted() {
        for (what, bytes) in [
            ("encrypted", changed_headers(6, 8, |flags| *flags |= 1)),
            ("compressed with bzip2", changed_headers(8, 10, |m| *m = 12)),
        ] {
            let (app, folder) = app();
            let into = folder.0.join("picked/books");
            let zip = folder.0.join("picked/a.zip");
            let checks = listed(&bytes);
            fs::write(&zip, bytes).unwrap();
            let damaged = extract(&app, &zip, &into, &[A, B], &checks);
            assert_eq!(damaged, Ok(vec![A.into()]), "{what}");
            assert!(!into.join(A).exists());
            assert_eq!(fs::read(into.join(B)).unwrap(), b"other");
        }
    }

    #[test]
    fn an_entry_only_the_page_can_read_is_left_to_it() {
        let (app, folder) = app();
        let into = folder.0.join("picked/books");
        let zip = folder.0.join("picked/a.zip");
        let bytes = changed_headers(8, 10, |method| *method = 9);
        let checks = listed(&bytes);
        fs::write(&zip, bytes).unwrap();
        assert!(extract(&app, &zip, &into, &[A, B], &checks).is_err());
    }

    #[test]
    fn a_call_without_a_check_for_every_entry_is_refused() {
        let (app, folder) = app();
        let into = folder.0.join("picked/books");
        let zip = folder.0.join("picked/a.zip");
        let bytes = archive(&[(A, b"one"), (B, b"two")]);
        let checks = listed(&bytes);
        fs::write(&zip, bytes).unwrap();
        assert!(extract(&app, &zip, &into, &[A, B], &checks[..1]).is_err());
        assert!(!into.exists());
        // The entries as they were checked are extracted.
        extract(&app, &zip, &into, &[A, B], &checks).unwrap();
        assert_eq!(fs::read(into.join(A)).unwrap(), b"one");
        assert_eq!(fs::read(into.join(B)).unwrap(), b"two");
    }

    #[test]
    fn an_entry_larger_than_it_declares_is_not_written() {
        let (app, folder) = app();
        let into = folder.0.join("picked/books");
        let zip = folder.0.join("picked/a.zip");
        let bytes = archive(&[(A, &[7; 300_000])]);
        let bytes = replaced(bytes, &300_000u32.to_le_bytes(), &100_000u32.to_le_bytes());
        let checks = listed(&bytes);
        assert_eq!(checks[0].size, 100_000);
        fs::write(&zip, bytes).unwrap();
        assert_eq!(
            extract(&app, &zip, &into, &[A], &checks),
            Ok(vec![A.into()])
        );
        let left = fs::read_dir(into.join("hash")).unwrap().count();
        assert_eq!(left, 0, "neither the file nor a part of it stays");
    }

    #[test]
    fn damaged_entries_are_named_and_the_rest_extracted() {
        let (app, folder) = app();
        let into = folder.0.join("picked/books");
        let zip = folder.0.join("picked/a.zip");
        let text: Vec<u8> = (0..60_000u32).flat_map(|i| (i * i).to_le_bytes()).collect();
        let stored = SimpleFileOptions::default().compression_method(CompressionMethod::Stored);
        let mut writer = ZipWriter::new(Cursor::new(Vec::new()));
        for (name, content, options) in [
            ("hash/stored", &b"stored bytes"[..], stored),
            ("hash/deflated", &text, SimpleFileOptions::default()),
            ("hash/header", b"no header", stored),
            (A, b"a good book", stored),
        ] {
            writer.start_file(name, options).unwrap();
            writer.write_all(content).unwrap();
        }
        let bytes = writer.finish().unwrap().into_inner();
        let checks = listed(&bytes);

        let mut bytes = replaced(bytes, b"stored bytes", b"stored bytez");
        let find = |bytes: &[u8], text: &[u8]| {
            let found = bytes.windows(text.len()).position(|part| part == text);
            found.unwrap()
        };
        // The first block of the stream gets a type that does not exist.
        let at = find(&bytes, b"hash/deflated") + "hash/deflated".len();
        bytes[at..at + 100].fill(0xff);
        let at = find(&bytes, b"hash/header") - 30;
        bytes[at] = 0;
        fs::write(&zip, bytes).unwrap();
        // The device has a good copy of one.
        fs::create_dir_all(into.join("hash")).unwrap();
        fs::write(into.join("hash/stored"), "good").unwrap();

        let names = ["hash/stored", "hash/deflated", "hash/header", A];
        let damaged = extract(&app, &zip, &into, &names, &checks);
        assert_eq!(damaged.unwrap(), names[..3]);
        assert_eq!(fs::read(into.join(A)).unwrap(), b"a good book");
        assert_eq!(fs::read(into.join("hash/stored")).unwrap(), b"good");
        let left = fs::read_dir(into.join("hash")).unwrap().count();
        assert_eq!(left, 2, "no damaged file, nor a part of one, is written");
    }

    #[test]
    fn an_error_of_the_drive_is_not_damage() {
        use std::io::{Error, ErrorKind};
        assert!(is_damage(&Error::new(
            ErrorKind::InvalidData,
            "Invalid checksum"
        )));
        // The data of an entry that ends too soon.
        assert!(is_damage(&Error::from(ErrorKind::UnexpectedEof)));
        assert!(!is_damage(&Error::from(ErrorKind::StorageFull)));
        // What the system reports, whatever kind it is given: 5 is EIO, 22 is EINVAL.
        for code in [5, 22] {
            assert!(!is_damage(&Error::from_raw_os_error(code)));
        }
    }

    #[test]
    fn a_copy_stops_at_the_checked_size() {
        let check = |size| EntryCheck { size, crc32: 0 };
        let copy = |bytes: u64, size| {
            let mut out = Vec::new();
            let copied = copy_entry(
                &mut std::io::repeat(7).take(bytes),
                &mut out,
                Some(&check(size)),
            );
            (copied.is_ok(), out.len() as u64)
        };
        assert_eq!(copy(200_000, 200_000), (true, 200_000));
        assert!(!copy(100_000, 200_000).0, "shorter than checked");
        let (ok, written) = copy(1_000_000, 200_000);
        assert!(!ok, "longer than checked");
        assert!(written <= 200_000, "{written} bytes written");
    }

    #[test]
    fn a_restore_writes_nothing_if_one_path_is_forbidden() {
        for (into, closed) in [("storage", SAVED_SCOPE), ("picked", "Prog.app/program")] {
            let (app, folder) = app();
            let path = |name: &str| folder.0.join(name);
            // An archive with both files, made elsewhere.
            for name in [BOOK, closed] {
                let file = path("storage/from").join(name);
                fs::create_dir_all(file.parent().unwrap()).unwrap();
                fs::write(file, "new").unwrap();
            }
            let zip = path("storage/a.zip");
            write(&app, zip.clone(), path("storage/from"), &[BOOK, closed]).unwrap();
            fs::write(path(into).join(closed), "old").unwrap();

            let checks = listed(&fs::read(&zip).unwrap());
            let extract =
                |names: &[&str]| extract(&app, &zip, &path(into), names, &checks[..names.len()]);
            let book = path(into).join(BOOK);
            let refused = extract(&[BOOK, closed]);
            assert!(refused.is_err(), "{closed}");
            assert!(refused.unwrap_err().contains(closed));
            assert_eq!(fs::read(path(into).join(closed)).unwrap(), b"old");
            assert!(!book.exists());

            extract(&[BOOK]).unwrap();
            assert_eq!(fs::read(book).unwrap(), b"new");
        }
    }

    #[test]
    fn a_backup_reads_nothing_if_one_path_is_forbidden() {
        for (from, closed) in [("storage", SAVED_SCOPE), ("picked", "Prog.app/program")] {
            let (app, folder) = app();
            let from = folder.0.join(from);
            for name in [BOOK, closed] {
                fs::create_dir_all(from.join(name).parent().unwrap()).unwrap();
                fs::write(from.join(name), "old").unwrap();
            }
            let zip = folder.0.join("picked/a.zip");
            let refused = write(&app, zip.clone(), from.clone(), &[BOOK, closed]);
            assert!(refused.is_err(), "{closed}");
            assert!(!zip.exists());
            write(&app, zip.clone(), from, &[BOOK]).unwrap();
            assert!(zip.exists());
        }
    }
}
