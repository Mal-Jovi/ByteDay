import { useRef, useState, type KeyboardEvent } from "react";
import { useApp, fresh, done, type Row } from "./store";
import { Add, List, type Go } from "./Planner";
export function Chart({ goal, go }: { goal: string; go: Go }) {
  const { of } = useApp();
  const goals = of("goal");
  const g = goals.find((g) => g.id === goal) || goals[0];
  if (!g)
    return (
      <>
        <h1>Goal grid</h1>
        <p>
          Your goal sits at the center of a Sudoku-like grid. Grow your planning
          tree by adding eight areas around it, each with room for eight
          actions.
        </p>
        <Add kind="goal" />
      </>
    );
  return <PlanningTree key={g.id} g={g} goals={goals} go={go} />;
}

const cells = Array.from({ length: 9 }, (_, i) => i);
const areas = cells.filter((i) => i !== 4);
const displayNumber = (slot: number) => (slot > 4 ? slot : slot + 1);
// The DOM groups each three-by-three square. Keyboard movement follows
// visual rows and columns across the borders of those squares.
function position(block: number, cell: number) {
  const row = Math.floor(block / 3) * 3 + Math.floor(cell / 3);
  const column = (block % 3) * 3 + (cell % 3);
  return row * 9 + column;
}
function slotAt(index: number) {
  const row = Math.floor(index / 9),
    col = index % 9;
  const block = Math.floor(row / 3) * 3 + Math.floor(col / 3);
  return block === 4 ? (row % 3) * 3 + (col % 3) : block;
}
function PlanningTree({ g, goals, go }: { g: Row; goals: Row[]; go: Go }) {
  const { of, edit, find } = useApp();
  const tree = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState(40);
  const selected = slotAt(active);
  const steps = of("step").filter((r) => r.fields.goal === g.id);
  function focus(index: number) {
    tree.current
      ?.querySelector<HTMLButtonElement>('[data-position="' + index + '"]')
      ?.focus();
  }
  function navigate(e: KeyboardEvent<HTMLButtonElement>, index: number) {
    if (e.altKey || e.shiftKey) return;
    const col = index % 9;
    const whole = e.metaKey || e.ctrlKey;
    const keys: Record<string, number> = {
      ArrowLeft: col > 0 ? index - 1 : index,
      ArrowRight: col < 8 ? index + 1 : index,
      ArrowUp: index >= 9 ? index - 9 : index,
      ArrowDown: index < 72 ? index + 9 : index,
      Home: whole ? 0 : index - col,
      End: whole ? 80 : index - col + 8,
      Escape: 40,
    };
    if (Object.hasOwn(keys, e.key)) {
      e.preventDefault();
      focus(keys[e.key]);
    }
  }
  function cell(kind: "area" | "step", slot: string) {
    return find(fresh(kind, { goal: g.id, slot }, g.id + "/" + slot));
  }
  const areaRows = cells.map((i) => (i === 4 ? g : cell("area", String(i))));
  function name(i: number) {
    const title = !areaRows[i].deleted && areaRows[i].fields.title;
    return "Area " + displayNumber(i) + (title ? " · " + title : "");
  }
  const related =
    selected === 4
      ? steps
      : steps.filter((r) => r.fields.slot.startsWith(selected + "-"));
  return (
    <>
      <div className="line">
        <h1>Goal grid</h1>
        <select
          aria-label="Goal"
          value={g.id}
          onChange={(e) => go("Goal grid", e.target.value)}
        >
          {goals.map((r) => (
            <option key={r.id} value={r.id}>
              {r.fields.title}
            </option>
          ))}
        </select>
      </div>
      <div className="line chart-tools">
        <select
          aria-label="Jump to area"
          value={selected}
          onChange={(e) => focus(position(Number(e.target.value), 4))}
        >
          <option value={4}>Central goal</option>
          {areas.map((i) => (
            <option value={i} key={i}>
              {name(i)}
            </option>
          ))}
        </select>
        <small>
          {related.filter((r) => !r.conflicts.length && done(r)).length} /{" "}
          {selected === 4 ? 64 : 8} actions
        </small>
        <button className="outline" onClick={() => focus(40)}>
          Center goal
        </button>
      </div>
      <p className="helper-text" id="chart-help">
        Name an area around the goal, then add actions to its matching square.
        Use arrow keys to move, Enter to edit and Esc to return to the goal.
      </p>
      <div
        className="chart"
        ref={tree}
        role="group"
        aria-label="Planning tree"
        aria-describedby="chart-help"
      >
        {cells.map((i) => (
          <div
            key={i}
            className={i === 4 ? "core" : i === selected ? "related" : ""}
          >
            {cells.map((j) => {
              const middle = i === 4 && j === 4;
              const area = i === 4 || j === 4;
              const slot = i === 4 ? j : i;
              const index = position(i, j);
              const row = area ? areaRows[slot] : cell("step", i + "-" + j);
              const title = !row.deleted && row.fields.title;
              const complete = !row.conflicts.length && done(row);
              const role = middle
                ? "Goal"
                : area
                  ? "Area " +
                    displayNumber(slot) +
                    (i === 4 ? "" : " · Outer square")
                  : "Area " + displayNumber(i) + ", action " + displayNumber(j);
              const label =
                role +
                " · " +
                (title || "Add") +
                (row.conflicts.length
                  ? " · Review conflict"
                  : complete
                    ? " · Completed"
                    : "");
              return (
                <button
                  key={j}
                  data-position={index}
                  tabIndex={active === index ? 0 : -1}
                  className={[
                    middle ? "center" : area ? "area" : "",
                    complete ? "complete" : "",
                    area && !middle && slot === selected ? "matched" : "",
                  ].join(" ")}
                  title={label}
                  aria-label={label}
                  onKeyDown={(e) => navigate(e, index)}
                  onFocus={() => setActive(index)}
                  onClick={() => {
                    setActive(index);
                    edit(row);
                  }}
                >
                  {complete && "✓ "}
                  {title || (area ? "Area " + displayNumber(slot) : "+")}
                </button>
              );
            })}
          </div>
        ))}
      </div>
      <List
        kind="milestone"
        goal={g.id}
        items={of("milestone").filter((r) => r.fields.goal === g.id)}
      />
      <List kind="step" items={steps} />
    </>
  );
}
