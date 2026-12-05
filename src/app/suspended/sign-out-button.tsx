"use client";

import { useTransition } from "react";
import { Button } from "@/components/ui/button";
import { signOut } from "@/app/(auth)/actions";

export function SignOutButton() {
  const [pending, start] = useTransition();
  return (
    <Button variant="outline" className="min-h-11 justify-self-center" disabled={pending} onClick={() => start(() => signOut())}>
      Sign out
    </Button>
  );
}
