import { createRoot, type Root } from "react-dom/client";
import { flushSync } from "react-dom";
import { client, type Planner, type Session } from "./client";
import { Phone } from "./Phone";
import "./phone.css";

const element = document.getElementById("phone")!;
let root: Root | undefined;
let stop: (() => void) | undefined;
let owner: string | undefined;
let last: Planner | undefined;

export function maskPlanner() {
  element.hidden = true;
  stop?.();
  stop = undefined;
}
export function closePlanner() {
  maskPlanner();
  root?.unmount();
  root = undefined;
  owner = undefined;
  last = undefined;
  delete document.documentElement.dataset.palette;
  delete document.documentElement.dataset.theme;
}

type Actions = { session: Session; signOut: () => void; expired: () => void };
export function openPlanner(
  session: Session,
  signOut: () => void,
  expired: () => void,
) {
  if (owner !== session.csrf) closePlanner();
  else maskPlanner();
  owner = session.csrf;
  root ??= createRoot(element);
  const visible = new AbortController();
  const actions = {
    session,
    signOut,
    expired: () => {
      if (owner === session.csrf) expired();
    },
    visibility: visible.signal,
  };
  let active: AbortController | undefined;
  let current: Planner | undefined;
  let timer: number | undefined;
  let failures = 0;
  function render(error = false) {
    flushSync(() =>
      root?.render(
        <Shell
          {...actions}
          planner={current ?? last}
          error={error}
          retry={refresh}
        />,
      ),
    );
    document.getElementById("access")!.hidden = true;
    element.hidden = false;
  }
  let reading: Promise<void> | undefined;
  let queued = false;
  function refresh(): Promise<void> {
    if (reading) {
      queued = true;
      return reading;
    }
    reading = (async () => {
      do {
        queued = false;
        await read();
      } while (queued);
    })().finally(() => {
      reading = undefined;
    });
    return reading;
  }
  async function read() {
    if (active || document.hidden || visible.signal.aborted) return;
    clearTimeout(timer);
    const controller = (active = new AbortController());
    const timeout = setTimeout(() => controller.abort(), 30000);
    try {
      const reader = client(controller.signal);
      const data = await reader.planner(current).catch((e) => {
        if (e === 409) return reader.planner();
        throw e;
      });
      if (controller !== active) return;
      if (data.role !== session.role) return expired();
      current = data;
      if (session.role === "full") last = data;
      failures = 0;
      render();
    } catch (e) {
      if (controller !== active) return;
      if (e === 401 || e === 403) return expired();
      failures++;
      current = undefined;
      render(true);
    } finally {
      clearTimeout(timeout);
      if (controller === active) {
        active = undefined;
        timer = window.setTimeout(
          refresh,
          Math.min(60000, 10000 * 2 ** failures),
        );
      }
    }
  }
  function offline() {
    active?.abort();
    active = undefined;
    clearTimeout(timer);
    current = undefined;
    render(true);
  }
  stop = () => {
    visible.abort();
    clearTimeout(timer);
    active?.abort();
    active = undefined;
    window.removeEventListener("focus", refresh);
    window.removeEventListener("online", refresh);
    window.removeEventListener("offline", offline);
  };
  window.addEventListener("focus", refresh);
  window.addEventListener("online", refresh);
  window.addEventListener("offline", offline);
  refresh();
}
function Shell(
  props: Actions & {
    visibility: AbortSignal;
    planner?: Planner;
    error: boolean;
    retry: () => Promise<void>;
  },
) {
  const { planner, error, retry } = props;
  return (
    <>
      {error && (
        <main>
          <h1>Connection lost</h1>
          <p>
            Check that ByteDay is open on your desktop and your private
            connection is online.
          </p>
          <button onClick={retry}>Reconnect</button>
        </main>
      )}
      {planner && (
        <div hidden={error}>
          <Phone {...props} offline={error} planner={planner} />
        </div>
      )}
    </>
  );
}
