"use client";

import { createContext, useContext, useSyncExternalStore, type ReactNode } from "react";
import { currencySymbol, money, moneyShort, usdc } from "@/lib/format";
import type { CurrencyCode } from "@/lib/mock";

/* The currency flip (the NGN | USD switch on Home's card): every amount in the app shows in your
   own currency or in US dollars. Kept on the device, so it holds across pages and visits, and
   flipping it updates every screen that is open, other tabs included. */
const KEY = "pawket-show";
const listeners = new Set<() => void>();

const readUsd = () => {
  try {
    return localStorage.getItem(KEY) === "usd";
  } catch {
    return false;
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

export function setShowUsd(usd: boolean) {
  try {
    localStorage.setItem(KEY, usd ? "usd" : "local");
  } catch {
    // private mode: the flip still works for this visit
  }
  listeners.forEach((l) => l());
}

export const useShowUsd = () => useSyncExternalStore(subscribe, readUsd, () => false);

type Money = { currency: CurrencyCode; rate: number };
const Ctx = createContext<Money>({ currency: "USD", rate: 1 });

/** A page that has loaded its numbers says which currency they are in and the rate to use. */
export function MoneyProvider({ currency, rate, children }: Money & { children: ReactNode }) {
  return <Ctx.Provider value={{ currency, rate }}>{children}</Ctx.Provider>;
}

/* Formatters that follow the flip. Amounts come in the local currency (with the exact USDC figure
   when the data has one, so dollars never drift from the wallet). A price set in dollars (a $15
   subscription) stays in dollars either way. */
export function useMoney(over?: Money) {
  const ctx = useContext(Ctx);
  const { currency, rate } = over ?? ctx;
  const usd = useShowUsd() && currency !== "USD";
  const code: CurrencyCode = usd ? "USD" : currency;
  const value = (local: number, exactUsdc?: number) => (usd ? (exactUsdc ?? local / rate) : local);
  const m = (local: number, exactUsdc?: number) => money(value(local, exactUsdc), code);
  const short = (local: number, exactUsdc?: number) => (usd ? money(value(local, exactUsdc), "USD") : moneyShort(local, currency));
  return {
    usd,
    code,
    sym: currencySymbol(code),
    rate,
    /** the number to show (for big figures and count-ups) */
    value,
    /** "₦28,000.00" or "$17.37" */
    m,
    /** "₦28,000" or "$17.37" */
    short,
    /** a price in its own currency: dollar prices stay dollars, local prices follow the flip */
    // an amount in a currency that is not the page's (an invoice from before a change of country) stays in its own
    price: (amount: number, cur: CurrencyCode, long = false) =>
      cur === "USD" || cur !== currency ? (long ? money : moneyShort)(amount, cur) : long ? m(amount) : short(amount),
    /** the quiet line under an amount: the other side of the flip */
    other: (local: number, exactUsdc?: number) => (usd ? money(local, currency) : usdc(exactUsdc ?? local / rate)),
  };
}
export type MoneyFmt = ReturnType<typeof useMoney>;
