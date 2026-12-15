import { useMoney } from "@/components/ui/money";
import { clock, money, splitFigure } from "@/lib/format";
import { POCKET_INFO, type HomeSummary, type PocketKind } from "@/lib/mock";

/* pocket colour dots, matching Home's stack */
const DOT: Record<PocketKind, string> = {
  bills: "var(--pk-bills)",
  tax: "var(--pk-tax)",
  goals: "var(--pk-goals)",
  buffer: "var(--pk-buffer)",
  spend: "var(--amber)",
};

/* What the hero's "How?" opens: the total balance first, where it sits, then how Spend is worked out
   (Caracal's explainer pattern: the answer as a small card, then one calm iOS-style breakdown). */
export function BalanceSheet({ data }: { data: HomeSummary }) {
  const cur = data.profile.currency;
  const totalUsdc = data.pockets.reduce((a, p) => a + p.balanceUsdc, 0);
  const totalLocal = data.pockets.reduce((a, p) => a + p.localValue, 0);
  const fmt = useMoney();
  const fig = splitFigure(fmt.value(totalLocal, totalUsdc));
  const spend = data.pockets.find((p) => p.kind === "spend");
  const aside = data.pockets.filter((p) => p.kind !== "spend");

  return (
    <div>
      {/* the total, in the hero's language */}
      <section className="hero rounded-[24px] p-5" aria-label="Total balance">
        <p className="text-[13px] text-on-tux-muted">Total balance</p>
        <p className="num mt-1 whitespace-nowrap text-[clamp(2rem,9vw,2.5rem)] font-light leading-none tracking-[-0.045em]">
          {fmt.sym}
          {fig.whole}
          <span className="align-top text-[0.45em] text-on-tux-muted">.{fig.cents}</span>
        </p>
        <p className="mt-2 text-[12.5px] text-on-tux-muted">
          <b className="font-semibold text-on-tux">{fmt.other(totalLocal, totalUsdc)}</b> at {money(data.rate.usdcToLocal, cur)}, CoinGecko {clock(data.rate.at)}
        </p>
      </section>

      {/* where it sits */}
      <div className="mt-4 rounded-[20px] bg-sunken/70 px-4">
        {spend && (
          <Row dot={DOT.spend} name="Yours to spend" sub="Your Spend pocket" value={fmt.m(spend.localValue, spend.balanceUsdc)} strong />
        )}
        <p className="border-t border-text/10 pb-1 pt-3 text-[12px] font-semibold text-muted">Set aside, already promised</p>
        {aside.map((p) => (
          <Row
            key={p.kind}
            dot={DOT[p.kind]}
            name={POCKET_INFO[p.kind].name}
            sub={p.targetUsdc ? `${Math.round((p.balanceUsdc / p.targetUsdc) * 100)}% full` : POCKET_INFO[p.kind].line}
            value={fmt.m(p.localValue, p.balanceUsdc)}
          />
        ))}
        <div className="flex min-h-[54px] items-center justify-between gap-3 border-t-[1.5px] border-text/20">
          <b className="text-[15px] font-semibold">Total balance</b>
          <b className="num text-[17px] font-semibold tracking-[-0.01em]">{fmt.m(totalLocal, totalUsdc)}</b>
        </div>
      </div>

      {/* how Spend is worked out */}
      <p className="mt-5 text-[12px] font-semibold text-muted">How we work out what you can spend</p>
      <ol className="mt-2 grid gap-2.5 text-[14px] leading-relaxed text-muted">
        <li>
          <b className="font-semibold text-text">Every payment fills your pockets in your order.</b> Bills first, then Tax, Goals and Buffer.
        </li>
        <li>
          <b className="font-semibold text-text">What’s left goes to Spend.</b> That’s your available to spend. The other pockets are already
          promised.
        </li>
        <li>
          <b className="font-semibold text-text">Shown in {fmt.usd ? "USDC" : cur === "USD" ? "US dollars" : "your currency"}.</b>{" "}
          {fmt.usd ? "That’s what you hold, so nothing is converted." : "Your money stays in USDC; we convert it at the live CoinGecko rate."}
        </li>
      </ol>
      <p className="mt-4 text-[12px] text-muted">
        <a href="https://www.coingecko.com/en/api" target="_blank" rel="noreferrer" className="underline underline-offset-2 hover:text-text">
          Data by Coingecko API
        </a>
      </p>
    </div>
  );
}

function Row({ dot, name, sub, value, strong }: { dot: string; name: string; sub: string; value: string; strong?: boolean }) {
  return (
    <div className="flex min-h-[54px] items-center gap-3 py-2 [&+&]:border-t [&+&]:border-text/10">
      <span className="size-3 shrink-0 rounded-full shadow-[inset_0_0_0_1px_rgb(0_0_0/0.12)]" style={{ background: dot }} />
      <span className="min-w-0 flex-1">
        <span className={`block text-[15px] ${strong ? "font-semibold" : "font-medium"}`}>{name}</span>
        <span className="block truncate text-[12.5px] text-muted">{sub}</span>
      </span>
      <span className={`num whitespace-nowrap text-[15px] ${strong ? "font-semibold" : "font-medium"}`}>{value}</span>
    </div>
  );
}
