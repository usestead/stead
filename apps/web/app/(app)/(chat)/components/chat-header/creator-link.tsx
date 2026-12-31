import { CornerLeftUpIcon } from "lucide-react";
import Link from "next/link";

import { buttonVariants } from "@workspace/ui/components/button";
import { cn } from "@workspace/ui/lib/utils";

import { useOpenChat } from "@/lib/services/chat/queries";

/**
 * The way from a subagent back to the Chat that created it. A phone shows the
 * icon alone, so the subagent's own title keeps its place in the bar.
 */
export function CreatorLink({ chatId }: { chatId: string }) {
  const creator = useOpenChat(chatId);
  const title = creator?.title ?? "New chat";

  return (
    <Link
      href={`/chat/${chatId}`}
      prefetch={false}
      aria-label={`Subagent of ${title}`}
      title={`Subagent of ${title}`}
      className={cn(
        buttonVariants({ variant: "ghost", size: "sm" }),
        "max-w-48 shrink-0",
      )}
    >
      <CornerLeftUpIcon aria-hidden="true" />
      <span className="truncate max-md:hidden">{title}</span>
    </Link>
  );
}
