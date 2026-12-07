// How each pocket looks, shared by Home's stack and the Pockets page.
import { Calendar, Flag, Tax, Wallet } from "@/components/ui/icons";
import type { ShapeName } from "@/components/ui/Shape";
import type { PocketKind } from "@/lib/mock";

export type Look = { bg: string; on: string; shape: ShapeName; shapeFill: string; iconColor: string; Icon: typeof Tax; ring?: boolean; edge?: string };
export const LOOK: Record<PocketKind, Look> = {
  bills: { bg: "--pk-bills", on: "--pk-bills-on", shape: "cookie", shapeFill: "rgb(255 255 255 / 0.16)", iconColor: "currentColor", Icon: Calendar },
  tax: { bg: "--pk-tax", on: "--pk-tax-on", shape: "clover", shapeFill: "var(--pk-tax-on)", iconColor: "var(--pk-tax)", Icon: Tax },
  goals: { bg: "--pk-goals", on: "--pk-goals-on", shape: "flower", shapeFill: "var(--pk-goals-on)", iconColor: "var(--pk-goals)", Icon: Flag },
  buffer: { bg: "--pk-buffer", on: "--pk-buffer-on", shape: "sunny", shapeFill: "var(--pk-buffer-on)", iconColor: "var(--pk-buffer)", Icon: Wallet, ring: true },
  spend: { bg: "--pk-spend", on: "--pk-spend-on", shape: "burst", shapeFill: "var(--amber)", iconColor: "#0b0b0c", Icon: Wallet, edge: "shadow-[0_0_0_1px_rgb(255_255_255/0.08)]" },
};

export const NEXT: Record<PocketKind, { href: string; label: string }> = {
  bills: { href: "/bills", label: "See bills" },
  tax: { href: "/tax", label: "See tax estimate" },
  goals: { href: "/goals", label: "See goals" },
  buffer: { href: "/activity?pocket=buffer", label: "See activity" },
  spend: { href: "/book", label: "See spending" }, // the book (Joshua, 7 Dec: "spend should lead to book")
};

/* the soft lit-to-deep sheen Caracal's pots have */
export const sheen = (v: string) =>
  `linear-gradient(155deg, color-mix(in srgb, var(${v}) 82%, #fff) 0%, var(${v}) 50%, color-mix(in srgb, var(${v}) 88%, #000) 100%)`;

/* chart colours for the pockets (a bar of shares): the pocket tokens go near-black in dark mode and vanish
   on dark cards, so charts use one set that reads on both; Spend is hatched, since it's what's left */
export const BAR: Record<PocketKind, string> = {
  bills: "#8d93a1",
  tax: "#b3a3ee",
  goals: "#f2b705",
  buffer: "#ecebe6",
  spend: "repeating-linear-gradient(135deg, color-mix(in srgb, currentColor 55%, transparent) 0 1.5px, transparent 1.5px 4.5px)",
};
