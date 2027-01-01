use super::pairing::{now, Pairing, LIFETIME, PENDING};
use super::reader::Reader;
use super::writes::{Access, Changed};
use cookie::{Cookie, SameSite};
use http_body_util::{BodyExt, Full, Limited};
use hyper::{
    body::{Bytes, Incoming},
    header::{ALLOW, CONTENT_LENGTH, CONTENT_TYPE},
    server::conn::http1,
    service::service_fn,
    Method, Request, Response, StatusCode,
};
use hyper_util::rt::TokioIo;
use serde_json::json;
use std::sync::Arc;
use std::{convert::Infallible, time::Duration};
use tokio::{net::TcpListener, sync::oneshot, task::JoinSet, time::timeout};

#[cfg(companion_bundle)]
const PAGE: &str = include_str!("../../../companion/dist/index.html");
#[cfg(companion_bundle)]
const STYLE: &str = include_str!(concat!(
    "../../../companion/dist/assets/",
    env!("COMPANION_CSS")
));
#[cfg(companion_bundle)]
const STYLE_PATH: &str = concat!("/assets/", env!("COMPANION_CSS"));

#[cfg(all(not(companion_bundle), not(test)))]
compile_error!("Run npm run build:companion before building the web-companion feature.");
#[cfg(not(companion_bundle))]
const PAGE: &str = include_str!("../../../companion/index.html");
#[cfg(not(companion_bundle))]
const STYLE: &str = include_str!("../../../companion/style.css");
#[cfg(not(companion_bundle))]
const STYLE_PATH: &str = "/style.css";

#[cfg(companion_bundle)]
const SCRIPT: &str = include_str!(concat!(
    "../../../companion/dist/assets/",
    env!("COMPANION_JS")
));
#[cfg(companion_bundle)]
const SCRIPT_PATH: &str = concat!("/assets/", env!("COMPANION_JS"));
#[cfg(not(companion_bundle))]
const SCRIPT: &str = include_str!("../../../companion/pair.js");
#[cfg(not(companion_bundle))]
const SCRIPT_PATH: &str = "/pair.js";

pub(super) async fn serve(
    listener: TcpListener,
    mut stop: oneshot::Receiver<()>,
    pairing: Option<Arc<Pairing>>,
    reader: Reader,
    changed: Option<Changed>,
    bridge: Option<super::sidecar::Bridge>,
) {
    let Ok(addr) = listener.local_addr() else {
        return;
    };
    let expected: Arc<str> = pairing
        .as_ref()
        .map(|p| p.origin[8..].to_owned())
        .unwrap_or_else(|| addr.to_string())
        .into();
    let mut connections = JoinSet::new();
    loop {
        tokio::select! {
            biased;
            _ = &mut stop => break,
            Some(_) = connections.join_next(), if !connections.is_empty() => {},
            result = listener.accept(), if connections.len() < 16 => {
                let Ok((mut socket, _)) = result else { break };
                let pairing = pairing.clone();
                let reader=reader.clone();
                let changed=changed.clone();
                let expected = expected.clone();
                connections.spawn(async move {
                    if let Some(bridge) = bridge {
                        if !matches!(timeout(Duration::from_secs(3), bridge.verify(&mut socket)).await, Ok(Ok(()))) {
                            return;
                        }
                    }
                    let mut http = http1::Builder::new();
                    http.keep_alive(false).max_buf_size(16 * 1024);
                    let connection = http.serve_connection(TokioIo::new(socket), service_fn(|req| respond(req, &expected, pairing.as_ref(), &reader,&changed)));
                    let _ = timeout(Duration::from_secs(5), connection).await;
                });
            }
        }
    }
    drop(listener);
    // Detached blocking tasks also revalidate under this lock at commit.
    if let Some(pairing) = pairing {
        pairing.close();
    }
    connections.shutdown().await;
}

type Reply = Response<Full<Bytes>>;
const COOKIE: &str = "__Host-ByteDay";
const API: &str = "/api/v1/";

fn json_reply(value: serde_json::Value, credential: Option<(String, i64)>) -> Reply {
    let mut builder = Response::builder().header(CONTENT_TYPE, "application/json");
    if let Some((token, seconds)) = credential {
        let cookie = Cookie::build((COOKIE, token))
            .secure(true)
            .http_only(true)
            .path("/")
            .same_site(SameSite::Strict)
            .max_age(cookie::time::Duration::seconds(seconds))
            .build();
        builder = builder.header("set-cookie", cookie.to_string());
    }
    builder
        .body(Full::new(Bytes::from(value.to_string())))
        .unwrap()
}

fn browser(agent: &str) -> &'static str {
    if agent.contains("iPhone") {
        "iPhone"
    } else if agent.contains("iPad") {
        "iPad"
    } else if agent.contains("Android") {
        "Android browser"
    } else if agent.contains("Windows") {
        "Windows browser"
    } else if agent.contains("Macintosh") {
        "Mac browser"
    } else {
        "Browser"
    }
}

