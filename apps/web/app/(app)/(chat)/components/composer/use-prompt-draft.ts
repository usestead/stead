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

/** One composer store, with a memory fallback when storage cannot write. */
class PromptDraft {
  private readonly key: string | null;
  private unsaved: string | undefined;
  private hidden: string | undefined;
  private authored = "";
  private retireSource: (() => void) | undefined;

  constructor(scope: string, ownerId: string | undefined) {
    this.key = ownerId ? `stead:prompt-draft:v1:${ownerId}:${scope}` : null;
  }

  private changed() {
    // Native storage events reach other tabs, but not this document.
    window.dispatchEvent(new StorageEvent("storage", { key: this.key }));
  }

  readonly subscribe = (listener: () => void) => {
    const changed = (event: StorageEvent) => {
      if (event.key === this.key || event.key === null) listener();
    };

    window.addEventListener("storage", changed);

    return () => window.removeEventListener("storage", changed);
  };

  readonly read = () => {
    const current =
      this.unsaved ?? (this.key === null ? "" : readDraft(this.key));

    return current === this.hidden ? "" : current;
  };

  readonly readAuthored = () =>
    this.read() === this.authored ? this.authored : "";

  readonly write = (update: SetStateAction<string>) => {
    const current = this.read();
    const value = update instanceof Function ? update(current) : update;

    if (update instanceof Function && value === current) return false;
    this.authored = value;
    this.hidden = undefined;
    const saved = this.key !== null && saveDraft(this.key, value);
    this.unsaved = saved ? undefined : value;

    if (saved) this.finishTransfer();
    this.changed();

    return saved;
  };

  /** A send frees the composer, but the submitted text stays on disk until admission. */
  readonly hide = (text: string) => {
    this.hidden = text;
    this.changed();
  };

  readonly restore = (submitted: string) => {
    this.hidden = undefined;

    if (this.read() === "") this.write(submitted);
    else this.changed();
  };

  /** The disk revision, not the fallback text, is what authorizes removal. */
  readonly retire = (text: string) => {
    const removalFailed =
      this.key !== null &&
      text !== "" &&
      readDraft(this.key) === text &&
      !saveDraft(this.key, "");

    if (!removalFailed && this.hidden === text) this.hidden = undefined;

    if (this.unsaved === text) this.unsaved = undefined;
    this.finishTransfer();
    this.changed();
  };

  retainSource(retire: () => void) {
    this.retireSource = retire;
  }

  private finishTransfer() {
    this.retireSource?.();
    this.retireSource = undefined;
  }
}

/** A browser-local prompt, never loaded without an authenticated owner. */
export function usePromptDraft(scope: string, ownerId: string | undefined) {
  const draft = useMemo(
    () => new PromptDraft(scope, ownerId),
    [scope, ownerId],
  );

  return useStoredDraft(draft);
}

function useStoredDraft(draft: PromptDraft) {
  const text = useSyncExternalStore(draft.subscribe, draft.read, emptyDraft);

  return [text, draft.write, draft] as const;
}

/** Before the first Run is admitted, the optimistic turn does not own a Chat draft. */
export function useConversationPromptDraft({
  chatId,
  accepted,
  ownerId,
}: {
  chatId: string;
  accepted: boolean;
  ownerId: string | undefined;
}) {
  const { fresh, chat } = useMemo(
    () => ({
      fresh: new PromptDraft("new", ownerId),
      chat: new PromptDraft(`chat:${chatId}`, ownerId),
    }),
    [chatId, ownerId],
  );

  useLayoutEffect(() => {
    if (!accepted || chat.read() !== "") return;
    const pending = fresh.readAuthored();

    if (pending === "") return;

    if (chat.write(pending)) fresh.retire(pending);
    else chat.retainSource(() => fresh.retire(pending));
  }, [accepted, fresh, chat]);

  return useStoredDraft(accepted ? chat : fresh);
}
