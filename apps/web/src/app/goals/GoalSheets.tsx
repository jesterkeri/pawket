"use client";

import { useState, type FormEvent, type ReactNode } from "react";
import { Button } from "@/components/ui/Button";
import { DatePicker, todayStr } from "@/components/ui/DatePicker";
import { ErrorNote } from "@/components/ui/bits";
import { useMoney } from "@/components/ui/money";
import { Segmented } from "@/components/ui/Segmented";
import { Sheet } from "@/components/ui/Sheet";
import { Shape } from "@/components/ui/Shape";
import { WavyProgress } from "@/components/ui/WavyProgress";
import { goalPlan } from "@/lib/goals/plan";
import { billDate, money } from "@/lib/format";
import type { CurrencyCode, Goal, GoalIcon } from "@/lib/mock";
import { moveIn, moveOut, removeGoal, saveGoal, type GoalResult } from "@/lib/services/goals";
import { GOAL_LOOK, GoalStatus, dueText } from "./GoalsView";

function Line({ k, v }: { k: string; v: ReactNode }) {
  return (
    <div className="flex min-h-[48px] items-center justify-between gap-4 py-2 [&+&]:border-t [&+&]:border-text/10">
      <span className="text-[14px] text-muted">{k}</span>
      <span className="text-right text-[14px] font-medium">{v}</span>
    </div>
  );
}

const two = (n: number) => n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const digits = (raw: string) => {
  const clean = raw.replace(/[^\d.]/g, "");
  const [w, d] = clean.split(".");
  const grouped = w ? Number(w).toLocaleString("en-US") : "";
  return d !== undefined ? `${grouped}.${d.slice(0, 2)}` : grouped;
};
const numberOf = (s: string) => Number(s.replace(/[^\d.]/g, "")) || 0;

/* sample data (?state=): nothing is signed or saved */
const pretend = async (fail?: boolean): Promise<GoalResult> => (fail ? { ok: false, reason: "That didn’t go through. Nothing changed." } : { ok: true });

/* -------------------------------------------------------------- detail */

