"use client";

import { useEffect, useRef, useState } from "react";

import { readCallbackInput } from "@/lib/services/mcp-oauth/callback-input";
import { encodeCompletionValue } from "@/lib/services/mcp-oauth/completion-value";
import { CallbackView, type CallbackViewState } from "./callback-view";

/**
 * The browser lands here from an MCP authorization server. The query is read
 * once in the browser and removed from the address bar in the first effect,
 * while the page still shows its pending view. It is never sent anywhere: the
 * server HTML holds no value, and the page makes no request.
 */
export function CallbackPage() {
  const [state, setState] = useState<CallbackViewState>({ kind: "pending" });
  // Development re-runs effects once; the second run would find no query.
  const read = useRef(false);

  useEffect(() => {
    if (read.current) return;

    read.current = true;

    const { pathname, search } = window.location;

    window.history.replaceState(window.history.state, "", pathname);

    const reading = readCallbackInput(pathname, search);

    setState(
      reading.kind === "ready"
        ? { kind: "ready", value: encodeCompletionValue(reading.input) }
        : { kind: reading.kind },
    );
  }, []);

  return <CallbackView state={state} />;
}
