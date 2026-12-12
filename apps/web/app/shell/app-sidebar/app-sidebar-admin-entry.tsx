"use client";

import {
  SidebarGroup,
  SidebarGroupContent,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
} from "@workspace/ui/components/sidebar";
import { ShieldIcon } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";

import { useMe } from "@/lib/services/auth/queries";

export function CurrentUserAdministrationEntry() {
  const me = useMe();

  return (
    <AppSidebarAdminEntry
      allowed={me.isSuccess && me.data.canAccessAdministration === true}
    />
  );
}

const ADMIN_HREF = "/admin/organizations";

/** Separate from the main nav and account menu. Pinned above the footer on
 * desktop, and part of the scrollable phone drawer. */
export function AppSidebarAdminEntry({ allowed }: { allowed: boolean }) {
  const pathname = usePathname();
  const isActive = pathname.startsWith("/admin");

  if (!allowed) return null;

  return (
    <SidebarGroup>
      <SidebarGroupContent>
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton
              render={<Link href={ADMIN_HREF} prefetch={false} />}
              isActive={isActive}
              tooltip="Administration"
            >
              <ShieldIcon />
              <span>Administration</span>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarGroupContent>
    </SidebarGroup>
  );
}
