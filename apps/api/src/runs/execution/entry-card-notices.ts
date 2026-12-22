import { ChatsRepository } from '../../chats/chats-repository';
import type { Db } from '../../db/tenant-db.service';
import type { McpLoginCard } from '../../mcp/mcp-login-card';
import { recordEntryCard } from '../../mcp/mcp-login-notices';
import type { ExecuteRunInput } from '../run-execution.service';
import { RunsRepository } from '../runs-repository';

/**
 * The cards of an entry result in the login-notice state, in the transaction
 * that stores that result (add-owner-mcp-oauth D11): the next Run start shows
 * none of them again, and a retry adds them to the reply it resets.
 */
export async function recordEntryCards(
  tx: Db,
  run: { readonly input: ExecuteRunInput; readonly attemptId: string },
  cards: ReadonlyArray<McpLoginCard>,
): Promise<void> {
  const { input, attemptId } = run;

  const fenced = await new RunsRepository(tx).updateForAttempt(
    input.runId,
    input.userId,
    attemptId,
    { activeAttemptId: attemptId },
  );

  if (!fenced) return;

  const chatsRepo = new ChatsRepository(tx);
  const chat = await chatsRepo.lock(input.chatId, input.userId);

  if (chat === undefined) return;

  await chatsRepo.updateMcpLoginNotices(
    input.chatId,
    input.userId,
    cards.reduce(
      (notices, card) => recordEntryCard(notices, card, input.userMessage.id),
      chat.mcpLoginNotices,
    ),
  );
}
