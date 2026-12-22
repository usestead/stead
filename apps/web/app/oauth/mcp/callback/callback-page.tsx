"use client";

import { useEffect, useRef, useState } from "react";

import { readCallbackInput } from "@/lib/services/mcp-oauth/callback-input";
import { encodeCompletionValue } from "@/lib/services/mcp-oauth/completion-value";
import {
  completeOwnerLogin,
  isOwnerState,
} from "@/lib/services/mcp-oauth/owner-completion";
import { CallbackView, type CallbackViewState } from "./callback-view";

/**
 * The browser lands here from an MCP authorization server. The query is read
 * once in the browser and removed from the address bar in the first effect,
 * while the page still shows its pending view. The server HTML holds no
 * value. An installation login (`i.`) is never sent anywhere: the page shows
 * its completion value. An owner login (`o.`) is sent to the API, which
 * completes it under the session; the page then shows only the result.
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

    const owner =
      reading.kind === "ready" && isOwnerState(reading.input.state)
        ? reading.input
        : undefined;

    setState(
      reading.kind === "ready"
        ? owner === undefined
          ? { kind: "ready", value: encodeCompletionValue(reading.input) }
          : { kind: "pending" }
        : reading.kind === "error" && reading.owner
          ? { kind: "failed" }
          : { kind: reading.kind },
    );

    if (owner !== undefined) void completeOwnerLogin(owner).then(setState);
  }, []);

  return <CallbackView state={state} />;
}
