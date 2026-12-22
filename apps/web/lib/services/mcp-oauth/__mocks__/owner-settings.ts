import { fn } from "storybook/test";

import type { OwnerMcpSettings } from "../owner-settings";

// Storybook manual mock for the "MCP servers" settings (registered globally
// via `sb.mock` in .storybook/preview.tsx). Stable spies let the stories
// assert what each action sends; no request leaves.

export const refetchOwnerMcpSettings = fn().mockName("refetchOwnerMcpSettings");

export const saveMutate = fn().mockName("saveMutate");

export const removeMutate = fn().mockName("removeMutate");

export const connectRowMutate = fn().mockName("connectRowMutate");

export const useOwnerMcpSettings = fn(
  () =>
    ({
      data: undefined,
      isPending: true,
      isError: false,
      refetch: refetchOwnerMcpSettings,
    }) satisfies {
      data: OwnerMcpSettings | undefined;
      isPending: boolean;
      isError: boolean;
      refetch: typeof refetchOwnerMcpSettings;
    },
).mockName("useOwnerMcpSettings");

export const useSaveOwnerMcpServer = fn(() => ({
  mutate: saveMutate,
  isPending: false,
  error: null,
})).mockName("useSaveOwnerMcpServer");

export const useRemoveOwnerMcpRow = fn(() => ({
  mutate: removeMutate,
  isPending: false,
})).mockName("useRemoveOwnerMcpRow");

export const useConnectOwnerMcpRow = fn(() => ({
  mutate: connectRowMutate,
  isPending: false,
})).mockName("useConnectOwnerMcpRow");

export const saveProblem = fn(
  () => "You already have a server with this name.",
).mockName("saveProblem");
