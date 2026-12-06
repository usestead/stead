"use client";

import { type ComponentProps, useEffect, useId, useState } from "react";
import { EyeIcon, EyeOffIcon } from "lucide-react";

import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@workspace/ui/components/input-group";

/** Runs `onReset` when the form around `inside` is reset, which changes
 *  values without a change event. */
export function useOnFormReset(
  inside: HTMLElement | null,
  onReset: () => void,
) {
  useEffect(() => {
    const form = inside?.closest("form");

    if (!form) return;

    form.addEventListener("reset", onReset);

    return () => form.removeEventListener("reset", onReset);
  }, [inside, onReset]);
}

/**
 * A password input with a button at its end that shows the typed text and
 * hides it again. Each input toggles on its own, and a form reset hides it.
 * The input keeps its value, name, `autoComplete` and every other prop across
 * a toggle; only its `type` changes.
 *
 * @summary a password input with a show/hide button
 */
export function PasswordInput({
  id,
  ...input
}: Omit<ComponentProps<"input">, "type">) {
  const [shown, setShown] = useState(false);
  const [group, setGroup] = useState<HTMLDivElement | null>(null);
  const fallbackId = useId();
  const inputId = id ?? fallbackId;

  useOnFormReset(group, () => setShown(false));

  return (
    <InputGroup ref={setGroup}>
      <InputGroupInput
        {...input}
        id={inputId}
        type={shown ? "text" : "password"}
      />
      <InputGroupAddon align="inline-end">
        <InputGroupButton
          size="icon-xs"
          aria-label={shown ? "Hide password" : "Show password"}
          aria-pressed={shown}
          aria-controls={inputId}
          onClick={() => setShown((current) => !current)}
        >
          {shown ? (
            <EyeOffIcon aria-hidden="true" />
          ) : (
            <EyeIcon aria-hidden="true" />
          )}
        </InputGroupButton>
      </InputGroupAddon>
    </InputGroup>
  );
}
