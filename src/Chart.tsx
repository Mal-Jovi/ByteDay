import { Dropdown } from "./Dropdown";
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import { useApp, fresh, done, type Row } from "./store";
import { Info } from "@phosphor-icons/react/dist/csr/Info";
import { cells, areas } from "./gridLayout";
import { Add, List, type Go } from "./Planner";
export function Chart({ goal, go }: { goal: string; go: Go }) {
  const { of } = useApp();
  const goals = of("goal");
  const g =
    goals.find((g) => g.id === goal) || goals.find((g) => !done(g)) || goals[0];
  if (!g)
    return (
      <>
        <div className="grid-title">
          <h1>Goal Grid</h1>
          <GridHint />
        </div>
        <Add kind="goal" />
      </>
    );
  return <PlanningTree key={g.id} g={g} goals={goals} go={go} />;
}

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
function GridHint() {
  const [open, setOpen] = useState(false);
  const hint = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    function dismiss(event: PointerEvent | FocusEvent) {
      if (!hint.current?.contains(event.target as Node)) setOpen(false);
    }
    function escape(event: globalThis.KeyboardEvent) {
      if (event.key === "Escape") {
        setOpen(false);
        trigger.current?.focus();
      }
    }
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("focusin", dismiss);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("focusin", dismiss);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);
  return (
    <div className="grid-hint" ref={hint}>
      <button
        ref={trigger}
        aria-label="Goal Grid help"
        aria-controls="chart-help"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <Info />
      </button>
      <div id="chart-help" hidden={!open}>
        <p>
          Name an area around the goal, then add actions to its matching square.
        </p>
        <p>
          Use the arrow keys to move, <kbd>Enter</kbd> to edit and{" "}
          <kbd>Esc</kbd> to return to the goal.
        </p>
      </div>
    </div>
  );
}

function PlanningTree({ g, goals, go }: { g: Row; goals: Row[]; go: Go }) {
  const { of, edit, find } = useApp();
  const tree = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState(40);
  const [detail, setDetail] = useState(false);
  const detailHeading = useRef<HTMLHeadingElement>(null);
  const restoreCell = useRef(false);
  useLayoutEffect(() => {
    if (detail) detailHeading.current?.focus();
    else if (restoreCell.current) {
      focus(active);
      restoreCell.current = false;
    }
  }, [detail]);
  const selected = slotAt(active);
  const steps = of("step")
    .filter((r) => r.fields.goal === g.id)
    .sort((a, b) => {
      const first = a.fields.date;
      const second = b.fields.date;
      if (!first || !second) return Number(!first) - Number(!second);
      return first.localeCompare(second);
    });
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
  const planned = related.filter((r) => !r.conflicts.length);
  const completed = planned.filter(done).length;
  const nextSlot = areas.find((j) => {
    const row = cell("step", selected + "-" + j);
    return !row.conflicts.length && (!row.heads.length || row.deleted);
  });
  function openArea() {
    if (selected === 4) setActive(position(0, 4));
    setDetail(true);
    restoreCell.current = true;
  }
  const toolbar = (
    <div className="chart-tools">
      <div className="grid-title">
        <h1>Goal Grid</h1>
        {!detail && <GridHint />}
      </div>
      <Dropdown
        label="Goal"
        value={g.id}
        onChange={(id) => go("Goal Grid", id)}
        options={goals.map((goal) => ({
          value: goal.id,
          label: goal.fields.title,
        }))}
      />
      {!detail && (
        <>
          <small>
            {completed} / {selected === 4 ? 64 : 8} grid slots complete
          </small>
          <button className="outline" onClick={openArea}>
            Area detail
          </button>
          <button className="outline" onClick={() => focus(40)}>
            Center goal
          </button>
        </>
      )}
    </div>
  );
  if (detail)
    return (
      <>
        {toolbar}
        <section className="area-detail">
          <div className="line">
            <strong>{g.fields.title}</strong>
            <button className="outline" onClick={() => setDetail(false)}>
              Full grid
            </button>
          </div>
          <div className="area-layout">
            <div className="area-map" role="group" aria-label="Goal areas">
              {cells.map((i) =>
                i === 4 ? (
                  <span key={i} role="img" aria-label="Central goal">
                    ◎
                  </span>
                ) : (
                  <button
                    key={i}
                    aria-pressed={selected === i}
                    aria-label={name(i)}
                    onClick={() => setActive(position(i, 4))}
                  >
                    {displayNumber(i)}
                  </button>
                ),
              )}
            </div>
            <div>
              <small>Area {displayNumber(selected)} of 8</small>
              <h2 ref={detailHeading} tabIndex={-1}>
                {(!areaRows[selected].deleted &&
                  areaRows[selected].fields.title) ||
                  "Unnamed area"}
              </h2>
              <small>
                {completed} of {planned.length} planned actions complete
              </small>
              <button onClick={() => edit(areaRows[selected])}>
                {!areaRows[selected].deleted && areaRows[selected].fields.title
                  ? "Edit area"
                  : "Name area"}
              </button>
              <List kind="step" items={related} heading={false} />
              <button
                disabled={nextSlot === undefined}
                className="outline"
                onClick={() => {
                  if (nextSlot !== undefined)
                    edit(cell("step", selected + "-" + nextSlot));
                }}
              >
                Add action
              </button>
              {nextSlot === undefined && (
                <small>All eight action slots are in use.</small>
              )}
            </div>
          </div>
        </section>
      </>
    );
  return (
    <>
      <div className="grid-overview">
        {toolbar}
        {!areas.some(
          (i) => !areaRows[i].deleted && areaRows[i].fields.title,
        ) && (
          <button
            className="first-area"
            onClick={() => {
              setActive(position(0, 4));
              setDetail(true);
              restoreCell.current = true;
              edit(areaRows[0]);
            }}
          >
            Name your first area
          </button>
        )}
        <div
          className="chart"
          ref={tree}
          role="group"
          aria-label="Planning tree"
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
                    : "Area " +
                      displayNumber(i) +
                      ", action " +
                      displayNumber(j);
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
                    <span>
                      {complete && "✓ "}
                      {title || (area ? "Area " + displayNumber(slot) : "+")}
                    </span>
                  </button>
                );
              })}
            </div>
          ))}
        </div>
      </div>
      <List
        kind="milestone"
        goal={g.id}
        items={of("milestone").filter((r) => r.fields.goal === g.id)}
      />
      <GoalActions steps={steps} areaRows={areaRows} />
    </>
  );
}

function GoalActions({ steps, areaRows }: { steps: Row[]; areaRows: Row[] }) {
  const sections = areas
    .map((slot) => {
      const area = areaRows[slot];
      const title =
        (!area.deleted && area.fields.title?.trim()) ||
        "Area " + displayNumber(slot);
      return {
        slot,
        title,
        actions: steps.filter((step) =>
          step.fields.slot.startsWith(slot + "-"),
        ),
      };
    })
    .filter((section) => section.actions.length)
    .sort((a, b) =>
      a.title.localeCompare(b.title, "en", {
        sensitivity: "base",
        numeric: true,
      }),
    );
  const planned = steps.filter((step) => !step.conflicts.length);
  return (
    <section className="goal-actions" aria-labelledby="goal-actions-title">
      <div className="line">
        <h2 id="goal-actions-title">Goal actions</h2>
        {steps.length > 0 && (
          <small>
            {planned.filter(done).length} / {planned.length}
          </small>
        )}
      </div>
      {sections.map(({ slot, title, actions }) => (
        <div key={slot}>
          <h3>{title}</h3>
          <List kind="step" items={actions} heading={false} />
        </div>
      ))}
    </section>
  );
}
