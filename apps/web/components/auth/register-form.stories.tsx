import { useEffect, useState } from "react";

import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect, fn, userEvent, waitFor, within } from "storybook/test";
import { vi, type Mock } from "vitest";

import { useMe } from "@/lib/services/auth/queries";
import {
  jsonResponse,
  requestFromCall,
  stubFetch,
} from "@/lib/test-support/fetch-stub";
import { RegisterForm } from "./register-form";

// No hook mocking: the real register() and useMe() run against a stubbed
// globalThis.fetch. The register POST is held until a story answers it, so
// the pending state is observable; the destination's session refetch is never
// answered, so whatever user it shows came from the cache the form seeded. An
// unrouted request fails the story.
const REGISTER_ROUTE = "POST /auth/v1/register";
const ME_ROUTE = "GET /auth/v1/me";

// 25 code points, outside the breached list, with no word of the account.
const PASSWORD = "violet-quartz-harbor-2718"; // gitleaks:allow

const account = {
  id: "u1",
  name: "Leo",
  email: "leo@example.com",
  emailVerified: null,
  image: null,
};

let fetchMock: Mock<typeof fetch>;
let answerRegister: (response: Response) => void;

/** The "METHOD /path" a fetch call targets. */
function routeOf(input: RequestInfo | URL) {
  const request = input instanceof Request ? input : new Request(input);

  return `${request.method} ${new URL(request.url).pathname}`;
}

/** Every request the story sent, in order, as "METHOD /path". */
function sentRoutes() {
  return fetchMock.mock.calls.map(([input]) => routeOf(input));
}

// The form navigates through the router. nextjs-vite calls the story's
// `nextjs.router.push` parameter, so this spy both records the destination and
// opens it in place of the form, the way the App Router would.
let navigate: ((href: string) => void) | undefined;

const routerPush = fn((href: string) => navigate?.(href)).mockName(
  "router.push",
);

/** Stands in for the page the form navigates to: it reads the session the
 *  way the app shell does, through the real useMe(). */
function Destination({ href }: { href: string }) {
  const { data: user } = useMe();

  return (
    <div>
      <p>Opened {href}</p>
      <p>{user ? `Signed in as ${user.name}` : "Loading session"}</p>
    </div>
  );
}

/** The register page until the form navigates, then the destination. */
function RegisterThenDestination() {
  const [href, setHref] = useState<string>();
  useEffect(() => {
    navigate = setHref;

    return () => {
      navigate = undefined;
    };
  }, []);

  return href === undefined ? <RegisterForm /> : <Destination href={href} />;
}

const meta = {
  component: RegisterForm,
  tags: ["autodocs"],
  parameters: { nextjs: { router: { push: routerPush } } },
  beforeEach: () => {
    routerPush.mockClear();
    fetchMock = stubFetch();
    fetchMock.mockImplementation((input) => {
      const key = routeOf(input);

      if (key === REGISTER_ROUTE) {
        return new Promise<Response>((resolve) => {
          answerRegister = resolve;
        });
      }

      if (key === ME_ROUTE) return new Promise<Response>(() => {});
      throw new Error(`unrouted fetch in story: ${key}`);
    });

    return () => {
      vi.unstubAllGlobals();
    };
  },
  render: () => <RegisterThenDestination />,
} satisfies Meta<typeof RegisterForm>;

export default meta;

type Story = StoryObj<typeof meta>;

/** Fills the form with `password`, confirming `confirmPassword`, and presses
 *  Create account. */
async function createAccount(
  canvasElement: HTMLElement,
  confirmPassword: string,
  password = PASSWORD,
) {
  const canvas = within(canvasElement);
  await userEvent.type(canvas.getByLabelText("Name"), "Leo");
  await userEvent.type(canvas.getByLabelText("Email"), "leo@example.com");
  await userEvent.type(canvas.getByLabelText("Password"), password);
  await userEvent.type(
    canvas.getByLabelText("Confirm password"),
    confirmPassword,
  );
  await userEvent.click(canvas.getByRole("button", { name: "Create account" }));
}

/**
 * Creating an account sends the name, email and password (never the
 * confirmation), shows Creating account... until the server answers, then
 * opens the home page already signed in as the new user, before the home
 * page's own session request comes back.
 *
 * @summary create account: pending, then home as the new user
 */
