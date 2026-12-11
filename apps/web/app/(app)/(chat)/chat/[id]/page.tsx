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
  let rateLimited = false;

  try {
    initialMessages =
      draftPhase === null
        ? await fetchInitialChatMessages(id)
        : await fetchDraftChatMessages(id, draftPhase);
  } catch (error) {
    const status = getApiErrorStatus(error);

    // The server can only see the cookie captured when navigation started.
    if (status === 401) return <SessionContinuation key={id} />;

    // The server's reads share one rate-limit bucket (the web server's
    // address). A refused read is not an error page: the browser reads the
    // history itself.
    if (status !== 429) throw error;
    initialMessages = null;
    rateLimited = true;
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
        // A refused read of a sent draft says nothing about whether its
        // first message landed, so that chat keeps its own recovery.
        initialChatExists={
          initialMessages !== null || (rateLimited && draftPhase === null)
        }
        initialDraftPhase={draftPhase}
      />
    </HydrationBoundary>
  );
}
