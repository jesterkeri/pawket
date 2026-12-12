"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { useSearchParams } from "next/navigation";
import { CatHead, CatPaws } from "@/components/brand/PeekingCat";
import { Button } from "@/components/ui/Button";
import { ErrorNote, Note } from "@/components/ui/bits";
import { Copy, GoogleG, Spark } from "@/components/ui/icons";
import { signInWithGoogle, signInWithPassword } from "@/lib/auth/session";
import { signinErrorMessage } from "@/lib/auth/signin-errors";

type Demo = { email: string; password: string };

const FIELD = "h-[52px] w-full rounded-[14px] bg-sunken px-4 text-[15px] outline-none ring-text/0 transition-shadow focus:ring-2 focus:ring-text";

/** Asks the server for a fresh demo account. Its message is shown as it comes: the server words every refusal. */
async function makeDemoAccount(): Promise<{ ok: true; demo: Demo } | { ok: false; reason: string }> {
  try {
    const r = await fetch("/api/demo-account", { method: "POST" });
    const body = (await r.json().catch(() => null)) as { email?: unknown; password?: unknown; message?: unknown } | null;
    if (r.ok && typeof body?.email === "string" && typeof body.password === "string") return { ok: true, demo: { email: body.email, password: body.password } };
    return { ok: false, reason: typeof body?.message === "string" ? body.message : "Demo accounts aren’t available right now. Try again in a few minutes." };
  } catch {
    return { ok: false, reason: "We could not reach Pawket. Check your connection and try again." };
  }
}

function Credential({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="flex items-center gap-2 rounded-[14px] bg-sunken px-4 py-2.5">
      <div className="min-w-0 flex-1">
        <div className="text-[12px] text-muted">{label}</div>
        <div className="break-all font-mono text-[15px]" translate="no">{value}</div>
      </div>
      <button
        type="button"
        className="grid size-9 shrink-0 place-items-center rounded-full text-muted transition-colors hover:bg-text/5 hover:text-text"
        aria-label={copied ? `${label} copied` : `Copy ${label.toLowerCase()}`}
        onClick={() => navigator.clipboard?.writeText(value).then(() => setCopied(true), () => setCopied(false))}
      >
        <Copy size={18} />
      </button>
    </div>
  );
}

/** A returning judge's way back in: the demo email and password they saved, through the normal password sign-in. */
export function SavedDemoForm({ value, busy, error, onChange, onSubmit, onBack }: {
  value: Demo;
  busy: boolean;
  error: string | null;
  onChange: (v: Demo) => void;
  onSubmit: () => void;
  onBack: () => void;
}) {
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit();
      }}
    >
      <h2 className="text-[28px] font-medium leading-[1.15] tracking-[-0.025em]">Sign in to your demo account</h2>
      <p className="mt-2 text-[14px] leading-relaxed text-muted">Use the email and password you saved when you made it.</p>
      <div className="mt-6 space-y-2.5">
        {error && <ErrorNote>{error}</ErrorNote>}
        <label className="block">
          <span className="mb-1.5 block text-[13px] text-muted">Email</span>
          <input type="email" name="email" required autoFocus autoComplete="username" value={value.email}
            onChange={(e) => onChange({ ...value, email: e.target.value })} className={FIELD} />
        </label>
        <label className="block">
          <span className="mb-1.5 block text-[13px] text-muted">Password</span>
          <input type="password" name="password" required autoComplete="current-password" value={value.password}
            onChange={(e) => onChange({ ...value, password: e.target.value })} className={FIELD} />
        </label>
        <Button block type="submit" loading={busy}>Sign in</Button>
        <Button block type="button" variant="text" disabled={busy} onClick={onBack}>Back</Button>
      </div>
    </form>
  );
}

/** Where a successful sign-in goes: the server sends the person on to Home or setup (app/auth/continue). */
export const AFTER_SIGNIN = "/auth/continue";

