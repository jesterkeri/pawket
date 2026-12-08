// One client, however its address is spelled.
import { describe, expect, it, vi } from "vitest";
vi.mock("../src/lib/supabase/server", () => ({ supabaseServer: async () => ({}) }));
import { clientOf } from "../src/lib/pay/handlers";

const of = (ip: string) => clientOf(new Request("https://pawket.test/", { headers: { "x-real-ip": ip } }));

describe("clientOf", () => {
  it.each(["198.51.100.1", "::ffff:198.51.100.1", "::FFFF:c633:6401", "0:0:0:0:0:ffff:198.51.100.1", "0000:0000:0000:0000:0000:ffff:c633:6401", "::0:ffff:198.51.100.1"])(
    "%s is 198.51.100.1",
    (ip) => expect(of(ip)).toBe("198.51.100.1"),
  );
  it("addresses in one /64 are one client, another /64 is another", () => {
    expect(of("2001:db8:1:2::1")).toBe(of("2001:0db8:0001:0002:ffff::9"));
    expect(of("2001:db8:1:2::1")).not.toBe(of("2001:db8:1:3::1"));
  });
});
