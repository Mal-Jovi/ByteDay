import type { SyncPhase } from "./syncStatus";
import { v5 } from "uuid";
export type Kind =
  | "goal"
  | "area"
  | "step"
  | "task"
  | "routine"
  | "milestone"
  | "check"
  | "journal";
export type Fields = Record<string, string>;

type Version = {
  fields: Fields;
  deleted: boolean;
  device: string;
  modified: number;
  id: string;
};
export type Row = {
  draft?: Fields;
  id: string;
  kind: Kind;
  fields: Fields;
  heads: string[];
  deleted: boolean;
  conflicts: string[];
  versions: Version[];
  created: number;
};
export type Snapshot = {
  development: boolean;
  companion?: boolean;
  encrypted: boolean;
  compact?: "offer" | "checking" | "ready" | "skipped" | `${number}/${number}`;
  rows: Row[];
  ready: boolean;
  folder: string;
  pending: number;
  cursor: number;
  phase: SyncPhase;
  error: string;
  last: string;
};
export const fresh = (kind: Kind, fields: Fields = {}, key?: string): Row => ({
  kind,
  fields,
  id: key ? v5(kind + "/" + key, v5.URL) : crypto.randomUUID(),
  heads: [],
  deleted: false,
  conflicts: [],
  versions: [],
  created: Date.now(),
});
export function date(offset = 0, base = new Date()) {
  const d = new Date(base);
  d.setDate(d.getDate() + offset);
  return [
    d.getFullYear(),
    String(d.getMonth() + 1).padStart(2, "0"),
    String(d.getDate()).padStart(2, "0"),
  ].join("-");
}
export function format(day: string, full = false) {
  return new Date(day + "T12:00:00").toLocaleDateString(
    "en-US",
    full
      ? { weekday: "long", month: "long", day: "numeric", year: "numeric" }
      : { month: "short", day: "numeric" },
  );
}
export const done = (r: Row) => !r.deleted && r.fields.done === "yes";
export const checked = (r: Row, day: string) =>
  fresh("check", { routine: r.id, date: day }, r.id + day);
export const titles = {
  goal: "goal",
  area: "supporting area",
  step: "goal action",
  task: "task",
  routine: "routine",
  milestone: "other goal",
  check: "routine log",
  journal: "reflection",
};
