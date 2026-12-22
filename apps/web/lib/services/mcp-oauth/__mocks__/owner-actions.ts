import { fn } from "storybook/test";

// Storybook manual mock for the login-card actions (registered globally via
// `sb.mock` in .storybook/preview.tsx). Stable spies let the card stories
// assert what Connect and Confirm send.

export const connectMutate = fn().mockName("connectMutate");

export const confirmMutate = fn().mockName("confirmMutate");

export const openLogin = fn().mockName("openLogin");

export const useConnectMcpServer = fn(() => ({
  mutate: connectMutate,
  isPending: false,
})).mockName("useConnectMcpServer");

export const useConfirmMcpBinding = fn(() => ({
  mutate: confirmMutate,
  isPending: false,
  isSuccess: false,
})).mockName("useConfirmMcpBinding");
