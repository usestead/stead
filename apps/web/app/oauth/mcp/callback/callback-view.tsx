"use client";

import { useState } from "react";

import {
  Alert,
  AlertDescription,
  AlertTitle,
} from "@workspace/ui/components/alert";
import { Button, buttonVariants } from "@workspace/ui/components/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@workspace/ui/components/card";
import { Textarea } from "@workspace/ui/components/textarea";
import { copyText } from "@workspace/ui/lib/clipboard";

export type CallbackViewState =
  | { kind: "pending" }
  | { kind: "ready"; value: string }
  | { kind: "connected"; serverName: string; chatId: string | null }
  | { kind: "failed" }
  | { kind: "error" }
  | { kind: "invalid" };

function CompletionValue({ value }: { value: string }) {
  const [copied, setCopied] = useState(false);

  return (
    <>
      <Textarea
        readOnly
        aria-label="Completion value"
        value={value}
        onFocus={(event) => event.currentTarget.select()}
      />
      <Button
        variant="outline"
        onClick={() => {
          void copyText(value).then(setCopied);
        }}
      >
        {copied ? "Copied" : "Copy"}
      </Button>
    </>
  );
}

function Refusal({ title, hint }: { title: string; hint: string }) {
  return (
    <Alert variant="destructive">
      <AlertTitle>{title}</AlertTitle>
      <AlertDescription>{hint}</AlertDescription>
    </Alert>
  );
}

/** The result of an owner login, which the API completed under the session. */
function OwnerResult({
  state,
}: {
  state: Extract<CallbackViewState, { kind: "connected" | "failed" }>;
}) {
  if (state.kind === "failed") {
    return (
      <Refusal
        title="The login did not complete"
        hint="Check that you are signed in to Stead, then select Connect again."
      />
    );
  }

  return (
    <>
      <p>{state.serverName} is connected.</p>
      {/* Not `Link`: a client-side navigation keeps this document, and with it
          this page's Content-Security-Policy, for the rest of the app. */}
      <a
        href={
          state.chatId === null
            ? "/settings/mcp-servers"
            : `/chat/${state.chatId}`
        }
        className={buttonVariants({ variant: "outline" })}
      >
        {state.chatId === null ? "Back to Settings" : "Back to the Chat"}
      </a>
    </>
  );
}

function CallbackBody({ state }: { state: CallbackViewState }) {
  switch (state.kind) {
    case "pending":
      return <output>Reading the callback…</output>;
    case "ready":
      return (
        <>
          <p>
            Paste this value into the waiting mcp:login command to finish the
            login.
          </p>
          <CompletionValue value={state.value} />
        </>
      );
    case "connected":
    case "failed":
      return <OwnerResult state={state} />;
    case "error":
      return (
        <Refusal
          title="Authorization failed"
          hint="The authorization server reported an error. Run mcp:login again."
        />
      );
    case "invalid":
      return (
        <Refusal
          title="This callback cannot be used"
          hint="Run mcp:login again and follow the new link."
        />
      );
  }
}

/**
 * What the MCP OAuth callback page shows. It receives only the finished
 * completion value of an installation login, or the result of an owner
 * login; a refused or failed callback arrives as a kind with no value, so no
 * message can echo one.
 *
 * @summary the MCP OAuth callback page states
 */
export function CallbackView({ state }: { state: CallbackViewState }) {
  return (
    <main className="flex min-h-svh items-center justify-center p-4">
      <Card className="w-full max-w-lg">
        <CardHeader>
          <CardTitle>Stead</CardTitle>
          <CardDescription>MCP server authorization</CardDescription>
        </CardHeader>
        <CardContent>
          <div className="flex flex-col gap-4">
            <CallbackBody state={state} />
          </div>
        </CardContent>
      </Card>
    </main>
  );
}
