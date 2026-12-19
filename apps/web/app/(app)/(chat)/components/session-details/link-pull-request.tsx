"use client";

import {
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ChangeEvent,
  type ClipboardEvent,
  type FocusEvent,
  type FormEvent,
  type KeyboardEvent,
  type MouseEvent,
  type RefObject,
} from "react";
import { GitPullRequestIcon, PlusIcon } from "lucide-react";

import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@workspace/ui/components/input-group";
import { Kbd } from "@workspace/ui/components/kbd";
import {
  SidebarMenuButton,
  SidebarMenuItem,
} from "@workspace/ui/components/sidebar";
import { Spinner } from "@workspace/ui/components/spinner";

import {
  parsePullRequestUrl,
  pullRequestReference,
  type PullRequestUrl,
} from "@/lib/services/chat-links/pull-request-url";

interface LinkPullRequestProps {
  /** An add is in flight: the field keeps its value and takes no other. */
  adding: boolean;
  /** The server's sentence for the last failed add. */
  addError?: string;
  /** Adds a normalized pull request URL; `onAdded` runs once it is linked. */
  onAdd: (url: string, onAdded: () => void) => void;
}

/** Muted until the row is pointed at or focused. */
const QUIET_LABEL =
  "text-muted-foreground group-hover/menu-button:text-sidebar-accent-foreground group-focus-visible/menu-button:text-sidebar-accent-foreground";

/**
 * The last row of the linked pull requests: "Link pull request", which turns
 * into a URL field in place, and back once the link is made or cancelled.
 */
export function LinkPullRequestItem(props: LinkPullRequestProps) {
  const { actionRef, inputRef, ...editor } = useLinkPullRequestEditor(props);

  return (
    <SidebarMenuItem>
      {editor.open ? (
        <LinkPullRequestField
          {...editor}
          inputRef={inputRef}
          adding={props.adding}
        />
      ) : (
        <SidebarMenuButton ref={actionRef} onClick={editor.start}>
          <PlusIcon aria-hidden="true" className={QUIET_LABEL} />
          <span className={QUIET_LABEL}>Link pull request</span>
        </SidebarMenuButton>
      )}
    </SidebarMenuItem>
  );
}

/**
 * Focus follows the swap: the field takes it when it opens, and the action
 * row gets it back after a cancel or a link. Leaving the field for elsewhere
 * closes it without pulling focus back.
 */
function useSwapFocus(open: boolean) {
  const actionRef = useRef<HTMLButtonElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const refocusRef = useRef(false);

  // Before paint, in the commit that swaps them, so focus never rests on the
  // page between the row and the field.
  useLayoutEffect(() => {
    if (open) inputRef.current?.focus();
    else if (refocusRef.current) actionRef.current?.focus();

    refocusRef.current = false;
  }, [open]);

  return {
    actionRef,
    inputRef,
    // Only from the field itself: an add that settles after the owner moved
    // on must not pull focus back from where they went.
    refocusOnClose: () => {
      refocusRef.current = document.activeElement === inputRef.current;
    },
  };
}

function useLinkPullRequestEditor({
  adding,
  addError,
  onAdd,
}: LinkPullRequestProps) {
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState("");
  // Red only after the owner tried to submit, never while still typing.
  const [attempted, setAttempted] = useState(false);
  // A refusal belongs to the value it refused; an edit retires it.
  const [submitted, setSubmitted] = useState<string>();
  const { refocusOnClose, ...refs } = useSwapFocus(open);

  const close = (refocus: boolean) => {
    if (refocus) refocusOnClose();

    setOpen(false);
    setValue("");
    setAttempted(false);
    setSubmitted(undefined);
  };

  const submit = (text: string) => {
    if (adding || text.trim() === "") return;

    const pullRequest = parsePullRequestUrl(text);

    setAttempted(pullRequest === undefined);

    if (pullRequest === undefined) return;

    setSubmitted(text);
    onAdd(pullRequest.url, () => close(true));
  };

  return {
    ...refs,
    open,
    value,
    attempted,
    error: value === submitted ? addError : undefined,
    start: () => setOpen(true),
    change: (next: string) => {
      setValue(next);
      setAttempted(false);
    },
    close,
    submit,
  };
}

type FieldProps = Omit<
  ReturnType<typeof useLinkPullRequestEditor>,
  "actionRef" | "inputRef"
> & {
  inputRef: RefObject<HTMLInputElement | null>;
  adding: boolean;
};

