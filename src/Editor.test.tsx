import { SyncUpgrade } from "./SyncUpgrade";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { listen } from "@tauri-apps/api/event";
import { syncLabel } from "./syncStatus";
import { invoke } from "@tauri-apps/api/core";
import { Settings } from "./Workspace";
import { Editor } from "./Editor";
import {
  Context,
  fresh,
  Row,
  Snapshot,
  usePlanner,
  date,
  checked,
} from "./store";

vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));
let notify: () => void;
const stop = vi.fn();
async function incoming() {
  await act(async () => {
    notify();
  });
}

vi.mock("@tauri-apps/api/core", () => ({
  isTauri: () => true,
  invoke: vi.fn(),
}));

function Harness({ settings = false }: { settings?: boolean }) {
  const planner = usePlanner();
  if (!planner.loaded) return null;
  return (
    <Context.Provider value={planner}>
      <SyncUpgrade />
      {settings && (
        <Settings
          appearance="system"
          choose={() => {}}
          palette="classic"
          choosePalette={() => {}}
        />
      )}
      <div data-testid="titles">
        {planner.rows.map((r) => r.fields.title).join("|")}
      </div>
      <button onClick={() => planner.edit(planner.rows[0])}>Open record</button>
      <button onClick={() => planner.toggle(planner.rows[0])}>Toggle</button>
      {planner.editing && <Editor row={planner.editing} />}
    </Context.Provider>
  );
}

let state: Snapshot;
const write = vi.fn();
const read = vi.fn();
function conflict(row: Row): Row {
  return {
    ...row,
    conflicts: ["title"],
    heads: ["a", "b"],
    versions: ["Left", "Right"].map((title, i) => ({
      id: String(i),
      device: "device",
      modified: 0,
      deleted: false,
      fields: { title },
    })),
  };
}
beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  stop.mockReset();
  vi.mocked(listen).mockImplementation(async (_name, fn) => {
    notify = () => fn({ event: "planner-changed", id: 0, payload: null });
    return stop;
  });
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function (value = "") {
    this.open = false;
    this.returnValue = value;
    this.dispatchEvent(new Event("close"));
  };
  state = {
    development: false,
    encrypted: false,
    rows: [{ ...fresh("goal", { title: "Original" }), heads: ["root"] }],
    ready: true,
    folder: "",
    pending: 0,
    last: "",
    phase: "local",
    cursor: 1,
    error: "",
  };
  write.mockReset().mockResolvedValue("saved");
  read.mockReset().mockImplementation(() => state);
  vi.mocked(invoke).mockImplementation(async (cmd, args) => {
    if (cmd === "state") return { reset: true, ...(await read(args)) };
    if (cmd === "save") return write((args as { input: unknown }).input);
    throw Error(cmd);
  });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});
async function start(settings = false) {
  await act(async () => {
    render(<Harness settings={settings} />);
  });
}
function type(title: string) {
  fireEvent.change(screen.getByLabelText("Title"), {
    target: { value: title },
  });
}
function button(name: string) {
  return screen.getByRole("button", { name });
}

