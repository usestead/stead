/** The limit of one Telegram message, in UTF-16 units. */
export const MESSAGE_LIMIT = 4096;

/** The most messages that one Run sends. */
export const MAX_PARTS = 5;

const REST_IN_STEAD = '\n\nThe rest of this reply is in Stead.';

/**
 * Divide a text into parts of at most `limit` units, each at the last line end
 * that fits. A longer line is cut, and never inside a surrogate pair. The
 * parts joined are the text.
 */
export function divideText(text: string, limit: number): Array<string> {
  const parts: Array<string> = [];
  let rest = text;

  while (rest.length > limit) {
    const lineEnd = rest.lastIndexOf('\n', limit - 1) + 1;
    const end = lineEnd > 0 ? lineEnd : cutBefore(rest, limit);
    parts.push(rest.slice(0, end));
    rest = rest.slice(end);
  }

  return [...parts, rest];
}

const cutBefore = (text: string, end: number) =>
  /[\uD800-\uDBFF]/u.test(text.charAt(end - 1)) ? end - 1 : end;

/**
 * The messages for the replies of one Run, the final one last. When they are
 * too many, earlier replies go first and the final reply is cut last
 * (telegram-channel D7). `heading` names a Chat that is not the current one.
 */
export function composeParts(
  replies: ReadonlyArray<string>,
  heading?: string,
): Array<string> {
  // Telegram refuses a message without visible text.
  const texts = replies.flatMap((reply) => reply.trim() || []);

  for (let first = 0; first < texts.length; first += 1) {
    const kept = texts.slice(first);

    if (heading !== undefined) kept[0] = `${heading}\n\n${kept[0]}`;

    const parts = kept.flatMap((text) =>
      divideText(text, MESSAGE_LIMIT).filter((part) => part.trim() !== ''),
    );

    if (parts.length <= MAX_PARTS) return parts;

    if (first === texts.length - 1) return cutLast(parts);
  }

  return [];
}

function cutLast(parts: ReadonlyArray<string>): Array<string> {
  const room = MESSAGE_LIMIT - REST_IN_STEAD.length;
  const [last = ''] = divideText(parts[MAX_PARTS - 1] ?? '', room);

  return [
    ...parts.slice(0, MAX_PARTS - 1),
    `${last.trimEnd()}${REST_IN_STEAD}`,
  ];
}
