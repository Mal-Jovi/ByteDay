import { useEffect, useRef, useState } from "react";
import { CaretRight } from "./icons";

const weekdays = ["M", "T", "W", "Th", "F", "S", "S"];
const monthLabel = new Intl.DateTimeFormat("en", { month: "short" });
const daysInMonth = (year: number, month: number) =>
  new Date(year, month + 1, 0).getDate();

function Meter({
  label,
  current,
  total,
}: {
  label: string;
  current: number;
  total: number;
}) {
  return (
    <div
      className="calendar-meter"
      role="meter"
      aria-label={label}
      aria-valuemin={1}
      aria-valuemax={total}
      aria-valuenow={current}
      aria-valuetext={current + " of " + total}
    >
      <div className="meter-heading" aria-hidden="true">
        <span>{label}</span>
        <span>
          {current}/{total}
        </span>
      </div>
      <div className="calendar-blocks" aria-hidden="true">
        {Array.from({ length: total }, (_, i) => (
          <i key={i} className={i < current ? "elapsed" : undefined} />
        ))}
      </div>
    </div>
  );
}

export function CalendarPill({ today }: { today: string }) {
  const [expanded, setExpanded] = useState(false);
  const pill = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!expanded) return;
    const dismiss = (event: PointerEvent) => {
      if (!pill.current?.contains(event.target as Node)) setExpanded(false);
    };
    document.addEventListener("pointerdown", dismiss, true);
    return () => document.removeEventListener("pointerdown", dismiss, true);
  }, [expanded]);
  const date = new Date(today + "T12:00:00");
  const year = date.getFullYear();
  const month = date.getMonth();
  const day = date.getDate();
  const weekday = 1 + ((date.getDay() + 6) % 7);
  const week = Math.min(4, Math.ceil(day / 7));
  const firstColumn = 1 + ((new Date(year, month, 1).getDay() + 6) % 7);
  const fullMonth = date.toLocaleDateString("en", { month: "long" });
  return (
    <div className="calendar-dock">
      <div
        className={"calendar-pill" + (expanded ? " is-expanded" : "")}
        ref={pill}
        role="group"
        aria-label={"Calendar progress for " + today}
        onKeyDown={(e) => {
          if (e.key === "Escape") setExpanded(false);
        }}
      >
        <svg
          className="calendar-crest"
          viewBox="0 0 72 12"
          aria-hidden="true"
          focusable="false"
        >
          <path d="M-2 10.5 H1 C16 10.5 23 2.5 36 2.5 S56 10.5 71 10.5 H74 V15 H-2 Z" />
        </svg>
        <button
          className="calendar-toggle"
          aria-label={expanded ? "Collapse calendar" : "Expand calendar"}
          aria-expanded={expanded}
          aria-controls="calendar-detail"
          onClick={() => setExpanded(!expanded)}
        >
          <CaretRight aria-hidden="true" />
        </button>
        <div className="calendar-summary slide-region" inert={expanded}>
          <div>
            <div className="summary-meters">
              <Meter label="Day" current={weekday} total={7} />
              <Meter label="Week" current={week} total={4} />
              <Meter label="Month" current={month + 1} total={12} />
            </div>
          </div>
        </div>
        <div
          id="calendar-detail"
          className="calendar-detail slide-region"
          inert={!expanded}
        >
          <div>
            <div className="calendar-columns">
              <section className="calendar-week">
                <h2>{date.toLocaleDateString("en", { weekday: "long" })}</h2>
                <p>
                  {fullMonth} {day}
                </p>
                <div
                  className="weekday-squares"
                  aria-label={"Day " + weekday + " of 7"}
                >
                  {weekdays.map((label, i) => (
                    <span
                      key={i}
                      className={i < weekday ? "elapsed" : undefined}
                      aria-current={i + 1 === weekday ? "date" : undefined}
                    >
                      {label}
                    </span>
                  ))}
                </div>
              </section>
              <section className="calendar-month">
                <h2>{fullMonth}</h2>
                <p>Week {week} of 4</p>
                <div className="month-squares">
                  {weekdays.map((label, i) => (
                    <span key={"label" + i} aria-hidden="true">
                      {label}
                    </span>
                  ))}
                  {Array.from({ length: daysInMonth(year, month) }, (_, i) => (
                    <span
                      key={i}
                      className={"month-day" + (i < day ? " elapsed" : "")}
                      aria-current={i + 1 === day ? "date" : undefined}
                      style={
                        i === 0 ? { gridColumnStart: firstColumn } : undefined
                      }
                    >
                      {i + 1}
                    </span>
                  ))}
                </div>
              </section>
              <section className="calendar-year">
                <h2>{year}</h2>
                <p>Month {month + 1} of 12</p>
                <div className="year-rows">
                  {Array.from({ length: 12 }, (_, m) => {
                    const label = monthLabel.format(new Date(year, m, 1));
                    const total = daysInMonth(year, m);
                    const elapsed = m < month ? total : m === month ? day : 0;
                    return (
                      <div
                        key={m}
                        className={
                          "year-row" + (m === month ? " current-month" : "")
                        }
                        role="img"
                        aria-label={
                          label + ": " + elapsed + " of " + total + " days"
                        }
                      >
                        <span>{label}</span>
                        <div className="year-days">
                          {Array.from({ length: total }, (_, i) => (
                            <i
                              key={i}
                              className={i < elapsed ? "elapsed" : undefined}
                            />
                          ))}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
