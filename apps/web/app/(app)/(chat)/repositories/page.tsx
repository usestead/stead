import { Suspense } from "react";

import { PrefetchBoundary } from "@/lib/api/server-prefetch";
import { prefetchRepositories } from "@/lib/services/page-prefetch";

import {
  RepositoriesView,
  RepositoryCatalog,
  RepositoryCatalogLoading,
} from "./repositories-view";

export default function RepositoriesPage() {
  return (
    <RepositoriesView
      catalog={
        <Suspense fallback={<RepositoryCatalogLoading />}>
          <PrefetchBoundary prefetch={prefetchRepositories}>
            <RepositoryCatalog />
          </PrefetchBoundary>
        </Suspense>
      }
    />
  );
}