describe("closing the editor", () => {
  it.each(["Done", "Enter", "Escape"])(
    "drains changes made during %s and during the following refresh",
    async (method) => {
      await start();
      fireEvent.click(button("Open record"));
      let release!: (id: string) => void;
      let refresh!: (s: Snapshot) => void;
      write.mockImplementationOnce(
        () => new Promise((resolve) => (release = resolve)),
      );
      read.mockImplementationOnce(
        () => new Promise((resolve) => (refresh = resolve)),
      );
      type("First");
      await act(async () => {
        if (method === "Enter")
          fireEvent.keyDown(screen.getByLabelText("Title"), { key: "Enter" });
        else if (method === "Escape")
          fireEvent(
            screen.getByRole("dialog"),
            new Event("cancel", { cancelable: true }),
          );
        else fireEvent.click(button("Done"));
      });
      expect(write).toHaveBeenCalledTimes(1);
      type("Second");
      await act(async () => release("head1"));
      type("Final");
      await act(async () => refresh(state));
      expect(write).toHaveBeenCalledTimes(2);
      expect(write.mock.calls[1][0]).toMatchObject({
        heads: ["head1"],
        fields: { title: "Final" },
      });
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(localStorage.getItem("byteday:draft")).toBeNull();
    },
  );
  it("retains a failed draft, restores it on restart and retries", async () => {
    await start();
    fireEvent.click(button("Open record"));
    write.mockRejectedValueOnce(Error("Disk unavailable"));
    type("Keep this");
    await act(async () => {
      fireEvent.click(button("Done"));
    });
    expect(screen.getByText(/Disk unavailable/)).toBeTruthy();
    expect(localStorage.getItem("byteday:draft")).toContain("Keep this");
    cleanup();
    await start();
    expect(screen.getByDisplayValue("Keep this")).toBeTruthy();
    await act(async () => {
      fireEvent.click(button("Done"));
    });
    expect(write).toHaveBeenCalledTimes(2);
    expect(localStorage.getItem("byteday:draft")).toBeNull();
  });
  it("serializes debounced autosave and repeated close requests", async () => {
    await start();
    fireEvent.click(button("Open record"));
    let finish!: (id: string) => void;
    write.mockImplementationOnce(
      () => new Promise((resolve) => (finish = resolve)),
    );
    type("Saving");
    await act(() => vi.advanceTimersByTimeAsync(550));
    type("Changed");
    fireEvent.click(button("Done"));
    fireEvent.click(button("Done"));
    await act(async () => finish("one"));
    await act(() => vi.advanceTimersByTimeAsync(600));
    expect(write).toHaveBeenCalledTimes(2);
    expect(write.mock.calls[1][0]).toMatchObject({
      heads: ["one"],
      fields: { title: "Changed" },
    });
  });
});

describe("known conflicts", () => {
  it.each(["Open record", "Toggle"])(
    "routes %s to review without an ordinary save",
    async (action) => {
      state.rows = [conflict(state.rows[0])];
      await start();
      fireEvent.click(button(action));
      expect(screen.queryByLabelText("Title")).toBeNull();
      expect(write).not.toHaveBeenCalled();
      await act(async () => {
        fireEvent.click(button("Keep version 2"));
      });
      expect(write).toHaveBeenCalledTimes(1);
      expect(write.mock.calls[0][0]).toMatchObject({
        resolve: true,
        heads: ["a", "b"],
        fields: { title: "Right" },
      });
      expect(screen.queryByRole("dialog")).toBeNull();
    },
  );
  it("keeps an unsaved edit available for review when a conflict arrives", async () => {
    await start();
    fireEvent.click(button("Open record"));
    await act(() => vi.advanceTimersByTimeAsync(1000));
    type("Local changes");
    state = { ...state, rows: [conflict(state.rows[0])] };
    await incoming();
    expect(screen.getByText("Unsaved draft")).toBeTruthy();
    await act(() => vi.advanceTimersByTimeAsync(700));
    expect(write).not.toHaveBeenCalled();
    expect(screen.getByText("Local changes")).toBeTruthy();
    expect(localStorage.getItem("byteday:draft")).toContain("Local changes");
    cleanup();
    await start();
    expect(screen.getByText("Local changes")).toBeTruthy();
    expect(button("Keep version 1")).toBeTruthy();
    fireEvent.click(screen.getByText("Merge manually"));
    fireEvent.click(button("Use draft in merge"));
    await act(async () => {
      fireEvent.click(button("Save merged record"));
    });
    expect(write.mock.calls[0][0]).toMatchObject({
      resolve: true,
      fields: { title: "Local changes" },
    });
    expect(localStorage.getItem("byteday:draft")).toBeNull();
  });
});

