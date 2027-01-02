import type { Metadata } from "next";
import { Suspense } from "react";
import { SectionPage } from "@/app/shell/section-rail";
import { PrefetchBoundary } from "@/lib/api/server-prefetch";
import { prefetchTelegram } from "@/lib/services/page-prefetch";

import {
  TelegramSection,
  TelegramSectionLoading,
} from "../components/telegram-section";

export const metadata: Metadata = { title: "Telegram" };

export default function TelegramSettingsPage() {
  return (
    <SectionPage
      title="Telegram"
      description="Send to Stead from your own Telegram account and get the replies there."
    >
      <Suspense fallback={<TelegramSectionLoading />}>
        <PrefetchBoundary prefetch={prefetchTelegram}>
          <TelegramSection />
        </PrefetchBoundary>
      </Suspense>
    </SectionPage>
  );
}