export const CreateAccount: Story = {
  tags: ["ai-generated"],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await createAccount(canvasElement, PASSWORD);

    await waitFor(() => expect(sentRoutes()).toEqual([REGISTER_ROUTE]));
    await expect(
      canvas.getByRole("button", { name: "Creating account..." }),
    ).toBeDisabled();
    await expect(requestFromCall(fetchMock).clone().json()).resolves.toEqual({
      name: "Leo",
      email: "leo@example.com",
      password: PASSWORD,
    });

    answerRegister(jsonResponse({ user: account }));

    await expect(await canvas.findByText("Opened /")).toBeVisible();
    await expect(canvas.getByText("Signed in as Leo")).toBeVisible();
    await expect(routerPush).toHaveBeenCalledTimes(1);
    await waitFor(() =>
      expect(sentRoutes()).toEqual([REGISTER_ROUTE, ME_ROUTE]),
    );
  },
};

/**
 * A confirmation that differs from the password is flagged on the form, and
 * nothing is sent.
 *
 * @summary passwords don't match: flagged, nothing sent
 */
export const PasswordMismatch: Story = {
  tags: ["ai-generated"],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await createAccount(canvasElement, "different");

    await expect(
      await canvas.findByText("Passwords don't match"),
    ).toBeVisible();
    await expect(fetchMock).not.toHaveBeenCalled();
    await expect(routerPush).not.toHaveBeenCalled();
  },
};

/**
 * A failed request keeps the user on the form with "Registration failed" and
 * Create account enabled again.
 *
 * @summary create account fails: error, no navigation
 */
export const RegistrationFailed: Story = {
  tags: ["ai-generated"],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await createAccount(canvasElement, PASSWORD);
    await waitFor(() => expect(sentRoutes()).toEqual([REGISTER_ROUTE]));
    answerRegister(jsonResponse({ message: "boom" }, 500));

    await expect(await canvas.findByRole("alert")).toHaveTextContent(
      "Registration failed",
    );
    await expect(
      canvas.getByRole("button", { name: "Create account" }),
    ).toBeEnabled();
    await expect(routerPush).not.toHaveBeenCalled();
    await expect(sentRoutes()).toEqual([REGISTER_ROUTE]);
  },
};

/**
 * A password under 15 characters is flagged at the password field, with the
 * count still missing shown while typing, and nothing is sent.
 *
 * @summary short password: counted while typing, flagged on submit
 */
export const ShortPassword: Story = {
  tags: ["ai-generated"],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await createAccount(canvasElement, "tenletters", "tenletters");

    await expect(
      await canvas.findByText("Use at least 15 characters."),
    ).toBeVisible();
    await expect(canvas.getByText("Needs 5 more characters.")).toBeVisible();
    await expect(canvas.getByLabelText("Password")).toBeInvalid();
    await expect(fetchMock).not.toHaveBeenCalled();
  },
};

/**
 * The API rejects a password the page rated strong: its sentence appears at
 * the password field, not as a form-level failure, and the owner stays on
 * the form.
 *
 * @summary breached password rejected by the API: shown at the field
 */
export const BreachedPasswordRejected: Story = {
  tags: ["ai-generated"],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await createAccount(canvasElement, PASSWORD);
    await waitFor(() => expect(sentRoutes()).toEqual([REGISTER_ROUTE]));
    answerRegister(
      jsonResponse(
        {
          statusCode: 400,
          message:
            "This password is common or appears in known data breaches. Choose another.",
          code: "password_breached",
        },
        400,
      ),
    );

    await expect(
      await canvas.findByText(
        "This password is common or appears in known data breaches. Choose another.",
      ),
    ).toBeVisible();
    await expect(canvas.getByLabelText("Password")).toBeInvalid();
    await expect(canvas.queryByText("Registration failed")).toBeNull();
    await expect(routerPush).not.toHaveBeenCalled();

    // The refusal belongs to the submitted text: an edit ends it.
    await userEvent.type(canvas.getByLabelText("Password"), "x");
    await expect(canvas.getByLabelText("Password")).toBeValid();
    await expect(
      canvas.queryByText(/common or appears in known data breaches/),
    ).toBeNull();
  },
};
