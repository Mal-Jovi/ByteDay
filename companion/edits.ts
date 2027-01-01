import type { Row } from "../src/model";
import { gridCell } from "../src/gridLayout";
import type { Session, Planner } from "./client";

export type Editable =
  "task" | "routine" | "milestone" | "area" | "step" | "goal";
export type Grid = {
  goal: string;
  slot: string;
  parent: string;
  area: string | null;
  reuse: boolean;
};
export type Details = {
  type: "save";
  editor: string;
  grid?: Grid;
  id: string;
  kind: Editable;
  expected: string | null;
  title: string;
  notes: string;
  goal: string | null;
  date: string;
};
type Target = { grid?: Grid; id: string; kind: Editable; expected: string };
export type JournalChange = {
  type: "journal";
  entry: {
    date: string;
    expected: string | null;
    expectedPhotos: string[];
    photos: (string | import("../src/journalPhoto").JournalPhoto)[] | null;
    wins: string;
    notes: string;
    next: string;
    rating: string;
    delete: boolean;
    restore: boolean;
  };
};
export type Intent =
  | {
      type: "resolve";
      id: string;
      expected: string;
      fields: import("../src/model").Fields;
      deleted: boolean;
    }
  | { type: "recover"; id: string; expected: string }
  | JournalChange
  | Details
  | (Target & { type: "complete"; done: boolean })
  | (Target & { type: "delete" | "restore"; editor?: string })
  | {
      type: "check";
      routine: string;
      parent: string;
      date: string;
      expected: string | null;
      done: boolean;
    };
export type Command<T extends Intent = Intent> = {
  operation: string;
  change: T;
};
export type Draft = Command<Details>;
export type Saved = { id: string; revision: string };

export const editable = (r: Row): r is Row & { kind: Editable } =>
  r.kind === "task" ||
  r.kind === "milestone" ||
  r.kind === "routine" ||
  r.kind === "goal" ||
  r.kind === "step" ||
  r.kind === "area";
export function command<T extends Intent>(change: T): Command<T> {
  return { operation: crypto.randomUUID(), change };
}
type GridSnapshot = Pick<Planner, "day" | "rows" | "cleared">;
export function gridContext(
  planner: GridSnapshot,
  row?: Row,
): Grid | undefined {
  if (!row || (row.kind !== "step" && row.kind !== "area")) return;
  const { goal, slot } = row.fields;
  const revision = (id: string) =>
    planner.rows.find((r) => r.id === id)?.heads[0] ?? planner.cleared.get(id);
  return {
    goal,
    slot,
    parent: revision(goal) ?? "",
    area:
      row.kind === "step"
        ? (revision(gridCell(goal, "area", slot.split("-")[0]).id) ?? null)
        : null,
    reuse: !row.heads.length && planner.cleared.has(row.id),
  };
}
export function details(
  kind: Editable,
  planner: GridSnapshot,
  row?: Row,
  linked?: string,
): Details {
  const grid = gridContext(planner, row);
  return {
    type: "save",
    editor: crypto.randomUUID(),
    kind,
    id: row?.id ?? crypto.randomUUID(),
    expected: row?.heads[0] ?? (row && planner.cleared.get(row.id)) ?? null,
    grid,
    title: row?.fields.title ?? "",
    notes: row?.fields.notes ?? "",
    goal: grid ? null : row?.fields.goal || linked || null,
    date:
      kind === "routine"
        ? ""
        : row
          ? row.fields.date || ""
          : kind === "task"
            ? planner.day
            : "",
  };
}

export class SaveError extends Error {
  constructor(public reason: string) {
    super(
      (
        {
          dependency: "Restore the parent goal or routine first.",
          photo: "The desktop couldn’t verify this photo. Try another image.",
          title: "Enter a title to save.",
          stale:
            "This item changed elsewhere. Review the current version before saving.",
          parent:
            "The goal or area changed. Review the grid and reopen this cell before editing.",
          conflict:
            "This item has conflicting versions. Review them on the desktop.",
          goal: "The linked goal is unavailable. Choose another goal or clear the link.",
          invalid: "Check the title, notes, date and routine start.",
          operation: "This save has already been used for different changes.",
          large: "This change is too large. Shorten the title or notes.",
          drafts: "Resume or discard another draft first.",
          access: "Browser access ended.",
          unavailable:
            "Couldn’t save. Check the desktop connection and try again.",
          unknown: "Save unconfirmed. Check the result before retrying.",
        } as Record<string, string>
      )[reason] ?? "The desktop rejected this change.",
    );
  }
}

export function writer(session: Session, expired: () => void) {
  async function post<T>(route: string, body: unknown): Promise<T> {
    if (session.role !== "full") throw new SaveError("access");
    if (!navigator.onLine) throw new SaveError("unavailable");
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    try {
      const response = await fetch("/api/v1/" + route, {
        method: "POST",
        redirect: "error",
        cache: "no-store",
        signal: controller.signal,
        headers: {
          "Content-Type": "application/json",
          "X-ByteDay": "1",
          "X-CSRF-Token": session.csrf,
        },
        body: JSON.stringify(body),
      });
      if (response.status === 401 || response.status === 403) {
        expired();
        throw new SaveError("access");
      }
      if (response.status === 413) throw new SaveError("large");
      if (response.status >= 500) throw new Error();
      const data = await response.json();
      if (!response.ok) throw new SaveError(data?.error ?? "request");
      return data;
    } finally {
      clearTimeout(timer);
    }
  }
  return {
    recovery: <T>(body: unknown) => post<T>("recovery", body),
    drafts: async (discard?: string) =>
      (await post<{ drafts: Draft[] }>("drafts", { discard })).drafts,
    remember: (draft: Draft) => post("draft", draft),
    async save(
      request: Command,
      refresh: () => Promise<void>,
      retry = false,
    ): Promise<Saved> {
      const journal = request.change.type === "journal";
      async function check() {
        try {
          const prior = await post<Saved | null>(
            journal ? "reflection-receipt" : "receipt",
            request,
          );
          await refresh();
          return prior;
        } catch (error) {
          if (error instanceof SaveError) throw error;
          throw new SaveError("unknown");
        }
      }
      if (retry) {
        const prior = await check();
        if (prior) return prior;
      }
      let result: Saved;
      try {
        result = await post<Saved>(journal ? "reflection" : "mutate", request);
      } catch (error) {
        if (error instanceof SaveError) {
          if (error.reason !== "access") await refresh();
          throw error;
        }
        const prior = await check();
        if (prior) return prior;
        throw new SaveError("unknown");
      }
      await refresh();
      return result;
    },
  };
}
export type Writer = ReturnType<typeof writer>;
