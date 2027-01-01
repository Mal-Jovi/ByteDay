// Keep the validated directory open for the entire reconciliation. A path
// alone can point somewhere else between staging a file and publishing it.
use anyhow::{ensure, Result};
use std::{fs::File, io::Write, path::Path};
use uuid::Uuid;

pub struct Directory(File);

impl Directory {
    pub fn open(path: &Path) -> Result<Self> {
        #[cfg(windows)]
        let file = {
            use std::os::windows::fs::OpenOptionsExt;
            // Open a directory (FILE_FLAG_BACKUP_SEMANTICS) without FILE_SHARE_DELETE.
            File::options()
                .read(true)
                .share_mode(0x1 | 0x2)
                .custom_flags(0x02000000)
                .open(path)?
        };
        #[cfg(not(windows))]
        let file = File::open(path)?;
        ensure!(file.metadata()?.is_dir(), "Expected a workspace directory");
        Ok(Self(file))
    }

    pub fn verify(&self, path: &Path) -> Result<()> {
        #[cfg(unix)]
        {
            use std::os::unix::fs::MetadataExt;
            let expected = self.0.metadata()?;
            let current = std::fs::metadata(path)?;
            ensure!(
                (expected.dev(), expected.ino()) == (current.dev(), current.ino()),
                "Workspace directory was replaced during sync"
            );
        }
        #[cfg(not(unix))]
        ensure!(
            self.0.metadata()?.is_dir() && path.is_dir(),
            "Workspace directory unavailable"
        );
        Ok(())
    }

    // Use relative operations on Unix so even a temporary file never follows
    // a renamed mount point. On Windows the open handle denies directory moves.
    pub fn publish(
        &self,
        path: &Path,
        id: Uuid,
        bytes: &[u8],
        check: impl Fn() -> Result<()>,
    ) -> Result<()> {
        self.write(path, &format!("{id}.json"), bytes, false, check)
    }

    pub fn write(
        &self,
        path: &Path,
        name: &str,
        bytes: &[u8],
        replace: bool,
        check: impl Fn() -> Result<()>,
    ) -> Result<()> {
        ensure!(
            Path::new(name).file_name() == Some(name.as_ref()),
            "Invalid filename"
        );
        check()?;
        #[cfg(unix)]
        {
            use rustix::fs::{openat, unlinkat, AtFlags, Mode, OFlags};
            let dir = &self.0;
            let temp = format!(".byteday-{}", Uuid::new_v4());
            let mut file = File::from(openat(
                dir,
                &temp,
                OFlags::WRONLY | OFlags::CREATE | OFlags::EXCL | OFlags::CLOEXEC,
                Mode::RUSR | Mode::WUSR,
            )?);
            let result = (|| -> Result<()> {
                file.write_all(bytes)?;
                file.sync_all()?;
                check()?;
                self.verify(path)?;
                if replace {
                    rustix::fs::renameat(dir, &temp, dir, name)?;
                    return Ok(());
                }
                #[cfg(any(target_vendor = "apple", target_os = "linux"))]
                rustix::fs::renameat_with(
                    dir,
                    &temp,
                    dir,
                    name,
                    rustix::fs::RenameFlags::NOREPLACE,
                )?;
                #[cfg(not(any(target_vendor = "apple", target_os = "linux")))]
                rustix::fs::linkat(dir, &temp, dir, name, AtFlags::empty())?;
                Ok(())
            })();
            if result.is_err() || !cfg!(any(target_vendor = "apple", target_os = "linux")) {
                let _ = unlinkat(dir, &temp, AtFlags::empty());
            }
            result
        }
        #[cfg(not(unix))]
        {
            let mut file = tempfile::Builder::new()
                .prefix(".byteday-")
                .tempfile_in(path)?;
            file.write_all(bytes)?;
            file.as_file().sync_all()?;
            check()?;
            self.verify(path)?;
            if replace {
                file.persist(path.join(name))?;
            } else {
                file.persist_noclobber(path.join(name))?;
            }
            Ok(())
        }
    }

    pub fn retire_revision(&self, path: &Path, id: Uuid) -> Result<()> {
        self.verify(path)?;
        let name = format!("{id}.json");
        #[cfg(unix)]
        rustix::fs::unlinkat(&self.0, name, rustix::fs::AtFlags::empty())?;
        #[cfg(not(unix))]
        std::fs::remove_file(path.join(name))?;
        Ok(())
    }
}
