"use client";

import { useState, useSyncExternalStore } from "react";
import { Button } from "@/components/ui/Button";
import { Soon } from "@/components/ui/Soon";
import { Check, Copy } from "@/components/ui/icons";
import { isOn } from "@/lib/features";
import { MY_HANDLE } from "@/lib/mock";

/* Referrals (Joshua, 6 Dec: "add referrals there too"): an invite link, what you both get, and who
   joined. Locked for the hackathon; the reward shown is a sample for the design. */
const noop = () => () => {};
const FRIENDS = [
  { name: "Chidi Eze", state: "Got their first payment", done: true },
  { name: "Kemi Bello", state: "Joined, no payment yet", done: false },
];

export function ReferFeature() {
  const on = isOn("referrals");
  const origin = useSyncExternalStore(noop, () => window.location.origin, () => "https://pawket.app");
  const link = `${origin}/join/${MY_HANDLE}`;
  const [copied, setCopied] = useState(false);
  return (
    <div>
      <p className="flex flex-wrap items-center gap-2 text-[13px] font-semibold text-muted">Referrals {!on && <Soon />}</p>
      <p className="mt-1.5 text-[17px] font-semibold leading-snug tracking-[-0.01em]">Invite a friend. You both get 2 USDC when they’re first paid.</p>
      <div className="mt-4 flex items-center gap-2 rounded-[18px] bg-sunken px-4 py-3">
        <span className="num min-w-0 flex-1 truncate text-[14.5px] font-semibold">{link.replace(/^https?:\/\//, "")}</span>
        <Button
          type="button"
          size="md"
          variant="tonal"
          disabled={!on}
          icon={copied ? <Check size={15} /> : <Copy size={16} />}
          onClick={() => {
            // "Copied" only once the browser has copied it (it may refuse, or have no clipboard off https)
            navigator.clipboard?.writeText(link).then(
              () => {
                setCopied(true);
                setTimeout(() => setCopied(false), 1600);
              },
              () => setCopied(false),
            );
          }}
        >
          {copied ? "Copied" : "Copy"}
        </Button>
      </div>
      <p className="mt-4 px-1 text-[13px] font-medium text-muted">Your friends</p>
      <ul className="mt-2 grid gap-1.5 text-[14px]">
        {FRIENDS.map((f) => (
          <li key={f.name} className="flex items-center justify-between gap-3 px-1">
            <span>{f.name}</span>
            <span className={`text-[12.5px] ${f.done ? "font-semibold text-good-text" : "text-muted"}`}>{f.state}</span>
          </li>
        ))}
      </ul>
      <p className="mt-3 text-[12px] text-muted">Sample reward and friends, for the design.</p>
    </div>
  );
}
