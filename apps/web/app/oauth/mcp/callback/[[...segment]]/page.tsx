import type { Metadata } from "next";

import { CallbackPage } from "../callback-page";

// The bare callback and each issuer segment below it render this one page.
// Rendered per request so the proxy's no-store headers reach the response
// instead of a prerendered file's cache headers.
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "MCP authorization",
  robots: { index: false },
};

export default function Page() {
  return <CallbackPage />;
}
