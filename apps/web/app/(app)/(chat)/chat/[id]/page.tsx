import {
  dehydrate,
  HydrationBoundary,
  QueryClient,
} from "@tanstack/react-query";
import { SessionContinuation } from "@/components/session-continuation";
import { getApiErrorStatus } from "@/lib/api/errors";
import type { ChatMessagesResponse } from "@/lib/services/chat/history";
import { ChatPage } from "../../components/chat-page";
import { draftPhaseFromSearchParam } from "@/lib/services/chat/draft-route";
import { seedChatMessagesQueryData } from "@/lib/services/chat/queries";
import {
  fetchDraftChatMessages,
  fetchInitialChatMessages,
} from "@/lib/services/chat/server";
import { PrehydrationPinScript } from "./prehydration-pin-script";

type PageProps = {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ draft?: string | Array<string> }>;
};

export default async function Page({ params, searchParams }: PageProps) {
  const { id } = await params;
  const draftPhase = draftPhaseFromSearchParam((await searchParams).draft);

  let initialMessages: ChatMessagesResponse | null;

  try {
    initialMessages =
      draftPhase === null
        ? await fetchInitialChatMessages(id)
        : await fetchDraftChatMessages(id, draftPhase);
  } catch (error) {
    // The server can only see the cookie captured when navigation started.
    if (getApiErrorStatus(error) === 401)
      return <SessionContinuation key={id} />;
    throw error;
  }

  const queryClient = new QueryClient();

  if (initialMessages !== null) {
    seedChatMessagesQueryData(queryClient, id, initialMessages);
  }

  return (
    <HydrationBoundary state={dehydrate(queryClient)}>
      {/* Streams ahead of the transcript markup so the SSR paint is pinned
          to the newest message from the first frame — React cannot scroll
          until it hydrates (see prehydration-pin.ts). */}
      <PrehydrationPinScript />
      <ChatPage
        chatId={id}
        initialChatExists={initialMessages !== null}
        initialDraftPhase={draftPhase}
      />
    </HydrationBoundary>
  );
}
