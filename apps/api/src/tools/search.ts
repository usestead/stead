export {
  executeGrep,
  grepInputSchema,
  type GrepArguments,
} from './search/core/grep-runner';

export { executeSearch } from './search/core/grep-search-runner';

export { pageFixedReserve } from './search/core/grep-page';

export { evaluateGrepPermission } from './search/core/grep-admission';

export { refuseUnsearchableGrepScopes } from './search/core/grep-scopes';

export {
  SEARCH_ADAPTER_POINT,
  type SearchAdapter,
  type SearchAdapterCall,
  type SearchAdapterMode,
} from './search/core/search-adapter';

export {
  type SearchAdapterCall,
  type SearchProducerResult,
} from './search/core/search-adapter';

export { WALKED_SEARCH_ADAPTERS } from './search/core/grep-scopes';

export {
  buildScope,
  hasGlobOperator,
  splitScopePath,
  type ScopeOutcome,
} from './search/core/grep-scope-shape';

export { projectAuthorityScope } from './search/core/grep-scope-projection';

export {
  GrepScopeFailure,
  invalidPathResult,
  isGrepToolError,
  notFoundResult,
  selectorColonResult,
  unsupportedGlobResult,
  type GrepToolError,
} from './search/core/grep-results';

export type { GrepReadAdmission } from './search/core/grep-read-admission';

export { resolveParsedMachineScope } from './search/core/grep-machine-resolve';

export type { MachineGrepScope } from './search/core/grep-machine';

export {
  formatMachineLocator,
  MACHINE_LOCATOR_IDENTITY,
  parseMachineLocator,
} from '../locators/machine-locator';

export {
  type GrepEntry,
  type GrepWalkPort,
} from '@workspace/native-file-tools';

export { joinedPath, type ScopeProbe } from './search/core/grep-ports';
