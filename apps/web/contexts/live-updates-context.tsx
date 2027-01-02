"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MutableRefObject,
} from "react";

import { useQueryClient, type QueryClient } from "@tanstack/react-query";

import { confirmBrowserSession } from "@/lib/api/fetch";
import { equalJitterDelayMs } from "@/lib/equal-jitter";
import {
  applyLiveMessage,
  invalidateOwnerLists,
  refreshSubagentLists,
} from "@/lib/services/live/apply-live-message";
import {
  CLOSE_SESSION_ENDED,
  liveUpdatesUrl,
  parseLiveMessage,
  type LiveMessage,
  type RunMessage,
} from "@/lib/services/live/live-messages";

type RunMessageListener = (message: RunMessage) => void;

type LiveUpdatesContextValue = {
  /** True while the socket is open; consumers fall back to polling otherwise. */
  connected: boolean;
  subscribeRunMessages: (listener: RunMessageListener) => () => void;
};

const LiveUpdatesContext = createContext<LiveUpdatesContextValue | null>(null);

/**
 * Holds one authenticated WebSocket to the API (protocol:
 * `apps/api/asyncapi.websocket.yaml`). Record messages update the TanStack Query caches
 * in place; run messages go to subscribers (the active-runs provider).
 * Reconnects with jittered backoff; on every (re)connect it refetches the
 * lists a missed message could have changed, since messages sent while it was
 * disconnected are lost.
 * A 4401 triggers a fresh session check before reconnecting.
 */
export function LiveUpdatesProvider({
  children,
  checkSession = confirmBrowserSession,
}: {
  children: React.ReactNode;
  checkSession?: () => Promise<{ kind: "valid" | "ended" | "unavailable" }>;
}) {
  const queryClient = useQueryClient();
  const listeners = useRef(new Set<RunMessageListener>());
  const connected = useLiveSocket(queryClient, listeners, checkSession);

  const subscribeRunMessages = useCallback((listener: RunMessageListener) => {
    listeners.current.add(listener);

    return () => {
      listeners.current.delete(listener);
    };
  }, []);

  const value = useMemo(
    () => ({ connected, subscribeRunMessages }),
    [connected, subscribeRunMessages],
  );

  return (
    <LiveUpdatesContext.Provider value={value}>
      {children}
    </LiveUpdatesContext.Provider>
  );
}

/** Route one parsed frame: run messages to subscribers, records to the caches. */
export function dispatchLiveMessage(
  message: LiveMessage | undefined,
  queryClient: QueryClient,
  listeners: ReadonlySet<RunMessageListener>,
): void {
  if (!message) return;

  if (message.type === "run.updated" || message.type === "run.progress") {
    if (message.type === "run.updated")
      refreshSubagentLists(queryClient, message.run.chatId);

    for (const listener of listeners) listener(message);

    return;
  }

  applyLiveMessage(queryClient, message);
}

type LiveSocketHandlers = {
  onOpen: () => void;
  onMessage: (message: LiveMessage | undefined) => void;
  onClose: () => void;
  checkSession: NonNullable<
    React.ComponentProps<typeof LiveUpdatesProvider>["checkSession"]
  >;
};

/** The socket's reconnect budget: an exponential delay up to this ceiling. */
const SOCKET_RECONNECT_CEILING_MS = 30_000;

function closeLiveSocket(socket: WebSocket) {
  socket.onopen = null;
  socket.onmessage = null;
  socket.onclose = null;
  socket.close();
}

/**
 * Reconnect with jittered backoff once a session-end signal has been checked.
 */
function connectLiveSocket(handlers: LiveSocketHandlers): () => void {
  let socket: WebSocket | null = null;
  let attempt = 0;
  let retry: ReturnType<typeof setTimeout> | null = null;
  let stopped = false;

  function schedule(next: () => void) {
    retry = setTimeout(
      next,
      equalJitterDelayMs(attempt, SOCKET_RECONNECT_CEILING_MS),
    );
    attempt += 1;
  }

  async function checkSession() {
    const session = await handlers.checkSession();

    if (stopped || session.kind === "ended") return;

    schedule(session.kind === "valid" ? open : () => void checkSession());
  }

  function open() {
    socket = new WebSocket(liveUpdatesUrl());
    socket.onopen = () => {
      attempt = 0;
      handlers.onOpen();
    };

    socket.onmessage = (event: MessageEvent<unknown>) =>
      handlers.onMessage(parseLiveMessage(event.data));
    socket.onclose = onClose;
  }

  function onClose(event: CloseEvent) {
    if (stopped) return;

    handlers.onClose();

    if (event.code === CLOSE_SESSION_ENDED) return void checkSession();

    schedule(open);
  }

  open();

  return () => {
    stopped = true;

    if (retry) clearTimeout(retry);

    if (socket) closeLiveSocket(socket);
  };
}

/** Owns the socket lifecycle; returns whether it is currently open. */
function useLiveSocket(
  queryClient: QueryClient,
  listeners: MutableRefObject<Set<RunMessageListener>>,
  checkSession: LiveSocketHandlers["checkSession"],
): boolean {
  const [connected, setConnected] = useState(false);

  useEffect(
    () =>
      connectLiveSocket({
        onOpen: () => {
          setConnected(true);
          invalidateOwnerLists(queryClient);
        },
        onMessage: (message) =>
          dispatchLiveMessage(message, queryClient, listeners.current),
        onClose: () => setConnected(false),
        checkSession,
      }),
    [queryClient, listeners, checkSession],
  );

  return connected;
}

/** The live connection, or null when no provider is mounted (tests, stories). */
export function useOptionalLiveUpdates(): LiveUpdatesContextValue | null {
  return useContext(LiveUpdatesContext);
}
