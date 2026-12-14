// Adversary sign-in r20: a link request made for one account is not answered for another that signed in meanwhile.
import { describe, expect, it } from "vitest";
import { LINK_MESSAGES, finishLink, startLink, type LinkStore } from "../src/lib/walletlink/link";

const untouched = (): LinkStore => new Proxy({} as LinkStore, { get: (_t, k) => () => { throw new Error(`the store was asked: ${String(k)}`); } });

describe("a link request names the account it was made for", () => {
  it("start: another account signed in now gets no challenge", async () => {
    const r = await startLink(untouched(), "bea", { user: "ada", address: "x", account: "y" });
    expect(r).toMatchObject({ ok: false, status: 409, message: LINK_MESSAGES.otherAccount });
  });
  it("finish: another account signed in now links nothing and reads no chain", async () => {
    const verify = async () => { throw new Error("the chain was read"); };
    const r = await finishLink({ store: untouched(), verify }, "bea", { user: "ada", address: "x", account: "y", nonce: "n" });
    expect(r).toMatchObject({ ok: false, status: 409, message: LINK_MESSAGES.otherAccount });
  });
});
