import { redirect } from "next/navigation";

// Until Home is built, the app opens on sign-up.
export default function Index() {
  redirect("/signup");
}
