import { Suspense } from "react";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth/session";
import AuthLayout from "../(auth)/layout";
import { ResetPasswordForm } from "../(auth)/auth-forms";

export const metadata: Metadata = { title: "Choose a new password" };

// Reached from the password-recovery email, after /auth/confirm has signed the user in.
export default function ResetPasswordPage() {
  return (
    <AuthLayout>
      <div className="grid gap-6">
        <h1 className="text-2xl font-semibold tracking-tight">Choose a new password</h1>
        <Suspense fallback={<div className="h-48" />}>
          <RequireRecoverySession />
        </Suspense>
      </div>
    </AuthLayout>
  );
}

async function RequireRecoverySession() {
  if (!(await getSession())) redirect("/forgot-password");
  return <ResetPasswordForm />;
}
