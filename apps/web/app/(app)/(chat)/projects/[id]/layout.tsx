import { Suspense } from "react";

import { PrefetchBoundary } from "@/lib/api/server-prefetch";
import { prefetchProject } from "@/lib/services/page-prefetch";

import { ProjectPageLoading } from "./project-page-frame";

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
    <Suspense fallback={<ProjectPageLoading />}>
      <PrefetchBoundary prefetch={prefetchProject(id)}>
        {children}
      </PrefetchBoundary>
    </Suspense>
  );
}
