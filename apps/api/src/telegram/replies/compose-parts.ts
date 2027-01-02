/** The limit of one Telegram message, in UTF-16 units. */
export const MESSAGE_LIMIT = 4096;

/** The most messages that one Run sends. */
export const MAX_PARTS = 5;

/** The most characters of a Chat title that a message shows. */
const HEADING_CHARACTERS = 200;

/** A heading with its blank line: a character is at most two units. */
const HEADING_ROOM = HEADING_CHARACTERS * 2 + 2;

const REST_IN_STEAD = '\n\nThe rest of this reply is in Stead.';

/**
 * Divide a text into parts of at most `limit` units, each at the last line end
 * that fits. A longer line is cut, and never inside a surrogate pair. The
 * parts joined are the text. `firstLimit` leaves room for a heading.
 */
export function divideText(
  text: string,
  limit: number,
  firstLimit = limit,
): Array<string> {
  const parts: Array<string> = [];
  let rest = text;
  let room = firstLimit;

  while (rest.length > room) {
    const lineEnd = rest.lastIndexOf('\n', room - 1) + 1;
    const end = lineEnd > 0 ? lineEnd : cutBefore(rest, room);
    parts.push(rest.slice(0, end));
    rest = rest.slice(end);
    room = limit;
  }

  return [...parts, rest];
}

const cutBefore = (text: string, end: number) =>
  /[\uD800-\uDBFF]/u.test(text.charAt(end - 1)) ? end - 1 : end;

/**
 * The messages for the replies of one Run, the final one last. When they are
 * too many, earlier replies go first and the final reply is cut last
 * (telegram-channel D7). `heading` names a Chat that is not the current one. Its
 * length moves no cut, because a title can change between two parts.
 */
export function composeParts(
  replies: ReadonlyArray<string>,
  heading?: string,
): Array<string> {
  // Telegram refuses a message without visible text.
  const texts = replies.flatMap((reply) => reply.trim() || []);

  const parts = keepNewest(texts, heading !== undefined);

  if (heading === undefined || parts[0] === undefined) return parts;

  const shown = Array.from(heading).slice(0, HEADING_CHARACTERS).join('');

  return [`${shown}\n\n${parts[0]}`, ...parts.slice(1)];
}

function keepNewest(
  texts: ReadonlyArray<string>,
  hasHeading: boolean,
): Array<string> {
  for (let first = 0; first < texts.length; first += 1) {
    const parts = texts
      .slice(first)
      .flatMap((text, index) =>
        divideText(
          text,
          MESSAGE_LIMIT,
          hasHeading && index === 0
            ? MESSAGE_LIMIT - HEADING_ROOM
            : MESSAGE_LIMIT,
        ).filter((part) => part.trim() !== ''),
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
