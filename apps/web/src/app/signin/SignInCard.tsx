"use client";

import { useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { CatHead, CatPaws } from "@/components/brand/PeekingCat";
import { Button } from "@/components/ui/Button";
import { ErrorNote } from "@/components/ui/bits";
import { GoogleG, Mail } from "@/components/ui/icons";
import { mockSendEmailLink, mockSession, mockSignInWithGoogle } from "@/lib/mock";

export function SignInCard() {
  const fail = useSearchParams().get("fail");
  const router = useRouter();
  const [mode, setMode] = useState<"choose" | "email" | "sent">("choose");
  const [busy, setBusy] = useState<"google" | "email" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [address, setAddress] = useState("");
  const mood = error ? "oops" : busy ? "watching" : mode === "sent" ? "happy" : "hello";
  const validEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address);

  const done = (email: string) => {
    const name = email.split("@")[0].split(/[._]/).map((p) => p.charAt(0).toUpperCase() + p.slice(1)).join(" ");
    mockSession.set({ name, email });
    router.push("/setup");
  };
  const google = async () => {
    setBusy("google");
    setError(null);
    const r = await mockSignInWithGoogle({ fail: fail === "google" });
    setBusy(null);
    if (r.ok) done(r.email);
    else setError(r.reason);
  };
  const sendLink = async () => {
    setBusy("email");
    setError(null);
    const r = await mockSendEmailLink(address, { fail: fail === "email" });
    setBusy(null);
    if (r.ok) setMode("sent");
    else setError(r.reason);
  };

  return (
    /* host: the cat's head sits behind the card, its paws in front, on the rim */
    <div className="enter relative w-full max-w-[440px]" style={{ "--i": 2 } as React.CSSProperties}>
      <CatHead mood={mood} className="pointer-events-none absolute -top-[88px] right-[22px] z-0 h-[94px] w-[112px]" />
      <div className="card relative z-[1] p-6 lg:p-9">

      {mode === "sent" ? (
        <div>
          <h2 className="text-[28px] font-medium leading-[1.15] tracking-[-0.025em]">Check your inbox</h2>
          <p className="mt-2 text-[14px] leading-relaxed text-muted">
            We sent a sign-in link to <span className="font-medium text-text">{address}</span>. Open it on this device.
          </p>
          <div className="mt-6 space-y-2.5">
            {/* Mock: stands in for tapping the link in the email. */}
            <Button block onClick={() => done(address)}>I opened the link</Button>
            <Button block variant="tonal" onClick={() => setMode("email")}>Use a different email</Button>
          </div>
        </div>
      ) : (
        <div>
          <h2 className="text-[28px] font-medium leading-[1.15] tracking-[-0.025em]">Sign in to Pawket</h2>
          <p className="mt-2 text-[14px] leading-relaxed text-muted">
            Google or your email identifies your account. It can’t move money: only you can.
          </p>

          <div className="mt-6 space-y-2.5">
            {error && <ErrorNote>{error}</ErrorNote>}
            {mode === "choose" ? (
              <>
                <Button block icon={<span className="grid size-6 place-items-center rounded-full bg-white"><GoogleG size={16} /></span>} loading={busy === "google"} onClick={google}>
                  Continue with Google
                </Button>
                <Button block variant="tonal" icon={<Mail size={18} />} disabled={busy !== null} onClick={() => { setMode("email"); setError(null); }}>
                  Continue with email
                </Button>
              </>
            ) : (
              <form
                className="space-y-2.5"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (validEmail) sendLink();
                }}
              >
                <label className="block">
                  <span className="sr-only">Email</span>
                  <input
                    type="email"
                    autoFocus
                    autoComplete="email"
                    value={address}
                    onChange={(e) => setAddress(e.target.value)}
                    placeholder="you@example.com"
                    className="h-[52px] w-full rounded-[14px] bg-sunken px-4 text-[15px] outline-none ring-text/0 transition-shadow focus:ring-2 focus:ring-text"
                  />
                </label>
                <Button block type="submit" loading={busy === "email"} disabled={!validEmail}>Send sign-in link</Button>
                <Button block type="button" variant="text" onClick={() => { setMode("choose"); setError(null); }}>Use Google instead</Button>
              </form>
            )}
          </div>
        </div>
      )}

      <p className="mt-5 text-center text-[13px] text-muted">Pawket never holds your money or your keys.</p>
      </div>
      <CatPaws mood={mood} className="pointer-events-none absolute -top-[7.5px] right-[22px] z-[2] h-[19.4px] w-[112px]" />
    </div>
  );
}
