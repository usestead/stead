// @vitest-environment jsdom

import { act, cleanup, render } from "@testing-library/react";
import Cookies from "js-cookie";
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";

import { TIME_ZONE_COOKIE } from "./local-hour";
import {
  TimeZoneProvider,
  useServerRenderedAt,
  useTimeZone,
} from "./time-zone";

const BROWSER_ZONE = Intl.DateTimeFormat().resolvedOptions().timeZone;

function Probe() {
  return <i>{useTimeZone()}</i>;
}

describe("TimeZoneProvider", () => {
  afterEach(() => {
    cleanup();
    Cookies.remove(TIME_ZONE_COOKIE, { path: "/" });
  });

  it("renders the seeded zone on the server", () => {
    expect(
      renderToString(
        <TimeZoneProvider seeded="Asia/Tokyo" now={0}>
          <Probe />
        </TimeZoneProvider>,
      ),
    ).toBe("<i>Asia/Tokyo</i>");
  });

  it("reads the browser's zone on a client render", () => {
    const { container } = render(
      <TimeZoneProvider seeded="Asia/Tokyo" now={0}>
        <Probe />
      </TimeZoneProvider>,
    );

    expect(container.textContent).toBe(BROWSER_ZONE);
  });

  it("stores the browser's zone for the next server render", () => {
    expect(Cookies.get(TIME_ZONE_COOKIE)).toBeUndefined();

    act(() => {
      render(
        <TimeZoneProvider seeded="UTC" now={0}>
          <Probe />
        </TimeZoneProvider>,
      );
    });

    expect(Cookies.get(TIME_ZONE_COOKIE)).toBe(BROWSER_ZONE);
  });

  it("gives the server's render time while hydrating, and nothing after", () => {
    const at = Date.UTC(2026, 11, 31, 23, 59);

    function Probe() {
      return <i>{useServerRenderedAt()?.toISOString() ?? "none"}</i>;
    }

    const page = (
      <TimeZoneProvider seeded="UTC" now={at}>
        <Probe />
      </TimeZoneProvider>
    );

    expect(renderToString(page)).toBe("<i>2026-12-31T23:59:00.000Z</i>");
    expect(render(page).container.textContent).toBe("none");
  });
});
