import { openPlanner, closePlanner, maskPlanner } from "./mobile";
const access = document.querySelector("#access");
const message = document.querySelector("#message");
const code = document.querySelector("#code");
const button = document.querySelector("#action");
let timer;
let active;
let state = "initial";
let csrf;

function show(text, action = "", callback, digits = "") {
  access.hidden = false;
  message.textContent = text;
  code.textContent = digits;
  code.hidden = !digits;
  button.hidden = !action;
  button.textContent = action;
  button.disabled = false;
  button.onclick = callback ? () => run(callback) : null;
}

async function api(path, post = false) {
  const headers = { "X-ByteDay": "1" };
  if (post) headers["Content-Type"] = "application/json";
  if (path === "sign-out") headers["X-CSRF-Token"] = csrf;
  const signal = active.signal;
  const response = await fetch("/api/v1/" + path, {
    method: post ? "POST" : "GET",
    headers,
    body: post ? "{}" : undefined,
    signal: active.signal,
    redirect: "error",
    cache: "no-store",
  });
  if (!response.ok) throw response.status;
  const data = await response.json();
  if (signal !== active?.signal || signal.aborted) throw Error();
  return data;
}

function ready(text) {
  closePlanner();
  csrf = undefined;
  state = "ready";
  show(text, "Request access", request);
}

function paired(session) {
  state = "paired";
  csrf = session.csrf;
  show("Loading your planner…");
  openPlanner(
    session,
    () => {
      closePlanner();
      show("Signing out…");
      run(signOut);
    },
    () => ready("Access ended. Request access again to reconnect."),
  );
}

function compare(digits) {
  state = "pending";
  show(
    "Compare this code with the request in ByteDay Settings. Approve only if both match.",
    "",
    null,
    digits,
  );
  timer = setTimeout(() => run(poll), 2000);
}

async function request() {
  const result = await api("pair", true);
  compare(result.code);
}
async function poll() {
  const result = await api("pair");
  if (result.approved) paired(await api("exchange", true));
  else compare(result.code);
}
async function signOut() {
  await api("sign-out", true);
  ready("You’re signed out.");
}
async function check() {
  try {
    paired(await api("session"));
  } catch (status) {
    if (status !== 401 || state === "paired") throw status;
    await poll();
  }
}

async function run(action) {
  clearTimeout(timer);
  active?.abort();
  const controller = (active = new AbortController());
  const timeout = setTimeout(() => controller.abort(), 8000);
  if (action !== check) button.disabled = true;
  try {
    await action();
  } catch (status) {
    if (controller !== active) return;
    // Keep an unacknowledged form masked across a failed foreground check.
    // Only a validated session with the same owner may reopen it.
    maskPlanner();
    if (status === 401 || status === 403) {
      ready(
        state === "pending"
          ? "The request was denied or expired."
          : state === "paired"
            ? "Access ended. Request access again to reconnect."
            : "Request access, then compare the code in Settings on your computer.",
      );
    } else if (status === 429) {
      show(
        "Too many requests or paired browsers. Wait a minute or remove a browser from Settings.",
        "Try again",
        check,
      );
    } else {
      show(
        action === signOut
          ? "Sign-out could not be confirmed. Check your session or revoke access on the desktop."
          : "Couldn’t reach ByteDay. Check the desktop host and your private connection.",
        "Reconnect",
        check,
      );
    }
    if (state === "paired" && status !== 401 && action !== signOut)
      timer = setTimeout(refresh, 10000);
  } finally {
    clearTimeout(timeout);
  }
}

function refresh() {
  if (location.protocol !== "https:") {
    show(
      "This preview is running on your computer. Use the private HTTPS address in Settings to pair a browser.",
    );
  } else if (!document.hidden) {
    run(check);
  }
}
function hide() {
  clearTimeout(timer);
  maskPlanner();
  active?.abort();
  active = undefined;
  csrf = undefined;
  show("Checking this browser…");
}
document.addEventListener("visibilitychange", () =>
  document.hidden ? hide() : refresh(),
);
window.addEventListener("pagehide", hide);
window.addEventListener("pageshow", refresh);
