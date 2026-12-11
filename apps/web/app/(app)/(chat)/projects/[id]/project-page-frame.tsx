"use client";

import { PageHeader } from "../../components/page-header";
import { SidebarRowSkeletons } from "../../components/sidebar-row-skeletons";

/** The project page's header bar and scrolling body. */
export function ProjectPageFrame({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <>
      <PageHeader title={title} />
      <div className="flex-1 overflow-y-auto px-3 py-6 md:px-5">
        <div className="mx-auto max-w-6xl">{children}</div>
      </div>
    </>
  );
}

/** The page while its project loads, also shown while the page reads its
 *  data on the server. */
export function ProjectPageLoading() {
  return (
    <ProjectPageFrame title="…">
      <SidebarRowSkeletons count={4} />
    </ProjectPageFrame>
  );
}
