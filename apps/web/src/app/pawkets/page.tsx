"use client";

import { useState } from "react";
import { CatHead, CatPaws } from "@/components/brand/PeekingCat";
import type { CatMood } from "@/components/brand/moods";
import { setPet, usePet } from "@/components/brand/pet";
import { PET_IDS, PETS, type PetId } from "@/components/brand/pets";
import { NightSky } from "@/components/shell/NightSky";
import { WeatherSky } from "@/components/shell/WeatherSky";

/* Review board for the companions (Joshua, 6 Dec): all twelve at once, each on a little card, with
   a row of moods to see every one of them do every emote. Tapping one picks it for the whole app.
   The same picker moves into the Me page once the art is approved. */

const MOODS: { mood: CatMood; label: string; prop?: string }[] = [
  { mood: "peek", label: "Peek" },
  { mood: "hello", label: "Hello" },
  { mood: "happy", label: "Happy" },
  { mood: "hooray", label: "Hooray" },
  { mood: "thinking", label: "Thinking" },
  { mood: "morning", label: "Morning yawn" },
  { mood: "sleepy", label: "Asleep" },
  { mood: "oops", label: "Oops" },
  { mood: "checking", label: "Bills", prop: "bill" },
  { mood: "saving", label: "Goals", prop: "coin" },
  { mood: "searching", label: "Activity", prop: "lens" },
  { mood: "preening", label: "Me", prop: "mirror" },
  { mood: "writing", label: "Invoices", prop: "pencil" },
  { mood: "stamping", label: "Pay page", prop: "stamp" },
  { mood: "guarding", label: "Escrow", prop: "padlock" },
  { mood: "growing", label: "Yield", prop: "sprout" },
  { mood: "counting", label: "Tax", prop: "calculator" },
  { mood: "sharing", label: "Split", prop: "pie" },
  { mood: "sending", label: "Send", prop: "plane" },
  { mood: "reflecting", label: "Your week", prop: "book" },
  { mood: "forecasting", label: "What if", prop: "hourglass" },
  { mood: "sorting", label: "Book", prop: "jars" },
  { mood: "testing", label: "Wallet", prop: "testcoin" },
  { mood: "freeing", label: "Debts", prop: "chain" },
  { mood: "tapping", label: "Card", prop: "paycard" },
];

const GROUPS: { title: string; kind: "cat" | "dog" | "rabbit" }[] = [
  { title: "Cats", kind: "cat" },
  { title: "Dogs", kind: "dog" },
  { title: "Rabbits", kind: "rabbit" },
];

export default function PawketsBoard() {
  const [m, setM] = useState(MOODS[0]);
  const chosen = usePet();
  return (
    <main className="wash min-h-dvh">
      <NightSky />
      <WeatherSky />
      <div className="mx-auto w-full max-w-[1100px] px-4 pb-24 pt-10 lg:px-10">
        <h1 className="text-[34px] font-medium leading-[1.08] tracking-[-0.035em] lg:text-[40px]">Choose your Pawket</h1>
        <p className="mt-2 max-w-[560px] text-[15px] text-muted">
          Review board: every companion, doing whichever mood you pick. Tap one to use it across the app.
        </p>

        <div className="mt-5 flex flex-wrap gap-1.5" role="group" aria-label="Mood">
          {MOODS.map((x) => (
            <button
              key={x.label}
              type="button"
              aria-pressed={x.label === m.label}
              onClick={() => setM(x)}
              className={`state h-9 rounded-full px-3.5 text-[13px] font-medium ${x.label === m.label ? "fill-lavender" : "bg-card text-muted shadow-[0_0_0_1px_var(--border)]"}`}
            >
              {x.label}
            </button>
          ))}
        </div>

        {GROUPS.map((g) => (
          <section key={g.kind} className="mt-8" aria-label={g.title}>
            <h2 className="mb-3 px-1 text-[22px] font-normal tracking-[-0.02em]">{g.title}</h2>
            <div className="grid grid-cols-2 gap-x-4 gap-y-6 sm:grid-cols-3 lg:grid-cols-5">
              {PET_IDS.filter((id) => PETS[id].kind === g.kind).map((id) => (
                <Card key={id} id={id} mood={m.mood} prop={m.prop} on={chosen === id} />
              ))}
            </div>
          </section>
        ))}
      </div>
    </main>
  );
}

function Card({ id, mood, prop, on }: { id: PetId; mood: CatMood; prop?: string; on: boolean }) {
  const P = PETS[id];
  return (
    <button type="button" onClick={() => setPet(id)} aria-pressed={on} className="group relative block pt-[84px] text-left">
      <CatHead pet={id} mood={mood} prop={prop} className="pointer-events-none absolute left-1/2 top-[2px] h-[90px] w-[107px] -translate-x-1/2" />
      <span
        className={`hero relative z-[1] flex h-[104px] flex-col justify-end rounded-[22px] p-4 transition-[box-shadow] ${on ? "shadow-[0_0_0_3px_var(--lavender),var(--shadow-hero)]" : ""}`}
      >
        <span className="text-[15px] font-semibold text-on-tux">{P.name}</span>
        <span className="text-[12px] text-on-tux-muted">{on ? "Your Pawket" : P.breed}</span>
      </span>
      <CatPaws pet={id} mood={mood} prop={prop} className="pointer-events-none absolute left-1/2 top-[77px] z-[2] h-[18.5px] w-[107px] -translate-x-1/2" />
    </button>
  );
}
