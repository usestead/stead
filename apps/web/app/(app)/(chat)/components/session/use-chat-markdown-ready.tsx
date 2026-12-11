"use client";

import {
  createContext,
  useCallback,
  Suspense,
  use,
  useContext,
  useEffect,
  useState,
  useSyncExternalStore,
  type ComponentType,
  type ReactNode,
} from "react";

import { isServer } from "@tanstack/react-query";

import type { MessageResponseProps } from "@workspace/ui/components/ai-elements/message-response";
import type { ReasoningContentProps } from "@workspace/ui/components/ai-elements/reasoning-content";

export type ChatMarkdownRenderers = {
  MessageResponse: ComponentType<MessageResponseProps>;
  ReasoningContent: ComponentType<ReasoningContentProps>;
};

type ChatMarkdownLoadState = {
  renderers: ChatMarkdownRenderers | null;
  /** A renderer chunk import rejected; `retry` starts a fresh import. */
  failed: boolean;
  retry: () => void;
};

const ChatMarkdownContext = createContext<ChatMarkdownLoadState>({
  renderers: null,
  failed: false,
  retry: () => {},
});

// Tab-lifetime cache so Strict Mode's effect remount and chat switches do not
// drop back to the spinner after the chunks have already loaded once.
let cachedRenderers: ChatMarkdownRenderers | null = null;
let loadPromise: Promise<ChatMarkdownRenderers> | null = null;
let loadOverride: (() => Promise<ChatMarkdownRenderers>) | null = null;

function loadChatMarkdownRenderers(): Promise<ChatMarkdownRenderers> {
  if (cachedRenderers) return Promise.resolve(cachedRenderers);
  loadPromise ??= loadOverride
    ? loadOverride()
    : Promise.all([
        import("@workspace/ui/components/ai-elements/message-response"),
        import("@workspace/ui/components/ai-elements/reasoning-content"),
      ]).then(([messageResponse, reasoningContent]) => {
        const loaded: ChatMarkdownRenderers = {
          MessageResponse: messageResponse.MessageResponse,
          ReasoningContent: reasoningContent.ReasoningContent,
        };

        cachedRenderers = loaded;

        return loaded;
      });

  return loadPromise;
}

const subscribeNever = () => () => {};

function useChatMarkdownLoad(): ChatMarkdownLoadState {
  const [loaded, setLoaded] = useState<ChatMarkdownRenderers | null>(() =>
    loadOverride ? null : cachedRenderers,
  );

  const [failed, setFailed] = useState(false);
  const [loadAttempt, setLoadAttempt] = useState(0);

  const retry = useCallback(() => {
    loadPromise = null;
    setFailed(false);
    setLoadAttempt((attempt) => attempt + 1);
  }, []);

  // The tab-lifetime cache is filled outside React, so it is read during
  // render rather than mirrored in with a mount-effect setState: a warm cache
  // is a valid current value on any render, including the one a retry causes.
  // `loadOverride` (tests) bypasses the cache exactly as it always has.
  const renderers = loadOverride ? loaded : (loaded ?? cachedRenderers);

  useEffect(() => {
    if (!loadOverride && cachedRenderers) return;
    let cancelled = false;
    void loadChatMarkdownRenderers().then(
      (loadedRenderers) => {
        if (!cancelled) setLoaded(loadedRenderers);
      },
      // The failure is a chunk fetch (deploy skew, offline); nothing in it is
      // shown, so only the fact is kept and the cached promise is dropped on
      // retry.
      () => {
        if (!cancelled) setFailed(true);
      },
    );

    return () => {
      cancelled = true;
    };
  }, [loadAttempt]);

  return { renderers, failed, retry };
}

/**
 * Loads the Streamdown-backed message/reasoning chunks once, then exposes the
 * real components. The transcript renders inside `ChatMarkdownGate`, which
 * withholds it until these resolve — mounting via next/dynamic still paints
 * empty shells even after a bare `import()` preload, so the row must render
 * these handles, not dynamic().
 */
export function ChatMarkdownProvider({ children }: { children: ReactNode }) {
  const state = useChatMarkdownLoad();

  return (
    <ChatMarkdownContext.Provider value={state}>
      {children}
    </ChatMarkdownContext.Provider>
  );
}

