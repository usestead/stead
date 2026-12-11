import { Suspense } from "react";

import { PrefetchBoundary } from "@/lib/api/server-prefetch";
import { prefetchOrgUnits } from "@/lib/services/page-prefetch";

import { AdministrationPage } from "../components/administration-page";
import OrganizationsView, {
  OrganizationsFrame,
  OrgUnitsLoading,
} from "./organizations-view";

export default function Page() {
  return (
    <AdministrationPage>
      <Suspense
        fallback={
          <OrganizationsFrame>
            <OrgUnitsLoading />
          </OrganizationsFrame>
        }
      >
        <PrefetchBoundary prefetch={prefetchOrgUnits}>
          <OrganizationsView />
        </PrefetchBoundary>
      </Suspense>
    </AdministrationPage>
  );
}
