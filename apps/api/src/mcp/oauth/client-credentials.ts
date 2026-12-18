import type { McpClientRegistrations } from '../../credential-store/mcp-client-registrations';
import type { SteadConfig } from '../../instance-config/stead-config';
import type { RevocationClient } from './revocation';

/**
 * The client credentials of one recorded client id: the configured client of
 * the issuer when it names that id, else the stored registration when it
 * does. A grant keeps the client that issued it, so a replaced client's
 * secret may be gone, and the result then carries none.
 */
export async function clientCredentialsOf(
  registrations: Pick<McpClientRegistrations, 'find'>,
  clients: SteadConfig['mcpOAuth']['clients'],
  grant: { readonly issuer: string; readonly clientId: string },
  method: RevocationClient['tokenEndpointAuthMethod'],
): Promise<RevocationClient> {
  // Issuers compare exactly, as the grant and registration keys do.
  const configured = clients.find(
    (client) =>
      client.issuer === grant.issuer && client.clientId === grant.clientId,
  );

  const secret =
    configured?.clientSecret ??
    (await registrations
      .find(grant.issuer)
      .then((registration) =>
        registration?.clientId === grant.clientId
          ? registration.clientSecret
          : undefined,
      ));

  return {
    clientId: grant.clientId,
    tokenEndpointAuthMethod: method,
    ...(secret !== undefined && { clientSecret: secret }),
  };
}
