// The privacy page Google's consent screen links to (Google Auth Platform > Branding needs a privacy policy URL on the
// app's own domain before the app can leave "Testing"). Public: no sign-in, no app frame. It says only what the app does.
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Privacy",
  description: "What Pawket keeps about you, where, and who else sees it.",
};

const UPDATED = "12 December 2026";

export default function PrivacyPage() {
  return (
    <main className="mx-auto w-full max-w-2xl px-4 py-10 leading-relaxed" id="main" tabIndex={-1}>
      <h1 className="text-2xl font-semibold">Privacy</h1>
      <p className="mt-3">
        Pawket is a money app on the Solana <strong>devnet</strong> test network, built for the CoinGecko Long Tail
        hackathon. It moves test money only. Last updated {UPDATED}.
      </p>

      <h2 className="mt-8 text-lg font-semibold">What Pawket keeps</h2>
      <ul className="mt-2 list-disc space-y-2 pl-5">
        <li>
          <strong>Your sign-in.</strong> Pawket&apos;s sign-in service (Supabase) keeps your email address and an account
          id, and, if you sign in with Google, your name and picture as Google shares them. Pawket asks Google for nothing
          else: no contacts, no files, no mail. A demo account has a made-up address instead.
        </li>
        <li>
          <strong>What you set up and save.</strong> Your wallet address, your pocket order and settings, and the
          invoices, bills, goals, notes, tags and hidden tokens you save, including any client or accountant details you
          type. They are stored in Pawket&apos;s database for your account. Anyone with an invoice&apos;s pay link can see
          that invoice.
        </li>
        <li>
          <strong>Test dollars given once.</strong> So the free test dollars are given once per person, Pawket keeps a
          one-way fingerprint of your email address and the wallet they were sent to, even after your account is deleted.
        </li>
        <li>
          <strong>Your connection, briefly.</strong> To limit how often demo accounts are made and payments are tried,
          Pawket counts requests by the network address they come from and keeps that count for a short time.
        </li>
        <li>
          <strong>Choices in your browser.</strong> Your pet, theme and how amounts are shown are kept in this
          browser&apos;s own storage, not on Pawket&apos;s servers.
        </li>
      </ul>

      <h2 className="mt-8 text-lg font-semibold">What Pawket never has</h2>
      <p className="mt-2">
        Your passkey stays on your device or in your password manager. Pawket never sees it and holds no key to your
        wallet; only your passkey signs for it. Google sign-in cannot sign for your wallet either. While Pawket is on
        devnet, its team can still update its pockets program; it will be locked before any real money.
      </p>

      <h2 className="mt-8 text-lg font-semibold">What is public</h2>
      <p className="mt-2">
        Your wallet address, your pockets and every payment are recorded on the public Solana devnet, where anyone can
        read them. Your name and email are never written there.
      </p>

      <h2 className="mt-8 text-lg font-semibold">Who else sees what</h2>
      <ul className="mt-2 list-disc space-y-2 pl-5">
        <li>Google, to sign you in, if you use Google.</li>
        <li>Supabase, which runs the sign-in and the database.</li>
        <li>Vercel, which hosts the app and, like any web host, sees the address your requests come from.</li>
        <li>LazorKit, whose passkey wallet Pawket uses, and which pays network fees for your transactions.</li>
        <li>The Solana devnet node Pawket reads and sends through, which sees your transactions, as the whole network does.</li>
        <li>CoinGecko, which Pawket asks about the tokens in your wallet. It gets the token addresses, not who you are.</li>
      </ul>
      <p className="mt-2">Pawket does not sell your data, show ads or use trackers.</p>

      <h2 className="mt-8 text-lg font-semibold">Deleting your data</h2>
      <p className="mt-2">
        To have your account and everything stored with it deleted, open an issue at{" "}
        <a className="underline" href="https://github.com/jesterkeri/pawket/issues">
          github.com/jesterkeri/pawket/issues
        </a>{" "}
        (do not post your email there) and we will arrange it with you. What is on the Solana network cannot be deleted
        by anyone.
      </p>

      <p className="mt-10">
        <a className="underline" href="/signin">
          Back to Pawket
        </a>
      </p>
    </main>
  );
}
