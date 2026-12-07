export { CHUNKER_VERSION } from './chat/conversation-chunker';

export {
  hydrateCanonicalSearchCandidate,
  type CanonicalSearchMessage,
} from './chat/canonical-search-hydrator';

export {
  evaluateCanonicalLinePredicates,
  matchCanonicalSearchPreview,
  type CanonicalSearchPreviewPassage,
} from './chat/canonical-search-matcher';

export { buildCanonicalSearchExcerpt } from './chat/canonical-search-excerpt';
