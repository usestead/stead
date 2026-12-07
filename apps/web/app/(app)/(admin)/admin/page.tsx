import { redirect } from "next/navigation";

import { canAccessAdministration } from "@/lib/services/auth/administration.server";
import { AdministrationAccessDenied } from "./components/administration-access-denied";

export default async function AdminIndexPage() {
  if (!(await canAccessAdministration())) return <AdministrationAccessDenied />;

  redirect("/admin/organizations");
}
