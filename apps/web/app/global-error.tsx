"use client";

import NextError from "next/error";
import { useEffect } from "react";

export default function GlobalError({
  error,
}: {
  error: Error & { digest?: string };
}) {
  useEffect(() => {
    // Imported here, not at the top: this boundary is part of every page's
    // first chunk, and the SDK is about 150 KB compressed. The config module
    // initialises the SDK, which may not have loaded yet
    // (`instrumentation-client.ts`); without a DSN the capture is a no-op.
    void import("../sentry.client.config").then((sentry) =>
      sentry.captureException(error),
    );
  }, [error]);

  return (
    <html lang="en">
      <body>
        {/* `NextError` is the default Next.js error page component. Its type
        definition requires a `statusCode` prop. However, since the App Router
        does not expose status codes for errors, we simply pass 0 to render a
        generic error message. */}
        <NextError statusCode={0} />
      </body>
    </html>
  );
}
