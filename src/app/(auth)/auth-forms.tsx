"use client";

import Link from "next/link";
import { useActionState } from "react";
import { CircleAlert, CircleCheck, Loader2 } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { requestPasswordReset, resetPassword, signIn, signUp, type FormState } from "./actions";

function Feedback({ state }: { state: FormState }) {
  if (state.error)
    return (
      <Alert variant="destructive">
        <CircleAlert aria-hidden />
        <AlertDescription>{state.error}</AlertDescription>
      </Alert>
    );
  if (state.message)
    return (
      <Alert variant="success">
        <CircleCheck aria-hidden />
        <AlertDescription>{state.message}</AlertDescription>
      </Alert>
    );
  return null;
}

function Submit({ pending, children }: { pending: boolean; children: React.ReactNode }) {
  return (
    <Button type="submit" className="w-full" disabled={pending}>
      {pending && <Loader2 className="animate-spin" aria-hidden />}
      {children}
    </Button>
  );
}

const err = (s: FormState, k: string) => s.fieldErrors?.[k]?.[0];

export function SignInForm({ next, notice }: { next?: string; notice?: string }) {
  const [state, action, pending] = useActionState(signIn, {});
  return (
    <form action={action} className="grid gap-5" noValidate>
      {notice && !state.error && (
        <Alert variant="destructive">
          <CircleAlert aria-hidden />
          <AlertDescription>{notice}</AlertDescription>
        </Alert>
      )}
      <Feedback state={state} />
      <input type="hidden" name="next" value={next ?? ""} />
      <FormField id="email" label="Email" error={err(state, "email")}>
        <Input name="email" type="email" autoComplete="email" defaultValue={state.values?.email} required />
      </FormField>
      <FormField id="password" label="Password" error={err(state, "password")}>
        <Input name="password" type="password" autoComplete="current-password" required />
      </FormField>
      <div className="-mt-2 text-right text-sm">
        <Link href="/forgot-password" className="text-primary hover:underline">
          Forgot password?
        </Link>
      </div>
      <Submit pending={pending}>Sign in</Submit>
    </form>
  );
}

export function SignUpForm({ next, defaultEmail, lockEmail = false }: { next?: string; defaultEmail?: string; lockEmail?: boolean }) {
  const [state, action, pending] = useActionState(signUp, {});
  if (state.message) return <Feedback state={state} />;
  return (
    <form action={action} className="grid gap-5" noValidate>
      <Feedback state={state} />
      <input type="hidden" name="next" value={next ?? ""} />
      <FormField id="full_name" label="Full name" error={err(state, "full_name")}>
        <Input name="full_name" autoComplete="name" defaultValue={state.values?.full_name} required />
      </FormField>
      <FormField id="email" label="Work email" error={err(state, "email")}>
        <Input
          name="email"
          type="email"
          autoComplete="email"
          defaultValue={lockEmail ? defaultEmail : (state.values?.email ?? defaultEmail)}
          readOnly={lockEmail}
          required
        />
      </FormField>
      <FormField
        id="password"
        label="Password"
        hint="At least 10 characters, with a letter and a number."
        error={err(state, "password")}
      >
        <Input name="password" type="password" autoComplete="new-password" required />
      </FormField>
      <Submit pending={pending}>Create account</Submit>
    </form>
  );
}

export function ForgotPasswordForm() {
  const [state, action, pending] = useActionState(requestPasswordReset, {});
  if (state.message) return <Feedback state={state} />;
  return (
    <form action={action} className="grid gap-5" noValidate>
      <FormField id="email" label="Email" error={err(state, "email")}>
        <Input name="email" type="email" autoComplete="email" required />
      </FormField>
      <Submit pending={pending}>Send reset link</Submit>
    </form>
  );
}

export function ResetPasswordForm() {
  const [state, action, pending] = useActionState(resetPassword, {});
  return (
    <form action={action} className="grid gap-5" noValidate>
      <Feedback state={state} />
      <FormField id="password" label="New password" hint="At least 10 characters, with a letter and a number." error={err(state, "password")}>
        <Input name="password" type="password" autoComplete="new-password" required />
      </FormField>
      <FormField id="confirm" label="Confirm new password" error={err(state, "confirm")}>
        <Input name="confirm" type="password" autoComplete="new-password" required />
      </FormField>
      <Submit pending={pending}>Update password</Submit>
    </form>
  );
}
