import "server-only";

import { cookies } from "next/headers";
import { cache } from "react";

import { getCurrentUser } from "../../api/generated/auth/auth";
import { createServerFetch } from "../../api/fetch";

export const canAccessAdministration = cache(async (): Promise<boolean> => {
  const session = (await cookies()).get("stead_session");

  if (!session) return false;

  try {
    const user = await getCurrentUser(
      {
        headers: { Cookie: `stead_session=${session.value}` },
        cache: "no-store",
        signal: AbortSignal.timeout(5000),
      },
      createServerFetch(globalThis.fetch),
    );

    return user.canAccessAdministration === true;
  } catch {
    return false;
  }
});
