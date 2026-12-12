// Every sign-in lands here (the password form and the Google callback), and it sends the person on to the page for
// the state their account is really in. See lib/auth/entry.ts.
import { NextResponse } from "next/server";
import { entryPath } from "@/lib/auth/entry";

// Up to four Supabase calls of at most 10 s each (lib/auth/entry.ts), after the proxy's own: inside this.
export const maxDuration = 60;

export async function GET(request: Request) {
  return NextResponse.redirect(new URL(await entryPath(), new URL(request.url).origin), 303);
}