it("isolates dev drafts without changing the production recovery key", async () => {
  const original = JSON.stringify({
    ...state.rows[0],
    draft: { title: "Private production draft" },
  });
  localStorage.setItem("byteday:draft", original);
  state.development = true;
  await start();
  expect(screen.queryByRole("dialog")).toBeNull();
  fireEvent.click(button("Open record"));
  type("Work in progress");
  expect(localStorage.getItem("byteday:dev:draft")).toContain(
    "Work in progress",
  );
  cleanup();
  await start();
  expect(screen.getByDisplayValue("Work in progress")).toBeTruthy();
  await act(async () => {
    fireEvent.click(button("Done"));
  });
  expect(localStorage.getItem("byteday:draft")).toBe(original);
  expect(localStorage.getItem("byteday:dev:draft")).toBeNull();
  cleanup();
  state.development = false;
  await start();
  expect(screen.getByDisplayValue("Private production draft")).toBeTruthy();
});

it("reviews a conflicted routine check without changing the routine", async () => {
  const routine = fresh("routine", { title: "Walk" });
  const log = conflict(checked(routine, date()));
  state.rows = [routine, log];
  await start();
  fireEvent.click(button("Toggle"));
  expect(write).not.toHaveBeenCalled();
  await act(async () => {
    fireEvent.click(button("Keep version 1"));
  });
  expect(write.mock.calls[0][0]).toMatchObject({
    id: log.id,
    kind: "check",
    resolve: true,
  });
});

it("keeps a rejected resolution in review and allows retry", async () => {
  const journal = conflict(fresh("journal", { date: date() }, date()));
  state.rows = [journal];
  await start();
  fireEvent.click(button("Open record"));
  expect(screen.queryByText("Daily reflection")).toBeNull();
  write.mockRejectedValueOnce(new Error("Save failed"));
  await act(async () => {
    fireEvent.click(button("Keep version 1"));
  });
  expect(screen.getByRole("alert").textContent).toBe("Error: Save failed");
  await act(async () => {
    fireEvent.click(button("Keep version 1"));
  });
  expect(screen.queryByRole("dialog")).toBeNull();
});

it("prevents stale editing when a conflict is resolved elsewhere", async () => {
  const row = state.rows[0];
  state.rows = [conflict(row)];
  await start();
  fireEvent.click(button("Open record"));
  state = { ...state, rows: [row] };
  await incoming();
  expect(screen.queryByLabelText("Title")).toBeNull();
  expect(screen.getByText(/has been resolved/)).toBeTruthy();
  await act(async () => {
    fireEvent.click(button("Close"));
  });
  expect(write).not.toHaveBeenCalled();
});

