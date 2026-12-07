import {
  Alert,
  AlertDescription,
  AlertTitle,
} from "@workspace/ui/components/alert";

import { MainRailTrigger } from "@/app/shell/main-rail";
import { SectionPage } from "@/app/shell/section-rail";

export function AdministrationAccessDenied() {
  return (
    <>
      <MainRailTrigger />
      <SectionPage title="Access denied">
        <Alert>
          <AlertTitle>Administration access is required</AlertTitle>
          <AlertDescription>
            Contact the operator if you need access.
          </AlertDescription>
        </Alert>
      </SectionPage>
    </>
  );
}
