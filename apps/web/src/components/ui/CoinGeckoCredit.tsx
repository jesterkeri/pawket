/* CoinGecko's attribution guide asks for a credit close to wherever its data is shown (Joshua, 15 Dec: "put it
   wherever it's shown"). Home and Me keep their own "Data by Coingecko API" line. */
export function CoinGeckoCredit({ label = "Price data by", ink = "text-muted", className = "" }: { label?: string; ink?: string; className?: string }) {
  return (
    <p className={`text-[12px] ${ink} ${className}`}>
      {label}{" "}
      <a href="https://www.coingecko.com" target="_blank" rel="noreferrer" className="underline underline-offset-2 hover:text-text">
        CoinGecko
      </a>
    </p>
  );
}
