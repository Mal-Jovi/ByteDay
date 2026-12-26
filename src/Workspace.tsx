import frauncesLicense from "./assets/fraunces/OFL.txt?raw";
import { Updates } from "./Updates";
import { useState } from "react";
import { Protection, type ProtectionMode } from "./Protection";
import { confirmAction } from "./confirm";
import {
  ArrowUpRight,
  FolderPlus,
  FolderOpen,
  Desktop,
  ArrowRight,
  ArrowsClockwise,
  SunHorizon,
  Check,
  WarningCircle,
} from "./icons";
import { Conflict, SavedMerge } from "./Conflict";
import { useApp, native, titles } from "./store";
import { syncLabel } from "./syncStatus";
import { Landscape } from "./Landscape";

export function Brand() {
  return (
    <div className="brand">
      <SunHorizon weight="duotone" size={31} />
      ByteDay
    </div>
  );
}
const options = [
  [
    "new",
    "Create a workspace",
    "Choose an empty folder in a sync service like iCloud Drive, Dropbox, Google Drive, or OneDrive.",
    FolderPlus,
  ],
  [
    "connect",
    "Connect to a workspace",
    "Open a folder already set up with ByteDay.",
    FolderOpen,
  ],
  ["local", "Continue locally", "Keep your planner on this device.", Desktop],
] as const;
export function Welcome({ dark }: { dark: boolean }) {
  const { action, report } = useApp();
  const [mode, setMode] = useState<ProtectionMode | null>(null);
  return (
    <main className="welcome">
      <div className="art">
        <Landscape dark={dark} />
        <Brand />
        <div className="caption">everything jovi</div>
      </div>
      <section>
        <div className="setup">
          <div className="eyebrow">
            <b />
            Workspace setup
          </div>
          <h1>
            Welcome to ByteDay<span>.</span>
          </h1>
          <p>
            Build a planning tree on a Sudoku-like grid. Start with one goal,
            branch out into eight areas, then add up to eight actions per area.
          </p>
          <div className="options">
            {options.map(([mode, title, description, Icon]) => (
              <button
                key={mode}
                onClick={() => {
                  report("");
                  if (native && mode !== "local") setMode(mode);
                  else void action(mode);
                }}
              >
                <Icon size={26} />
                <span>
                  {title}
                  <small>{description}</small>
                </span>
                <ArrowRight size={19} />
              </button>
            ))}
          </div>
          <small>
            {native
              ? "Your local database and drafts are readable on this device. Folder encryption is optional. History includes journals and deleted records."
              : "Browser preview · Use the desktop app for SQLite and sync."}
          </small>
        </div>
      </section>
      {mode && <Protection mode={mode} close={() => setMode(null)} />}
    </main>
  );
}
export function Settings({ theme }: { theme: () => void }) {
  const { action, data: d, issues, save, report, merges } = useApp();
  const [protection, setProtection] = useState<ProtectionMode | null>(null);
  async function run(mode: string) {
    report("");
    if (
      native &&
      (mode === "new" ||
        mode === "connect" ||
        mode === "seal" ||
        mode === "restore")
    ) {
      setProtection(mode);
      return;
    }
    if (
      ["backup", "export"].includes(mode) &&
      !(await confirmAction(
        "This file contains readable history, including journals and deleted records. Anyone with access can read it. Save an unencrypted copy?",
        "Save unencrypted",
      ))
    )
      return;
    await action(mode);
  }
  return (
    <>
      <h1>Settings</h1>
      {protection && (
        <Protection mode={protection} close={() => setProtection(null)} />
      )}
      <div className="line">
        <h2>Appearance</h2>
        <button className="outline" onClick={theme}>
          Switch theme
        </button>
      </div>
      {native && !d.development && <Updates />}
      <h2>Synchronization</h2>
      <p>
        {d.folder || "Local only"}
        {d.folder && (
          <>
            <br />
            {d.encrypted
              ? "Encrypted sync folder"
              : "Readable JSON sync folder"}
          </>
        )}
      </p>
      <small>
        The local database and recovery drafts are readable on this device.
        Deleting an entry keeps earlier revisions.
      </small>
      {d.error && (
        <p className="accent">
          <WarningCircle /> {d.error}
        </p>
      )}
      {d.folder && (
        <>
          <p>
            {syncLabel(d)} · {d.pending} pending · Last successful sync{" "}
            {d.last ? new Date(d.last).toLocaleString() : "—"}
          </p>
          <button className="primary" onClick={() => run("sync")}>
            <ArrowsClockwise />
            Sync now
          </button>
        </>
      )}
      <div className="actions">
        {options
          .filter(([m]) => m !== "local" || d.folder)
          .map(([m, t]) => (
            <button key={m} className="outline" onClick={() => run(m)}>
              {m === "local"
                ? "Disconnect"
                : m === "connect"
                  ? "Choose existing folder"
                  : t}
              <ArrowUpRight />
            </button>
          ))}
      </div>
      <h2>Conflicts · {issues.length}</h2>
      {issues.map((r) => (
        <Conflict key={r.id} row={r} />
      ))}
      {!issues.length && (
        <p>
          <Check /> No unresolved changes
        </p>
      )}
      {d.rows
        .filter((r) => !r.conflicts.length && merges[r.id])
        .map((r) => (
          <SavedMerge key={r.id} row={r} />
        ))}
      <details>
        <summary>Deleted records</summary>
        {d.rows
          .filter((r) => r.deleted && !r.conflicts.length)
          .map((r) => (
            <div key={r.id} className="item">
              <span>
                {titles[r.kind]} · {r.fields.title || r.fields.date}
              </span>
              <button
                className="outline"
                onClick={() => save(r, {}).catch((e) => report(String(e)))}
              >
                Restore
              </button>
            </div>
          ))}
        {!d.rows.some((r) => r.deleted && !r.conflicts.length) && (
          <p>No records available for immediate restore.</p>
        )}
      </details>
      <h2>Backup & recovery</h2>
      <p>
        An encrypted backup protects your history with a separate recovery key.
        SQLite and plain JSON copies are readable even when sync is encrypted.
        Save backups outside all workspace folders.
      </p>
      <div className="actions">
        {["seal", "backup", "export", "restore"].map((m, i) => (
          <button className="outline" key={m} onClick={() => run(m)}>
            {
              [
                "Encrypted backup",
                "Back up database",
                "Export JSON",
                "Restore history",
              ][i]
            }
          </button>
        ))}
      </div>
      <details>
        <summary>Fraunces font license</summary>
        <p>{frauncesLicense}</p>
      </details>
    </>
  );
}
