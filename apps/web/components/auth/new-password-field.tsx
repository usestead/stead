"use client";

import {
  type ChangeEvent,
  type ComponentProps,
  useCallback,
  useEffect,
  useId,
  useState,
} from "react";

import { Input } from "@workspace/ui/components/input";
import { cn } from "@workspace/ui/lib/utils";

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

/** The estimator, once a focus has loaded it. */
function useStrengthEstimator() {
  const [estimate, setEstimate] = useState<StrengthEstimator | null>(null);

  function load() {
    void loadStrengthEstimator().then(
      (estimator) => setEstimate(() => estimator),
      // The length line still works without the estimate.
      () => undefined,
    );
  }

  return { estimate, load };
}

/** Clears the preview when the input's form is reset, which changes the
 *  value without a change event. */
function useResetOnFormReset(inside: HTMLElement | null, clear: () => void) {
  useEffect(() => {
    const form = inside?.closest("form");

    if (!form) return;

    form.addEventListener("reset", clear);

    return () => form.removeEventListener("reset", clear);
  }, [inside, clear]);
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

/**
 * The input for a new password, with a preview under it: the characters
 * still missing to the minimum, a strength bar, and a fixed line that
 * known breaches are checked on submit. The estimate comes from zxcvbn-ts,
 * loaded on the first focus, so the page carries it only when this field is
 * used and the preview needs no request to the API. The estimate never
 * decides acceptance; the API's rules do. The preview describes the input
 * to assistive technology, beside any `aria-describedby` the caller passes.
 *
 * It takes the props of an `Input`, so it works in a controlled form (pass
 * `value`) or an uncontrolled one, and a form `reset` clears the preview.
 *
 * @summary a new-password input with a length counter and strength estimate
 */
export function NewPasswordField({
  accountWords,
  ...input
}: Omit<ComponentProps<typeof Input>, "type"> & {
  /** Words from the account that the estimate treats as guessable. */
  accountWords: ReadonlyArray<string>;
}) {
  const [typed, setTyped] = useState("");
  const [wrapper, setWrapper] = useState<HTMLDivElement | null>(null);
  const { estimate, load } = useStrengthEstimator();
  const previewId = useId();
  const value = String(input.value ?? typed);
  const clear = useCallback(() => setTyped(""), []);

  useResetOnFormReset(wrapper, clear);

  const score =
    estimate && value !== ""
      ? estimate([...value].slice(0, ESTIMATE_LIMIT).join(""), accountWords)
      : null;

  return (
    <div ref={setWrapper} className="flex flex-col gap-2">
      <Input
        {...input}
        type="password"
        aria-describedby={[input["aria-describedby"], previewId]
          .filter(Boolean)
          .join(" ")}
        onChange={(event: ChangeEvent<HTMLInputElement>) => {
          setTyped(event.target.value);
          input.onChange?.(event);
        }}
        onFocus={(event) => {
          input.onFocus?.(event);
          load();
        }}
      />
      <PasswordPreview id={previewId} value={value} score={score} />
    </div>
  );
}
