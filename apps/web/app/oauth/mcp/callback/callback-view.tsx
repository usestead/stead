"use client";

import { useState } from "react";

import {
  Alert,
  AlertDescription,
  AlertTitle,
} from "@workspace/ui/components/alert";
import { Button } from "@workspace/ui/components/button";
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

/**
 * What the MCP OAuth callback page shows. It receives only the finished
 * completion value; a refused or failed callback arrives as a kind with no
 * value, so no message can echo one.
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
            {state.kind === "pending" ? (
              <output>Reading the callback…</output>
            ) : null}
            {state.kind === "ready" ? (
              <>
                <p>
                  Authorization is complete. Paste this value into the waiting
                  mcp:login command.
                </p>
                <CompletionValue value={state.value} />
              </>
            ) : null}
            {state.kind === "error" ? (
              <Refusal
                title="Authorization failed"
                hint="The authorization server reported an error. Run mcp:login again."
              />
            ) : null}
            {state.kind === "invalid" ? (
              <Refusal
                title="This callback cannot be used"
                hint="Run mcp:login again and follow the new link."
              />
            ) : null}
          </div>
        </CardContent>
      </Card>
    </main>
  );
}