fn single<'a>(headers: &'a hyper::HeaderMap, key: &str) -> Result<Option<&'a str>, StatusCode> {
    let mut values = headers.get_all(key).iter();
    let first = values
        .next()
        .map(|v| v.to_str())
        .transpose()
        .map_err(|_| StatusCode::BAD_REQUEST)?;
    if values.next().is_some() {
        return Err(StatusCode::BAD_REQUEST);
    }
    Ok(first)
}

async fn route(
    request: Request<Incoming>,
    expected: &str,
    pairing: Option<&Arc<Pairing>>,
    reader: &Reader,
    changed: &Option<Changed>,
) -> Result<Reply, StatusCode> {
    let (parts, body) = request.into_parts();
    let headers = &parts.headers;
    if single(headers, "host")? != Some(expected) || parts.uri.authority().is_some() {
        return Err(StatusCode::MISDIRECTED_REQUEST);
    }
    let path = parts.uri.path();
    if let Some(endpoint) = path.strip_prefix(API) {
        let pairing = pairing.ok_or(StatusCode::NOT_FOUND)?;
        let read =
            parts.method == Method::GET && matches!(endpoint, "planner" | "journal" | "photos");
        if (!read && parts.uri.query().is_some()) || single(headers, "x-byteday")? != Some("1") {
            return Err(StatusCode::FORBIDDEN);
        }
        let origin = single(headers, "origin")?;
        if (parts.method != Method::GET || origin.is_some()) && origin != Some(&pairing.origin) {
            return Err(StatusCode::FORBIDDEN);
        }
        let cookies = single(headers, "cookie")?.unwrap_or_default();
        let mut tokens = Cookie::split_parse(cookies)
            .flatten()
            .filter(|c| c.name() == COOKIE);
        let credential = tokens.next();
        if tokens.next().is_some() {
            return Err(StatusCode::BAD_REQUEST);
        }
        let token = credential.as_ref().map(Cookie::value).unwrap_or_default();
        if parts.method == Method::GET && endpoint == "photo" {
            pairing.session(token, now())?;
            let reader = reader.clone();
            let header = |name| {
                single(headers, name)?
                    .map(str::to_owned)
                    .ok_or(StatusCode::BAD_REQUEST)
            };
            let date = header("x-journal-date")?;
            let id = header("x-photo-id")?;
            let at = header("x-planner-cursor")?;
            let (mime, bytes) = tokio::task::spawn_blocking(move || reader.photo(&date, &id, &at))
                .await
                .map_err(|_| StatusCode::SERVICE_UNAVAILABLE)??;
            pairing.session(token, now())?;
            return Ok(Response::builder()
                .header(CONTENT_TYPE, mime)
                .body(Full::new(Bytes::from(bytes)))
                .unwrap());
        }
        if parts.method == Method::POST {
            if single(headers, "content-type")? != Some("application/json") {
                return Err(StatusCode::UNSUPPORTED_MEDIA_TYPE);
            }
            if matches!(
                endpoint,
                "recovery"
                    | "mutate"
                    | "receipt"
                    | "reflection"
                    | "reflection-receipt"
                    | "drafts"
                    | "draft"
            ) {
                let csrf = single(headers, "x-csrf-token")?.unwrap_or_default();
                pairing.full(token, csrf, |_| ())?;
                let data = Limited::new(
                    body,
                    if matches!(endpoint, "reflection" | "reflection-receipt") {
                        1024 * 1024
                    } else {
                        128 * 1024
                    },
                )
                .collect()
                .await
                .map_err(|_| StatusCode::PAYLOAD_TOO_LARGE)?
                .to_bytes();
                let access = Access {
                    pairing: pairing.clone(),
                    token: token.to_owned(),
                    csrf: csrf.to_owned(),
                    reader: reader.clone(),
                    changed: changed.clone(),
                };
                let route = endpoint.to_owned();
                let (status, value) =
                    tokio::task::spawn_blocking(move || access.handle(&route, &data))
                        .await
                        .map_err(|_| StatusCode::SERVICE_UNAVAILABLE)?;
                pairing.full(token, csrf, |_| ())?;
                let mut reply = json_reply(value, None);
                *reply.status_mut() = status;
                return Ok(reply);
            }
            let data = Limited::new(body, 256)
                .collect()
                .await
                .map_err(|_| StatusCode::PAYLOAD_TOO_LARGE)?
                .to_bytes();
            #[derive(serde::Deserialize)]
            #[serde(deny_unknown_fields)]
            struct Empty {}
            if serde_json::from_slice::<Empty>(&data).is_err()
                || !data.trim_ascii().starts_with(b"{")
            {
                return Err(StatusCode::BAD_REQUEST);
            }
        }
        let time = now();
        if read {
            let (role, _, _) = pairing.session(token, time)?;
            let reader = reader.clone();
            let route = endpoint.to_owned();
            let query = parts.uri.query().unwrap_or_default().to_owned();
            let result = tokio::task::spawn_blocking(move || reader.read(&route, &query, role))
                .await
                .map_err(|_| StatusCode::SERVICE_UNAVAILABLE)??;
            // Revocation and expiry can race a slow snapshot.
            pairing.session(token, now())?;
            return Ok(Response::builder()
                .header(CONTENT_TYPE, "application/json")
                .body(Full::new(Bytes::from(result)))
                .unwrap());
        }
        let response = match (parts.method, endpoint) {
            (Method::POST, "pair") => {
                let label = browser(single(headers, "user-agent")?.unwrap_or_default());
                let (secret, code) = pairing.request(token, label, time)?;
                json_reply(json!({"code":code}), Some((secret, PENDING)))
            }
            (Method::GET, "pair") => {
                let (code, approved) = pairing.poll(token, time)?;
                json_reply(json!({"code":code,"approved":approved}), None)
            }
            (Method::POST, "exchange") => {
                let next = pairing.exchange(token, time)?;
                let (role, expires, csrf) = pairing.session(&next, time)?;
                json_reply(
                    json!({"role":role,"expires":expires,"csrf":csrf}),
                    Some((next, LIFETIME)),
                )
            }
            (Method::GET, "session") => {
                let (role, expires, csrf) = pairing.session(token, time)?;
                json_reply(json!({"role":role,"expires":expires,"csrf":csrf}), None)
            }
            (Method::POST, "sign-out") => {
                pairing.sign_out(
                    token,
                    single(headers, "x-csrf-token")?.unwrap_or_default(),
                    time,
                )?;
                json_reply(json!({}), Some((String::new(), 0)))
            }
            _ => return Err(StatusCode::NOT_FOUND),
        };
        return Ok(response);
    }
    if !matches!(parts.method, Method::GET | Method::HEAD) {
        return Err(StatusCode::METHOD_NOT_ALLOWED);
    }
    let (mime, content): (&str, &[u8]) = match path {
        "/" => ("text/html; charset=utf-8", PAGE.as_bytes()),
        STYLE_PATH => ("text/css; charset=utf-8", STYLE.as_bytes()),
        #[cfg(companion_bundle)]
        concat!("/assets/", env!("COMPANION_HEIC")) => (
            "text/javascript; charset=utf-8",
            include_bytes!(concat!(
                "../../../companion/dist/assets/",
                env!("COMPANION_HEIC")
            )),
        ),
        SCRIPT_PATH => ("text/javascript; charset=utf-8", SCRIPT.as_bytes()),
        "/manifest.webmanifest" => (
            "application/manifest+json",
            include_bytes!("../../../companion/public/manifest.webmanifest"),
        ),
        "/icon.png" => ("image/png", include_bytes!("../../icons/icon.png")),
        _ => return Err(StatusCode::NOT_FOUND),
    };
    let bytes = if parts.method == Method::HEAD {
        Bytes::new()
    } else {
        Bytes::from_static(content)
    };
    Ok(Response::builder()
        .header(CONTENT_TYPE, mime)
        .header(CONTENT_LENGTH, content.len())
        .body(Full::new(bytes))
        .unwrap())
}

