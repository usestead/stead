import { cookies } from "next/headers";
import { cache } from "react";

import { getCurrentUser } from "../../api/generated/auth/auth";
import { createServerFetch } from "../../api/fetch";

export const canAccessAdministration = cache(async () =>
  readAdministrationAccess((await cookies()).get("stead_session")?.value),
);

export async function readAdministrationAccess(
  session: string | undefined,
): Promise<boolean> {
  if (!session) return false;

  try {
    const user = await getCurrentUser(
      {
        headers: { Cookie: `stead_session=${session}` },
        cache: "no-store",
        signal: AbortSignal.timeout(5000),
      },
      createServerFetch(globalThis.fetch),
    );

    return user.canAccessAdministration === true;
  } catch {
    return false;
  }
}
