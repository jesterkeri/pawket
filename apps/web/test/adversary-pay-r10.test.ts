// Adversary round 10 against the pay routes (unit add860a). Each test names the spec rule it checks.
// Nothing here edits production code.
import { describe, expect, it, vi } from "vitest";

vi.mock("../src/lib/supabase/server", () => ({ supabaseServer: async () => ({ rpc: async () => ({ data: [], error: null }) }) }));

import { clientOf } from "../src/lib/pay/handlers";

const of = (ip: string) => clientOf(new Request("https://pawket.test/", { headers: { "x-real-ip": ip } }));

describe("adversary round 10", () => {
  // Spec: "Rate limits stop one client from draining the sponsor or starving others". clientOf's own comment:
  // "An IPv4 address written as IPv6 ... is that IPv4 client, not one shared /64." Only the compressed form
  // (::ffff:a.b.c.d and ::ffff:hhhh:hhhh) is recognised. The same addresses written out in full
  // (0:0:0:0:0:ffff:a.b.c.d, 0000:0000:0000:0000:0000:ffff:c633:6401) fall to the IPv6 /64 branch and all
  // collapse to "v6:0:0:0:0", so every such client shares one CLIENT_LIMIT / INFO_LIMIT bucket and one noisy
  // client uses up the reads of all the others.
  it("two different IPv4 clients written as fully expanded IPv4-mapped IPv6 are two clients", () => {
    expect(of("0:0:0:0:0:ffff:198.51.100.1")).not.toBe(of("0:0:0:0:0:ffff:203.0.113.2"));
    expect(of("0000:0000:0000:0000:0000:ffff:c633:6401")).not.toBe(of("0000:0000:0000:0000:0000:ffff:cb00:7102"));
  });

  // Same rule: one client must not get a second bucket by writing its address another way.
  it("an IPv4 client is the same client however its IPv4-mapped IPv6 form is written", () => {
    const v4 = of("198.51.100.1");
    expect(of("::ffff:198.51.100.1")).toBe(v4);
    expect(of("0:0:0:0:0:ffff:198.51.100.1")).toBe(v4);
    expect(of("0000:0000:0000:0000:0000:ffff:c633:6401")).toBe(v4);
  });
});
