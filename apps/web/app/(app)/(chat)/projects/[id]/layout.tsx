import { PrefetchBoundary } from "@/lib/api/server-prefetch";
import { prefetchProject } from "@/lib/services/page-prefetch";

/** Reads one project's data on the server; the page itself is a client page. */
export default async function ProjectLayout({
  params,
  children,
}: {
  params: Promise<{ id: string }>;
  children: React.ReactNode;
}) {
  const { id } = await params;

  return (
    <PrefetchBoundary prefetch={prefetchProject(id)}>
      {children}
    </PrefetchBoundary>
  );
}
