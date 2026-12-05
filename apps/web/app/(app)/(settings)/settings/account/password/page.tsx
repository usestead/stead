import type { Metadata } from "next";

import { SectionPage } from "@/app/shell/section-rail";
import { PasswordForm } from "./password-form";

export const metadata: Metadata = { title: "Change password" };

export default function ChangePasswordPage() {
  return (
    <SectionPage
      title="Change password"
      description="Changing your password signs out your other sessions."
    >
      <PasswordForm />
    </SectionPage>
  );
}
