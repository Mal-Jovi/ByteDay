// This module has no app handle, database or filesystem access.
use http_body_util::Full;
use hyper::{
    body::{Bytes, Incoming},
    header::{ALLOW, CONTENT_LENGTH, CONTENT_TYPE},
    server::conn::http1,
    service::service_fn,
    Method, Request, Response, StatusCode,
};
use hyper_util::rt::TokioIo;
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

async fn respond(request: Request<Incoming>) -> Result<Response<Full<Bytes>>, Infallible> {
    let mut response = Response::builder()
        .header("cache-control", "no-store")
        .header("x-content-type-options", "nosniff")
        .header("referrer-policy", "no-referrer")
        .header("content-security-policy", "default-src 'none'; style-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'");
    let (mime, body) = match (request.method(), request.uri().path()) {
        (&Method::GET | &Method::HEAD, "/") => ("text/html; charset=utf-8", PAGE),
        (&Method::GET | &Method::HEAD, STYLE_PATH) => ("text/css; charset=utf-8", STYLE),
        (&Method::GET | &Method::HEAD, _) => {
            response = response.status(StatusCode::NOT_FOUND);
            ("text/plain", "Not found")
        }
        _ => {
            response = response
                .status(StatusCode::METHOD_NOT_ALLOWED)
                .header(ALLOW, "GET, HEAD");
            ("text/plain", "Method not allowed")
        }
    };
    let bytes = if request.method() == Method::HEAD {
        Bytes::new()
    } else {
        Bytes::from_static(body.as_bytes())
    };
    Ok(response
        .header(CONTENT_TYPE, mime)
        .header(CONTENT_LENGTH, body.len())
        .body(Full::new(bytes))
        .unwrap())
}

pub(super) async fn serve(listener: TcpListener, mut stop: oneshot::Receiver<()>) {
    let mut connections = JoinSet::new();
    loop {
        tokio::select! {
            biased;
            _ = &mut stop => break,
            Some(_) = connections.join_next(), if !connections.is_empty() => {},
            result = listener.accept(), if connections.len() < 16 => {
                let Ok((socket, _)) = result else { break };
                connections.spawn(async move {
                    let mut http = http1::Builder::new();
                    http.keep_alive(false).max_buf_size(16 * 1024);
                    let connection = http.serve_connection(TokioIo::new(socket), service_fn(respond));
                    let _ = timeout(Duration::from_secs(5), connection).await;
                });
            }
        }
    }
    drop(listener);
    // All phase-one requests are cancellable, static reads.
    connections.shutdown().await;
}
