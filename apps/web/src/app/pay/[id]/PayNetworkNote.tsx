/** Shown beside the payment button on devnet, where the money is test dollars and a compatible Solana wallet can pay. */
export const DEVNET_PAY_NOTE = "Pay this invoice with test dollars using a compatible Solana wallet. You don’t need a Pawket account.";

export function PayNetworkNote({ network }: { network: "devnet" | "mainnet" }) {
  if (network !== "devnet") return null;
  return <p className="mt-2 text-center text-[12.5px] leading-snug text-muted">{DEVNET_PAY_NOTE}</p>;
}
