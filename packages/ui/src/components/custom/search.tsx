"use client";

import type { ReactElement } from "react";
import { z } from "zod";

import {
  rankDisplaySchema,
  rankRecordOf,
  ToolDetails,
  type ToolPartProps,
  ToolRankBadge,
  ToolRow,
  ToolSection,
  ToolResultFallback,
} from "@workspace/ui/components/custom/tool-row";

const inputSchema = z.object({
  patterns: z.array(z.string()).optional(),
  query: z.string().optional(),
  scopes: z.array(z.string()).optional(),
  literal: z.boolean().optional(),
  ignoreCase: z.boolean().optional(),
  limit: z.number().optional(),
  objective: z.string().optional(),
});

const passageSchema = z.object({
  locator: z.string(),
  content: z.string(),
  matches: z.array(z.number()).optional(),
  cut: z.boolean().optional(),
  truncated: z.boolean().optional(),
});

const outputSchema = z.looseObject({
  status: z.string(),
  results: z.array(
    z.object({
      locator: z.string(),
      kind: z.string(),
      title: z.string().optional(),
      passages: z.array(passageSchema),
    }),
  ),
  scopes: z.array(
    z.object({
      scope: z.string(),
      outcome: z.string(),
      reason: z.string().optional(),
    }),
  ),
  complete: z.boolean().optional(),
  warnings: z.array(z.unknown()).optional(),
  notice: z.string().optional(),
  artifact: z.string().optional(),
  display: rankDisplaySchema,
});

type SearchInput = z.infer<typeof inputSchema>;

type SearchOutput = z.infer<typeof outputSchema>;

type SearchResultItem = SearchOutput["results"][number];

function SearchScopeOutcomes({ scopes }: { scopes: SearchOutput["scopes"] }) {
  return (
    <ToolSection label="Scopes">
      <ul className="space-y-1 text-xs">
        {scopes.map(({ scope, outcome, reason }, index) => (
          <li className="break-all" key={`${scope}-${index}`}>
            <span className="font-mono">{scope}</span>: {outcome}
            {reason ? ` (${reason})` : ""}
          </li>
        ))}
      </ul>
    </ToolSection>
  );
}

function SearchDetails({ output }: { output: SearchOutput }) {
  return (
    <ToolDetails
      rows={[
        [
          "Complete",
          output.complete === undefined
            ? undefined
            : output.complete
              ? "yes"
              : "no",
        ],
        ["Notice", output.notice],
        ["Artifact", output.artifact],
      ]}
    />
  );
}

/** Renders one corpus item with its passages. */
function SearchResultItemRow({ item }: { item: SearchResultItem }) {
  return (
    <li className="space-y-2">
      <p className="break-all text-xs">
        <span className="font-medium">{item.title ?? item.locator}</span>
        <span className="ml-2 text-muted-foreground">{item.kind}</span>
        {item.title ? (
          <span className="ml-2 font-mono text-muted-foreground">
            {item.locator}
          </span>
        ) : null}
      </p>
      {item.passages.length ? (
        <ul className="space-y-2 border-l pl-3">
          {item.passages.map((passage, index) => (
            <li className="space-y-1" key={`${passage.locator}-${index}`}>
              <p className="break-all font-mono text-muted-foreground text-xs">
                {passage.locator}
              </p>
              <pre className="overflow-x-auto whitespace-pre-wrap break-words rounded-md bg-muted/50 p-2 text-xs">
                {passage.content}
              </pre>
            </li>
          ))}
        </ul>
      ) : null}
    </li>
  );
}

function SearchResults({ output }: { output: SearchOutput }) {
  const record = rankRecordOf(output.display);

  return (
    <>
      {record ? (
        <div>
          <ToolRankBadge record={record} />
        </div>
      ) : null}
      <ToolSection
        label="Results"
        aside={`${output.results.length} ${output.results.length === 1 ? "item" : "items"}`}
      >
        {output.results.length === 0 ? (
          <p className="text-muted-foreground text-sm">No results.</p>
        ) : (
          <ul className="space-y-4">
            {output.results.map((item, index) => (
              <SearchResultItemRow
                item={item}
                key={`${item.locator}-${index}`}
              />
            ))}
          </ul>
        )}
      </ToolSection>
      <SearchScopeOutcomes scopes={output.scopes} />
      <SearchDetails output={output} />
    </>
  );
}

/** Props for the dedicated `search` tool row. */
export type SearchToolProps = ToolPartProps;

function SearchQueryContent({ input }: { input: SearchInput }) {
  if (input.query) {
    return (
      <p className="break-words rounded-md bg-muted/50 px-3 py-2 text-sm">
        {input.query}
      </p>
    );
  }

  return (
    <ul className="space-y-1 font-mono text-xs">
      {(input.patterns ?? []).map((pattern, index) => (
        <li
          className="break-all rounded-md bg-muted/50 px-3 py-1.5"
          key={`${pattern}-${index}`}
        >
          {pattern}
        </li>
      ))}
    </ul>
  );
}

function SearchQueryDetails({ input }: { input: SearchInput }) {
  return (
    <>
      {input.objective ? (
        <p className="break-words text-xs">
          <span className="font-medium">Objective:</span> {input.objective}
        </p>
      ) : null}
      {input.scopes?.length ? (
        <p className="break-all text-muted-foreground text-xs">
          in {input.scopes.join(", ")}
        </p>
      ) : null}
    </>
  );
}

function SearchQuery({ input }: { input: SearchInput }) {
  const mode = input.query
    ? "Query search"
    : input.literal
      ? "Literal patterns"
      : "Patterns";

  return (
    <ToolSection
      label={mode}
      aside={input.ignoreCase ? "ignore case" : undefined}
    >
      <SearchQueryContent input={input} />
      <SearchQueryDetails input={input} />
    </ToolSection>
  );
}

/**
 * Renders a `search` invocation and its corpus items, passages, and per-scope outcomes.
 *
 * @summary displays unified search results by corpus item
 */
export function SearchTool({
  input,
  output,
  errorText,
  state,
}: SearchToolProps): ReactElement {
  const query = inputSchema.safeParse(input).data;
  const result = outputSchema.safeParse(output).data;
  const summary = query?.query ?? query?.patterns?.join(" | ");

  return (
    <ToolRow
      name="search"
      summary={summary}
      input={input}
      errorText={errorText}
      state={state}
      showInput={query === undefined}
      preview={query ? <SearchQuery input={query} /> : null}
    >
      {result ? (
        <SearchResults output={result} />
      ) : (
        <ToolResultFallback output={output} pendingLabel="Searching…" />
      )}
    </ToolRow>
  );
}
