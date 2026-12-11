// @vitest-environment jsdom

import { act, cleanup, render } from "@testing-library/react";
import Cookies from "js-cookie";
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";

import { TIME_ZONE_COOKIE } from "./local-hour";
import { TimeZoneProvider, useTimeZone } from "./time-zone";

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
        <TimeZoneProvider seeded="Asia/Tokyo">
          <Probe />
        </TimeZoneProvider>,
      ),
    ).toBe("<i>Asia/Tokyo</i>");
  });

  it("reads the browser's zone on a client render", () => {
    const { container } = render(
      <TimeZoneProvider seeded="Asia/Tokyo">
        <Probe />
      </TimeZoneProvider>,
    );

    expect(container.textContent).toBe(BROWSER_ZONE);
  });

  it("stores the browser's zone for the next server render", () => {
    expect(Cookies.get(TIME_ZONE_COOKIE)).toBeUndefined();

    act(() => {
      render(
        <TimeZoneProvider seeded="UTC">
          <Probe />
        </TimeZoneProvider>,
      );
    });

    expect(Cookies.get(TIME_ZONE_COOKIE)).toBe(BROWSER_ZONE);
  });
});
