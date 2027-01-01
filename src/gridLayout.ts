import { fresh } from "./model";
export const cells = Array.from({ length: 9 }, (_, i) => i);
export const areas = cells.filter((i) => i !== 4);

export const displayNumber = (slot: number) => (slot > 4 ? slot : slot + 1);
// The DOM groups each three-by-three square. Keyboard movement follows
// visual rows and columns across the borders of those squares.
export function position(block: number, cell: number) {
  const row = Math.floor(block / 3) * 3 + Math.floor(cell / 3);
  const column = (block % 3) * 3 + (cell % 3);
  return row * 9 + column;
}
export function slotAt(index: number) {
  const row = Math.floor(index / 9),
    col = index % 9;
  const block = Math.floor(row / 3) * 3 + Math.floor(col / 3);
  return block === 4 ? (row % 3) * 3 + (col % 3) : block;
}

export function gridCell(goal: string, kind: "area" | "step", slot: string) {
  return fresh(kind, { goal, slot }, goal + "/" + slot);
}

export function cellAt(index: number) {
  return (Math.floor(index / 9) % 3) * 3 + (index % 3);
}
