import { redirect } from "next/navigation";

// Sign-up and sign-in are one screen.
export default function SignupPage() {
  redirect("/signin");
}
