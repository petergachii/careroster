import { redirect } from "next/navigation";

// Signed-out visitors are sent on to /login by the proxy.
export default function Home() {
  redirect("/dashboard");
}
