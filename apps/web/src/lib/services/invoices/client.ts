// Browser half of the invoice service: the parts that need the owner's passkey. Each function asks the server what
// to sign (actions.ts), signs one transaction with signAndSend, then asks the server to confirm it on the chain
// before it writes anything to the database. See core.ts for why that order is safe.
import { PublicKey } from "@solana/web3.js";
import { cancelInvoice as cancelIx, openInvoice, setInvoiceAmount } from "@pawket/pockets-client";
import type { Invoice, InvoiceInput } from "@/lib/mock";
import { signAndSend } from "@/lib/wallet";
import { beginCancel, beginSave, completeCancel, completeSend } from "./actions";

type Saved = { ok: true; invoice: Invoice } | { ok: false; reason: string };

/** Saves a draft, or sends the invoice: its pay link goes live once it is open on the network. */
export async function saveInvoice(input: InvoiceInput): Promise<Saved> {
  let b;
  try {
    b = await beginSave(input);
  } catch {
    return { ok: false, reason: input.send ? "We couldn't send the invoice. Nothing was sent." : "We couldn't save the draft." };
  }
  if (!b.ok) return b;
  if (b.data.kind === "saved") return { ok: true, invoice: b.data.invoice };
  const { plan } = b.data;
  if (plan.op !== "none") {
    const owner = new PublicKey(plan.owner);
    const id = Uint8Array.from(plan.idBytes);
    const amount = BigInt(plan.amount);
    // The owner's smart wallet signs as owner, and also pays the small account rent.
    const ix = plan.op === "open" ? openInvoice({ payer: owner, owner, id, amount }) : setInvoiceAmount({ owner, id, amount });
    const sent = await signAndSend([ix]);
    if (!sent.ok) return { ok: false, reason: `${sent.reason} Your invoice is saved as a draft.` };
  }
  try {
    const done = await completeSend({ ...input, id: plan.id });
    return done.ok ? { ok: true, invoice: done.data } : done;
  } catch {
    return { ok: false, reason: "We couldn't finish sending the invoice. Try Send again; nothing is charged twice." };
  }
}

/** Cancels an unpaid invoice: the pay link stops working once the network confirms it. */
export async function cancelInvoice(id: string): Promise<{ ok: true; id: string } | { ok: false; reason: string }> {
  try {
    const b = await beginCancel(id);
    if (!b.ok) return b;
    if (b.data.needsSignature) {
      const owner = new PublicKey(b.data.owner);
      const sent = await signAndSend([cancelIx({ owner, id: Uint8Array.from(b.data.idBytes) })]);
      if (!sent.ok) return { ok: false, reason: `${sent.reason} The pay link still works.` };
    }
    const done = await completeCancel(id);
    return done.ok ? { ok: true, id: done.data.id } : done;
  } catch {
    return { ok: false, reason: "We couldn't cancel the invoice. The pay link may still work." };
  }
}

/**
 * Pawket doesn't send email or messages, so it can't remind a client for you. The screen should not offer
 * "Send a reminder now"; it should offer to copy the pay link, to send yourself.
 */
export async function sendReminder(_id: string): Promise<{ ok: true; at: string } | { ok: false; reason: string }> {
  return { ok: false, reason: "Pawket can't send reminders yet. Copy the pay link and send it to your client yourself." };
}
