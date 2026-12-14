"use client";
import { useEffect } from "react";
import { accountId } from "@/lib/services/account/actions";
import { supabaseBrowser } from "@/lib/supabase/client";

/**
 * Keeps a signed-in page from showing a previous account on a shared browser. A page restored from the back/forward
 * cache is hidden as it leaves and reloaded as it returns, so it passes the sign-in gate again; and when the signed-in
 * account is no longer the one the page started with (checked on load, on returning to the tab, and on a sign-in
 * change), the page reloads, which also ends anything it was doing for the old account.
 */
export function AccountWatch() {
  useEffect(() => {
    let first: string | null | undefined;
    let live = true;
    const check = () =>
      accountId().then(
        (a) => {
          // an auth service that did not answer says nothing about who is signed in
          if (!live || "unreachable" in a) return;
          if (first === undefined) first = a.id;
          else if (a.id !== first) window.location.reload();
        },
        () => {},
      );
    void check();
    const onHide = (e: PageTransitionEvent) => {
      if (e.persisted) document.documentElement.style.visibility = "hidden";
    };
    const onShow = (e: PageTransitionEvent) => {
      if (e.persisted) window.location.reload();
    };
    const onVisible = () => {
      if (document.visibilityState === "visible") void check();
    };
    window.addEventListener("pagehide", onHide);
    window.addEventListener("pageshow", onShow);
    window.addEventListener("focus", onVisible);
    document.addEventListener("visibilitychange", onVisible);
    let unsubscribe = () => {};
    try {
      const { data } = supabaseBrowser().auth.onAuthStateChange((event) => {
        if (event === "SIGNED_IN" || event === "SIGNED_OUT") void check();
      });
      unsubscribe = () => data.subscription.unsubscribe();
    } catch {}
    return () => {
      live = false;
      unsubscribe();
      window.removeEventListener("pagehide", onHide);
      window.removeEventListener("pageshow", onShow);
      window.removeEventListener("focus", onVisible);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);
  return null;
}
