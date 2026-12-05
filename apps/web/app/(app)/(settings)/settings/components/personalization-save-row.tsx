"use client";

import { CheckIcon } from "lucide-react";

import { Button } from "@workspace/ui/components/button";
import { FieldError } from "@workspace/ui/components/field";
import { Spinner } from "@workspace/ui/components/spinner";

import { ModEnterKbd, useModEnterAria } from "@/components/mod-enter-submit";

/** The three save-outcome messages are independent, not mutually exclusive — an
 * over-cap draft and a stale save error can be true at once. */
function PersonalizationSaveStatus({
  dirty,
  overCap,
  isError,
}: {
  dirty: boolean;
  overCap: boolean;
  isError: boolean;
}) {
  return (
    <>
      {dirty && !overCap ? (
        <span className="text-sm text-muted-foreground">Unsaved changes</span>
      ) : null}
      {overCap ? (
        <FieldError className="inline">
          Too long to save — trim the fields marked above.
        </FieldError>
      ) : null}
      {isError ? (
        <FieldError className="inline">Could not save. Try again.</FieldError>
      ) : null}
    </>
  );
}

export function PersonalizationSaveRow({
  canSave,
  dirty,
  overCap,
  isSaving,
  isError,
  onSave,
}: {
  canSave: boolean;
  dirty: boolean;
  isSaving: boolean;
  overCap: boolean;
  isError: boolean;
  onSave: () => void;
}) {
  return (
    <div className="flex w-full items-center gap-3">
      <div className="mr-auto min-w-0 text-sm">
        <PersonalizationSaveStatus
          dirty={dirty}
          overCap={overCap}
          isError={isError}
        />
      </div>
      <Button
        size="sm"
        onClick={onSave}
        disabled={!canSave}
        aria-keyshortcuts={useModEnterAria()}
      >
        {/* The label never changes. Swapping "Save"→"Saving…" reflows the
            button mid-click; only the icon morphs, and both glyphs are
            size-4, so nothing moves. */}
        {isSaving ? <Spinner /> : <CheckIcon className="size-4" aria-hidden />}
        Save
        <ModEnterKbd />
      </Button>
    </div>
  );
}
