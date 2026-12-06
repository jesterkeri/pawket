"use client";

import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { Calendar, ChevronRight } from "./icons";

/* Pawket's date picker, in place of the browser's own. A field that opens a calendar right under it
   (docked, M3 style, so it never gets clipped inside a sheet): month with round arrows, quick picks,
   days as round buttons. The chosen day is lavender, today wears the amber dot, days before `min`
   are faded. Changing month slides the days the way you went. Keyboard: arrows move a day / a week,
   Page Up / Page Down change month, Home / End go to the week's ends, Enter picks, Escape closes.
   Values are calendar days as "YYYY-MM-DD" (no time zone involved). */

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const WEEK = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"];
const DAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

type Ymd = { y: number; m: number; d: number }; // m is 0-11

const pad = (n: number) => String(n).padStart(2, "0");
const toStr = ({ y, m, d }: Ymd) => `${y}-${pad(m + 1)}-${pad(d)}`;
const parse = (s?: string): Ymd | null => {
  const r = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s ?? "");
  return r ? { y: +r[1], m: +r[2] - 1, d: +r[3] } : null;
};
// all maths through UTC noon, so no day ever shifts
const asDate = ({ y, m, d }: Ymd) => new Date(Date.UTC(y, m, d, 12));
const fromDate = (t: Date): Ymd => ({ y: t.getUTCFullYear(), m: t.getUTCMonth(), d: t.getUTCDate() });
const addDays = (a: Ymd, n: number) => fromDate(new Date(asDate(a).getTime() + n * 86400000));
const daysIn = (y: number, m: number) => new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
const addMonths = (a: Ymd, n: number): Ymd => {
  const t = new Date(Date.UTC(a.y, a.m + n, 1, 12));
  const y = t.getUTCFullYear();
  const m = t.getUTCMonth();
  return { y, m, d: Math.min(a.d, daysIn(y, m)) };
};
const cmp = (a: Ymd, b: Ymd) => toStr(a).localeCompare(toStr(b));
const todayYmd = (): Ymd => {
  const t = new Date();
  return { y: t.getFullYear(), m: t.getMonth(), d: t.getDate() };
};

/** "Wed 9 Dec", with the year when it isn't this year */
function label(v: Ymd, now: Ymd) {
  const wd = DAY_NAMES[asDate(v).getUTCDay()];
  return `${wd} ${v.d} ${SHORT[v.m]}${v.y !== now.y ? ` ${v.y}` : ""}`;
}

