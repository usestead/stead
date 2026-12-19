import type { McpClientRegistration } from './storage/mcp-client-registrations';

export {
  McpClientRegistrations,
  McpRegistrationBusyError,
  type McpClientRegistration,
} from './storage/mcp-client-registrations';

export type TokenEndpointAuthMethod =
  McpClientRegistration['tokenEndpointAuthMethod'];
