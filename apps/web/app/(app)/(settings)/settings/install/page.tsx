import type { Metadata } from "next";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@workspace/ui/components/card";
import { SectionPage } from "@/app/shell/section-rail";

export const metadata: Metadata = { title: "Install Stead" };

export default function InstallSettingsPage() {
  return (
    <SectionPage
      title="Install Stead"
      description="Open Stead from your Home Screen without a browser tab."
    >
      <Card>
        <CardHeader>
          <CardTitle>iPhone or iPad</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="space-y-4">
            <ol className="list-decimal space-y-2 ps-5">
              <li>Open this Stead instance in Safari.</li>
              <li>
                Tap Share, then Add to Home Screen. If you don’t see it, look
                under Edit Actions.
              </li>
              <li>Leave Open as Web App on if shown, then tap Add.</li>
            </ol>
            <p>Open Stead from your Home Screen and sign in if prompted.</p>
          </div>
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Other devices</CardTitle>
        </CardHeader>
        <CardContent>
          Look for Install or Add to Home Screen in your browser’s menu.
        </CardContent>
      </Card>
    </SectionPage>
  );
}
