"use client";
import { useEffect, useState } from "react";
import type { SessionUser } from "@/lib/mock";
import { getSessionUser } from "./actions";

/** The signed-in user, or null until the server has answered (and when signed out). Screens show a neutral state meanwhile, never a made-up name. */
export function useSessionUser(): SessionUser | null {
  const [user, setUser] = useState<SessionUser | null>(null);
  useEffect(() => {
    let live = true;
    getSessionUser().then(
      (u) => live && setUser(u),
      () => {},
    );
    return () => {
      live = false;
    };
  }, []);
  return user;
}
