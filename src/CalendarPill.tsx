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
  const day = new Date(today + "T12:00:00");
  const year = day.getFullYear(),
    month = day.getMonth();
  const first = new Date(year, month, 1).getDay();
  const mondayOffset = (first + 6) % 7;
  const weekOfMonth = (date: number) => Math.ceil((mondayOffset + date) / 7);
  const lastDate = new Date(year, month + 1, 0).getDate();
  return (
    <div className="calendar-dock">
      <div
        className="calendar-pill"
        role="group"
        aria-label={"Calendar progress for " + today}
      >
        <Meter label="Day" current={1 + ((day.getDay() + 6) % 7)} total={7} />
        <Meter
          label="Week"
          current={weekOfMonth(day.getDate())}
          total={weekOfMonth(lastDate)}
        />
        <Meter label="Month" current={month + 1} total={12} />
      </div>
    </div>
  );
}
