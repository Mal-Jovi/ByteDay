import { invoke } from "@tauri-apps/api/core";
import { useEffect, useRef, useState } from "react";
import notices from "./assets/companion-licenses.txt?raw";
import { Desktop } from "./icons";

import { CompanionAccess, type Access, type Decision } from "./CompanionAccess";

type Status = {
  builtin?: boolean;
  connecting?: boolean;
  login?: boolean;
  access?: Access | null;
  listening: boolean;
  port: number;
  error: string | null;
};

import type { Operation } from "./hostRequests";

const pendingLabels = {
  start: "Starting…",
  stop: "Stopping…",
  decide: "Updating…",
};

function PairingPlaceholder({ login }: { login: boolean }) {
  return (
    <div className="companion-address">
      <svg
        aria-hidden="true"
        className="companion-placeholder"
        width="176"
        height="176"
        viewBox="0 0 176 176"
        fill="none"
        stroke="currentColor"
        strokeWidth="3"
        strokeLinecap="round"
      >
        <path d="M42 18H24Q18 18 18 24V42 M134 18H152Q158 18 158 24V42 M18 134V152Q18 158 24 158H42 M158 134V152Q158 158 152 158H134" />
        {!login && <path className="companion-scan" d="M32 88H144" />}
      </svg>
      <div>
        <strong>
          {login ? "Sign-in required" : "Starting private hosting…"}
        </strong>
        <p>
          {login
            ? "Sign in to Tailscale in your browser to continue."
            : "Your QR code will appear here when the connection is ready."}
        </p>
      </div>
    </div>
  );
}

