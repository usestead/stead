import { oneLine } from "../model-text";

type ChatPassage = {
  readonly locator: string;
  readonly content: string;
  readonly truncated: boolean;
  readonly header?: { readonly role: string; readonly timestamp: string };
};

/** Render the message line and unnumbered excerpt of each Chat passage. */
export function appendChatSearchPassages(
  lines: Array<string>,
  passages: ReadonlyArray<ChatPassage>,
): void {
  for (const [index, passage] of passages.entries()) {
    const block: Array<string> = index > 0 ? [""] : [];

    if (passage.header !== undefined) {
      block.push(
        `@ ${oneLine(passage.locator)} ${oneLine(passage.header.role)} ${oneLine(passage.header.timestamp)}`,
        ...passage.content.replace(/\n$/u, "").split("\n").filter(Boolean),
      );
    } else {
      block.push(
        ...passage.content.replace(/\n$/u, "").split("\n").filter(Boolean),
      );
    }

    if (passage.truncated)
      block.push("[more passages in this Chat; read it to see them]");

    lines.push(...block);
  }
}
