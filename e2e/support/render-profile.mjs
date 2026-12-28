// Bundle outside the workspace. Playwright installs this before React loads.
import { instrument } from "react-scan/lite";
import {
  getDisplayName,
  instrument as hook,
  traverseRenderedFibers,
} from "bippy";

let start = performance.now();
const counts = new Map();

function count(key, amount = 1) {
  counts.set(key, (counts.get(key) ?? 0) + amount);
}

window.takeProfile = () => {
  const sample = Object.fromEntries(counts);
  counts.clear();
  start = performance.now();

  return sample;
};

instrument({
  includeFiberTree: false,
  onEvent(event) {
    if (event.kind === "commit") count("commits");
  },
});

// Lite does not emit individual render events on every React version.
hook({
  onCommitFiberRoot(_renderer, root) {
    traverseRenderedFibers(root, (fiber, phase) => {
      const name = getDisplayName(fiber.type);

      if (
        phase !== "unmount" &&
        /Chat|Composer|Sidebar|Dialog|Mcp|Shell|Markdown/.test(name)
      ) {
        count(name);
      }
    });
  },
});

for (const type of ["long-animation-frame", "longtask", "event"]) {
  new PerformanceObserver((list) => {
    for (const entry of list.getEntries()) {
      if (entry.startTime < start) continue;

      count(type);
      const key = `${type}.maxMs`;
      counts.set(key, Math.max(counts.get(key) ?? 0, entry.duration));

      if (type === "longtask") count("blockingMs", entry.duration - 50);

      for (const script of entry.scripts ?? []) {
        count("forcedLayoutMs", script.forcedStyleAndLayoutDuration);
      }
    }
  }).observe({ type, durationThreshold: 16 });
}
