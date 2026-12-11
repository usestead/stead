import { PrefetchBoundary } from "@/lib/api/server-prefetch";
import { prefetchOrgUnits } from "@/lib/services/page-prefetch";

import { AdministrationPage } from "../components/administration-page";
import OrganizationsView from "./organizations-view";

export default function Page() {
  return (
    <AdministrationPage>
      <PrefetchBoundary prefetch={prefetchOrgUnits}>
        <OrganizationsView />
      </PrefetchBoundary>
    </AdministrationPage>
  );
}
