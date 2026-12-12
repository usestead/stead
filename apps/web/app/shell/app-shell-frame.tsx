"use client";

import { useEffect, useRef, type ReactNode } from "react";

import { StatusBarFrame } from "@workspace/ui/components/status-bar";

import { AppStatusBar } from "./app-status-bar";
import "./app-shell-frame.css";

/** iOS resizes the visual viewport for the keyboard, not the layout viewport. */
function useShellViewport() {
  const frame = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const viewport = window.visualViewport;
    const element = frame.current;

    if (!viewport || !element) return;

    const touch = window.matchMedia("(any-pointer: coarse)");

    const update = () => {
      const fits = touch.matches && viewport.scale === 1;
      element.toggleAttribute("data-fit-viewport", fits);
      // Small viewport differences can be browser chrome rather than a keyboard.
      element.toggleAttribute(
        "data-soft-keyboard",
        fits && document.documentElement.clientHeight - viewport.height > 100,
      );

      if (fits) {
        element.style.setProperty(
          "--stead-viewport-top",
          `${String(viewport.offsetTop)}px`,
        );
        element.style.setProperty(
          "--stead-viewport-height",
          `${String(viewport.height)}px`,
        );
      } else {
        // Never shrink the application to a pinch-zoomed viewport.
        element.style.removeProperty("--stead-viewport-height");
        element.style.removeProperty("--stead-viewport-top");
      }
    };

    update();
    viewport.addEventListener("resize", update);
    viewport.addEventListener("scroll", update);
    touch.addEventListener("change", update);

    return () => {
      viewport.removeEventListener("resize", update);
      viewport.removeEventListener("scroll", update);
      touch.removeEventListener("change", update);
    };
  }, []);

  return frame;
}

/** The signed-in shell: the layout's sidebars and content above the
 *  window-wide status bar. Its `SidebarProvider` child must fill the rest of
 *  the height (`min-h-0 flex-1`). */
export function AppShellFrame({ children }: { children: ReactNode }) {
  const frame = useShellViewport();

  return (
    <StatusBarFrame ref={frame} data-mobile-shell>
      {children}
      <AppStatusBar />
    </StatusBarFrame>
  );
}
