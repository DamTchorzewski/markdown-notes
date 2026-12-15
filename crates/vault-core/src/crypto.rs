//! Encryption with `age` (docs/adr/0006-age-note-encryption.md): never our own crypto.
//!
//! - **One note**: `Note.md` becomes `Note.md.age`, encrypted with a passphrase (age's scrypt recipient), so
//!   `age -d Note.md.age` opens it too.
//! - **The whole vault**: a random age key (X25519) encrypts every note; the key itself is stored in
//!   `.markdown-notes/vault-key.age`, encrypted with the vault passphrase. Unlocking costs one scrypt run, and
//!   `age -d .markdown-notes/vault-key.age > key.txt; age -d -i key.txt Note.md.age` opens a note without the app.
//!
//! There is no recovery: a forgotten passphrase means the notes stay encrypted.

use std::io::{Read, Write};
use std::str::FromStr;

use age::secrecy::{ExposeSecret, SecretString};

use crate::error::{Result, VaultError};
use crate::names::is_note_name;
use crate::vault::Vault;

/// The extension added to an encrypted note.
pub const AGE_EXTENSION: &str = ".age";
/// Where the encrypted vault key lives.
pub const VAULT_KEY: &str = ".markdown-notes/vault-key.age";

/// What can open an encrypted note.
pub enum Key {
    Passphrase(SecretString),
    Vault(age::x25519::Identity),
}

/// True for `*.md.age`.
pub fn is_encrypted_note(name: &str) -> bool {
    name.strip_suffix(AGE_EXTENSION).is_some_and(is_note_name)
}

pub(crate) fn crypto_error(error: impl std::fmt::Display) -> VaultError {
    VaultError::Crypto(error.to_string())
}

/// scrypt work factor: age's default targets about a second; tests pass a small one.
pub(crate) fn encrypt_passphrase(plain: &[u8], passphrase: &SecretString, work_factor: Option<u8>) -> Result<Vec<u8>> {
    if passphrase.expose_secret().chars().count() < 8 {
        return Err(VaultError::Crypto("the passphrase needs at least 8 characters".into()));
    }
    let mut recipient = age::scrypt::Recipient::new(passphrase.clone());
    if let Some(log_n) = work_factor {
        recipient.set_work_factor(log_n);
    }
    let encryptor =
        age::Encryptor::with_recipients(std::iter::once(&recipient as &dyn age::Recipient)).map_err(crypto_error)?;
    write_with(encryptor, plain)
}

pub(crate) fn encrypt_key(plain: &[u8], identity: &age::x25519::Identity) -> Result<Vec<u8>> {
    let recipient = identity.to_public();
    let encryptor =
        age::Encryptor::with_recipients(std::iter::once(&recipient as &dyn age::Recipient)).map_err(crypto_error)?;
    write_with(encryptor, plain)
}

fn write_with(encryptor: age::Encryptor, plain: &[u8]) -> Result<Vec<u8>> {
    let mut out = Vec::with_capacity(plain.len() + 256);
    let mut writer = encryptor.wrap_output(&mut out)?;
    writer.write_all(plain)?;
    writer.finish()?;
    Ok(out)
}

/// Decrypts with a passphrase or the vault key; a wrong one gives `VaultError::WrongPassphrase`.
pub fn decrypt(cipher: &[u8], key: &Key) -> Result<Vec<u8>> {
    let decryptor = age::Decryptor::new_buffered(cipher).map_err(crypto_error)?;
    let result = match key {
        Key::Passphrase(passphrase) => {
            let identity = age::scrypt::Identity::new(passphrase.clone());
            decryptor.decrypt(std::iter::once(&identity as &dyn age::Identity))
        }
        Key::Vault(identity) => decryptor.decrypt(std::iter::once(identity as &dyn age::Identity)),
    };
    let mut reader = result.map_err(|e| match e {
        age::DecryptError::NoMatchingKeys | age::DecryptError::DecryptionFailed => VaultError::WrongPassphrase,
        other => crypto_error(other),
    })?;
    let mut plain = Vec::new();
    reader.read_to_end(&mut plain)?;
    Ok(plain)
}