export function GoalDetailSheet({
  goal,
  onClose,
  onMove,
  onEdit,
  onDeleted,
  sample,
  failDelete,
}: {
  goal: Goal | null;
  onClose: () => void;
  onMove: (g: Goal, out: boolean) => void;
  onEdit: (g: Goal) => void;
  onDeleted: () => void;
  sample: boolean;
  failDelete?: boolean;
}) {
  const fmt = useMoney();
  const [confirm, setConfirm] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const g = goal;
  const asking = !!g && confirm === g.id;

  const del = async () => {
    if (!g) return;
    setBusy(true);
    setErr(null);
    const r = await (sample ? pretend(failDelete) : removeGoal(g));
    setBusy(false);
    if (r.ok) {
      setConfirm(null);
      onDeleted();
    } else setErr(r.reason);
  };

  return (
    <Sheet
      open={!!g}
      onClose={() => {
        if (busy) return;
        setConfirm(null);
        setErr(null);
        onClose();
      }}
      title={g?.name ?? "Goal"}
    >
      {g && (
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <GoalStatus g={g} />
            <span className="text-[13px] text-muted">{dueText(g)}</span>
          </div>

          <div className="mt-4">
            <p className="num">
              <span className="text-[30px] font-light tracking-[-0.04em]">{fmt.m(g.coveredLocal, g.coveredUsdc)}</span>
              <span className="ml-1.5 text-[14px] text-muted">of {fmt.m(g.targetLocal)}</span>
            </p>
            <WavyProgress value={g.targetLocal ? g.coveredLocal / g.targetLocal : 0} label={`${g.name}: saved so far`} className="mt-2 text-text" />
          </div>

          {g.rateAlert && (
            <p className="mt-4 rounded-[14px] bg-amber-soft px-4 py-3 text-[13.5px] leading-relaxed text-on-amber-soft">
              <b className="font-semibold">The naira got stronger, so what you’ve saved is worth {fmt.short(g.rateAlert.lostLocal)} less.</b> ₦{two(g.rateAlert.fromRate)} to ₦
              {two(g.rateAlert.toRate)} per USDC since {billDate(g.rateAlert.since)}.
            </p>
          )}

          <div className="mt-4 rounded-[20px] bg-sunken/70 px-4">
            <Line k="Target" v={<span className="num">{fmt.m(g.targetLocal)}</span>} />
            <Line
              k="Saved"
              v={
                <span className="num">
                  {fmt.m(g.coveredLocal, g.coveredUsdc)}
                  <span className="block text-[12.5px] font-normal text-muted">{fmt.other(g.coveredLocal, g.coveredUsdc)}</span>
                </span>
              }
            />
            {g.status !== "reached" && (
              <>
                <Line k="Still to save" v={<span className="num">{fmt.m(g.shortfallLocal)}</span>} />
                <Line
                  k="To close it today"
                  v={
                    <span className="num">
                      {two(g.usdcToClose)} USDC
                      {g.currency !== "USD" && <span className="block text-[12.5px] font-normal text-muted">at {money(fmt.rate, g.currency)} per USDC</span>}
                    </span>
                  }
                />
                {g.monthlyLocal > 0 && <Line k="Each month from now" v={<span className="num">{fmt.m(g.monthlyLocal)}</span>} />}
              </>
            )}
            {!g.unnamed && <Line k="Started" v={billDate(g.startDate)} />}
            <Line
              k="Type"
              v={
                g.lock === "vault" ? (
                  <span>
                    {g.locked ? "Locked vault" : "Vault, now open"}
                    <span className="block text-[12.5px] font-normal text-muted">{g.locked ? "Stays put until" : "Opened"} {billDate(g.dueDate)}</span>
                  </span>
                ) : (
                  <span>
                    Flexible
                    <span className="block text-[12.5px] font-normal text-muted">Take money out any time</span>
                  </span>
                )
              }
            />
          </div>

          {err && (
            <div className="mt-4">
              <ErrorNote>{err}</ErrorNote>
            </div>
          )}

          {asking ? (
            <div className="mt-5 rounded-[20px] bg-error-soft p-4">
              <p className="text-[14px] font-semibold">Delete {g.name}?</p>
              <p className="mt-1 text-[13.5px] text-muted">
                {g.coveredUsdc > 0 ? `The ${fmt.m(g.coveredLocal, g.coveredUsdc)} it holds goes back to Spend.` : "Nothing is saved in it yet."}
              </p>
              <div className="mt-3 flex gap-2">
                <button
                  type="button"
                  onClick={del}
                  disabled={busy}
                  className="state inline-flex h-10 items-center gap-2 rounded-[20px] bg-error px-4 text-[14px] font-medium text-white transition-[border-radius,opacity] duration-300 ease-[var(--spring-fast)] active:rounded-[12px] disabled:opacity-60"
                >
                  {busy ? "Deleting..." : "Delete goal"}
                </button>
                <Button size="md" variant="tonal" onClick={() => setConfirm(null)} disabled={busy}>
                  Keep it
                </Button>
              </div>
            </div>
          ) : (
            <div className="mt-5 grid gap-2">
              {g.status !== "reached" && (
                <Button block onClick={() => onMove(g, false)}>
                  Move money in
                </Button>
              )}
              {g.coveredUsdc > 0 && !g.locked && (
                <Button block variant={g.status === "reached" ? undefined : "tonal"} onClick={() => onMove(g, true)}>
                  Move money to Spend
                </Button>
              )}
              {g.locked && g.coveredUsdc > 0 && (
                <p className="px-1 text-[12.5px] text-muted">A locked vault can’t be emptied or deleted before {billDate(g.dueDate)}.</p>
              )}
              <div className="flex gap-2">
                <Button variant="tonal" className="flex-1" onClick={() => onEdit(g)}>
                  Edit
                </Button>
                <Button variant="text" className="flex-1 !text-error" onClick={() => setConfirm(g.id)} disabled={g.locked && g.coveredUsdc > 0}>
                  Delete
                </Button>
              </div>
            </div>
          )}
        </div>
      )}
    </Sheet>
  );
}

/* -------------------------------------------------------------- move money in, or back out */

