import type { ReactNode } from "react";

import { canAccessAdministration } from "@/lib/services/auth/administration.server";
import { AdministrationAccessDenied } from "./administration-access-denied";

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
