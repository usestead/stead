"use client";

import {
  type ChangeEvent,
  type ComponentProps,
  type ReactNode,
  useCallback,
  useId,
  useState,
} from "react";

import { FieldError } from "@workspace/ui/components/field";
import { cn } from "@workspace/ui/lib/utils";

import {
  PasswordInput,
  useOnFormReset,
} from "@/components/auth/password-input";
import {
  countCodePoints,
  PASSWORD_MIN_CODE_POINTS,
} from "@/lib/services/auth/password-policy";
import {
  loadStrengthEstimator,
  type StrengthEstimator,
} from "@/lib/services/auth/password-strength";

const LEVELS = ["Very weak", "Weak", "Fair", "Good", "Strong"] as const;

/** zxcvbn-ts scores 0 to 4; it needs no more than this much of the text. */
const ESTIMATE_LIMIT = 128;

function remainingLine(typed: number): string {
  const remaining = PASSWORD_MIN_CODE_POINTS - typed;

  if (typed === 0)
    return `Use at least ${PASSWORD_MIN_CODE_POINTS} characters.`;

  if (remaining <= 0) return "Length requirement met.";

  return `Needs ${remaining} more ${remaining === 1 ? "character" : "characters"}.`;
}

/** Four segments that fill with the score. The word beside them carries
 *  the value, so the segments are decoration. */
function StrengthBar({ score }: { score: number }) {
  return (
    <div className="flex items-center gap-2">
      <div aria-hidden="true" className="grid flex-1 grid-cols-4 gap-1">
        {[1, 2, 3, 4].map((segment) => (
          <span
            key={segment}
            className={cn(
              "h-1.5 rounded-full",
              segment <= score ? "bg-primary" : "bg-muted",
            )}
          />
        ))}
      </div>
      <span aria-live="polite">{LEVELS[score]}</span>
    </div>
  );
}

/** The strength score of `value` once a focus has loaded the estimator. */
function useStrengthScore(value: string, words: ReadonlyArray<string>) {
  const [estimate, setEstimate] = useState<StrengthEstimator | null>(null);

  function load() {
    void loadStrengthEstimator().then(
      (estimator) => setEstimate(() => estimator),
      // The length line still works without the estimate.
      () => undefined,
    );
  }

  const score =
    estimate && value !== ""
      ? estimate([...value].slice(0, ESTIMATE_LIMIT).join(""), words)
      : null;

  return { score, load };
}

/** The length line, the strength bar and the breach notice. */
function PasswordPreview({
  id,
  value,
  score,
}: {
  id: string;
  value: string;
  score: number | null;
}) {
  return (
    <div
      id={id}
      className="flex flex-col gap-1.5 text-xs text-muted-foreground"
    >
      <p aria-live="polite">{remainingLine(countCodePoints(value))}</p>
      {score === null ? null : <StrengthBar score={score} />}
      <p>Known data breaches are checked when you submit.</p>
    </div>
  );
}

/** What was typed, which a reset of the form around `setWrapper`'s element
 *  empties: a reset changes the value without a change event. */
function useTypedValue() {
  const [typed, setTyped] = useState("");
  const [wrapper, setWrapper] = useState<HTMLDivElement | null>(null);
  const clear = useCallback(() => setTyped(""), [setTyped]);

  useOnFormReset(wrapper, clear);

  return { typed, setTyped, setWrapper };
}

/** The ids of the notes that describe the input, as `aria-describedby`. */
function describedBy(...ids: Array<string | undefined>): string {
  return ids.filter(Boolean).join(" ");
}

type NewPasswordFieldProps = Omit<
  ComponentProps<typeof PasswordInput>,
  "type"
> & {
  /** Words from the account that the estimate treats as guessable. */
  accountWords: ReadonlyArray<string>;
  /** The caller's own error for the field, shown right under the input. */
  error?: ReactNode;
  /** The API's refusal of `value`. It shows only while the field still holds
   *  that exact text, so an edit of any kind, however it arrives, ends it. */
  rejection?: { value: string; message: string };
};

/**
 * The input for a new password, with notes under it: the caller's error and
 * the API's refusal first, then the characters still missing to the minimum,
 * a strength bar, and a fixed line that known breaches are checked on submit.
 * The estimate comes from zxcvbn-ts, loaded on the first focus, so the page
 * carries it only when this field is used and the preview needs no request
 * to the API. The estimate never decides acceptance; the API's rules do. The
 * notes describe the input to assistive technology, beside any
 * `aria-describedby` the caller passes.
 *
 * It takes the props of an `Input`, so it works in a controlled form (pass
 * `value`) or an uncontrolled one, and a form `reset` clears the preview.
 *
 * @summary a new-password input with a length counter and strength estimate
 */
export function NewPasswordField({
  accountWords,
  error,
  rejection,
  ...input
}: NewPasswordFieldProps) {
  const { typed, setTyped, setWrapper } = useTypedValue();
  const previewId = useId();
  const rejectionId = useId();
  const value = String(input.value ?? typed);
  const rejected = rejection?.value === value ? rejection.message : undefined;
  const { score, load } = useStrengthScore(value, accountWords);

  return (
    <div ref={setWrapper} className="flex flex-col gap-2">
      <PasswordInput
        {...input}
        aria-invalid={rejected === undefined ? input["aria-invalid"] : true}
        aria-describedby={describedBy(
          input["aria-describedby"],
          rejected === undefined ? undefined : rejectionId,
          previewId,
        )}
        onChange={(event: ChangeEvent<HTMLInputElement>) => {
          setTyped(event.target.value);
          input.onChange?.(event);
        }}
        onFocus={(event) => {
          input.onFocus?.(event);
          load();
        }}
      />
      {error}
      {rejected === undefined ? null : (
        <FieldError id={rejectionId}>{rejected}</FieldError>
      )}
      <PasswordPreview id={previewId} value={value} score={score} />
    </div>
  );
}
