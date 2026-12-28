"use client";

import { useEffect, useRef, type ReactNode } from "react";

import { StatusBarFrame } from "@workspace/ui/components/status-bar";

import { AppStatusBar } from "./app-status-bar";
import "./app-shell-frame.css";

function fitViewport(
  element: HTMLDivElement,
  viewport: VisualViewport,
  touch: boolean,
) {
  const fits = touch && viewport.scale === 1;
  const height = fits ? viewport.height : 0;
  const top = fits ? viewport.offsetTop : 0;

  // Small viewport differences can be browser chrome rather than a keyboard.
  const keyboard = fits && document.documentElement.clientHeight - height > 100;

  element.toggleAttribute("data-fit-viewport", fits);
  element.toggleAttribute("data-soft-keyboard", keyboard);

  if (fits) {
    element.style.setProperty("--stead-viewport-top", `${String(top)}px`);
    element.style.setProperty("--stead-viewport-height", `${String(height)}px`);
  } else {
    // Never shrink the application to a pinch-zoomed viewport.
    element.style.removeProperty("--stead-viewport-height");
    element.style.removeProperty("--stead-viewport-top");
  }
}

/** iOS resizes the visual viewport for the keyboard, not the layout viewport. */
function useShellViewport() {
  const frame = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const viewport = window.visualViewport;
    const element = frame.current;

    if (!viewport || !element) return;

    const touch = window.matchMedia("(any-pointer: coarse)");

    let pending: number | undefined;

    const update = () => {
      pending = undefined;
      fitViewport(element, viewport, touch.matches);
    };

    // Keyboard animation can report both pan and resize before one paint.
    const schedule = () => {
      pending ??= requestAnimationFrame(update);
    };

    update();
    viewport.addEventListener("resize", schedule);
    viewport.addEventListener("scroll", schedule);
    touch.addEventListener("change", schedule);

    return () => {
      if (pending !== undefined) cancelAnimationFrame(pending);
      viewport.removeEventListener("resize", schedule);
      viewport.removeEventListener("scroll", schedule);
      touch.removeEventListener("change", schedule);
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
