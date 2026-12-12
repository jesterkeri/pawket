"use client";

// The funding order list: drag (or arrow keys on the handle) to reorder; Spend is always last.
// Used in setup and on the Pockets page.
import { Reorder, useDragControls } from "motion/react";
import { Grip, Lock } from "@/components/ui/icons";
import { POCKET_INFO, type FundedPocket } from "@/lib/mock";

/* M3 Expressive segmented list: rows are separate shapes, outer corners large, inner corners small. */
export function segRadius(i: number, n: number) {
  if (n === 1) return "rounded-[20px]";
  if (i === 0) return "rounded-t-[20px] rounded-b-[6px]";
  if (i === n - 1) return "rounded-b-[20px] rounded-t-[6px]";
  return "rounded-[6px]";
}

export function OrderContent({ order, onChange }: { order: FundedPocket[]; onChange: (o: FundedPocket[]) => void }) {
  const move = (from: number, to: number) => {
    if (to < 0 || to >= order.length) return;
    const next = [...order];
    const [p] = next.splice(from, 1);
    next.splice(to, 0, p);
    onChange(next);
  };
  const names = order.map((k) => POCKET_INFO[k].name);
  const total = order.length + 1;

  return (
    <div>
      <Reorder.Group axis="y" values={order} onReorder={onChange} className="flex flex-col gap-[3px]">
        {order.map((k, i) => (
          <OrderRow key={k} pocket={k} index={i} shape={segRadius(i, total)} onMove={(d) => move(i, i + d)} />
        ))}
      </Reorder.Group>
      <div className={`mt-[3px] flex items-center gap-4 bg-sunken px-4 py-3.5 ${segRadius(total - 1, total)}`}>
        <span className="grid size-7 shrink-0 place-items-center rounded-full text-muted shadow-[inset_0_0_0_1.5px_var(--border-strong)]">
          <Lock size={14} />
        </span>
        <span className="flex-1">
          <span className="block text-[15px] font-medium">Spend</span>
          <span className="block text-[13px] text-muted">Always last. What’s left is yours.</span>
        </span>
      </div>
      <p className="mt-4 px-1 text-[14px] leading-relaxed text-muted" aria-live="polite">
        Drag to change the order. Your pockets are listed in this order: <span className="font-medium text-text">{names[0]}</span>,{" "}
        {names.slice(1, -1).join(", ")} and {names[names.length - 1]}. The order doesn&apos;t change how a payment is split.
      </p>
    </div>
  );
}

function OrderRow({ pocket, index, shape, onMove }: { pocket: FundedPocket; index: number; shape: string; onMove: (d: number) => void }) {
  const controls = useDragControls();
  const info = POCKET_INFO[pocket];
  return (
    <Reorder.Item
      value={pocket}
      dragListener={false}
      dragControls={controls}
      whileDrag={{ scale: 1.02, boxShadow: "0 14px 32px rgba(0,0,0,0.16)", zIndex: 5 }}
      transition={{ type: "spring", duration: 0.4, bounce: 0.18 }}
      className={`relative flex items-center gap-4 bg-card px-4 py-3.5 shadow-[0_0_0_1px_var(--border)] ${shape}`}
    >
      <span className="grid size-7 shrink-0 place-items-center rounded-full bg-ink text-[13px] font-semibold text-on-ink num">{index + 1}</span>
      <span className="flex-1">
        <span className="block text-[15px] font-medium">{info.name}</span>
        <span className="block text-[13px] text-muted">{info.line}</span>
      </span>
      <button
        type="button"
        aria-label={`Move ${info.name}. Use the arrow keys.`}
        onPointerDown={(e) => controls.start(e)}
        onKeyDown={(e) => {
          if (e.key === "ArrowUp") { e.preventDefault(); onMove(-1); }
          if (e.key === "ArrowDown") { e.preventDefault(); onMove(1); }
        }}
        className="-mr-1.5 grid size-10 cursor-grab touch-none place-items-center rounded-full text-muted transition-colors hover:bg-sunken active:cursor-grabbing"
      >
        <Grip />
      </button>
    </Reorder.Item>
  );
}

