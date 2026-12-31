import { toHistoryParts } from './history-part-label';
import { withoutProviderMetadata } from '../provider-metadata-egress';
import { withoutRetainedMedia } from '../retained-media-egress';

/**
 * A message's stored parts as the owner history returns them. Retained bytes
 * (retain-read-media D4) and the opaque provider metadata (design A7) stay on
 * the server: replay reads the stored row, never this. A large tool body and
 * context text have their own reads.
 */
export function toOwnerHistoryParts(parts: Array<unknown>): Array<unknown> {
  return toHistoryParts(withoutProviderMetadata(withoutRetainedMedia(parts)));
}