describe("manual merge safety", () => {
  function beginMerge() {
    fireEvent.click(button("Open record"));
    fireEvent.click(screen.getByText("Merge manually"));
    fireEvent.change(screen.getByLabelText("title"), {
      target: { value: "My merged title" },
    });
  }
  it("retains edited fields across incoming versions and requires another review", async () => {
    const record = conflict(state.rows[0]);
    state.rows = [record];
    await start();
    beginMerge();
    state = {
      ...state,
      rows: [
        {
          ...record,
          heads: ["b", "c"],
          fields: { title: "Other", notes: "Remote notes" },
        },
      ],
    };
    await incoming();
    expect(screen.getByDisplayValue("My merged title")).toBeTruthy();
    expect((button("Save merged record") as HTMLButtonElement).disabled).toBe(
      true,
    );
    fireEvent.click(button("Reviewed new versions"));
    await act(async () => {
      fireEvent.click(button("Save merged record"));
    });
    expect(write.mock.calls[0][0]).toMatchObject({
      resolve: true,
      heads: ["b", "c"],
      fields: { title: "My merged title", notes: "Remote notes" },
    });
  });
  it("recovers after closing and restarting, isolates profiles and clears only on success", async () => {
    state.rows = [conflict(state.rows[0])];
    await start();
    beginMerge();
    fireEvent.click(button("Close"));
    cleanup();
    state.development = true;
    await start();
    fireEvent.click(button("Open record"));
    expect(screen.queryByDisplayValue("My merged title")).toBeNull();
    cleanup();
    state.development = false;
    await start();
    fireEvent.click(button("Open record"));
    expect(screen.getByDisplayValue("My merged title")).toBeTruthy();
    write.mockRejectedValueOnce(new Error("Changed during save"));
    await act(async () => {
      fireEvent.click(button("Save merged record"));
    });
    cleanup();
    await start();
    fireEvent.click(button("Open record"));
    expect(screen.getByDisplayValue("My merged title")).toBeTruthy();
    await act(async () => {
      fireEvent.click(button("Save merged record"));
    });
    cleanup();
    await start();
    fireEvent.click(button("Open record"));
    expect(screen.queryByDisplayValue("My merged title")).toBeNull();
  });
  it("keeps a manual draft readable when another device resolves the conflict", async () => {
    const record = state.rows[0];
    state.rows = [conflict(record)];
    await start();
    beginMerge();
    state = { ...state, rows: [record] };
    await incoming();
    expect(screen.getByText("My merged title")).toBeTruthy();
    expect(screen.queryByText("Save merged record")).toBeNull();
    expect(write).not.toHaveBeenCalled();
  });
  it.each([
    ["journal", { date: "2026-03-10" }],
    ["check", { routine: "walk", date: "2026-03-10" }],
    ["step", { goal: "goal", slot: "3-2" }],
    ["area", { goal: "goal", slot: "3" }],
  ] as const)(
    "locks %s identity fields in manual review",
    async (kind, identity) => {
      const record = conflict(fresh(kind, { ...identity, title: "A" }));
      record.versions.forEach((v) => Object.assign(v.fields, identity));
      state.rows = [record];
      await start();
      beginMerge();
      for (const key of Object.keys(identity))
        expect(screen.queryByLabelText(key)).toBeNull();
      await act(async () => {
        fireEvent.click(button("Save merged record"));
      });
      expect(write.mock.calls[0][0].fields).toMatchObject({
        ...identity,
        title: "My merged title",
      });
    },
  );
  it("requires review to restore a divergent pair of tombstones", async () => {
    const record = conflict({ ...state.rows[0], deleted: true });
    record.versions.forEach((v) => {
      v.deleted = true;
    });
    state.rows = [record];
    await start(true);
    expect(screen.getByText("Conflicts · 1")).toBeTruthy();
    expect(screen.queryByText("Restore")).toBeNull();
    await act(async () => {
      fireEvent.click(button("Restore version 2"));
    });
    expect(write.mock.calls[0][0]).toMatchObject({
      fields: { title: "Right" },
      deleted: false,
      resolve: true,
    });
  });
});

it("preserves a second Settings merge edited while the first saves", async () => {
  const first = conflict(state.rows[0]);
  const second = conflict(fresh("goal", { title: "Second" }));
  state.rows = [first, second];
  await start(true);
  const inputs = screen.getAllByLabelText("title");
  fireEvent.change(inputs[0], { target: { value: "First draft" } });
  let resolve!: (id: string) => void;
  write.mockImplementationOnce(() => new Promise((r) => (resolve = r)));
  fireEvent.click(screen.getAllByText("Save merged record")[0]);
  fireEvent.change(inputs[1], { target: { value: "Second draft" } });
  state = { ...state, rows: [second] };
  await act(async () => resolve("saved"));
  cleanup();
  await start(true);
  expect(screen.getByDisplayValue("Second draft")).toBeTruthy();
  expect(localStorage.getItem("byteday:draft:merges")).not.toContain(
    "First draft",
  );
});

it("keeps the merge in memory and reports a local storage failure", async () => {
  state.rows = [conflict(state.rows[0])];
  await start(true);
  const set = vi
    .spyOn(Storage.prototype, "setItem")
    .mockImplementationOnce(() => {
      throw Error("Storage full");
    });
  try {
    fireEvent.change(screen.getByLabelText("title"), {
      target: { value: "Unsaved draft" },
    });
    expect(screen.getByDisplayValue("Unsaved draft")).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toMatch(
      /storage is unavailable/,
    );
  } finally {
    set.mockRestore();
  }
});

