import frauncesLicense from "./assets/fraunces/OFL.txt?raw";
import phosphorLicense from "./assets/phosphor/LICENSE.txt?raw";
import {
  appearances,
  palettes,
  type Palette,
  type Appearance,
} from "./useTheme";
import { DockIconSettings, type useDockIcon } from "./DockIcon";
import { WebCompanion } from "./WebCompanion";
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
  HardDrives,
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
    "Create a synced workspace",
    "Choose an empty folder in your sync service.",
    FolderPlus,
  ],
  [
    "connect",
    "Connect to a workspace",
    "Open a folder already set up with ByteDay.",
    FolderOpen,
  ],
] as const;
export function Welcome({ palette }: { palette: Palette }) {
  const { action, report } = useApp();
  const [mode, setMode] = useState<ProtectionMode | null>(null);
  return (
    <main className="welcome">
      <div className="art">
        <Landscape palette={palette} />
        <Brand />
        <div className="caption">everything jovi</div>
      </div>
      <section>
        <div className="setup">
          <h1>Take it Day ByteDay</h1>
          <p>
            Plan your day, keep track of routines, and reflect on what you’ve
            done.
          </p>
          <button
            className="primary start-local"
            onClick={() => {
              report("");
              void action("local");
            }}
          >
            <Desktop />
            Start on this device
          </button>
          <div className="options">
            {options.map(([mode, title, description, Icon]) => (
              <button
                key={mode}
                onClick={() => {
                  report("");
                  if (native) setMode(mode);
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
              ? "Your local database and drafts are readable on this device."
              : "Browser preview · Use the desktop app for SQLite and sync."}
          </small>
        </div>
      </section>
      {mode && <Protection mode={mode} close={() => setMode(null)} />}
    </main>
  );
}
export function Settings({
  dockIcon,
  appearance,
  choose,
  palette,
  choosePalette,
}: {
  dockIcon?: ReturnType<typeof useDockIcon>;
  appearance: Appearance;
  palette: Palette;
  choosePalette: (value: Palette) => void;
  choose: (value: Appearance) => void;
}) {
  const { action, data: d, issues, save, report, merges } = useApp();
  const [protection, setProtection] = useState<ProtectionMode | null>(null);
  const [respond, setRespond] = useState<(success: boolean) => void>();
  async function run(mode: string, requested = false) {
    report("");
    if (
      native &&
      (mode === "new" ||
        mode === "connect" ||
        mode === "seal" ||
        mode === "restore")
    ) {
      setProtection(mode);
      if (requested)
        return new Promise<boolean>((resolve) => setRespond(() => resolve));
      return false;
    }
    if (
      ["backup", "export"].includes(mode) &&
      !(await confirmAction(
        "This file contains readable history, including journals and deleted records. Anyone with access can read it. Save an unencrypted copy?",
        "Save unencrypted",
      ))
    )
      return false;
    return !!(await action(mode));
  }
  return (
    <>
      <h1>Settings</h1>
      {protection && (
        <Protection
          mode={protection}
          close={(completed) => {
            setProtection(null);
            respond?.(!!completed);
            setRespond(undefined);
          }}
        />
      )}
      <section className="workspace-status" aria-label="Workspace status">
        <div className="workspace-intro">
          <HardDrives />
          <div>
            <small>Workspace</small>
            <h2>{syncLabel(d)}</h2>
          </div>
        </div>
        <p>{d.folder || "Your planner is saved on this device."}</p>
        {d.folder && (
          <small>
            {d.encrypted
              ? "Encrypted sync folder"
              : "Readable JSON sync folder"}{" "}
            · {d.pending} pending · Last successful sync{" "}
            {d.last ? new Date(d.last).toLocaleString() : "—"}
          </small>
        )}
        {d.folder && d.compact?.includes("/") && (
          <small role="status">
            {d.compact} devices verified the snapshot. Open the updated app on
            the remaining devices to finish cleanup.
          </small>
        )}
        {d.folder && d.compact === "checking" && !d.error && (
          <small role="status">Verifying compact sync files…</small>
        )}
        {d.error && (
          <p role="alert" className="accent">
            <WarningCircle /> {d.error}
          </p>
        )}
        <div className="actions">
          {d.folder && (
            <button className="primary" onClick={() => run("sync")}>
              <ArrowsClockwise />
              Sync now
            </button>
          )}
          {options.map(([mode, title]) => (
            <button key={mode} className="outline" onClick={() => run(mode)}>
              {mode === "connect" ? "Choose existing folder" : title}
              <ArrowUpRight />
            </button>
          ))}
          {d.folder && <button onClick={() => run("local")}>Disconnect</button>}
        </div>
      </section>
      {native && d.ready && d.companion && (
        <WebCompanion onRequest={(mode) => run(mode, true)} />
      )}
      {issues.length > 0 && (
        <section>
          <h2>Conflicts · {issues.length}</h2>
          {issues.map((r) => (
            <Conflict key={r.id} row={r} />
          ))}
        </section>
      )}
      {d.rows
        .filter((r) => !r.conflicts.length && merges[r.id])
        .map((r) => (
          <SavedMerge key={r.id} row={r} />
        ))}
      <div className="line appearance-row">
        <h2 id="appearance-label">Appearance</h2>
        <div
          className="appearances"
          role="radiogroup"
          aria-labelledby="appearance-label"
        >
          {appearances.map((value) => (
            <label key={value}>
              <input
                type="radio"
                name="appearance"
                checked={appearance === value}
                onChange={() => choose(value)}
              />
              <span>{value[0].toUpperCase() + value.slice(1)}</span>
            </label>
          ))}
        </div>
      </div>
      <fieldset className="palette-picker">
        <legend>Color palette</legend>
        <div className="palette-options">
          {(Object.keys(palettes) as Palette[]).map((value) => (
            <label key={value}>
              <input
                type="radio"
                name="palette"
                checked={palette === value}
                onChange={() => choosePalette(value)}
              />
              <span
                aria-hidden="true"
                className="palette-swatches"
                data-palette={value}
              >
                <i />
                <i />
                <i />
                <i />
              </span>
              {palettes[value]}
            </label>
          ))}
        </div>
      </fieldset>
      {dockIcon && <DockIconSettings icon={dockIcon} />}
      {native && !d.development && <Updates />}
      <details className="recovery">
        <summary>Recovery</summary>
        <p>
          Your local database and drafts are readable on this device. Earlier
          revisions and deleted entries remain in its history.
        </p>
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
        <h3>Backup and restore</h3>
        <p>
          SQLite backups include readable local photos and history. Plain JSON
          and encrypted history backups exclude photos. Only the encrypted
          backup requires a recovery key. Save backups outside all workspace
          folders.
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
      </details>
      <details className="license">
        <summary>Fraunces font license</summary>
        <p>{frauncesLicense}</p>
      </details>
      <details className="license">
        <summary>Phosphor Icons MIT license</summary>
        <p>{phosphorLicense}</p>
      </details>
    </>
  );
}
