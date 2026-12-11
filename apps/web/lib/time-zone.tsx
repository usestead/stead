"use client";

import {
  createContext,
  useContext,
  useEffect,
  useSyncExternalStore,
} from "react";

import Cookies from "js-cookie";

import { TIME_ZONE_COOKIE } from "./local-hour";

const subscribeNever = () => () => {};
const browserTimeZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

type Seed = { timeZone: string; now: number };

const SeededContext = createContext<Seed>({ timeZone: "UTC", now: 0 });

/**
 * Gives the server render the owner's time zone, from the cookie this
 * provider keeps current, so what depends on their calendar day (the chat
 * list's Today and Yesterday, the greeting) is the same in the server HTML
 * and in the browser. A first visit has no cookie and renders in UTC until
 * hydration.
 */
export function TimeZoneProvider({
  seeded,
  now,
  children,
}: {
  seeded: string;
  /** When the server rendered, in milliseconds since the epoch. */
  now: number;
  children: React.ReactNode;
}) {
  useEffect(() => {
    const timeZone = browserTimeZone();

    if (Cookies.get(TIME_ZONE_COOKIE) !== timeZone) {
      Cookies.set(TIME_ZONE_COOKIE, timeZone, {
        path: "/",
        expires: 365,
        sameSite: "lax",
      });
    }
  }, []);

  return (
    <SeededContext.Provider value={{ timeZone: seeded, now }}>
      {children}
    </SeededContext.Provider>
  );
}

/** The browser's time zone; the seeded one on the server and while
 *  hydrating, so both renders agree. */
export function useTimeZone(): string {
  const { timeZone } = useContext(SeededContext);

  return useSyncExternalStore(subscribeNever, browserTimeZone, () => timeZone);
}

const notHydrating = () => null;

/**
 * When the server rendered, while rendering on the server and hydrating;
 * null afterwards, when the caller reads the clock itself. Grouping by the
 * same instant keeps a render near midnight from moving a chat between days.
 */
export function useServerRenderedAt(): Date | null {
  const { now } = useContext(SeededContext);
  const seeded = useSyncExternalStore(subscribeNever, notHydrating, () => now);

  return seeded === null ? null : new Date(seeded);
}
