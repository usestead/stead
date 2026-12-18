export const CLIENT_DOCUMENT_PATH = '/oauth/mcp/client.json';
export const CALLBACK_PATH = '/oauth/mcp/callback';

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

/** The web origin is a bare origin: `getAllowedWebOrigins` refuses a path. */
export function clientDocumentUrl(webOrigin: string): string {
  return `${webOrigin}${CLIENT_DOCUMENT_PATH}`;
}

export function redirectUriFor(webOrigin: string): string {
  return `${webOrigin}${CALLBACK_PATH}`;
}

/** `https`, or `http` on a loopback host only. */
export function isUsableRedirectOrigin(webOrigin: string): boolean {
  const url = URL.parse(webOrigin);

  if (url === null) return false;

  return (
    url.protocol === 'https:' ||
    (url.protocol === 'http:' && LOOPBACK_HOSTS.has(url.hostname))
  );
}

/**
 * The one static client metadata document of the installation. It holds no
 * secret and no owner data, and it follows the first `WEB_ORIGIN` entry,
 * never a request header.
 */
export function buildClientDocument(webOrigin: string) {
  return {
    client_id: clientDocumentUrl(webOrigin),
    client_name: 'Stead',
    redirect_uris: [redirectUriFor(webOrigin)],
    grant_types: ['authorization_code', 'refresh_token'],
    response_types: ['code'],
    token_endpoint_auth_method: 'none' as const,
    application_type: 'web' as const,
  };
}
