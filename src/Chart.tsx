import { Dropdown } from "./Dropdown";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useApp, done, type Row } from "./store";
import { Info } from "@phosphor-icons/react/dist/csr/Info";
import { PlanningGrid } from "./PlanningGrid";
import {
  gridCell,
  cells,
  areas,
  position,
  displayNumber,
  slotAt,
} from "./gridLayout";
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
  const steps = of("step").filter((r) => r.fields.goal === g.id);
  function focus(index: number) {
    tree.current
      ?.querySelector<HTMLButtonElement>('[data-position="' + index + '"]')
      ?.focus();
  }
  function cell(kind: "area" | "step", slot: string) {
    return find(gridCell(g.id, kind, slot));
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
        <PlanningGrid {...{ tree, active, setActive, areaRows, cell, edit }} />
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
