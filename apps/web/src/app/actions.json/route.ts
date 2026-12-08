// The Solana Actions rules file: it tells a wallet or Blink client that a Pawket pay link
// (/pay/<invoice id>) has an Action at /api/actions/pay/<invoice id>.
import { corsHeaders } from "@/lib/pay/handlers";

export const GET = () =>
  Response.json(
    { rules: [{ pathPattern: "/pay/*", apiPath: "/api/actions/pay/*" }, { pathPattern: "/api/actions/**", apiPath: "/api/actions/**" }] },
    { headers: corsHeaders() },
  );
export const OPTIONS = () => new Response(null, { status: 204, headers: corsHeaders() });