export function DatePicker({
  id,
  value,
  onChange,
  min,
  placeholder = "Pick a date",
}: {
  id?: string;
  value: string;
  onChange: (v: string) => void;
  /** earliest day you can pick, "YYYY-MM-DD" (defaults to any day) */
  min?: string;
  placeholder?: string;
}) {
  const auto = useId();
  const fieldId = id ?? auto;
  const panelId = `${fieldId}-calendar`;
  const [open, setOpen] = useState(false);
  const now = todayYmd();
  const chosen = parse(value);
  const lo = parse(min);
  // the day that has keyboard focus inside the grid, and which month is on show
  const [focus, setFocus] = useState<Ymd>(() => chosen ?? now);
  const [dir, setDir] = useState<"next" | "prev" | null>(null);
  const field = useRef<HTMLButtonElement>(null);
  const grid = useRef<HTMLDivElement>(null);
  const moveFocus = useRef(false);

  const isOff = (v: Ymd) => !!lo && cmp(v, lo) < 0;

  const openIt = () => {
    setFocus(chosen ?? (lo && cmp(now, lo) < 0 ? lo : now));
    setDir(null);
    setOpen(true);
  };
  const pick = (v: Ymd) => {
    if (isOff(v)) return;
    onChange(toStr(v));
    setOpen(false);
    field.current?.focus({ preventScroll: true });
  };
  const go = (v: Ymd, fromKeys = false) => {
    if (v.y !== focus.y || v.m !== focus.m) setDir(cmp(v, focus) > 0 ? "next" : "prev");
    moveFocus.current = fromKeys;
    setFocus(v);
  };

  // keep keyboard focus on the focused day after it moves
  useEffect(() => {
    if (!open || !moveFocus.current) return;
    moveFocus.current = false;
    grid.current?.querySelector<HTMLButtonElement>(`[data-day="${toStr(focus)}"]`)?.focus({ preventScroll: true });
  }, [focus, open]);

  const onKey = (e: KeyboardEvent) => {
    const step: Record<string, () => Ymd> = {
      ArrowLeft: () => addDays(focus, -1),
      ArrowRight: () => addDays(focus, 1),
      ArrowUp: () => addDays(focus, -7),
      ArrowDown: () => addDays(focus, 7),
      PageUp: () => addMonths(focus, -1),
      PageDown: () => addMonths(focus, 1),
      Home: () => addDays(focus, -asDate(focus).getUTCDay()),
      End: () => addDays(focus, 6 - asDate(focus).getUTCDay()),
    };
    if (step[e.key]) {
      e.preventDefault();
      go(step[e.key](), true);
    } else if (e.key === "Escape") {
      e.preventDefault(); // close the calendar, not the sheet around it
      setOpen(false);
      field.current?.focus({ preventScroll: true });
    }
  };

  // the month on show: leading blanks, then each day
  const first = asDate({ y: focus.y, m: focus.m, d: 1 }).getUTCDay();
  const count = daysIn(focus.y, focus.m);
  const cells: (Ymd | null)[] = [...Array(first).fill(null), ...Array.from({ length: count }, (_, i) => ({ y: focus.y, m: focus.m, d: i + 1 }))];
  while (cells.length % 7) cells.push(null);
  const prevOff = !!lo && cmp({ y: focus.y, m: focus.m, d: 1 }, { ...lo, d: 1 }) <= 0;

  const firstOfNext = { ...addMonths({ ...now, d: 1 }, 1), d: 1 };
  const quick: { label: string; v: Ymd }[] = [
    { label: "Today", v: now },
    { label: "In a week", v: addDays(now, 7) },
    { label: `1 ${SHORT[firstOfNext.m]}`, v: firstOfNext },
  ];

  return (
    <div>
      <button
        ref={field}
        id={fieldId}
        type="button"
        aria-haspopup="grid"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => (open ? setOpen(false) : openIt())}
        className={`state mt-2 flex h-[52px] w-full min-w-0 items-center justify-between gap-3 rounded-full bg-sunken px-5 text-left text-[15px] outline-none transition-[box-shadow] focus-visible:ring-2 focus-visible:ring-ink ${
          open ? "ring-2 ring-ink" : ""
        }`}
      >
        <span className={chosen ? "num" : "text-faint"}>{chosen ? label(chosen, now) : placeholder}</span>
        <Calendar size={19} className="shrink-0 text-muted" />
      </button>

      <div
        id={panelId}
        className={`grid transition-[grid-template-rows] duration-500 ease-[var(--spring-default)] ${open ? "grid-rows-[1fr]" : "grid-rows-[0fr]"}`}
        inert={!open}
      >
        <div className="min-h-0 overflow-hidden">
          <div
            className={`mt-2 rounded-[28px] bg-sunken/70 p-3 transition-[opacity,translate] duration-300 ease-[var(--ease-enter)] ${
              open ? "translate-y-0 opacity-100" : "-translate-y-2 opacity-0"
            }`}
          >
            {/* month and arrows */}
            <div className="flex items-center justify-between gap-2 pl-2">
              <p className="text-[16px] font-medium tracking-[-0.01em]" aria-live="polite">
                {MONTHS[focus.m]} {focus.y}
              </p>
              <div className="flex gap-1">
                <button
                  type="button"
                  aria-label="Previous month"
                  disabled={prevOff}
                  onClick={() => go(addMonths(focus, -1))}
                  className="state grid size-10 place-items-center rounded-[20px] bg-card text-text shadow-[0_0_0_1px_var(--border)] transition-[border-radius,opacity] duration-300 ease-[var(--spring-fast)] active:rounded-[12px] disabled:opacity-35"
                >
                  <ChevronRight size={18} className="rotate-180" />
                </button>
                <button
                  type="button"
                  aria-label="Next month"
                  onClick={() => go(addMonths(focus, 1))}
                  className="state grid size-10 place-items-center rounded-[20px] bg-card text-text shadow-[0_0_0_1px_var(--border)] transition-[border-radius] duration-300 ease-[var(--spring-fast)] active:rounded-[12px]"
                >
                  <ChevronRight size={18} />
                </button>
              </div>
            </div>

            {/* quick picks */}
            <div className="mt-3 flex flex-wrap gap-1.5 px-1">
              {quick
                .filter((q) => !isOff(q.v))
                .map((q) => {
                  const on = value === toStr(q.v);
                  return (
                    <button
                      key={q.label}
                      type="button"
                      onClick={() => pick(q.v)}
                      className={`state h-8 rounded-full px-3.5 text-[13px] font-medium transition-[border-radius] duration-300 active:rounded-[10px] ${
                        on ? "fill-lavender" : "bg-card text-text shadow-[0_0_0_1px_var(--border)]"
                      }`}
                    >
                      {q.label}
                    </button>
                  );
                })}
            </div>

            {/* the month */}
            <div className="mt-3 grid grid-cols-7 px-0.5 text-center text-[12px] font-medium text-muted" aria-hidden>
              {WEEK.map((w) => (
                <span key={w} className="py-1">
                  {w}
                </span>
              ))}
            </div>
            <div
              ref={grid}
              key={`${focus.y}-${focus.m}`}
              role="grid"
              aria-label={`${MONTHS[focus.m]} ${focus.y}`}
              onKeyDown={onKey}
              className={`grid grid-cols-7 gap-y-0.5 px-0.5 ${dir === "next" ? "cal-next" : dir === "prev" ? "cal-prev" : ""}`}
            >
              {cells.map((c, i) =>
                c ? (
                  <Day
                    key={i}
                    v={c}
                    selected={!!chosen && cmp(c, chosen) === 0}
                    today={cmp(c, now) === 0}
                    off={isOff(c)}
                    focusable={cmp(c, focus) === 0}
                    onPick={() => pick(c)}
                  />
                ) : (
                  <span key={i} aria-hidden />
                ),
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function Day({ v, selected, today, off, focusable, onPick }: { v: Ymd; selected: boolean; today: boolean; off: boolean; focusable: boolean; onPick: () => void }) {
  return (
    <span role="gridcell" aria-selected={selected} className="grid place-items-center">
      <button
        type="button"
        data-day={toStr(v)}
        tabIndex={focusable ? 0 : -1}
        aria-disabled={off || undefined}
        aria-label={`${DAY_NAMES[asDate(v).getUTCDay()]} ${v.d} ${MONTHS[v.m]} ${v.y}${today ? ", today" : ""}`}
        onClick={onPick}
        className={`state num relative grid size-10 place-items-center rounded-full text-[14px] outline-none transition-[border-radius,color] duration-300 ease-[var(--spring-fast)] focus-visible:ring-2 focus-visible:ring-ink ${
          selected ? "cal-pop fill-lavender font-semibold" : off ? "pointer-events-none text-faint/50" : "text-text active:rounded-[12px]"
        } ${today && !selected ? "font-semibold" : ""}`}
      >
        {v.d}
        {today && <span className="absolute bottom-[5px] left-1/2 size-1 -translate-x-1/2 rounded-full bg-amber" aria-hidden />}
      </button>
    </span>
  );
}

/** today as "YYYY-MM-DD" in the user's own time zone */
export const todayStr = () => toStr(todayYmd());
