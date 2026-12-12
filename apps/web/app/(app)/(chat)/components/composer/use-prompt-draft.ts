import { useMemo, useSyncExternalStore, type SetStateAction } from "react";

const emptyDraft = () => "";

function readDraft(key: string) {
  try {
    return localStorage.getItem(key) ?? "";
  } catch {
    return "";
  }
}

function saveDraft(key: string, value: string) {
  try {
    if (value === "") localStorage.removeItem(key);
    else localStorage.setItem(key, value);

    return true;
  } catch {
    return false;
  }
}

function createDraft(scope: string, ownerId: string | undefined) {
  const key = ownerId ? `stead:prompt-draft:v1:${ownerId}:${scope}` : null;
  // Storage can be blocked or full. Keep editing in memory in that case.
  let unsaved: string | undefined;
  const read = () => unsaved ?? (key === null ? "" : readDraft(key));

  function subscribe(listener: () => void) {
    function changed(event: StorageEvent) {
      if (event.key === key || event.key === null) listener();
    }

    window.addEventListener("storage", changed);

    return () => window.removeEventListener("storage", changed);
  }

  function write(update: SetStateAction<string>) {
    const value = update instanceof Function ? update(read()) : update;
    unsaved = key !== null && saveDraft(key, value) ? undefined : value;
    // Native storage events reach other tabs, but not this document.
    window.dispatchEvent(new StorageEvent("storage", { key }));
  }

  return { read, subscribe, write };
}

/** A browser-local prompt, never loaded without an authenticated owner. */
export function usePromptDraft(scope: string, ownerId: string | undefined) {
  const draft = useMemo(() => createDraft(scope, ownerId), [scope, ownerId]);
  const text = useSyncExternalStore(draft.subscribe, draft.read, emptyDraft);

  return [text, draft.write] as const;
}