export function SignInCard() {
  const [busy, setBusy] = useState<"google" | "demo" | "signin" | null>(null);
  const [error, setError] = useState<string | null>(signinErrorMessage(useSearchParams().get("error")));
  const [demo, setDemo] = useState<Demo | null>(null);
  // a returning judge types the demo account they saved
  const [saved, setSaved] = useState<Demo | null>(null);
  const mood = error ? "oops" : busy ? "watching" : demo ? "happy" : "hello";

  // An issued or typed password is never left behind: not when the page is hidden by a move inside the app (Next keeps
  // a hidden page's state for Back), not when the browser keeps the page for Back, and not after signing in.
  // Each visit to the card; leaving starts a new one, so an answer that arrives after the judge left is dropped.
  const visit = useRef(0);
  const forget = useCallback(() => {
    visit.current++;
    setDemo(null);
    setSaved(null);
    setBusy(null);
  }, []);
  useEffect(() => {
    const onHide = () => flushSync(forget);
    const onShow = (e: PageTransitionEvent) => e.persisted && forget();
    window.addEventListener("pagehide", onHide);
    window.addEventListener("pageshow", onShow);
    return () => {
      window.removeEventListener("pagehide", onHide);
      window.removeEventListener("pageshow", onShow);
      forget();
    };
  }, [forget]);

  const google = async () => {
    const v = visit.current;
    setBusy("google");
    setError(null);
    const r = await signInWithGoogle(); // on success the browser leaves for Google and this never returns
    if (v !== visit.current) return;
    setBusy(null);
    if (!r.ok) setError(r.reason);
  };
  const tryDemo = async () => {
    const v = visit.current;
    setBusy("demo");
    setError(null);
    const r = await makeDemoAccount();
    if (v !== visit.current) return; // the judge left while it was being made: its password is never shown
    setBusy(null);
    if (r.ok) setDemo(r.demo);
    else setError(r.reason);
  };
  const signIn = async (account: Demo | null) => {
    if (!account) return;
    const v = visit.current;
    setBusy("signin");
    setError(null);
    const r = await signInWithPassword(account.email.trim(), account.password);
    if (v !== visit.current) return;
    if (r.ok) {
      forget();
      // a full load that replaces this page in the history, so Back cannot bring the sign-in form back
      window.location.replace(AFTER_SIGNIN);
      return;
    }
    setBusy(null);
    setError(r.reason);
  };

  return (
    /* host: the cat's head sits behind the card, its paws in front, on the rim */
    <div className="enter relative w-full max-w-[440px]" style={{ "--i": 2 } as React.CSSProperties}>
      <CatHead mood={mood} className="pointer-events-none absolute -top-[88px] right-[22px] z-0 h-[94px] w-[112px]" />
      <div className="card relative z-[1] p-6 lg:p-9">
        {demo ? (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              signIn(demo);
            }}
          >
            <h2 className="text-[28px] font-medium leading-[1.15] tracking-[-0.025em]">Your demo account</h2>
            <p className="mt-2 text-[14px] leading-relaxed text-muted">
              A real Pawket account, made just for you. Sign in with it like any other account.
            </p>
            <div className="mt-6 space-y-2.5">
              {error && <ErrorNote>{error}</ErrorNote>}
              {/* hidden fields so a browser's password manager can offer to save the account */}
              <input type="email" name="email" autoComplete="username" value={demo.email} readOnly hidden />
              <input type="password" name="password" autoComplete="new-password" value={demo.password} readOnly hidden />
              <Credential label="Email" value={demo.email} />
              <Credential label="Password" value={demo.password} />
              <Note>Save the email and password to come back to this account. Password reset by email won’t work for it.</Note>
              <Button block type="submit" loading={busy === "signin"}>Sign in</Button>
              <Button block type="button" variant="text" disabled={busy !== null} onClick={() => { setDemo(null); setError(null); }}>
                Back
              </Button>
            </div>
          </form>
        ) : saved ? (
          <SavedDemoForm
            value={saved}
            busy={busy === "signin"}
            error={error}
            onChange={setSaved}
            onSubmit={() => signIn(saved)}
            onBack={() => { setSaved(null); setError(null); }}
          />
        ) : (
          <div>
            <h2 className="text-[28px] font-medium leading-[1.15] tracking-[-0.025em]">Sign in to Pawket</h2>
            <p className="mt-2 text-[14px] leading-relaxed text-muted">
              Your Google account identifies you. It can’t move your money: only your passkey signs for your wallet.
            </p>
            <div className="mt-6 space-y-2.5">
              {error && <ErrorNote>{error}</ErrorNote>}
              <Button block icon={<span className="grid size-6 place-items-center rounded-full bg-white"><GoogleG size={16} /></span>} loading={busy === "google"} disabled={busy === "demo"} onClick={google}>
                Continue with Google
              </Button>
              <Button block variant="tonal" icon={<Spark size={18} />} loading={busy === "demo"} disabled={busy === "google"} onClick={tryDemo}>
                Try a demo account
              </Button>
              <Button block variant="text" disabled={busy !== null} onClick={() => { setSaved({ email: "", password: "" }); setError(null); }}>
                I already have a demo account
              </Button>
            </div>
          </div>
        )}

        <p className="mt-5 text-center text-[13px] text-muted">Pawket never holds your keys.</p>
        <p className="mt-1.5 text-center text-[12px] text-muted">Demo accounts are for hackathon judges.</p>
      </div>
      <CatPaws mood={mood} className="pointer-events-none absolute -top-[7.5px] right-[22px] z-[2] h-[19.4px] w-[112px]" />
    </div>
  );
}
