// The recovery code represents a random 256-bit key, never a user password.
// Only the OS credential store and the user's own recovery copy retain it.
use anyhow::{anyhow, ensure, Context, Result};
use base64::{engine::general_purpose::URL_SAFE_NO_PAD as URL, Engine};
use chacha20poly1305::{
    aead::{rand_core::RngCore, Aead, OsRng, Payload},
    KeyInit, XChaCha20Poly1305, XNonce,
};
use serde::{Deserialize, Serialize};
use uuid::Uuid;
use zeroize::Zeroizing;

pub struct Secret(Zeroizing<Vec<u8>>);

pub fn generate() -> Result<String> {
    let mut key = Zeroizing::new([0u8; 32]);
    OsRng
        .try_fill_bytes(&mut *key)
        .map_err(|_| anyhow!("Randomness unavailable"))?;
    Ok(format!("byteday1-{}", URL.encode(key.as_slice())))
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Envelope {
    schema: u8,
    nonce: String,
    ciphertext: String,
}

impl Secret {
    pub fn parse(code: &str) -> Result<Self> {
        let key = code
            .trim()
            .strip_prefix("byteday1-")
            .context("Enter the complete ByteDay recovery key.")?;
        let bytes = Zeroizing::new(
            URL.decode(key)
                .map_err(|_| anyhow!("Invalid recovery key."))?,
        );
        ensure!(bytes.len() == 32, "Invalid recovery key.");
        Ok(Self(bytes))
    }

    pub fn seal(&self, purpose: &str, data: &[u8]) -> Result<Envelope> {
        let mut nonce = [0; 24];
        OsRng
            .try_fill_bytes(&mut nonce)
            .map_err(|_| anyhow!("Randomness unavailable"))?;
        let cipher =
            XChaCha20Poly1305::new_from_slice(&self.0).map_err(|_| anyhow!("Invalid key"))?;
        let ciphertext = cipher
            .encrypt(
                XNonce::from_slice(&nonce),
                Payload {
                    msg: data,
                    aad: purpose.as_bytes(),
                },
            )
            .map_err(|_| anyhow!("Unable to encrypt data"))?;
        Ok(Envelope {
            schema: 2,
            nonce: URL.encode(nonce),
            ciphertext: URL.encode(ciphertext),
        })
    }

    pub fn open(&self, purpose: &str, envelope: &Envelope) -> Result<Zeroizing<Vec<u8>>> {
        ensure!(envelope.schema == 2, "Unsupported encrypted file version");
        let nonce = URL.decode(&envelope.nonce)?;
        ensure!(nonce.len() == 24, "Invalid encrypted file");
        let cipher =
            XChaCha20Poly1305::new_from_slice(&self.0).map_err(|_| anyhow!("Invalid key"))?;
        let bytes = cipher
            .decrypt(
                XNonce::from_slice(&nonce),
                Payload {
                    msg: &URL.decode(&envelope.ciphertext)?,
                    aad: purpose.as_bytes(),
                },
            )
            .map_err(|_| anyhow!("Incorrect recovery key or damaged encrypted file."))?;
        Ok(Zeroizing::new(bytes))
    }

    pub fn remember(&self, account: &str) -> Result<()> {
        store(account, &self.0)
            .context("Could not save the workspace key in the system credential store.")?;
        let saved = Self::load(account)?;
        ensure!(
            saved.0 == self.0,
            "The credential store did not retain the workspace key."
        );
        Ok(())
    }
    pub fn load(account: &str) -> Result<Self> {
        let key=Zeroizing::new(load(account).map_err(|_|anyhow!("Workspace key unavailable. Unlock the system credential store or reconnect using your recovery key."))?);
        ensure!(
            key.len() == 32,
            "Invalid saved key. Reconnect with your recovery key."
        );
        Ok(Self(key))
    }
}

// An explicit plain/encrypted choice is pinned at setup. Never guess the
// format from a failed decryption or accept a mix of both in one folder.
pub struct FolderCipher {
    pub key: Secret,
    pub workspace: Uuid,
}
impl FolderCipher {
    pub fn proof(&self) -> Result<Envelope> {
        self.key.seal(
            &format!("ByteDay/v2/marker/{}", self.workspace),
            b"workspace",
        )
    }
    pub fn verify(&self, proof: &Envelope) -> Result<()> {
        let data = self
            .key
            .open(&format!("ByteDay/v2/marker/{}", self.workspace), proof)?;
        ensure!(
            data.as_slice() == b"workspace",
            "Invalid encrypted workspace"
        );
        Ok(())
    }
    pub fn encode(&self, data: &[u8]) -> Result<Vec<u8>> {
        let envelope = self
            .key
            .seal(&format!("ByteDay/v2/revision/{}", self.workspace), data)?;
        Ok(serde_json::to_vec(&envelope)?)
    }
    pub fn decode(&self, data: &[u8]) -> Result<Zeroizing<Vec<u8>>> {
        self.key.open(
            &format!("ByteDay/v2/revision/{}", self.workspace),
            &serde_json::from_slice(data)?,
        )
    }
}

#[cfg(any(target_os = "macos", windows))]
fn entry(account: &str) -> Result<keyring::Entry> {
    Ok(keyring::Entry::new("dev.jovisidhu.byteday.sync", account)?)
}
#[cfg(all(not(test), any(target_os = "macos", windows)))]
fn store(account: &str, key: &[u8]) -> Result<()> {
    Ok(entry(account)?.set_secret(key)?)
}
#[cfg(all(not(test), any(target_os = "macos", windows)))]
fn load(account: &str) -> Result<Vec<u8>> {
    Ok(entry(account)?.get_secret()?)
}

#[cfg(all(not(test), not(any(target_os = "macos", windows))))]
fn store(_account: &str, _key: &[u8]) -> Result<()> {
    anyhow::bail!("No system credential store on this platform")
}
#[cfg(all(not(test), not(any(target_os = "macos", windows))))]
fn load(_account: &str) -> Result<Vec<u8>> {
    anyhow::bail!("No system credential store on this platform")
}

// Tests simulate independent devices without touching real planner credentials.
#[cfg(test)]
static KEYS: std::sync::LazyLock<std::sync::Mutex<std::collections::HashMap<String, Vec<u8>>>> =
    std::sync::LazyLock::new(Default::default);
#[cfg(test)]
fn store(account: &str, key: &[u8]) -> Result<()> {
    KEYS.lock()
        .unwrap()
        .insert(account.to_owned(), key.to_vec());
    Ok(())
}
#[cfg(test)]
fn load(account: &str) -> Result<Vec<u8>> {
    KEYS.lock()
        .unwrap()
        .get(account)
        .cloned()
        .context("No saved credential")
}

#[test]
#[cfg(any(target_os = "macos", windows))]
#[ignore = "requires an unlocked native credential store"]
fn native_credential_roundtrip() {
    let account = format!("test-{}", Uuid::new_v4());
    let entry = entry(&account).unwrap();
    let key = Secret::parse(&generate().unwrap()).unwrap();
    entry.set_secret(&key.0).unwrap();
    let read = entry.get_secret();
    entry.delete_credential().unwrap();
    assert!(read.unwrap() == *key.0);
    assert!(matches!(entry.get_secret(), Err(keyring::Error::NoEntry)));
}
