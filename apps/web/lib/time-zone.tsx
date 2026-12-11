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

const SeededTimeZoneContext = createContext("UTC");

/**
 * Gives the server render the owner's time zone, from the cookie this
 * provider keeps current, so what depends on their calendar day (the chat
 * list's Today and Yesterday, the greeting) is the same in the server HTML
 * and in the browser. A first visit has no cookie and renders in UTC until
 * hydration.
 */
export function TimeZoneProvider({
  seeded,
  children,
}: {
  seeded: string;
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
    <SeededTimeZoneContext.Provider value={seeded}>
      {children}
    </SeededTimeZoneContext.Provider>
  );
}

/** The browser's time zone; the seeded one on the server and while
 *  hydrating, so both renders agree. */
export function useTimeZone(): string {
  const seeded = useContext(SeededTimeZoneContext);

  return useSyncExternalStore(subscribeNever, browserTimeZone, () => seeded);
}
