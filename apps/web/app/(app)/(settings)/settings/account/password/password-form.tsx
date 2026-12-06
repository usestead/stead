"use client";

import {
  useState,
  type FormEvent,
  type ReactNode,
  type SyntheticEvent,
} from "react";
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
import { Skeleton } from "@workspace/ui/components/skeleton";

import {
  ModEnterKbd,
  submitOnModEnter,
  useModEnterAria,
} from "@/components/mod-enter-submit";
import { NewPasswordField } from "@/components/auth/new-password-field";
import { PasswordInput } from "@/components/auth/password-input";
import { SettingField } from "@/components/setting-field";
import { getApiErrorInfo, getApiErrorStatus } from "@/lib/api/errors";
import {
  accountWords,
  PASSWORD_MIN_CODE_POINTS,
  passwordLengthProblem,
  passwordRejection,
} from "@/lib/services/auth/password-policy";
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
  /** The API refused `value` as the new password by a rule. */
  | { kind: "rejected"; message: string; value: string }
  | { kind: "error"; message: string };

/** The rules the API applies to a new password, checked in the browser so
 *  the owner learns of a problem when leaving the field. */
const passwordChecks = {
  newPassword(values: FormData): string | null {
    const next = String(values.get("newPassword") ?? "");

    const lengthProblem = passwordLengthProblem(next);

    if (lengthProblem !== null) return lengthProblem;

    if (next === values.get("currentPassword"))
      return "New password must differ from the current password.";

    return null;
  },
  confirmation(values: FormData): string | null {
    return values.get("confirmation") === values.get("newPassword")
      ? null
      : "The new passwords do not match.";
  },
};

type CheckedField = keyof typeof passwordChecks;

type Problems = Partial<Record<CheckedField, string>>;

function isCheckedField(name: string): name is CheckedField {
  return Object.hasOwn(passwordChecks, name);
}

/** A field is checked once the owner leaves it with a value, then again on
 *  every edit, so a shown problem clears as soon as it is fixed. */
function usePasswordChecks() {
  const [checked, setChecked] = useState<ReadonlySet<CheckedField>>(
    () => new Set(),
  );

  const [problems, setProblems] = useState<Problems>({});

  function check(form: HTMLFormElement, fields: ReadonlySet<CheckedField>) {
    const values = new FormData(form);
    const next: Problems = {};

    for (const field of fields) {
      const problem = passwordChecks[field](values);

      if (problem !== null) next[field] = problem;
    }

    setChecked(fields);
    setProblems(next);

    return Object.keys(next).length === 0;
  }

  return {
    problems,
    onBlur(event: SyntheticEvent<HTMLInputElement>) {
      const input = event.currentTarget;

      if (input.form === null || input.value === "") return;

      if (!isCheckedField(input.name) || checked.has(input.name)) return;

      check(input.form, new Set([...checked, input.name]));
    },
    onChange(event: SyntheticEvent<HTMLInputElement>) {
      const form = event.currentTarget.form;

      if (form !== null && checked.size > 0) check(form, checked);
    },
    checkAll: (form: HTMLFormElement) =>
      check(form, new Set(["newPassword", "confirmation"])),
    reset() {
      setChecked(new Set());
      setProblems({});
    },
  };
}

function usePasswordSubmission(checks: PasswordChecks) {
  const client = useQueryClient();
  const [state, setState] = useState<Submission>({ kind: "idle" });

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (state.kind === "pending") return;

    const form = event.currentTarget;

    if (!checks.checkAll(form)) {
      setState({ kind: "idle" });

      return;
    }

    const values = new FormData(form);
    const currentPassword = String(values.get("currentPassword") ?? "");
    const newPassword = String(values.get("newPassword") ?? "");

    setState({ kind: "pending" });

    try {
      await updatePassword({ currentPassword, newPassword });
      form.reset();
      checks.reset();
      setState({ kind: "saved" });
      void client.invalidateQueries({ queryKey: authQueryKeys.sessions });
    } catch (error) {
      const rejection = passwordRejection(error);

      setState(
        rejection === null
          ? { kind: "error", message: passwordError(error) }
          : { kind: "rejected", message: rejection, value: newPassword },
      );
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
    minLength: PASSWORD_MIN_CODE_POINTS,
    description: undefined,
  },
  {
    id: "confirm-password",
    name: "confirmation",
    label: "Confirm new password",
    autoComplete: "new-password",
    maxLength: 72,
    minLength: PASSWORD_MIN_CODE_POINTS,
    description: undefined,
  },
];

type PasswordChecks = ReturnType<typeof usePasswordChecks>;

type Rejection = { value: string; message: string };

type FieldConfig = (typeof passwordFields)[number];

/** The input of one password field. The new password's carries its preview,
 *  and the error right under the input, ahead of that preview. */
function PasswordControl({
  field: { label: _label, description: _description, id, ...input },
  error,
  problem,
  checks,
  readOnly,
  words,
  rejection,
}: {
  field: FieldConfig;
  error: ReactNode;
  problem: string | undefined;
  checks: PasswordChecks;
  readOnly: boolean;
  /** Account words for the strength estimate of the new password. */
  words: ReadonlyArray<string>;
  /** The API's refusal of the new password, for that field only. */
  rejection: Rejection | undefined;
}) {
  const props = {
    id,
    required: true,
    readOnly,
    "aria-invalid": problem !== undefined,
    "aria-describedby": problem && `${id}-problem`,
    onBlur: checks.onBlur,
    onChange: checks.onChange,
    ...input,
  };

  return id === "new-password" ? (
    <NewPasswordField
      accountWords={words}
      error={error}
      rejection={rejection}
      {...props}
    />
  ) : (
    <PasswordInput {...props} />
  );
}

/** One password field, with the problem its check found under it. */
function PasswordFormField(
  props: Omit<Parameters<typeof PasswordControl>[0], "error">,
) {
  const { field, problem } = props;

  const error = problem && (
    <FieldError id={`${field.id}-problem`}>{problem}</FieldError>
  );

  return (
    <SettingField
      id={field.id}
      label={field.label}
      description={field.description}
      feedback={field.id === "new-password" ? undefined : error}
    >
      <PasswordControl {...props} error={error} />
    </SettingField>
  );
}

/** The API's refusal, for the new password only. */
function rejectionFor(name: string, state: Submission) {
  return name === "newPassword" && state.kind === "rejected"
    ? state
    : undefined;
}

type PasswordFieldsProps = {
  email: string | null;
  name: string | null;
  state: Submission;
  checks: PasswordChecks;
};

function PasswordFields({ email, name, state, checks }: PasswordFieldsProps) {
  const words = accountWords(email, name);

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
      {passwordFields.map((field) => (
        <PasswordFormField
          key={field.id}
          field={field}
          problem={
            isCheckedField(field.name) ? checks.problems[field.name] : undefined
          }
          rejection={rejectionFor(field.name, state)}
          checks={checks}
          readOnly={state.kind === "pending"}
          words={words}
        />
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

  return <PasswordEditor email={me.data.email} name={me.data.name} />;
}

function PasswordEditor({
  email,
  name,
}: {
  email: string | null;
  name: string | null;
}) {
  const checks = usePasswordChecks();
  const { state, submit } = usePasswordSubmission(checks);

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
          <PasswordFields
            email={email}
            name={name}
            state={state}
            checks={checks}
          />
        </CardContent>
        <PasswordFooter state={state} />
      </Card>
    </form>
  );
}
