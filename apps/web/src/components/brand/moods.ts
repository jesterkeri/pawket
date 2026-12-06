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
  | "checking"; // Bills: holds up a receipt, ticks it off line by line, nods

/** Peek by day, a yawn in the morning, asleep in the evening (device clock). */
export function moodForHour(hour: number): CatMood {
  if (hour < 0) return "peek";
  if (hour >= 5 && hour < 11) return "morning";
  if (hour >= 19 || hour < 5) return "sleepy";
  return "peek";
}
