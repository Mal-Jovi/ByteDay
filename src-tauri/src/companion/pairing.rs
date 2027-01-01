// One in-memory authorization boundary per listener and workspace generation.
// Browser cookies and CSRF values never enter the desktop IPC response.
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use chacha20poly1305::aead::{rand_core::RngCore, OsRng};
use hyper::StatusCode;
use qrcode::{Color, QrCode};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{collections::VecDeque, sync::Mutex};
use subtle::ConstantTimeEq;
use uuid::Uuid;

pub(super) const PENDING: i64 = 120;
pub(super) const LIFETIME: i64 = 86400;
const MAX_PENDING: usize = 4;
const MAX_SESSIONS: usize = 12;

#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Role {
    View,
    Full,
}

#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "camelCase", deny_unknown_fields)]
pub enum Decision {
    Approve {
        id: Uuid,
        role: Role,
    },
    Deny {
        id: Uuid,
    },
    Revoke {
        id: Uuid,
    },
    RevokeAll,
    Respond {
        id: Uuid,
        ticket: Uuid,
        state: State,
    },
}

#[derive(Clone, Copy, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Operation {
    New,
    Connect,
    Local,
    Backup,
    Export,
    Seal,
    Restore,
}

#[derive(Clone, Copy, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub enum State {
    Pending,
    Opened,
    Dismissed,
    Finished,
}

#[derive(Clone, Copy, Serialize)]
pub(super) struct Ticket {
    pub ticket: Uuid,
    pub operation: Operation,
    pub state: State,
    pub expires: i64,
}

#[derive(Clone, Serialize)]
pub(super) struct Browser {
    id: Uuid,
    label: &'static str,
    requested: i64,
    expires: i64,
    last: Option<i64>,
    code: Option<String>,
    role: Option<Role>,
    request: Option<Ticket>,
}

#[derive(Serialize)]
pub(super) struct Overview {
    origin: String,
    size: usize,
    modules: String,
    browsers: Vec<Browser>,
}

#[derive(Default)]
pub(super) struct Drafts {
    pub edits: std::collections::HashMap<Uuid, super::writes::Command>,
    pub merges: std::collections::HashMap<Uuid, super::writes::MergeDraft>,
}
struct Entry {
    drafts: Drafts,
    browser: Browser,
    verifier: [u8; 32],
}

#[derive(Default)]
struct Book {
    closed: bool,
    entries: Vec<Entry>,
    attempts: VecDeque<i64>,
}

pub(super) struct Pairing {
    pub origin: String,
    generation: String,
    size: usize,
    modules: String,
    book: Mutex<Book>,
}

fn origin(input: &str) -> Option<String> {
    // Require an origin, even before URL parser normalization of paths or credentials.
    let raw = input.strip_prefix("https://")?;
    let authority = raw.strip_suffix('/').unwrap_or(raw);
    if authority.is_empty()
        || authority.len() > 259
        || !authority
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || b".-:".contains(&c))
        || authority.ends_with(':')
    {
        return None;
    }
    let url = tauri::Url::parse(input).ok()?;
    let name = url.domain()?;
    if url.port() == Some(0)
        || name.len() > 253
        || name
            .split('.')
            .any(|s| s.is_empty() || s.len() > 63 || s.starts_with('-') || s.ends_with('-'))
    {
        return None;
    }
    Some(url.origin().ascii_serialization())
}

fn random() -> Result<[u8; 32], StatusCode> {
    let mut buf = [0; 32];
    OsRng
        .try_fill_bytes(&mut buf)
        .map_err(|_| StatusCode::SERVICE_UNAVAILABLE)?;
    Ok(buf)
}

fn csrf(token: &str) -> String {
    URL_SAFE_NO_PAD.encode(
        Sha256::new()
            .chain_update(b"ByteDay/companion/csrf/")
            .chain_update(token)
            .finalize(),
    )
}

pub(super) fn now() -> i64 {
    chrono::Utc::now().timestamp()
}

