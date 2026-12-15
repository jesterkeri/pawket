// The privacy page Google's consent screen links to (Google Auth Platform > Branding needs a privacy policy URL on the
// app's own domain before the app can leave "Testing"). Public: no sign-in, no app frame. It says only what the app does.
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Privacy",
  description: "What Pawket keeps about you, where, and who else sees it.",
};

const UPDATED = "15 December 2026";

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
          <strong>What you set up.</strong> Your wallet address, your country and currency, and your pocket order
          and split are stored in Pawket&apos;s database for your account. So are the invoices you create, with the
          client details you type, what you said a payment that came straight to your address was, and the tokens you
          hide on Your wallet. So are the bills you add, and each goal&apos;s name, picture, price and date; what a goal
          holds is public on the network, like the rest of your pockets. Tax and &quot;Can I afford this?&quot; are worked
          out from these and saved nowhere. The money book, the weekly digest and sending money still show sample data and save nothing. Anyone with an invoice&apos;s pay link can see that invoice
          and the wallet it pays to.
        </li>
        <li>
          <strong>Test dollars given once.</strong> So the free test dollars are given once per person, Pawket keeps a
          record of each sign-up gift: the wallet address it was sent to, your account id and a hash of your email
          address. The record stays after your account is deleted.
        </li>
        <li>
          <strong>Paying an invoice.</strong> If you take test dollars on an invoice&apos;s pay page to pay it, Pawket
          records your wallet address and that invoice with the gift, and keeps the record.
        </li>
        <li>
          <strong>Your connection.</strong> To limit how often payments and wallet transactions are tried, Pawket counts requests by the
          network address they come from, the account, the wallet and the invoice. A count whose window has ended is deleted the
          next time anyone tries one. When a demo account is made, Pawket records the network address it was asked from with that
          demo account; that record is not deleted automatically.
        </li>
        <li>
          <strong>Your browser.</strong> A sign-in cookie keeps you signed in. Your pet, theme, weather setting and
          how amounts are shown are kept in this browser&apos;s own storage, not on Pawket&apos;s servers. The
          passkey wallet also remembers your wallet in this browser.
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
        read them. Each invoice you open is written there too, with its id and amount. That id is also the key to the
        invoice&apos;s pay link, so anyone reading the network can open its pay page. Your name and email are never
        written there.
      </p>

      <h2 className="mt-8 text-lg font-semibold">Who else sees what</h2>
      <ul className="mt-2 list-disc space-y-2 pl-5">
        <li>Google, to sign you in, if you use Google.</li>
        <li>Supabase, which runs the sign-in and the database, and sees the address your browser connects from.</li>
        <li>Vercel, which hosts the app and, like any web host, sees the address your requests come from.</li>
        <li>
          Pawket itself pays the network fees of your wallet&apos;s transactions, and of invoices paid from its pay
          page, so Pawket&apos;s server sees those transactions and the payer&apos;s wallet address. The passkey wallet
          is made with LazorKit&apos;s software, which runs in your browser.
        </li>
        <li>
          The Solana devnet node Pawket reads and sends through, which sees your transactions, as the whole network
          does, and the address your browser connects from.
        </li>
        <li>CoinGecko, which Pawket asks about the tokens in your wallet. It gets your local currency and the times of your payments, not who you are.</li>
        <li>
          Dialect&apos;s dial.to, if you share an invoice as a Blink link: opening that link sends dial.to the
          invoice&apos;s id and amount.
        </li>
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