fn encrypt(plain: &[u8], key: &Key, work_factor: Option<u8>) -> Result<Vec<u8>> {
    match key {
        Key::Passphrase(passphrase) => encrypt_passphrase(plain, passphrase, work_factor),
        Key::Vault(identity) => encrypt_key(plain, identity),
    }
}

/// True when the vault has a vault key (the whole vault is encrypted).
pub fn has_vault_key(vault: &Vault) -> bool {
    vault.root().join(VAULT_KEY).is_file()
}

/// Creates the vault key, stored encrypted with `passphrase`; refuses when one exists.
pub fn create_vault_key(
    vault: &Vault,
    passphrase: &SecretString,
    work_factor: Option<u8>,
) -> Result<age::x25519::Identity> {
    if has_vault_key(vault) {
        return Err(VaultError::AlreadyExists(VAULT_KEY.into()));
    }
    let identity = age::x25519::Identity::generate();
    let secret = identity.to_string();
    let cipher = encrypt_passphrase(secret.expose_secret().as_bytes(), passphrase, work_factor)?;
    let path = vault.root().join(VAULT_KEY);
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir)?;
    }
    std::fs::write(path, cipher)?;
    Ok(identity)
}

/// Opens the vault key with the vault passphrase.
pub fn unlock_vault_key(vault: &Vault, passphrase: &SecretString) -> Result<age::x25519::Identity> {
    let cipher = std::fs::read(vault.root().join(VAULT_KEY))?;
    let plain = decrypt(&cipher, &Key::Passphrase(passphrase.clone()))?;
    let text = String::from_utf8(plain).map_err(crypto_error)?;
    age::x25519::Identity::from_str(text.trim()).map_err(crypto_error)
}

/// Encrypts `Note.md` into `Note.md.age` (written first, then the plain file is removed). Returns the new path.
pub fn encrypt_note(vault: &Vault, rel: &str, key: &Key, work_factor: Option<u8>) -> Result<String> {
    let text = vault.read_note(rel)?;
    let target = format!("{rel}{AGE_EXTENSION}");
    if vault.resolve(&target)?.exists() {
        return Err(VaultError::AlreadyExists(target));
    }
    vault.write_bytes(&target, &encrypt(text.as_bytes(), key, work_factor)?)?;
    std::fs::remove_file(vault.resolve(rel)?)?;
    Ok(target)
}

/// The text of `Note.md.age`.
pub fn read_note(vault: &Vault, rel: &str, key: &Key) -> Result<String> {
    if !is_encrypted_note(rel) {
        return Err(VaultError::NotANote(rel.to_owned()));
    }
    let cipher = std::fs::read(vault.resolve(rel)?)?;
    String::from_utf8(decrypt(&cipher, key)?).map_err(crypto_error)
}

/// Saves the text of `Note.md.age`, encrypted again with the same kind of key.
pub fn write_note(vault: &Vault, rel: &str, key: &Key, text: &str, work_factor: Option<u8>) -> Result<()> {
    if !is_encrypted_note(rel) {
        return Err(VaultError::NotANote(rel.to_owned()));
    }
    vault.write_bytes(rel, &encrypt(text.as_bytes(), key, work_factor)?)
}

/// Turns `Note.md.age` back into a plain `Note.md`. Returns the new path.
pub fn decrypt_note(vault: &Vault, rel: &str, key: &Key) -> Result<String> {
    let text = read_note(vault, rel, key)?;
    let target = rel.strip_suffix(AGE_EXTENSION).unwrap_or(rel).to_owned();
    if vault.resolve(&target)?.exists() {
        return Err(VaultError::AlreadyExists(target));
    }
    vault.write_note(&target, &text)?;
    std::fs::remove_file(vault.resolve(rel)?)?;
    Ok(target)
}

/// Encrypts every plain note of the vault with the vault key (hidden folders left alone). Returns how many.
pub fn encrypt_all(vault: &Vault, identity: &age::x25519::Identity) -> Result<usize> {
    let key = Key::Vault(identity.clone());
    let mut count = 0;
    for note in vault.notes_under("")? {
        encrypt_note(vault, &note.path, &key, None)?;
        count += 1;
    }
    Ok(count)
}
