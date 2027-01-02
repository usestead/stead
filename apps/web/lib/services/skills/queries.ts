import { type QueryFunctionContext, useQuery } from "@tanstack/react-query";

import { createAuthenticatedBrowserFetch } from "../../api/fetch";
import { listSkillMentions } from "../../api/generated/skills/skills";

/** The stored Chat whose skills are read. */
export type SkillMentionChat = {
  chatId: string;
  /** Part of the key, so the skills of an earlier Workspace never show. */
  workspaceGeneration: number | null;
};

export const skillMentionsQueryKeys = {
  all: ["skill-mentions"] as const,
  /** Null lists the skills of a Chat that the API did not store yet. */
  list: (chat: SkillMentionChat | null) =>
    [...skillMentionsQueryKeys.all, chat] as const,
};

function fetchSkillMentions({
  queryKey: [, chat],
  signal,
}: QueryFunctionContext<ReturnType<typeof skillMentionsQueryKeys.list>>) {
  return listSkillMentions(
    chat === null ? undefined : { chatId: chat.chatId },
    { signal },
    createAuthenticatedBrowserFetch(globalThis.fetch),
  );
}

/**
 * The skills that a mention can load. `mentioning` is true while the caret is
 * in a mention, so each new `$` reads them again when the last answer is older
 * than a minute or was an error, and a page that has no `$` never does.
 */
export function useSkillMentionsQuery(
  chat: SkillMentionChat | null,
  mentioning: boolean,
) {
  return useQuery({
    queryKey: skillMentionsQueryKeys.list(chat),
    queryFn: fetchSkillMentions,
    enabled: mentioning,
    staleTime: 60_000,
    // The next `$` tries again, and the route admits 30 reads a minute.
    retry: false,
  });
}