describe("planner notifications", () => {
  it("requests only cursor updates on focus or every 30 seconds and detaches on unmount", async () => {
    await start();
    expect(listen).toHaveBeenCalledWith(
      "planner-changed",
      expect.any(Function),
    );
    expect(read).toHaveBeenCalledWith({ since: null });
    await act(() => vi.advanceTimersByTimeAsync(29_000));
    expect(read).toHaveBeenCalledTimes(1);
    await act(() => vi.advanceTimersByTimeAsync(1000));
    expect(read).toHaveBeenLastCalledWith({ since: 1 });
    await act(async () => {
      window.dispatchEvent(new Event("focus"));
    });
    expect(read).toHaveBeenCalledTimes(3);
    cleanup();
    expect(stop).toHaveBeenCalledTimes(1);
    await act(() => vi.advanceTimersByTimeAsync(60_000));
    await incoming();
    expect(read).toHaveBeenCalledTimes(3);
  });

  it("retains untouched records and hides incoming tombstones across deltas", async () => {
    const first = { ...state.rows[0], created: 1 };
    const other = { ...fresh("goal", { title: "Other" }), created: 2 };
    state.rows = [first, other];
    await start();
    const titles = () => screen.getByTestId("titles").textContent;
    read.mockReturnValueOnce({
      ...state,
      cursor: 2,
      reset: false,
      rows: [{ ...first, fields: { title: "Updated" } }],
    });
    await incoming();
    expect(titles()).toBe("Updated|Other");
    read.mockReturnValueOnce({
      ...state,
      cursor: 3,
      reset: false,
      rows: [{ ...other, deleted: true }],
    });
    await incoming();
    expect(read).toHaveBeenLastCalledWith({ since: 2 });
    expect(titles()).toBe("Updated");
    read.mockReturnValueOnce({ ...state, cursor: 3, reset: false, rows: [] });
    await incoming();
    expect(titles()).toBe("Updated");
  });

  it("coalesces events while a read is delayed and continues from the returned cursor", async () => {
    await start();
    let release!: (s: Snapshot) => void;
    read.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = resolve;
        }),
    );
    await incoming();
    await incoming();
    await incoming();
    expect(read).toHaveBeenCalledTimes(2);
    read.mockReturnValueOnce({
      ...state,
      cursor: 3,
      reset: false,
      rows: [{ ...state.rows[0], fields: { title: "Latest" } }],
    });
    await act(async () => release({ ...state, cursor: 2 }));
    expect(read).toHaveBeenCalledTimes(3);
    expect(read).toHaveBeenLastCalledWith({ since: 2 });
    expect(screen.getByTestId("titles").textContent).toBe("Latest");
  });

  it("continues with the local view if startup reconciliation is delayed", async () => {
    state.folder = "/pending";
    state.phase = "importing";
    await start(true);
    expect(screen.queryByText("Settings")).toBeNull();
    await act(() => vi.advanceTimersByTimeAsync(2200));
    expect(read).toHaveBeenLastCalledWith({ since: 1 });
    expect(screen.getByText(/Importing…/)).toBeTruthy();
    state.phase = "synced";
    state.last = "2026-01-01T00:00:00Z";
    await incoming();
    expect(screen.getByText(/Synced/)).toBeTruthy();
  });

  it("recovers a missed change if registration fails", async () => {
    vi.mocked(listen).mockRejectedValueOnce(Error("Unavailable"));
    await start();
    state.rows = [fresh("goal", { title: "From timer" })];
    await act(() => vi.advanceTimersByTimeAsync(30000));
    expect(screen.getByTestId("titles").textContent).toBe("From timer");
  });
});

describe("sync status", () => {
  it("never reports success before a connected workspace has reconciled", async () => {
    state.folder = "/pending";
    state.phase = "synced";
    await start(true);
    expect(screen.getByText(/Sync queued/)).toBeTruthy();
    expect(screen.queryByText(/Connected/)).toBeNull();
  });
  it("keeps the error and conflict count visible together", async () => {
    state = {
      ...state,
      folder: "/bad",
      error: "Unreadable revision",
      phase: "failed",
      rows: [conflict(state.rows[0])],
    };
    await start(true);
    expect(screen.getByText(/Sync failed/)).toBeTruthy();
    expect(screen.getByText(/Unreadable revision/)).toBeTruthy();
    expect(screen.getByText("Conflicts · 1")).toBeTruthy();
  });
  it("distinguishes offline, pending and active work even with an earlier successful sync", () => {
    const connected = {
      ...state,
      folder: "/folder",
      last: "2026-01-01T00:00:00Z",
    };
    expect(syncLabel({ ...connected, phase: "synced", pending: 1 })).toBe(
      "Changes pending",
    );
    expect(syncLabel({ ...connected, phase: "publishing" })).toBe(
      "Publishing…",
    );
    expect(
      syncLabel({ ...connected, phase: "offline", error: "missing" }),
    ).toBe("Folder offline");
    expect(syncLabel({ ...connected, phase: "checking" })).toBe(
      "Checking folder…",
    );
  });
});

