"use client";

import type { UIMessage } from "ai";
import { TerminalIcon } from "lucide-react";

import {
  Marker,
  MarkerContent,
  MarkerIcon,
} from "@workspace/ui/components/marker";

import { isChatMessageNoticePart } from "@/lib/services/chat/chat-message-notice";
import { isCompactionContinuePart } from "@/lib/services/chat/compaction-continue";
import {
  isJobNoticePart,
  type JobNoticePart as JobNotice,
} from "@/lib/services/chat/job-notice";
import { isScheduleNoticePart } from "@/lib/services/chat/schedule-notice";
import { ChatMessagePart } from "./chat-message-part";
import { CompactionContinuePart } from "./compaction-continue-part";
import { ScheduleNoticePart } from "./schedule-notice-part";
import { isHostMessageMetadata } from "@/lib/services/chat/history";

/** A host-authored settlement notice, deliberately separate from message
 *  bubbles and owner actions. Only the public locator and state are shown. */
export function JobNoticePart({ notice }: { notice: JobNotice }) {
  return (
    <Marker variant="border" className="my-1">
      <MarkerIcon>
        <TerminalIcon aria-hidden="true" />
      </MarkerIcon>
      <MarkerContent>
        {notice.data.payload.locator} {notice.data.payload.state}
      </MarkerContent>
    </Marker>
  );
}

/** Render only validated job notices, Chat-to-Chat messages, due schedules,
 *  and the compaction continue notice from the host-authored user row, in
 *  stored order. */
export function HostJobNotices({ message }: { message: UIMessage }) {
  const { metadata } = message;

  if (message.role !== "user" || !isHostMessageMetadata(metadata)) return null;

  return message.parts.map((part, index) => (
    <HostNoticePart key={index} part={part} />
  ));
}

/** One host-authored notice a message part carries: a settled job, a
 *  Chat-to-Chat message, a due schedule, or the continue notice of a
 *  compaction; anything else renders nothing. */
export function HostNoticePart({ part }: { part: unknown }) {
  if (isCompactionContinuePart(part)) return <CompactionContinuePart />;

  if (isChatMessageNoticePart(part)) {
    return <ChatMessagePart payload={part.data.payload} />;
  }

  if (isScheduleNoticePart(part)) {
    return <ScheduleNoticePart payload={part.data.payload} />;
  }

  return isJobNoticePart(part) ? <JobNoticePart notice={part} /> : null;
}
