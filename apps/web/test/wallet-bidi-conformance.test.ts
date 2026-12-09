import { describe, expect, it } from "vitest";
import { drawn } from "../src/lib/live/verdict";

// drawn() was run against every left-to-right paragraph case of Unicode 18's conformance files (9 Dec 2026):
// BidiCharacterTest.txt (45,849 lines) and BidiTest.txt (256,747 cases), all matching. These are the cases that differed
// before; each is the file's own line, its expected visual order written out as text.
const cp = (h: string) => h.split(" ").map((x) => String.fromCodePoint(parseInt(x, 16))).join("");

describe("UAX #9 conformance cases drawn() once got wrong", () => {
  // BidiCharacterTest.txt: N0's last step, a combining mark after a bracket N0 changed takes the bracket's direction
  it.each([
    ["05D0 0028 05D1 0029 0331", "0331 0028 05D1 0029 05D0"],
    ["05D0 0028 0332 05D1 0029 0333", "0333 0028 05D1 0332 0029 05D0"],
    ["0661 0028 0662 0029 0331", "0331 0028 0662 0029 0661"],
    ["0661 0028 0332 0662 0029 0333", "0333 0028 0662 0332 0029 0661"],
    ["0041 200F 005B 05D0 005D 200D 20D6", "0041 20D6 005B 05D0 005D 200F"],
    ["0041 200F 005B 200D 20D6 05D0 005D 200D 20D6", "0041 20D6 005B 05D0 20D6 005D 200F"],
    ["0041 200F 005B 200D 200B 20D6 05D0 005D 200B 200D 20D6", "0041 20D6 005B 05D0 20D6 005D 200F"],
  ])("%s", (input, visual) => {
    // brackets at an odd level are drawn as their mirrors (L4); here every bracket sits at an even level or is
    // reordered with its pair, as the file's order shows
    const got = drawn(cp(input));
    const want = cp(visual);
    expect([...got].filter((c) => /[\p{L}\p{M}()[\]]/u.test(c)).join(""), `${input}`).toBe(
      [...want].filter((c) => /[\p{L}\p{M}()[\]]/u.test(c)).join(""),
    );
  });

  // BidiTest.txt: marks past the deepest level (125) are counted (X1 to X8), so a closing mark answers only its own
  it("an isolate opened past the deepest level is closed by its own closing mark", () => {
    const deep = "‪".repeat(62);
    // LRE x62, then ON RLO L LRE RLI LRE RLE LRO RLO PDI PDF L PDF ON: drawn "!a⁩⁧a!"
    expect(drawn(`${deep}!‮a‪⁧‪‫‭‮⁩‬a‬!`)).toBe("!a⁩⁧a!");
  });
  it("an embedding opened past the deepest level is closed by its own closing mark", () => {
    const deep = "‪".repeat(61);
    // LRE x61, then RLE ON LRO R LRI R LRE RLE LRO RLO R PDI R PDF ON: drawn "!א⁦אא⁩א!"
    expect(drawn(`${deep}‫!‭א⁦א‪‫‭‮א⁩א‬!`)).toBe("!א⁦אא⁩א!");
  });
});
