---
name: verify
description: Verify a Stead change by running the real stack headless, the way an owner uses it, with test data only. Use before calling a change done, or when asked to verify, demo, reproduce, or screenshot a change.
---

# Verify a change

Unit and integration suites prove code paths; this skill proves the product.
Every change gets a **verification run**: a throwaway Playwright spec that
drives the part that changed through the real web app, API, worker, and
Machine daemon, against a throwaway Postgres and the mock model server. No
provider credentials, no screen, no personal data.

## The loop, for every change

1. **Map the diff to a surface.** `git diff --stat master...` and name the
   entry point an owner or operator would touch:

   | Changed                          | Drive it through                                                                 |
   | -------------------------------- | -------------------------------------------------------------------------------- |
   | `apps/web`, `packages/ui`        | the page in the browser (`page`)                                                 |
   | `apps/api` HTTP or WebSocket     | `page.request` against `E2E_API_URL` with `Bearer ${account.token}`, then the UI |
   | Runs, tools, prompts, compaction | a chat send whose prompt carries a mock marker (see Test data)                   |
   | `apps/machine`, `crates/`        | a chat that calls `read`, `edit`, or `bash` through the mock                     |
   | config or operator docs only     | API start with the changed config; docs-only changes need no run                 |

   Done when you can name the URL or request that reaches the changed code.

2. **Write the verification spec** at `e2e/verify/<topic>.spec.ts`
   (gitignored). It holds two kinds of test:
   - the **happy path** through the changed part, ending in an assertion on
     what the owner sees;
   - at least one **refusal**: an input that should fail (bad argument,
     another owner's id, a denied permission, a missing field), asserting the
     exact error the product shows or returns.

   Each test saves a screenshot to `test-results/verify/` or prints the
   response status and body with `console.log`. Shape:

   ```ts
   import { readyComposer } from "../support/composer";
   import { expect, test } from "../support/fixtures";

   test("happy path: a send renders the answer", async ({ page }) => {
     await page.goto("/");
     await (await readyComposer(page)).fill("Hello from verify");
     await page.getByRole("button", { name: "Send message" }).click();
     await expect(
       page.getByRole("log").getByText("Mocked answer from the e2e model server."),
     ).toBeVisible({ timeout: 20_000 });
     await page.screenshot({ path: "test-results/verify/chat.png", fullPage: true });
   });

   test.describe("refusal", () => {
     test.use({ storageState: { cookies: [], origins: [] } });

     test("a wrong password is refused", async ({ page, account }) => {
       await page.goto("/login");
       await page.getByLabel(/email/i).fill(account.email);
       await page.getByLabel("Password", { exact: true }).fill("wrong-password-1");
       await page.getByRole("button", { name: /^sign in$/i }).click();
       await expect(page.getByText("Invalid email or password")).toBeVisible();
       await page.screenshot({ path: "test-results/verify/refused.png" });
     });
   });
   ```

3. **Run it** (setup below must be done once per clone):

   ```bash
   pnpm exec playwright test e2e/verify --reporter=list
   ```

   Done when every test passes and the refusal test fails the way the change
   intends. A refusal that succeeds is a bug in the change, not the spec.

4. **Show the evidence.** Put the `list` output, the printed bodies, and the
   screenshots in front of the user (`SendUserFile` for PNGs). Report what was
   driven, what was refused, and anything that could not run here.

## Setup, once per clone

Run from the repository root, in this order.

### Toolchain

Local, with Nix: `direnv allow` (or `nix develop`); the shell provides Node
22, pnpm 12, rustup, and `CHROMIUM_EXECUTABLE_PATH`.

Cloud session (Ubuntu 24.04, root, Node 24 first on `PATH`):

```bash
export PATH="$(echo "$PATH" | tr ':' '\n' | grep -v '^/opt/node24' | paste -sd:)"
node --version   # must print v22.x
npm install -g "pnpm@$(node -p 'require("./package.json").packageManager.split("@")[1]')"
command -v rustup || curl -sSf https://sh.rustup.rs | sh -s -- -y --profile minimal --default-toolchain none
. "$HOME/.cargo/env" && rustup show active-toolchain   # installs the pinned toolchain and musl targets
export CHROMIUM_EXECUTABLE_PATH="${CHROME_PATH:-/usr/bin/google-chrome}"
export LANG=en_US.UTF-8 LC_ALL=en_US.UTF-8
```

The cloud network does not reach Playwright's browser CDN, so
`playwright install` fails there; the preinstalled Chrome is the browser.
Locally without Nix, `pnpm exec playwright install --with-deps chromium`
instead.

### Install and build

```bash
pnpm install --frozen-lockfile
pnpm exec turbo run build --filter='api^...' --concurrency=1
```

The second command builds the Machine daemon
(`apps/machine/dist/<target>/stead-machine`) and the packages the API
imports. A cold Rust build takes minutes; later runs are cached by cargo.

### Database

Playwright starts its own Postgres in Docker when `POSTGRES_URL` is unset.
Check `docker info`; in a cloud session start the daemon first with
`service docker start` (or `dockerd >/tmp/dockerd.log 2>&1 &`). With Docker
working, skip the rest of this section.

Without Docker, start a throwaway server with pgvector, provisioned and
migrated like the Docker one:

```bash
# cloud: apt-get install -y postgresql-16-pgvector && export PATH=/usr/lib/postgresql/16/bin:$PATH
.agents/skills/verify/start-postgres.sh
export POSTGRES_URL=postgres://app:app@localhost:55433/stead
```

Playwright never resets an external database, so rerun the script for a
clean one. Set `VERIFY_PG_PORT` when 55433 is taken.

## Test data

All of it comes from the harness in `e2e/support/`:

- `account`: a registered, signed-in owner per Playwright worker; its
  `token` authenticates API calls. `freshAccount` is a new owner per test;
  use it for a second owner in an isolation refusal.
- The mock model (`e2e/support/model-server.ts`) answers
  `Mocked answer from the e2e model server.` and switches behavior on prompt
  markers exported from `e2e/support/model-server-client.ts` (tool calls,
  `HOLD:<token>`, `SLOW`, `FAIL_AFTER_TOOL`, …). Read the header of
  `model-server.ts` for what each one does before writing a Run spec.
- Long histories: `seedMessages` in `e2e/web/chat/seed-messages.ts`.
- The instance config is `e2e/support/fixtures/stead.config.e2e.json`; copy
  an existing spec in `e2e/web/` that covers the same feature for its
  selectors and setup.

## Traps

- Each run boots every server and does a production `next build`, so a run
  takes minutes even for one test. Write all of a change's tests in one spec
  file and run them together.
- Ports 4300–4305 (web, API, DB-ready, model, MCP, Telegram) and 55433 (Docker
  Postgres) must be free; remap with `E2E_WEB_PORT`, `E2E_API_PORT`,
  `E2E_DB_READY_PORT`, `E2E_MODEL_PORT`, `E2E_MCP_PORT`, `E2E_TELEGRAM_PORT`, `E2E_DB_PORT`.
- An uncaught browser exception fails the test (`e2e/support/fixtures.ts`).
  A `RangeError: Incorrect locale information` means `LANG`/`LC_ALL` are not
  set.
