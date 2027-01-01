import { operations, type Ticket } from "./hostRequests";
import { useState } from "react";

type Role = "view" | "full";
type Browser = {
  id: string;
  label: string;
  requested: number;
  expires: number;
  last: number | null;
  code: string | null;
  role: Role | null;
  request?: Ticket | null;
};
export type Access = {
  origin: string;
  size: number;
  modules: string;
  browsers: Browser[];
};
export type Decision =
  | { action: "approve"; id: string; role: Role }
  | { action: "deny" | "revoke"; id: string }
  | {
      action: "respond";
      id: string;
      ticket: string;
      state: Exclude<Ticket["state"], "pending">;
    }
  | { action: "revokeAll" };

type Controls = { busy: boolean; decide: (decision: Decision) => void };
const time = (seconds: number) => new Date(seconds * 1000).toLocaleString();

function BrowserRow({
  browser,
  busy,
  decide,
}: Controls & { browser: Browser }) {
  const [role, setRole] = useState<Role>("view");
  const ticket = browser.request;
  const { id, label, code, requested, expires, last } = browser;
  return (
    <article className="companion-browser">
      <strong>{label}</strong>
      <small>Requested {time(requested)} · Unverified device label</small>
      {ticket?.state === "pending" && browser.role === "full" && (
        <div>
          <p>Requested on this computer · {operations[ticket.operation]}</p>
          {["new", "connect", "restore", "local"].includes(
            ticket.operation,
          ) && (
            <p>Changing workspace or restoring history ends browser access.</p>
          )}
          <button
            disabled={busy}
            onClick={() =>
              decide({
                action: "respond",
                id,
                ticket: ticket.ticket,
                state: "opened",
              })
            }
          >
            Allow · {operations[ticket.operation]}
          </button>
          <button
            disabled={busy}
            onClick={() =>
              decide({
                action: "respond",
                id,
                ticket: ticket.ticket,
                state: "dismissed",
              })
            }
          >
            Dismiss request
          </button>
        </div>
      )}
      {code ? (
        <>
          <strong className="comparison-code">{code}</strong>
          {browser.role ? (
            <p>Approved. Waiting for this browser to connect.</p>
          ) : (
            <>
              <p>
                Compare both codes before approving. This request expires at{" "}
                {time(expires)}.
              </p>
              <label>
                Access
                <select
                  value={role}
                  disabled={busy}
                  onChange={(e) => setRole(e.target.value as Role)}
                >
                  <option value="view">View only</option>
                  <option value="full">Full planner</option>
                </select>
              </label>
              <p>
                {role === "view"
                  ? "View only shares your planner, private journal and photos."
                  : "Full planner shares your planner, private journal and photos. This browser can create, edit, complete, delete and restore tasks, routines, goals, grid actions and other goals, change routine check-ins, and edit or delete journal entries and their photos, resolve conflicts, restore deleted records, sync and request desktop actions."}
              </p>
            </>
          )}
          <div className="actions">
            {!browser.role && (
              <button
                type="button"
                className="primary"
                disabled={busy}
                onClick={() => decide({ action: "approve", id, role })}
              >
                Approve
              </button>
            )}
            <button
              type="button"
              className="outline"
              disabled={busy}
              onClick={() => decide({ action: "deny", id })}
            >
              {browser.role ? "Cancel approval" : "Deny"}
            </button>
          </div>
        </>
      ) : (
        <>
          <p>
            {browser.role === "full" ? "Full planner" : "View only"} · Expires{" "}
            {time(expires)}
          </p>
          {last && <small>Last active {time(last)}</small>}
          <button
            type="button"
            className="outline"
            disabled={busy}
            onClick={() => decide({ action: "revoke", id })}
          >
            Revoke access
          </button>
        </>
      )}
    </article>
  );
}

export function CompanionAccess({
  access,
  busy,
  decide,
}: Controls & { access: Access }) {
  const { origin, size, modules, browsers } = access;
  const pending = browsers.filter((b) => b.code);
  const paired = browsers.filter((b) => !b.code);
  return (
    <>
      <div className="companion-address">
        <svg
          role="img"
          aria-label="QR code for the private address"
          width="176"
          height="176"
          viewBox={`0 0 ${size} ${size}`}
          shapeRendering="crispEdges"
        >
          <rect width={size} height={size} fill="white" />
          <path d={modules} fill="black" />
        </svg>
        <div>
          <label>
            Private address
            <input
              readOnly
              value={origin}
              onFocus={(e) => e.currentTarget.select()}
            />
          </label>
          <p>
            With Tailscale connected, scan this code or open the address on your
            phone. Choose Request access and compare both codes here.
          </p>
          <small>
            Sessions last up to 24 hours. Stopping the host ends all access.
          </small>
        </div>
      </div>
      <h3>Access requests · {pending.length}</h3>
      {!pending.length && <small>Waiting for a request from a browser.</small>}
      {pending.map((b) => (
        <BrowserRow browser={b} key={b.id} busy={busy} decide={decide} />
      ))}
      {paired.length > 0 && <h3>Paired browsers · {paired.length}</h3>}
      {paired.map((b) => (
        <BrowserRow browser={b} key={b.id} busy={busy} decide={decide} />
      ))}
      {browsers.length > 0 && (
        <button
          type="button"
          className="outline"
          disabled={busy}
          onClick={() => decide({ action: "revokeAll" })}
        >
          Revoke all access
        </button>
      )}
    </>
  );
}