export function MoveGoalSheet({
  goal,
  out,
  preset,
  spend,
  sample,
  fail,
  onClose,
  onMoved,
}: {
  goal: Goal | null;
  /** from the goal to Spend, instead of from Spend into it */
  out: boolean;
  /** an amount to start with (catching up after a rate change) */
  preset?: number;
  spend: { local: number; usdc: number };
  sample: boolean;
  fail?: boolean;
  onClose: () => void;
  onMoved: () => void;
}) {
  const fmt = useMoney();
  const [seen, setSeen] = useState<Goal | null>(null);
  const [raw, setRaw] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const shown = (local: number, exactUsdc?: number) => digits(String(Math.floor(fmt.value(local, exactUsdc) * 100 + 1e-6) / 100));

  // start fresh each time it opens for a goal
  if (goal !== seen) {
    setSeen(goal);
    setRaw(preset && goal ? shown(preset) : "");
    setErr(null);
  }

  const g = goal;
  const has = g && out ? { local: g.coveredLocal, usdc: g.coveredUsdc } : spend;
  const typed = numberOf(raw);
  // a cent of rounding is not "more than you have": what is on screen can always be moved
  const tooMuch = typed > fmt.value(has.local, has.usdc) + 0.005;
  const exact = fmt.usd ? typed : typed / fmt.rate;
  const all = Math.abs(typed - fmt.value(has.local, has.usdc)) < 0.01;
  const most = g && !out ? Math.min(has.usdc, g.shortfallLocal / fmt.rate) : has.usdc;
  const amountUsdc = all ? most : Math.min(exact, most);
  const ok = typed > 0 && !tooMuch;

  const chips: { label: string; v: number; usdc?: number }[] = !g
    ? []
    : out
      ? [{ label: "All of it", v: g.coveredLocal, usdc: g.coveredUsdc }]
      : [
          ...(g.behindByLocal && g.behindByLocal <= spend.local ? [{ label: "Catch up", v: g.behindByLocal }] : []),
          ...(g.monthlyLocal && g.weeksLeft >= 4 && g.monthlyLocal <= spend.local ? [{ label: "This month", v: g.monthlyLocal }] : []),
          ...(g.shortfallLocal <= spend.local ? [{ label: "All of it", v: g.shortfallLocal }] : spend.usdc > 0 ? [{ label: "All of Spend", v: spend.local, usdc: spend.usdc }] : []),
        ];

  const move = async (e: FormEvent) => {
    e.preventDefault();
    if (!g || !ok || busy) return;
    setBusy(true);
    setErr(null);
    const r = await (sample ? pretend(fail) : out ? moveOut(g, amountUsdc) : moveIn(g, amountUsdc, fmt.rate));
    setBusy(false);
    if (r.ok) onMoved();
    else setErr(r.reason);
  };

  return (
    <Sheet open={!!g} onClose={() => !busy && onClose()} title={!g ? "Move money" : out ? `Move money from ${g.name}` : `Move money into ${g.name}`}>
      {g && (
        <form onSubmit={move}>
          <label htmlFor="move-amount" className="text-[13px] font-medium text-muted">
            How much?
          </label>
          <div className="mt-2 flex h-[76px] items-center gap-1.5 rounded-[22px] bg-sunken px-5 focus-within:ring-2 focus-within:ring-ink">
            <span className="text-[30px] font-light text-muted">{fmt.sym}</span>
            <input
              id="move-amount"
              inputMode="decimal"
              autoComplete="off"
              value={raw}
              onChange={(e) => setRaw(digits(e.target.value))}
              placeholder="0"
              className="num min-w-0 flex-1 bg-transparent text-[34px] font-light tracking-[-0.03em] outline-none placeholder:text-faint"
            />
          </div>
          {chips.length > 0 && (
            <div className="mt-3 flex flex-wrap gap-2" role="group" aria-label="Quick amounts">
              {chips.map((c) => (
                <button
                  key={c.label}
                  type="button"
                  onClick={() => setRaw(shown(c.v, c.usdc))}
                  className="state num h-9 rounded-[18px] bg-sunken px-3.5 text-[13px] font-medium transition-[border-radius] duration-300 active:rounded-[10px]"
                >
                  {c.label} {fmt.short(c.v, c.usdc)}
                </button>
              ))}
            </div>
          )}
          <p className={`mt-4 text-[13.5px] ${tooMuch ? "font-medium text-error" : "text-muted"}`}>
            {tooMuch ? (out ? "That’s more than this goal holds. " : "That’s more than you have in Spend. ") : ""}
            {out ? "It holds " : "You have "}
            <b className="num font-semibold text-text">{fmt.m(has.local, has.usdc)}</b>
            {out ? "." : " in Spend."}
          </p>

          {err && (
            <div className="mt-4">
              <ErrorNote>{err}</ErrorNote>
            </div>
          )}

          <Button type="submit" block className="mt-5" disabled={!ok} loading={busy}>
            {ok ? `Move ${fmt.m(amountUsdc * fmt.rate, amountUsdc)}` : "Move"}
          </Button>
          <p className="mt-3 text-center text-[12.5px] text-muted">It stays yours: it only moves {out ? "from Goals to your Spend pocket" : "from your Spend pocket to Goals"}. Your passkey signs it.</p>
        </form>
      )}
    </Sheet>
  );
}

