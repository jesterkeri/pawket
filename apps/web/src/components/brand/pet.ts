"use client";

import { useSyncExternalStore } from "react";
import { PET_IDS, type PetId } from "./pets";

/* Which companion the user picked on the Me page (Joshua, 6 Dec). Tuxedo by default. Kept on the
   device for now; the build agent saves it with the profile. Changing it redraws every open screen. */
const KEY = "pawket-pet";
const listeners = new Set<() => void>();

const read = (): PetId => {
  try {
    const v = localStorage.getItem(KEY);
    return (PET_IDS as readonly string[]).includes(v ?? "") ? (v as PetId) : "tuxedo";
  } catch {
    return "tuxedo";
  }
};

function subscribe(cb: () => void) {
  listeners.add(cb);
  const other = (e: StorageEvent) => e.key === KEY && cb();
  window.addEventListener("storage", other);
  return () => {
    listeners.delete(cb);
    window.removeEventListener("storage", other);
  };
}

export function setPet(id: PetId) {
  try {
    localStorage.setItem(KEY, id);
  } catch {}
  listeners.forEach((l) => l());
}

export const usePet = () => useSyncExternalStore(subscribe, read, (): PetId => "tuxedo");
