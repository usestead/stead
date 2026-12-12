import {
  useLayoutEffect,
  useMemo,
  useSyncExternalStore,
  type SetStateAction,
} from "react";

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
  let authored = "";
  const read = () => unsaved ?? (key === null ? "" : readDraft(key));

  function subscribe(listener: () => void) {
    function changed(event: StorageEvent) {
      if (event.key === key || event.key === null) listener();
    }

    window.addEventListener("storage", changed);

    return () => window.removeEventListener("storage", changed);
  }

  function write(update: SetStateAction<string>) {
    const current = read();
    const value = update instanceof Function ? update(current) : update;

    if (update instanceof Function && value === current) return false;
    authored = value;
    const saved = key !== null && saveDraft(key, value);
    unsaved = saved ? undefined : value;
    // Native storage events reach other tabs, but not this document.
    window.dispatchEvent(new StorageEvent("storage", { key }));

    return saved;
  }

  const readAuthored = () => (read() === authored ? authored : "");

  return { read, readAuthored, subscribe, write };
}

/** A browser-local prompt, never loaded without an authenticated owner. */
export function usePromptDraft(scope: string, ownerId: string | undefined) {
  const draft = useMemo(() => createDraft(scope, ownerId), [scope, ownerId]);

  return useStoredDraft(draft);
}

function useStoredDraft(draft: ReturnType<typeof createDraft>) {
  const text = useSyncExternalStore(draft.subscribe, draft.read, emptyDraft);

  return [text, draft.write] as const;
}

/** Before the first Run is admitted, the optimistic turn does not own a Chat draft. */
export function useConversationPromptDraft(
  chatId: string,
  accepted: boolean,
  ownerId: string | undefined,
) {
  const { fresh, chat } = useMemo(
    () => ({
      fresh: createDraft("new", ownerId),
      chat: createDraft(`chat:${chatId}`, ownerId),
    }),
    [chatId, ownerId],
  );

  useLayoutEffect(() => {
    if (!accepted || chat.read() !== "") return;
    const pending = fresh.readAuthored();

    if (pending === "") return;

    if (chat.write(pending))
      fresh.write((latest) => (latest === pending ? "" : latest));
  }, [accepted, fresh, chat]);

  return useStoredDraft(accepted ? chat : fresh);
}