// The server render's load. It never rejects: a failed import renders the
// loading state and the browser reports the failure from its own load.
let serverLoad: Promise<ChatMarkdownRenderers | null> | null = null;

/** Server only: `children` with the renderers, awaited on the first request
 *  a server process handles and read from the cache after that. */
function ServerRenderedMarkdown({
  loading,
  children,
}: {
  loading: ReactNode;
  children: ReactNode;
}) {
  const state = useContext(ChatMarkdownContext);
  serverLoad ??= loadChatMarkdownRenderers().catch(() => null);
  const renderers = cachedRenderers ?? use(serverLoad);

  if (renderers === null) return loading;

  return (
    <ChatMarkdownContext.Provider value={{ ...state, renderers }}>
      {children}
    </ChatMarkdownContext.Provider>
  );
}

// The server HTML's transcript, and the same element while the browser holds
// it: its buttons take no clicks, because nothing handles them until the live
// transcript replaces it. Reading, selecting and scrolling still work. The
// attribute is gone once the transcript is live, which tests wait for.
// On a `#msg-N` address the inline script empties it: it holds the newest
// messages, not the target's window (`prehydration-pin.ts`).
const HELD_CLASS = "contents [&_button]:pointer-events-none";

// One object for every render: React writes `innerHTML` again whenever this
// prop is a new object, which would empty the element it is meant to keep.
const KEEP_SERVER_HTML = { __html: "" };

const notHydrating = () => false;
const hydratingOnServer = () => true;

/**
 * The transcript's slot: `children` once the renderer chunks are loaded, and
 * `loading` until then.
 *
 * The server renders `children` into the HTML. The browser cannot hydrate
 * them before the chunks arrive, so until then it leaves that HTML on screen
 * untouched (an element React hydrates with `dangerouslySetInnerHTML` keeps
 * its server children) and replaces it with the live transcript afterwards.
 * A Suspense boundary would do the same only while nothing above it updates:
 * any context change during the download makes React discard the server
 * HTML for the fallback.
 */
function BrowserMarkdownGate({
  loading,
  children,
}: {
  loading: ReactNode;
  children: ReactNode;
}) {
  const state = useContext(ChatMarkdownContext);

  const hydrating = useSyncExternalStore(
    subscribeNever,
    notHydrating,
    hydratingOnServer,
  );

  // Latched: this mount started from server HTML.
  const [fromServerHtml, setFromServerHtml] = useState(false);

  if (hydrating && !fromServerHtml) setFromServerHtml(true);

  const { renderers } = state;

  if (renderers !== null) {
    return (
      <div className="contents">
        <ChatMarkdownContext.Provider value={{ ...state, renderers }}>
          {children}
        </ChatMarkdownContext.Provider>
      </div>
    );
  }

  if (fromServerHtml) {
    return (
      <div
        className={HELD_CLASS}
        data-held-transcript=""
        suppressHydrationWarning
        // It only tells React to leave this element's server-rendered
        // children alone.
        // safe-html: KEEP_SERVER_HTML is the module constant `{ __html: "" }`.
        dangerouslySetInnerHTML={KEEP_SERVER_HTML}
      />
    );
  }

  return <div className="contents">{loading}</div>;
}

/** The server's half of `ChatMarkdownGate`. */
function ServerMarkdownGate({
  loading,
  children,
}: {
  loading: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className={HELD_CLASS} data-held-transcript="">
      <Suspense fallback={loading}>
        <ServerRenderedMarkdown loading={loading}>
          {children}
        </ServerRenderedMarkdown>
      </Suspense>
    </div>
  );
}

export const ChatMarkdownGate = isServer
  ? ServerMarkdownGate
  : BrowserMarkdownGate;

/** `null` until both renderer chunks have loaded in this tab. */
export function useChatMarkdownRenderers(): ChatMarkdownRenderers | null {
  return useContext(ChatMarkdownContext).renderers;
}

/** Renderer availability plus a retry that starts a fresh dynamic import. */
export function useChatMarkdownReady(): ChatMarkdownLoadState {
  return useContext(ChatMarkdownContext);
}

/** Test-only: replace the dynamic import with a controllable promise. */
export function setChatMarkdownLoadForTests(
  override: (() => Promise<ChatMarkdownRenderers>) | null,
): void {
  loadOverride = override;
  cachedRenderers = null;
  loadPromise = null;
}