export function WebCompanion({
  onRequest,
}: { onRequest?: (op: Operation) => Promise<boolean> } = {}) {
  const [status, setStatus] = useState<Status>();
  const [pending, setPending] = useState<keyof typeof pendingLabels | "">("");
  const [port, setPort] = useState("");
  const [origin, setOrigin] = useState("");
  const [error, setError] = useState("");
  const request = useRef(0);
  const listening = status?.listening;
  const builtin = status?.builtin;

  async function run(
    action: "status" | "start" | "stop" | "decide",
    decision?: Decision,
  ) {
    const id = ++request.current;
    if (action !== "status") setPending(action);
    try {
      const result = await invoke<Status>(
        "companion_" + action,
        action === "start"
          ? {
              port: Number(port),
              ...(origin.trim() ? { origin: origin.trim() } : {}),
            }
          : decision
            ? { decision }
            : undefined,
      );
      if (id !== request.current) return;
      setStatus(result);
      setPort(String(result.port));
      if (result.access) setOrigin(result.access.origin);
      setError("");
      // Dispatch only a request the host just accepted for this browser and ticket.
      if (decision?.action === "respond" && decision.state === "opened") {
        const ticket = result.access?.browsers.find(
          (b) => b.id === decision.id,
        )?.request;
        if (ticket?.ticket !== decision.ticket || ticket.state !== "opened")
          return;
        let completed = false;
        try {
          completed = !!(await onRequest?.(ticket.operation));
        } finally {
          if (id === request.current)
            await run("decide", {
              ...decision,
              state: completed ? "finished" : "dismissed",
            });
        }
      }
    } catch (e) {
      if (id === request.current) setError(String(e));
    } finally {
      if (id === request.current) setPending("");
    }
  }

  useEffect(() => {
    void run("status");
    return () => {
      ++request.current;
    };
  }, []);

  // A workspace change can stop the listener even if the restore fails.
  useEffect(() => {
    if (!listening || pending) return;
    const timer = window.setInterval(() => void run("status"), 2000);
    return () => window.clearInterval(timer);
  }, [listening, pending]);

  const failure = error || status?.error;
  const starting =
    builtin &&
    !status?.access &&
    (pending === "start" || (!pending && !failure && status?.connecting));
  async function signIn() {
    try {
      await invoke("companion_login");
    } catch (e) {
      setError(String(e));
    }
  }
  return (
    <section
      className="workspace-status companion"
      aria-labelledby="companion-title"
    >
      <div className="workspace-intro">
        <Desktop aria-hidden="true" />
        <div>
          <small role="status">
            {(pending && pendingLabels[pending]) ||
              (status?.login
                ? "Waiting for Tailscale sign-in"
                : status?.connecting
                  ? "Connecting to Tailscale"
                  : listening
                    ? "Listening on this computer"
                    : failure
                      ? "Unavailable"
                      : status
                        ? "Off"
                        : "Checking…")}
          </small>
          <h2 id="companion-title">Web Companion</h2>
        </div>
      </div>
      <p>
        Approved browsers can read your planner, private journal and photos.
        Full planner also allows edits to daily plans, goals, grids, journal
        entries and photos. Quitting ByteDay, switching workspaces or restoring
        history stops the host.
      </p>
      {builtin ? (
        <p>
          Connect your phone to the same Tailscale network. ByteDay uses its own
          device and remembers your sign-in on this computer. Hosting starts
          only when you choose it. The HTTPS certificate makes the device name
          public. Your planner stays private.
        </p>
      ) : (
        <details>
          <summary>Set up private access with Tailscale Serve</summary>
          <p>
            Use a dedicated Tailscale hostname for ByteDay. Check for existing
            services before starting Serve. Use this foreground command on your
            computer with the port shown below.
          </p>
          <code>tailscale serve http://127.0.0.1:{port}</code>
          <p>
            Enter the HTTPS address printed by Serve. Stop Serve with Control+C
            when you finish. ByteDay doesn’t change your network settings.
          </p>
        </details>
      )}
      {failure && (
        <p className="accent" role="alert">
          {failure}
        </p>
      )}
      {status ? (
        <form
          className="actions"
          onSubmit={(event) => {
            event.preventDefault();
            if (!pending) void run(listening ? "stop" : "start");
          }}
        >
          {builtin && status.login && (
            <button
              type="button"
              className="primary"
              disabled={!!pending}
              onClick={signIn}
            >
              Sign in to Tailscale
            </button>
          )}
          {!builtin && !listening && (
            <label className="companion-origin">
              Private HTTPS address (optional)
              <input
                type="url"
                placeholder="https://computer.example.ts.net"
                autoComplete="off"
                spellCheck={false}
                value={origin}
                onChange={(e) => setOrigin(e.target.value)}
                disabled={!!pending}
              />
              <small>Leave blank for a local preview without pairing.</small>
            </label>
          )}
          {builtin ? null : listening && status.access ? (
            <span>Local port {status.port}</span>
          ) : listening ? (
            <label className="inline">
              Local address
              <input
                readOnly
                size={25}
                value={`http://127.0.0.1:${status.port}/`}
                onFocus={(event) => event.currentTarget.select()}
              />
            </label>
          ) : (
            <label className="inline">
              Port
              <input
                type="number"
                min={1024}
                max={65535}
                required
                value={port}
                disabled={!!pending}
                onChange={(event) => setPort(event.target.value)}
              />
            </label>
          )}
          <button
            className={listening ? "outline" : "primary"}
            disabled={!!pending}
          >
            {builtin
              ? listening
                ? "Stop hosting"
                : "Start hosting"
              : listening
                ? status.access
                  ? "Stop host"
                  : "Stop preview"
                : origin.trim()
                  ? "Start pairing"
                  : "Start preview"}
          </button>
        </form>
      ) : (
        error && (
          <button className="outline" onClick={() => void run("status")}>
            Retry
          </button>
        )
      )}
      {starting && <PairingPlaceholder login={!!status?.login} />}
      {status?.access && (
        <CompanionAccess
          access={status.access}
          busy={!!pending}
          decide={(decision) => void run("decide", decision)}
        />
      )}
      <details className="license">
        <summary>Web Companion licenses</summary>
        <p>{notices}</p>
      </details>
    </section>
  );
}
