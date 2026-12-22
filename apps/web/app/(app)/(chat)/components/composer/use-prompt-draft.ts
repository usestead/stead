import {
  useLayoutEffect,
  useMemo,
  useSyncExternalStore,
  type SetStateAction,
} from "react";

import { safeRandomUUID } from "@/lib/uuid";

function draftText(record: string) {
  const separator = record.indexOf("\n");

  return separator === -1 ? "" : record.slice(separator + 1);
}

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

/**
 * Changes made in this document, by draft key. Native storage events reach
 * only other tabs, and a synthetic one reads as another tab's removal to every
 * other storage listener on the page.
 */
const localChanges = new EventTarget();

/** One composer store, with a memory fallback when storage cannot write. */
class PromptDraft {
  private readonly key: string | null;
  private unsaved: { revision: string; predecessor: string } | undefined;
  private hidden: string | undefined;
  private authored = "";
  private retireSource: (() => void) | undefined;

  constructor(scope: string, ownerId: string | undefined) {
    this.key = ownerId ? `stead:prompt-draft:v1:${ownerId}:${scope}` : null;
  }

  private changed() {
    localChanges.dispatchEvent(new Event(String(this.key)));
  }

  readonly subscribe = (listener: () => void) => {
    const changed = (event: StorageEvent) => {
      if (event.key === this.key || event.key === null) listener();
    };

    window.addEventListener("storage", changed);
    localChanges.addEventListener(String(this.key), listener);

    return () => {
      window.removeEventListener("storage", changed);
      localChanges.removeEventListener(String(this.key), listener);
    };
  };

  private revision() {
    return (
      this.unsaved?.revision ?? (this.key === null ? "" : readDraft(this.key))
    );
  }

  readonly read = () => {
    const revision = this.revision();

    return revision === this.hidden ? "" : draftText(revision);
  };

  authoredDraft() {
    const revision = this.authored;

    if (
      revision === "" ||
      this.revision() !== revision ||
      this.hidden === revision
    ) {
      return null;
    }

    return { text: draftText(revision), retire: this.retirement(revision) };
  }

  readonly write = (update: SetStateAction<string>) => {
    const previous = this.revision();
    const current = previous === this.hidden ? "" : draftText(previous);
    const value = update instanceof Function ? update(current) : update;

    if (update instanceof Function && value === current) return false;

    const revision = value === "" ? "" : `${safeRandomUUID()}\n${value}`;
    this.authored = revision;
    this.hidden = undefined;
    const saved = this.key !== null && saveDraft(this.key, revision);
    this.unsaved = saved
      ? undefined
      : { revision, predecessor: this.unsaved?.predecessor ?? previous };

    if (saved) this.finishTransfer();
    this.changed();

    return saved;
  };

  /** A completion owns the submitted revision, not every draft with that text. */
  readonly capture = (text: string) => {
    const current = this.revision();
    const revision = draftText(current) === text ? current : undefined;

    return {
      hide: () => {
        this.hidden = revision;
        this.changed();
      },
      retire: this.retirement(revision),
      restore: () => {
        const newer = this.read();

        if (revision !== undefined && this.revision() === revision) {
          this.hidden = undefined;
          this.changed();
        } else if (text !== "") {
          this.write(newer === "" ? text : `${text}\n\n${newer}`);
        }

        return this.unsaved === undefined;
      },
    };
  };

  private retirement(revision: string | undefined) {
    const fallback = this.unsaved;

    const saved =
      fallback && fallback.revision === revision
        ? fallback.predecessor
        : revision;

    return () => this.retire(revision, saved);
  }

  private retire(revision: string | undefined, saved: string | undefined) {
    const removalFailed =
      this.key !== null &&
      saved !== undefined &&
      saved !== "" &&
      readDraft(this.key) === saved &&
      !saveDraft(this.key, "");

    if (!removalFailed && this.hidden === revision) this.hidden = undefined;

    if (this.unsaved?.revision === revision) this.unsaved = undefined;
    this.finishTransfer();
    this.changed();
  }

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
    const pending = fresh.authoredDraft();

    if (pending === null) return;

    if (chat.write(pending.text)) pending.retire();
    else chat.retainSource(pending.retire);
  }, [accepted, fresh, chat]);

  return useStoredDraft(accepted ? chat : fresh);
}
