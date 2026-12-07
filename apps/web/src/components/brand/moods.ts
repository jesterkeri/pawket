// The cat's moods, one per moment (after Caracal's set). Styles live in globals.css under .cat.
export type CatMood =
  | "peek" // default: blinks now and then, flicks an ear
  | "morning" // a big yawn every few seconds
  | "sleepy" // evening, or nothing received yet: eyes shut, z's drifting
  | "hello" // sign-in: waves a paw
  | "thinking" // working something out: head tilt, a bobbing "?"
  | "watching" // loading: eyes look side to side
  | "happy" // a good answer: ^ ^ eyes, a little hop
  | "hooray" // money landed: hops with both paws up
  | "oops" // errors: ears down, sweat drop, a small shiver
  | "saving" // Goals: flips a coin, watches it drop behind the card into the pocket, then smiles
  | "checking" // Bills: holds up a receipt, ticks it off line by line, nods
  | "searching" // Activity: sweeps a magnifying glass across its eyes, the eye under it grows
  | "preening" // Me: holds up a hand mirror, smooths its fur, a pleased squint and a glint
  | "writing" // Invoices: writes with a pencil, tongue out in concentration, a flourish, a pleased squint
  | "stamping" // Pay page: lifts a rubber stamp and stamps the invoice twice, a happy squint each time
  | "guarding" // Escrow: holds a padlock, keeps watch side to side, then it pops open and a happy squint
  | "growing" // Yield: pats a little sprout on the rim; it grows and a coin pops up on top
  | "tapping" // Card: taps its card on a little terminal; the terminal beeps green
  | "freeing" // Debts: pulls a short chain apart until the middle link snaps, then a pleased squint
  | "testing" // Wallet: lifts a coin to its mouth and bites it to check it is real; a green tick pops up
  | "sorting" // Book: drops a coin into each of four little jars, one after another, eyes following, then a pleased squint
  | "forecasting" // What if: watches the sand run through an hourglass, eyes following, then flips it over
  | "reflecting" // Digest: reads through a little kakeibo notebook, turns the pages, nods, pleased squint
  | "sending" // Send: aims a paper plane, throws it up and away, watches it go, then a fresh one
  | "sharing" // Split: holds a pie of the five pockets; the slices ease apart one by one, then back together
  | "counting"; // Tax: taps a sum into a little calculator, eyes on the keys, then a pleased squint at the answer

/* Joshua, 6 Dec: the cat follows the time of day on EVERY page, like Home: waking up in the morning
   (until noon), awake from noon until 7 pm, dozing after that. */
export type DayPart = "morning" | "day" | "night";
export const dayPart = (hour: number): DayPart => (hour >= 5 && hour < 12 ? "morning" : hour >= 12 && hour < 19 ? "day" : "night");

/** A page's resting emote at this time of day. Reactions (happy, hooray, oops, thinking, hello)
 *  always play: something happening wakes the cat up. */
const RESTING: CatMood[] = ["peek", "watching", "checking", "saving", "searching", "preening", "writing", "stamping", "guarding", "growing", "counting", "sharing", "sending", "reflecting", "forecasting", "sorting", "testing", "freeing", "tapping"];
export function timeMood(mood: CatMood, part: DayPart | null): CatMood {
  if (!part || part === "day" || !RESTING.includes(mood)) return mood;
  return part === "morning" ? "morning" : "sleepy";
}

/** The object a page's emote uses, kept in hand while the cat yawns or dozes. */
export const MOOD_PROP: Partial<Record<CatMood, string>> = { checking: "bill", saving: "coin", searching: "lens", preening: "mirror", writing: "pencil", stamping: "stamp", guarding: "padlock", growing: "sprout", counting: "calculator", sharing: "pie", sending: "plane", reflecting: "book", forecasting: "hourglass", sorting: "jars", testing: "testcoin", freeing: "chain", tapping: "paycard" };

/** Peek by day, a yawn in the morning, asleep in the evening (device clock). */
export function moodForHour(hour: number): CatMood {
  if (hour < 0) return "peek";
  return timeMood("peek", dayPart(hour));
}
