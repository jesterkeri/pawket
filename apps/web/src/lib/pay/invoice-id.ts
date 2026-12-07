import { invoiceIdBytes } from "@/lib/data/invoices";

/**
 * THE mapping from a Pawket invoice to its on-chain invoice id.
 *
 * A Pawket invoice's id is a uuid (invoices.id). Its 16 bytes, in the order the uuid is written
 * (no byte swapping), are the `id` argument of the pockets program's open_invoice, and with the
 * profile they give the invoice account's address (seeds [b"invoice", profile, id]).
 *
 * Use this one function everywhere an invoice is opened or looked up on chain: the pay routes use it
 * to find the account, and the owner's open_invoice call must use it too, with the stored invoice's
 * `id`. Never derive the id any other way (the invoice number, a hash, a new random value), or the
 * pay link and the on-chain invoice will not meet.
 *
 * It delegates to invoiceIdBytes in lib/data/invoices.ts, so there is a single implementation.
 */
export function onchainInvoiceId(invoiceUuid: string): Uint8Array {
  return invoiceIdBytes(invoiceUuid);
}