/* -------------------------------------------------------------- add / edit */

const ICONS: GoalIcon[] = ["laptop", "gift", "plane", "home", "heart", "spark"];
const ICON_NAMES: Record<GoalIcon, string> = { laptop: "Gadget", gift: "Gift", plane: "Travel", home: "Home", heart: "Family", spark: "Something else" };

type Draft = { name: string; icon: GoalIcon; target: string; due: string; lock: Goal["lock"] };

export function GoalFormSheet({
  open,
  goal,
  currency,
  sample,
  fail,
  onClose,
  onSaved,
}: {
  open: boolean;
  goal: Goal | null;
  currency: CurrencyCode;
  sample: boolean;
  fail?: boolean;
  onClose: () => void;
  onSaved: () => void;
}) {
  const fmt = useMoney();
  const fresh = (g: Goal | null): Draft =>
    g
      ? { name: g.unnamed ? "" : g.name, icon: g.icon, target: digits(String(Math.round(fmt.value(g.targetLocal) * 100) / 100)), due: g.dueDate, lock: g.lock }
      : { name: "", icon: "laptop", target: "", due: "", lock: "flexible" };
  const [d, setD] = useState<Draft>(() => fresh(goal));
  const [seen, setSeen] = useState<Goal | null | undefined>(undefined);
  // made on the network by a try whose details did not save: the next try finishes it instead of making another
  const [made, setMade] = useState<number | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  if (open && seen !== goal) {
    setSeen(goal);
    setD(fresh(goal));
    setErr(null);
    setMade(undefined);
  }
  if (!open && seen !== undefined) setSeen(undefined);

  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setD((x) => ({ ...x, [k]: v }));
  const typed = numberOf(d.target);
  // an edit that leaves the price as it is keeps it exact, whichever currency is on screen
  const targetLocal = goal && d.target === fresh(goal).target ? goal.targetLocal : fmt.usd ? Math.round(typed * fmt.rate * 100) / 100 : typed;
  const locked = !!goal?.locked;
  const ok = d.name.trim().length > 0 && targetLocal > 0 && d.due.length === 10;
  const plan = ok ? goalPlan(targetLocal, d.due, goal?.coveredUsdc ?? 0, todayStr(), fmt.rate) : null;

  const tomorrow = (() => {
    const t = new Date(`${todayStr()}T12:00:00Z`);
    t.setUTCDate(t.getUTCDate() + 1);
    return t.toISOString().slice(0, 10);
  })();

  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (!ok) return;
    setBusy(true);
    setErr(null);
    const details = { name: d.name.trim(), icon: d.icon, targetLocal, currency, dueDate: d.due, lock: d.lock };
    const r = await (sample ? pretend(fail) : saveGoal({ ...details, onchainId: goal?.onchainId ?? made }, fmt.rate));
    setBusy(false);
    if (r.ok) onSaved();
    else {
      if (r.made !== undefined) setMade(r.made);
      setErr(r.reason);
    }
  };

  const label = "block text-[13px] font-medium text-muted";

  return (
    <Sheet open={open} onClose={() => !busy && onClose()} title={goal ? `Edit ${goal.name}` : "Add a goal"}>
      <form onSubmit={save} className="grid grid-cols-[minmax(0,1fr)] gap-5">
        <div>
          <label htmlFor="goal-name" className={label}>
            What are you saving for?
          </label>
          <input
            id="goal-name"
            value={d.name}
            onChange={(e) => set("name", e.target.value)}
            placeholder="A new laptop, a trip, rent"
            maxLength={40}
            className="mt-2 h-[52px] w-full min-w-0 rounded-full bg-sunken px-5 text-[15px] outline-none placeholder:text-faint focus:ring-2 focus:ring-ink"
          />
        </div>

        <div>
          <span className={label}>Pick a picture</span>
          <div role="radiogroup" aria-label="Goal picture" className="mt-2 flex flex-wrap gap-2">
            {ICONS.map((ic) => {
              const L = GOAL_LOOK[ic];
              const on = d.icon === ic;
              return (
                <button
                  key={ic}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  aria-label={ICON_NAMES[ic]}
                  onClick={() => set("icon", ic)}
                  className={`group grid size-12 place-items-center rounded-full transition-[scale] duration-300 ease-[var(--spring-fast)] ${on ? "scale-110" : "scale-100 opacity-60 hover:opacity-100"}`}
                >
                  <Shape name={L.shape} fill={on ? "var(--lavender)" : "var(--sunken)"} className="size-12">
                    <span className="grid" style={{ color: on ? "var(--on-lavender)" : "var(--text)" }}>
                      <L.Icon size={20} />
                    </span>
                  </Shape>
                </button>
              );
            })}
          </div>
        </div>

        <div>
          <label htmlFor="goal-target" className={label}>
            How much does it cost?
          </label>
          <div className="mt-2 flex h-[52px] min-w-0 items-center gap-1 rounded-full bg-sunken px-5 focus-within:ring-2 focus-within:ring-ink">
            <span className="text-muted">{fmt.sym}</span>
            <input
              id="goal-target"
              inputMode="decimal"
              autoComplete="off"
              value={d.target}
              onChange={(e) => set("target", digits(e.target.value))}
              placeholder="0"
              className="num min-w-0 flex-1 bg-transparent text-[15px] outline-none placeholder:text-faint"
            />
          </div>
        </div>

        <div>
          <label htmlFor="goal-due" className={label}>
            By when?
          </label>
          <DatePicker id="goal-due" value={d.due} onChange={(v) => set("due", v)} min={goal && locked ? goal.dueDate : tomorrow} />
        </div>

        <div>
          <span className={label}>How it saves</span>
          {locked ? (
            <p className="mt-2 rounded-[18px] bg-sunken px-4 py-3 text-[13.5px] leading-snug">
              <b className="font-semibold">Locked vault.</b> It stays locked until {d.due ? billDate(d.due) : "its date"}, so it can’t become Flexible before then, and its date can only move later.
            </p>
          ) : (
            <>
              <Segmented
                className="mt-2"
                label="How it saves"
                value={d.lock}
                onChange={(v) => set("lock", v)}
                options={[
                  { value: "flexible", label: "Flexible" },
                  { value: "vault", label: "Locked vault" },
                ]}
              />
              <p className="mt-2 px-1 text-[12.5px] leading-snug text-muted">
                {d.lock === "vault"
                  ? "The money stays put until the date: you can’t move it out early, even if you want to. Good for money you’d otherwise spend."
                  : "Take money out whenever you need it."}
              </p>
            </>
          )}
        </div>

        {plan && plan.shortfallLocal > 0 && (
          <p className="rounded-[18px] bg-lavender/40 px-4 py-3 text-[14px] leading-relaxed text-on-lavender">
            That’s about <b className="num font-semibold">{fmt.short(plan.monthlyLocal)} a month</b>, <span className="num">{two(plan.usdcToClose)} USDC</span> in all
            {currency === "USD" ? "" : " at today’s rate"}. Pawket fills it from the Goals share of every payment, and you can move money in from Spend.
          </p>
        )}

        {err && <ErrorNote>{err}</ErrorNote>}

        <div className="flex gap-2">
          <Button type="button" variant="tonal" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button type="submit" className="flex-1" disabled={!ok} loading={busy}>
            {goal ? "Save changes" : "Add goal"}
          </Button>
        </div>
      </form>
    </Sheet>
  );
}