describe("privacy choices", () => {
  const key = "byteday1-" + "A".repeat(43);
  function nativeResponses(fail = false) {
    const operations = vi.fn();
    vi.mocked(invoke).mockImplementation(async (cmd, args) => {
      if (cmd === "state") return { reset: true, ...state };
      if (cmd === "recovery_key") return key;
      if (cmd === "action") {
        operations(args);
        if (fail) throw Error("Incorrect recovery key");
        return true;
      }
      throw Error(cmd);
    });
    return operations;
  }
  it.each([
    ["Create a synced workspace", "Choose folder", "secure"],
    ["Encrypted backup", "Save backup", "seal"],
  ])(
    "requires confirmation for %s and keeps keys out of local storage",
    async (label, proceed, mode) => {
      const ops = nativeResponses();
      await start(true);
      if (label === "Encrypted backup")
        fireEvent.click(screen.getByText("Recovery", { selector: "summary" }));
      await act(async () => fireEvent.click(button(label)));
      expect(screen.getByDisplayValue(key)).toBeTruthy();
      expect((button(proceed) as HTMLButtonElement).disabled).toBe(true);
      const confirm = screen.getByLabelText("Confirm your saved key");
      fireEvent.change(confirm, { target: { value: key + "B" } });
      expect((button(proceed) as HTMLButtonElement).disabled).toBe(true);
      fireEvent.change(confirm, { target: { value: key } });
      await act(async () => fireEvent.click(button(proceed)));
      expect(ops).toHaveBeenCalledWith({ mode, recovery: key });
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(JSON.stringify(localStorage)).not.toContain(key);
    },
  );
  it("keeps failed recovery open and never falls back to plain sync", async () => {
    const ops = nativeResponses(true);
    await start(true);
    fireEvent.click(button("Choose existing folder"));
    fireEvent.change(screen.getByLabelText("Recovery key"), {
      target: { value: key },
    });
    await act(async () => fireEvent.click(button("Choose folder")));
    expect(screen.getByRole("alert").textContent).toContain(
      "Incorrect recovery key",
    );
    expect(ops).toHaveBeenCalledTimes(1);
    expect(ops).toHaveBeenCalledWith({ mode: "unlock", recovery: key });
    fireEvent.click(button("Cancel"));
    expect(screen.queryByRole("dialog")).toBeNull();
  });
  it("offers migration after a clean legacy sync and only shows progress while waiting", async () => {
    state.folder = "/workspace";
    state.phase = "checking";
    state.compact = "offer";
    const ops = nativeResponses();
    await start(true);
    expect(screen.queryByRole("dialog")).toBeNull();
    state.phase = "synced";
    await incoming();
    expect(screen.getByRole("dialog", { name: /fewer files/ })).toBeTruthy();
    await act(async () => fireEvent.click(button("Upgrade sync")));
    expect(ops).toHaveBeenCalledWith({ mode: "compact", recovery: undefined });
    state.compact = "1/2";
    await incoming();
    expect(screen.getByText(/1\/2 devices verified/)).toBeTruthy();
    expect(screen.queryByRole("dialog")).toBeNull();
    state.compact = "ready";
    await incoming();
    expect(screen.queryByText(/devices verified/)).toBeNull();
    expect(screen.queryByRole("button", { name: "Upgrade sync" })).toBeNull();
  });
  it("remembers declining without leaving a Settings action", async () => {
    state.folder = "/workspace";
    state.phase = "synced";
    state.compact = "offer";
    const ops = nativeResponses();
    await start(true);
    await act(async () => fireEvent.click(button("Keep current format")));
    expect(ops).toHaveBeenCalledWith({
      mode: "skip_compact",
      recovery: undefined,
    });
    state.compact = "skipped";
    await incoming();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByRole("button", { name: "Upgrade sync" })).toBeNull();
  });
  it("requires explicit permission for a readable export, even with encrypted sync", async () => {
    state.folder = "/workspace";
    state.encrypted = true;
    state.phase = "synced";
    const ops = nativeResponses();
    await start(true);
    expect(screen.getByText(/Encrypted sync folder/)).toBeTruthy();
    fireEvent.click(screen.getByText("Recovery", { selector: "summary" }));
    fireEvent.click(button("Export JSON"));
    expect(
      screen.getByRole("dialog", { name: /readable history/ }),
    ).toBeTruthy();
    await act(async () => fireEvent.click(button("Cancel")));
    expect(ops).not.toHaveBeenCalled();
  });
});

