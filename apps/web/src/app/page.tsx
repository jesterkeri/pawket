import { redirect } from "next/navigation";

// Until Home is built, the app opens on sign-in.
export default function Index() {
  redirect("/signin");
}
