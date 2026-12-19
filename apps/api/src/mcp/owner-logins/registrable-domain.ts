import { getDomain } from 'tldts';

/**
 * The registrable domain of a host by the Public Suffix List, private section
 * included, so `a.github.io` and `b.github.io` are two domains. An IP literal,
 * or a host with no registrable domain, is its own.
 */
function registrableDomain(host: string): string {
  return getDomain(host, { allowPrivateDomains: true }) ?? host;
}

/**
 * The warning that Connect shows before the authorization URL when the issuer
 * has another registrable domain than the resource (design D12).
 */
export function registrableDomainWarning(
  resourceHost: string,
  issuerHost: string,
): string | undefined {
  return registrableDomain(resourceHost) === registrableDomain(issuerHost)
    ? undefined
    : `Login is handled by ${issuerHost}, not ${resourceHost}`;
}
