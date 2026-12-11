import { PrefetchBoundary } from "@/lib/api/server-prefetch";
import { prefetchRepositories } from "@/lib/services/page-prefetch";

/** Reads the page's data on the server; the page itself is a client page. */
export default function RepositoriesLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <PrefetchBoundary prefetch={prefetchRepositories}>
      {children}
    </PrefetchBoundary>
  );
}
