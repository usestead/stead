import { randomUUID } from "node:crypto";

import { cookies } from "next/headers";

import { rollGreeting } from "@/lib/greeting";
import { hourKeyInTimeZone, TIME_ZONE_COOKIE } from "@/lib/local-hour";

import { GreetingSeedProvider } from "./components/new-chat-greeting";
import { NewChatHome } from "./components/new-chat-home";

export default async function Page() {
  const timeZone = (await cookies()).get(TIME_ZONE_COOKIE)?.value;

  // Drawn here so the server HTML and hydration agree on the draft's id and
  // on the greeting.
  const seed = {
    hourKey: timeZone ? hourKeyInTimeZone(new Date(), timeZone) : null,
    rolls: rollGreeting(),
  };

  return (
    <GreetingSeedProvider seed={seed}>
      <NewChatHome initialChatId={randomUUID()} />
    </GreetingSeedProvider>
  );
}
