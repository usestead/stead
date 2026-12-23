/** Session details sit beside the transcript from this width (80rem). */
const WIDE_QUERY = "(min-width: 80rem)";

type ResizableViewport = {
  resize: (wide: boolean) => void;
  restore: () => void;
};

/**
 * Gives a story the desktop width where session details and the
 * finished-jobs panel dock beside the chat. The story workspace runs one
 * fixed browser viewport narrower than 80rem, and `useWideViewport` reads
 * `matchMedia`, so this answers that one query as matching. `resize` crosses
 * the 80rem breakpoint and tells the query's listeners; `restore` puts the
 * real `matchMedia` back.
 */
export function resizableViewport(): ResizableViewport {
  const original = window.matchMedia;
  const matchMedia = original.bind(window);
  const changes = new EventTarget();
  let matches = true;

  window.matchMedia = (query: string) => {
    const list = matchMedia(query);

    if (query !== WIDE_QUERY) return list;

    const wide: MediaQueryList = {
      media: list.media,
      matches,
      onchange: null,
      addListener: list.addListener.bind(list),
      removeListener: list.removeListener.bind(list),
      addEventListener: changes.addEventListener.bind(changes),
      removeEventListener: changes.removeEventListener.bind(changes),
      dispatchEvent: changes.dispatchEvent.bind(changes),
    };

    return wide;
  };

  return {
    resize: (next) => {
      matches = next;
      changes.dispatchEvent(new Event("change"));
    },
    restore: () => {
      window.matchMedia = original;
    },
  };
}

/** `resizableViewport` for a story that stays wide: call it from its
 *  `beforeEach` and return what it returns. */
export function wideViewport(): () => void {
  return resizableViewport().restore;
}
