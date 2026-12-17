// The resolve, judge, and pin steps of the web transport, for another module's
// own fetch (the MCP OAuth fetch). The web read path does not import this file.
export {
  admittedAddressesFor,
  pinnedLookup,
  resolveRequestAddresses,
} from './transport/connection';

export { canonicalAddress } from './transport/address';

export type { ResolveHost, ResolvedAddress } from './transport/http-client';