describe("field-by-field review", () => {
  it("compares differences, persists selected values and preserves manual edits until explicit resolution", async () => {
    const record = conflict({
      ...state.rows[0],
      fields: { title: "Original", notes: "Keep", date: "2026-03-01" },
    });
    Object.assign(record.versions[0].fields, {
      notes: "Keep",
      date: "2026-03-01",
    });
    Object.assign(record.versions[1].fields, { date: "2026-03-01" });
    state.rows = [record];
    await start();
    fireEvent.click(button("Open record"));
    expect(screen.queryByText("2026-03-01", { selector: "p" })).toBeNull();
    fireEvent.click(button("Show matching fields (1)"));
    expect(screen.getAllByText("2026-03-01", { selector: "p" })).toHaveLength(
      2,
    );
    fireEvent.click(button("Use title from version 2"));
    expect(screen.getByDisplayValue("Right")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("title"), {
      target: { value: "Manual" },
    });
    fireEvent.click(button("Use notes from version 2"));
    expect(write).not.toHaveBeenCalled();
    cleanup();
    await start();
    fireEvent.click(button("Open record"));
    expect(screen.getByDisplayValue("Manual")).toBeTruthy();
    expect((screen.getByLabelText("notes") as HTMLTextAreaElement).value).toBe(
      "",
    );
    await act(async () => {
      fireEvent.click(button("Save merged record"));
    });
    expect(write.mock.calls[0][0]).toMatchObject({
      heads: ["a", "b"],
      resolve: true,
      fields: { title: "Manual", notes: "", date: "2026-03-01" },
    });
  });
  it("blocks value selection on stale versions and keeps identity fields read-only", async () => {
    const record = conflict(fresh("journal", { date: date() }, date()));
    record.versions[0].fields.date = date();
    record.versions[1].fields.date = date(-1);
    state.rows = [record];
    await start();
    fireEvent.click(button("Open record"));
    expect(screen.queryByRole("button", { name: /Use date/ })).toBeNull();
    fireEvent.click(button("Use title from version 1"));
    state.rows = [{ ...record, heads: ["a", "c"] }];
    await incoming();
    expect(
      (button("Use title from version 2") as HTMLButtonElement).disabled,
    ).toBe(true);
    fireEvent.click(button("Reviewed new versions"));
    fireEvent.click(button("Use title from version 2"));
    expect(screen.getByDisplayValue("Right")).toBeTruthy();
    expect(write).not.toHaveBeenCalled();
  });
});
it("refuses pre-start routine logs even outside the progress screen", async () => {
  state.rows = [fresh("routine", { start: date(1), title: "Tomorrow" })];
  await start();
  fireEvent.click(button("Toggle"));
  expect(write).not.toHaveBeenCalled();
});
it("opens a conflicting routine itself instead of changing its log", async () => {
  state.rows = [conflict(fresh("routine", { start: date(), title: "Review" }))];
  await start();
  fireEvent.click(button("Toggle"));
  expect(screen.getByText("Review conflict")).toBeTruthy();
  expect(write).not.toHaveBeenCalled();
});