async fn respond(
    req: Request<Incoming>,
    expected: &str,
    pairing: Option<&Arc<Pairing>>,
    reader: &Reader,
    changed: &Option<Changed>,
) -> Result<Reply, Infallible> {
    let worker = req.uri().path().starts_with("/assets/heic-");
    let mut response = route(req, expected, pairing, reader, changed)
        .await
        .unwrap_or_else(|status| {
            let mut builder = Response::builder().status(status);
            if status == StatusCode::METHOD_NOT_ALLOWED {
                builder = builder.header(ALLOW, "GET, HEAD");
            }
            builder.body(Full::default()).unwrap()
        });
    let headers = response.headers_mut();
    headers.insert("cache-control", "no-store".parse().unwrap());
    headers.insert("x-content-type-options", "nosniff".parse().unwrap());
    headers.insert("referrer-policy", "no-referrer".parse().unwrap());
    headers.insert("content-security-policy","default-src 'none'; style-src 'self'; script-src 'self'; connect-src 'self'; img-src 'self' data: blob:; worker-src 'self'; manifest-src 'self'; font-src 'self' data:; base-uri 'none'; frame-ancestors 'none'; form-action 'none'".parse().unwrap());
    if worker {
        headers.insert(
            "content-security-policy",
            "default-src 'none'; script-src 'wasm-unsafe-eval'"
                .parse()
                .unwrap(),
        );
    }
    Ok(response)
}
