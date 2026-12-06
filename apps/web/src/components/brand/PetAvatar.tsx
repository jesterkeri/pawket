"use client";

import { CatHead } from "./PeekingCat";
import { usePet } from "./pet";

/* The user's Pawket is their face in the app, like a Bitmoji (Joshua, 6 Dec): wherever an avatar
   shows (the account in the sidebar, Me), it is the companion they picked, ears and eyes in the frame. */
export function PetAvatar({ size = 40, round = true, className = "" }: { size?: number; round?: boolean; className?: string }) {
  const pet = usePet();
  // the head is drawn on a 150 x 126 box; this frames the ears and eyes in a square
  const w = size * 1.25;
  return (
    <span
      aria-hidden
      className={`relative block shrink-0 overflow-hidden bg-[#1b1b1f] ${round ? "rounded-full" : "rounded-[30%]"} ${className}`}
      style={{ width: size, height: size }}
    >
      <CatHead pet={pet} mood="peek" className="absolute left-1/2 -translate-x-1/2" style={{ width: w, height: w * 0.84, top: -size * 0.1 }} />
    </span>
  );
}
