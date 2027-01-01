import { invoke } from "@tauri-apps/api/core";
import { useEffect, useRef, useState } from "react";
import notices from "./assets/companion-licenses.txt?raw";
import { Desktop } from "./icons";

type Status = { listening: boolean; port: number; error: string | null };

export function WebCompanion() {
  const [status, setStatus] = useState<Status>();
  const [pending, setPending] = useState("");
  const [port, setPort] = useState("");
  const [error, setError] = useState("");
  const request = useRef(0);
  const listening = status?.listening;

  async function run(action: "status" | "start" | "stop") {
    const id = ++request.current;
    if (action !== "status") {
      setPending(action === "start" ? "Starting…" : "Stopping…");
    }
    try {
      const result = await invoke<Status>(
        "companion_" + action,
        action === "start" ? { port: Number(port) } : undefined,
      );
      if (id !== request.current) return;
      setStatus(result);
      setPort(String(result.port));
      setError("");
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
  return (
    <section
      className="workspace-status companion"
      aria-labelledby="companion-title"
    >
      <div className="workspace-intro">
        <Desktop aria-hidden="true" />
        <div>
          <small role="status">
            {pending ||
              (listening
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
        Preview the welcome page on this computer only. Your planner stays
        private. The preview stops when you quit ByteDay, switch workspaces or
        restore history.
      </p>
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
          {listening ? (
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
            {listening ? "Stop preview" : "Start preview"}
          </button>
        </form>
      ) : (
        error && (
          <button className="outline" onClick={() => void run("status")}>
            Retry
          </button>
        )
      )}
      <details className="license">
        <summary>Web Companion licenses</summary>
        <p>{notices}</p>
      </details>
    </section>
  );
}
