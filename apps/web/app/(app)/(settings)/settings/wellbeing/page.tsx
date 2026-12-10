import type { Metadata } from "next";
import { SectionPage } from "@/app/shell/section-rail";

import { WellbeingSection } from "../components/wellbeing-section";

export const metadata: Metadata = { title: "Wellbeing" };

export default function WellbeingSettingsPage() {
  return (
    <SectionPage
      title="Wellbeing"
      description="Ask Stead to remind you to step away."
    >
      <WellbeingSection />
    </SectionPage>
  );
}
