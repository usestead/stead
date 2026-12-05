"use client";

import { useState, type FormEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { LockIcon } from "lucide-react";
import { z } from "zod";

import {
  Alert,
  AlertAction,
  AlertDescription,
  AlertTitle,
} from "@workspace/ui/components/alert";
import { Button } from "@workspace/ui/components/button";
import { Card, CardContent, CardFooter } from "@workspace/ui/components/card";
import { FieldError } from "@workspace/ui/components/field";
import { Input } from "@workspace/ui/components/input";
import { Skeleton } from "@workspace/ui/components/skeleton";

import {
  ModEnterKbd,
  submitOnModEnter,
  useModEnterAria,
} from "@/components/mod-enter-submit";
import { SettingField } from "@/components/setting-field";
import { getApiErrorInfo, getApiErrorStatus } from "@/lib/api/errors";
import {
  authQueryKeys,
  updatePassword,
  useMe,
} from "@/lib/services/auth/queries";

const passwordProblem = z.object({
  message: z.enum([
    "Account has no local password",
    "Current password is incorrect",
    "New password must differ from the current password",
    "New password must be at most 72 UTF-8 bytes",
  ]),
});

function passwordError(error: unknown): string {
  const status = getApiErrorStatus(error);

  if (status === 429) return "Too many attempts. Wait a minute and try again.";

  const problem = passwordProblem.safeParse(getApiErrorInfo(error));

  if (status === 400 && problem.success) return `${problem.data.message}.`;

  return "Could not change your password. Check whether it changed before trying again.";
}

type Submission =
  | { kind: "idle" | "pending" | "saved" }
  | { kind: "error"; message: string };

function usePasswordSubmission() {
  const client = useQueryClient();
  const [state, setState] = useState<Submission>({ kind: "idle" });

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (state.kind === "pending") return;

    const form = event.currentTarget;
    const values = new FormData(form);
    const currentPassword = String(values.get("currentPassword") ?? "");
    const newPassword = String(values.get("newPassword") ?? "");

    if (newPassword !== values.get("confirmation")) {
      setState({ kind: "error", message: "The new passwords do not match." });

      return;
    }

    if (new TextEncoder().encode(newPassword).length > 72) {
      setState({
        kind: "error",
        message: "New password must be at most 72 UTF-8 bytes.",
      });

      return;
    }

    setState({ kind: "pending" });

    try {
      await updatePassword({ currentPassword, newPassword });
      form.reset();
      setState({ kind: "saved" });
      void client.invalidateQueries({ queryKey: authQueryKeys.sessions });
    } catch (error) {
      setState({ kind: "error", message: passwordError(error) });
    }
  }

  return { state, submit };
}

const passwordFields = [
  {
    id: "current-password",
    name: "currentPassword",
    label: "Current password",
    autoComplete: "current-password",
    maxLength: 256,
    minLength: 1,
    description: undefined,
  },
  {
    id: "new-password",
    name: "newPassword",
    label: "New password",
    autoComplete: "new-password",
    maxLength: 72,
    minLength: 8,
    description: "Use at least 8 characters and at most 72 UTF-8 bytes.",
  },
  {
    id: "confirm-password",
    name: "confirmation",
    label: "Confirm new password",
    autoComplete: "new-password",
    maxLength: 72,
    minLength: 8,
    description: undefined,
  },
];

function PasswordFields({
  email,
  state,
}: {
  email: string | null;
  state: Submission;
}) {
  return (
    <div className="flex flex-col gap-6">
      {email && (
        <input
          type="hidden"
          name="username"
          autoComplete="username"
          value={email}
        />
      )}
      {passwordFields.map(({ label, description, id, ...input }) => (
        <SettingField key={id} id={id} label={label} description={description}>
          <Input
            id={id}
            type="password"
            required
            readOnly={state.kind === "pending"}
            {...input}
          />
        </SettingField>
      ))}
      {state.kind === "error" && (
        <FieldError role="alert">{state.message}</FieldError>
      )}
    </div>
  );
}

function PasswordFooter({ state }: { state: Submission }) {
  const shortcut = useModEnterAria();

  return (
    <CardFooter>
      <div className="flex w-full items-center justify-between gap-4">
        <output className="text-sm text-muted-foreground">
          {state.kind === "saved"
            ? "Password changed. This session is still signed in."
            : ""}
        </output>
        <Button
          type="submit"
          disabled={state.kind === "pending"}
          aria-keyshortcuts={shortcut}
        >
          {state.kind === "pending" ? "Changing password…" : "Change password"}{" "}
          <ModEnterKbd />
        </Button>
      </div>
    </CardFooter>
  );
}

export function PasswordForm() {
  const me = useMe();

  if (me.isPending)
    return <Skeleton className="h-48 w-full" aria-label="Checking session" />;

  if (!me.data) {
    return (
      <Alert variant="destructive">
        <AlertTitle>Could not verify your session.</AlertTitle>
        <AlertAction>
          <Button size="sm" variant="outline" onClick={() => void me.refetch()}>
            Try again
          </Button>
        </AlertAction>
      </Alert>
    );
  }

  if (!globalThis.navigator?.locks) {
    return (
      <Alert>
        <LockIcon aria-hidden="true" />
        <AlertTitle>Password change is unavailable here</AlertTitle>
        <AlertDescription>
          Open Stead over HTTPS or on localhost using a browser that supports
          Web Locks.
        </AlertDescription>
      </Alert>
    );
  }

  return <PasswordEditor email={me.data.email} />;
}

function PasswordEditor({ email }: { email: string | null }) {
  const { state, submit } = usePasswordSubmission();

  return (
    <form
      onSubmit={(event) => void submit(event)}
      onKeyDownCapture={(event) => {
        const form = event.currentTarget;
        submitOnModEnter(() => form.requestSubmit())(event);
      }}
    >
      <Card>
        <CardContent>
          <PasswordFields email={email} state={state} />
        </CardContent>
        <PasswordFooter state={state} />
      </Card>
    </form>
  );
}