impl Pairing {
    pub fn new(input: &str, generation: String) -> Result<Self, &'static str> {
        let origin = origin(input).ok_or(
            "Enter just the HTTPS address, without a path, credentials, query or fragment.",
        )?;
        let qr = QrCode::new(origin.as_bytes()).map_err(|_| "Could not encode this address.")?;
        let width = qr.width();
        let mut modules = String::new();
        for y in 0..width {
            for x in 0..width {
                if qr[(x, y)] == Color::Dark {
                    modules.push_str(&format!("M{} {}h1v1h-1z", x + 4, y + 4));
                }
            }
        }
        Ok(Self {
            origin,
            generation,
            modules,
            size: width + 8,
            book: Mutex::default(),
        })
    }

    fn verifier(&self, token: &str) -> [u8; 32] {
        Sha256::new()
            .chain_update(self.generation.as_bytes())
            .chain_update([0])
            .chain_update(self.origin.as_bytes())
            .chain_update([0])
            .chain_update(token)
            .finalize()
            .into()
    }

    fn current(&self, time: i64) -> std::sync::MutexGuard<'_, Book> {
        let mut book = self.book.lock().unwrap();
        book.entries
            .retain(|e| e.browser.expires > time && e.browser.requested <= time);
        for entry in &mut book.entries {
            let b = &mut entry.browser;
            if b.request.is_some_and(|r| {
                r.expires <= time || r.state == State::Pending && b.last.unwrap_or(0) + 35 < time
            }) {
                b.request = None
            }
        }
        book
    }

    pub fn overview(&self) -> Overview {
        Overview {
            origin: self.origin.clone(),
            size: self.size,
            modules: self.modules.clone(),
            browsers: self
                .current(now())
                .entries
                .iter()
                .map(|e| e.browser.clone())
                .collect(),
        }
    }

    // Called only from a native command. The visible code is never an authorization credential.
    pub fn decide(&self, decision: Decision) -> Result<(), &'static str> {
        let mut book = self.current(now());
        let entries = &mut book.entries;
        let stale = "This request or browser is no longer available.";
        match decision {
            Decision::Approve { id, role } => {
                let entry = entries
                    .iter_mut()
                    .find(|e| e.browser.id == id && e.browser.role.is_none())
                    .ok_or(stale)?;
                entry.browser.role = Some(role);
            }
            // A cancellation can race with the browser exchanging its approval.
            Decision::Deny { id } | Decision::Revoke { id } => {
                entries.retain(|e| e.browser.id != id)
            }
            Decision::Respond { id, ticket, state } => {
                let request = entries
                    .iter_mut()
                    .find(|e| {
                        e.browser.id == id
                            && e.browser.role == Some(Role::Full)
                            && e.browser.code.is_none()
                    })
                    .and_then(|e| e.browser.request.as_mut())
                    .filter(|r| r.ticket == ticket)
                    .ok_or(stale)?;
                if !matches!(
                    (request.state, state),
                    (State::Pending, State::Opened | State::Dismissed)
                        | (State::Opened, State::Finished | State::Dismissed)
                ) {
                    return Err(stale);
                }
                request.state = state;
            }
            Decision::RevokeAll => entries.clear(),
        }
        Ok(())
    }

    pub fn request(
        &self,
        previous: &str,
        label: &'static str,
        time: i64,
    ) -> Result<(String, String), StatusCode> {
        let mut book = self.current(time);
        book.attempts.retain(|t| *t > time - 60);
        if book.attempts.len() >= 8 {
            return Err(StatusCode::TOO_MANY_REQUESTS);
        }
        book.attempts.push_back(time);
        let old = self.verifier(previous);
        if book.entries.iter().any(|e| e.verifier == old) {
            return Err(StatusCode::CONFLICT);
        }
        let pending = book
            .entries
            .iter()
            .filter(|e| e.browser.code.is_some())
            .count();
        if pending >= MAX_PENDING || book.entries.len() >= MAX_SESSIONS {
            return Err(StatusCode::TOO_MANY_REQUESTS);
        }
        let code = loop {
            let value = u32::from_le_bytes(random()?[..4].try_into().unwrap()) % 1_000_000;
            let code = format!("{value:06}");
            if !book
                .entries
                .iter()
                .any(|e| e.browser.code.as_ref() == Some(&code))
            {
                break code;
            }
        };
        let token = URL_SAFE_NO_PAD.encode(random()?);
        if book.closed {
            return Err(StatusCode::UNAUTHORIZED);
        }
        book.entries.push(Entry {
            drafts: Drafts::default(),
            verifier: self.verifier(&token),
            browser: Browser {
                id: Uuid::new_v4(),
                label,
                requested: time,
                expires: time + PENDING,
                last: None,
                code: Some(code.clone()),
                role: None,
                request: None,
            },
        });
        Ok((token, code))
    }

    pub fn poll(&self, token: &str, time: i64) -> Result<(String, bool), StatusCode> {
        let book = self.current(time);
        let key = self.verifier(token);
        let browser = &book
            .entries
            .iter()
            .find(|e| e.verifier == key)
            .ok_or(StatusCode::UNAUTHORIZED)?
            .browser;
        Ok((
            browser.code.clone().ok_or(StatusCode::UNAUTHORIZED)?,
            browser.role.is_some(),
        ))
    }

    pub fn exchange(&self, token: &str, time: i64) -> Result<String, StatusCode> {
        let mut book = self.current(time);
        let key = self.verifier(token);
        let entry = book
            .entries
            .iter_mut()
            .find(|e| e.verifier == key && e.browser.code.is_some() && e.browser.role.is_some())
            .ok_or(StatusCode::UNAUTHORIZED)?;
        let next = URL_SAFE_NO_PAD.encode(random()?);
        entry.verifier = self.verifier(&next);
        entry.browser.code = None;
        entry.browser.last = Some(time);
        entry.browser.expires = time + LIFETIME;
        Ok(next)
    }

    pub fn session(&self, token: &str, time: i64) -> Result<(Role, i64, String), StatusCode> {
        let mut book = self.current(time);
        let key = self.verifier(token);
        let browser = &mut book
            .entries
            .iter_mut()
            .find(|e| e.verifier == key && e.browser.code.is_none())
            .ok_or(StatusCode::UNAUTHORIZED)?
            .browser;
        browser.last = Some(time);
        Ok((
            browser.role.ok_or(StatusCode::UNAUTHORIZED)?,
            browser.expires,
            csrf(token),
        ))
    }

    // Linearize the final permission check and commit with native revocation,
    // sign-out and stop. Never wait for a SQLite writer while holding this lock.
    pub fn full<T>(
        &self,
        token: &str,
        supplied: &str,
        action: impl FnOnce(&mut Drafts) -> T,
    ) -> Result<T, StatusCode> {
        let key = self.verifier(token);
        let mut book = self.current(now());
        let entry = book
            .entries
            .iter_mut()
            .find(|e| e.verifier == key && e.browser.code.is_none())
            .ok_or(StatusCode::UNAUTHORIZED)?;
        if entry.browser.role != Some(Role::Full)
            || !bool::from(csrf(token).as_bytes().ct_eq(supplied.as_bytes()))
        {
            return Err(StatusCode::FORBIDDEN);
        }
        entry.browser.last = Some(now());
        Ok(action(&mut entry.drafts))
    }

    pub fn ticket(
        &self,
        token: &str,
        csrf: &str,
        operation: Option<Operation>,
        cancel: bool,
    ) -> Result<Option<Ticket>, StatusCode> {
        self.full(token, csrf, |_| ())?;
        let time = now();
        let mut book = self.current(time);
        let entry = book
            .entries
            .iter_mut()
            .find(|e| e.verifier == self.verifier(token))
            .ok_or(StatusCode::UNAUTHORIZED)?;
        let slot = &mut entry.browser.request;
        if cancel {
            if slot.is_some_and(|r| r.state == State::Pending) {
                *slot = None
            }
        } else if let Some(operation) = operation {
            if slot.is_some_and(|r| matches!(r.state, State::Pending | State::Opened)) {
                return Err(StatusCode::CONFLICT);
            }
            *slot = Some(Ticket {
                operation,
                state: State::Pending,
                ticket: Uuid::new_v4(),
                expires: time + 120,
            });
        }
        Ok(*slot)
    }
    pub fn close(&self) {
        let mut book = self.book.lock().unwrap();
        book.closed = true;
        book.entries.clear();
    }

    pub fn sign_out(&self, token: &str, supplied: &str, time: i64) -> Result<(), StatusCode> {
        if !bool::from(csrf(token).as_bytes().ct_eq(supplied.as_bytes())) {
            return Err(StatusCode::FORBIDDEN);
        }
        let mut book = self.current(time);
        let key = self.verifier(token);
        let index = book
            .entries
            .iter()
            .position(|e| e.verifier == key && e.browser.code.is_none())
            .ok_or(StatusCode::UNAUTHORIZED)?;
        book.entries.remove(index);
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn setup() -> Pairing {
        Pairing::new("https://host.example.ts.net", "workspace-a".into()).unwrap()
    }

    #[test]
    fn only_exact_https_origins_are_accepted() {
        assert_eq!(
            origin("https://Host.EXAMPLE.ts.net:443/").as_deref(),
            Some("https://host.example.ts.net")
        );
        assert_eq!(
            origin("https://host.example.ts.net:8443").as_deref(),
            Some("https://host.example.ts.net:8443")
        );
        for input in [
            "http://host",
            "https://user@host",
            "https://host?",
            "https://host/#",
            "https://host:0",
            "https://host:99999",
            "https://host/a/..",
            "https://host//",
            "https://a..b",
            "https://",
            "https://a\\b",
        ] {
            assert!(origin(input).is_none(), "{input}");
        }
    }

    #[test]
    fn approval_is_one_use_and_credentials_stay_out_of_native_status() {
        let pairing = setup();
        let t = now();
        let (pending, code) = pairing.request("", "Phone", t).unwrap();
        assert!(pairing.exchange(&pending, t).is_err());
        let id = pairing.overview().browsers[0].id;
        pairing
            .decide(Decision::Approve {
                id,
                role: Role::View,
            })
            .unwrap();
        assert!(pairing
            .decide(Decision::Approve {
                id,
                role: Role::Full
            })
            .is_err());
        assert!(pairing.exchange(&code, t).is_err());
        assert!(pairing.session(&pending, t).is_err());
        let session = std::thread::scope(|s| {
            let jobs = [0, 1].map(|_| s.spawn(|| pairing.exchange(&pending, t)));
            let mut successful = jobs.into_iter().filter_map(|j| j.join().unwrap().ok());
            let one = successful.next().unwrap();
            assert!(successful.next().is_none());
            one
        });
        assert_ne!(pending, session);
        assert!(pairing.poll(&pending, t).is_err());
        let (role, expires, csrf) = pairing.session(&session, t).unwrap();
        assert_eq!(role, Role::View);
        let public = serde_json::to_string(&pairing.overview()).unwrap();
        for secret in [&pending, &session, &csrf] {
            assert!(!public.contains(secret));
        }
        assert!(pairing.session(&session, expires - 1).is_ok());
        assert!(pairing.session(&session, expires).is_err());
    }

    #[test]
    fn denial_expiry_caps_rate_limits_and_revoke_all() {
        let pairing = setup();
        let t = now();
        let (first, _) = pairing.request("", "Phone", t).unwrap();
        pairing
            .decide(Decision::Deny {
                id: pairing.overview().browsers[0].id,
            })
            .unwrap();
        assert!(pairing.poll(&first, t).is_err());
        let (pending, _) = pairing.request("", "Phone", t).unwrap();
        assert!(pairing.poll(&pending, t + PENDING).is_err());
        for _ in 0..MAX_PENDING {
            pairing.request("", "Phone", t).unwrap();
        }
        assert_eq!(
            pairing.request("", "Phone", t).unwrap_err(),
            StatusCode::TOO_MANY_REQUESTS
        );
        pairing.decide(Decision::RevokeAll).unwrap();
        pairing.request("", "Phone", t).unwrap();
        assert_eq!(
            pairing.request("", "Phone", t).unwrap_err(),
            StatusCode::TOO_MANY_REQUESTS
        );
        assert!(pairing.request("", "Phone", t + 60).is_ok());
    }

    #[test]
    fn sessions_are_independent_and_cannot_change_roles() {
        let pairing = setup();
        let t = now();
        let activate = |role| {
            let (token, code) = pairing.request("", "Phone", t).unwrap();
            let id = pairing
                .overview()
                .browsers
                .into_iter()
                .find(|b| b.code.as_ref() == Some(&code))
                .unwrap()
                .id;
            pairing.decide(Decision::Approve { id, role }).unwrap();
            (id, pairing.exchange(&token, t).unwrap())
        };
        let (one, first) = activate(Role::Full);
        let (_, second) = activate(Role::View);
        let (_, _, csrf) = pairing.session(&second, t).unwrap();
        assert!(pairing.sign_out(&first, &csrf, t).is_err());
        assert_eq!(pairing.session(&first, t).unwrap().0, Role::Full);
        pairing.decide(Decision::Revoke { id: one }).unwrap();
        assert!(pairing.session(&first, t).is_err());
        assert_eq!(pairing.session(&second, t).unwrap().0, Role::View);
        pairing.decide(Decision::RevokeAll).unwrap();
        assert!(pairing.session(&second, t).is_err());
    }
}
