// What an adapter implementation needs from the web module: the contract's
// helpers and types. Separate from `web-adapters.ts` so that loading the
// configuration, which reads that file, does not load the rendering code.
export {
  isFatalAdapterFailure,
  MAX_ADAPTER_DOCUMENT_BYTES,
  omissionNote,
  parseJsonBody,
  primaryFailure,
} from './adapters/contract';

export type {
  WebAdapter,
  WebAdapterIo,
  WebAdapterOutcome,
  WebFetchFailure,
  WebRequestInit,
  WebResponse,
} from './web-adapters';
