import { redirect } from "next/navigation";

// The site root sends each person where they belong, as a sign-in does: signed out to sign-in, set up to Home, else setup.
export default function Index() {
  redirect("/auth/continue");
}