/** An addon click focuses the field; without this the press blurs it first. */
function keepFocus(event: MouseEvent) {
  event.preventDefault();
}

/** The row-height URL field, and under it what the value links or why not. */
function LinkPullRequestField({ inputRef, ...editor }: FieldProps) {
  const pullRequest = parsePullRequestUrl(editor.value);
  const handlers = useFieldHandlers(editor);
  const lineId = useId();
  const hasLine = editor.error !== undefined || editor.value.trim() !== "";

  return (
    <form onSubmit={handlers.onSubmit} className="flex flex-col gap-1">
      <InputGroup>
        <InputGroupAddon onMouseDown={keepFocus}>
          {/* Pulled back by the field's 1px border, as the input is pushed
              on, so the icon and the text sit in the rows' columns. */}
          <GitPullRequestIcon aria-hidden="true" className="-ml-px" />
        </InputGroupAddon>
        <InputGroupInput
          ref={inputRef}
          className="ml-0.5"
          type="text"
          inputMode="url"
          autoComplete="off"
          spellCheck={false}
          aria-label="Pull request URL"
          placeholder="Paste a pull request URL"
          value={editor.value}
          readOnly={editor.adding}
          aria-invalid={editor.attempted}
          aria-describedby={hasLine ? lineId : undefined}
          {...handlers.input}
        />
        <FieldStatus adding={editor.adding} ready={pullRequest !== undefined} />
      </InputGroup>
      <FieldLine
        id={lineId}
        value={editor.value}
        pullRequest={pullRequest}
        attempted={editor.attempted}
        error={editor.error}
      />
    </form>
  );
}

/** A spinner while the add is in flight, else the Enter key once it would link. */
function FieldStatus({ adding, ready }: { adding: boolean; ready: boolean }) {
  if (!adding && !ready) return null;

  return (
    <InputGroupAddon align="inline-end" onMouseDown={keepFocus}>
      {adding ? (
        <Spinner aria-label="Linking the pull request" />
      ) : (
        <Kbd aria-hidden="true">↵</Kbd>
      )}
    </InputGroupAddon>
  );
}

function useFieldHandlers(editor: Omit<FieldProps, "inputRef">) {
  const { adding, value, close, submit } = editor;

  return {
    onSubmit: (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      submit(value);
    },
    input: {
      onChange: (event: ChangeEvent<HTMLInputElement>) =>
        editor.change(event.target.value),
      onKeyDown: (event: KeyboardEvent<HTMLInputElement>) => {
        if (event.key !== "Escape") return;

        // Escape here cancels the field and nothing else, even while
        // pending: the details Sheet closes on it, and the page's shortcut
        // stops the running reply.
        event.stopPropagation();

        if (!adding) close(true);
      },
      // The common case is a copied pull request URL: pasted into an empty
      // field, it links at once. Unlink reverses it.
      onPaste: (event: ClipboardEvent<HTMLInputElement>) => {
        const text = event.clipboardData.getData("text").trim();

        if (adding || value.trim() !== "" || !parsePullRequestUrl(text)) return;

        event.preventDefault();
        editor.change(text);
        submit(text);
      },
      onBlur: (event: FocusEvent<HTMLInputElement>) => {
        // Switching windows to copy a URL blurs the field yet leaves it
        // focused; only leaving it within the page closes an empty one.
        if (document.activeElement === event.currentTarget) return;

        if (value.trim() === "" && !adding) close(false);
      },
    },
  };
}

/**
 * The line under the field: the server's refusal, else what the value links,
 * else how a pull request URL looks.
 */
function FieldLine({
  id,
  value,
  pullRequest,
  attempted,
  error,
}: {
  id: string;
  value: string;
  pullRequest: PullRequestUrl | undefined;
  attempted: boolean;
  error: string | undefined;
}) {
  if (error !== undefined) {
    return (
      <p id={id} role="alert" className="px-2 text-xs text-destructive">
        {error}
      </p>
    );
  }

  if (pullRequest) {
    return (
      <p id={id} className="px-2 text-xs text-muted-foreground">
        {pullRequestReference(pullRequest)}
      </p>
    );
  }

  if (value.trim() === "") return null;

  return (
    <p
      // A new element, so a refused Enter is announced, not only colored.
      key={attempted ? "refused" : "hint"}
      id={id}
      role={attempted ? "alert" : undefined}
      className="px-2 text-xs text-muted-foreground"
    >
      Use github.com/owner/repo/pull/N
    </p>
  );
}
