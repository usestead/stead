import {
  Alert,
  AlertDescription,
  AlertTitle,
} from "@workspace/ui/components/alert";
import type { ReactNode } from "react";

import { canAccessAdministration } from "@/lib/services/auth/administration.server";
import { MainRailTrigger } from "@/app/shell/main-rail";
import { SectionPage } from "@/app/shell/section-rail";

export async function AdministrationPage({
  children,
}: {
  children: ReactNode;
}) {
  return (await canAccessAdministration()) ? (
    children
  ) : (
    <AdministrationAccessDenied />
  );
}

export function AdministrationAccessDenied() {
  return (
    <>
      <MainRailTrigger />
      <SectionPage title="Access denied">
        <Alert variant="destructive">
          <AlertTitle>Administration access is required</AlertTitle>
          <AlertDescription>
            Contact the operator if you need access.
          </AlertDescription>
        </Alert>
      </SectionPage>
    </>
  );
}
