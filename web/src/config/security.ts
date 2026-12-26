/**
 * Response headers for every page, as data next.config.ts serves and the tests
 * read. Imports only config/network, which imports nothing, so the Next config
 * can load this file without pulling in the app.
 */
import { CONNECT_ORIGINS } from './network';

/**
 * The Content-Security-Policy.
 *
 * Scripts are 'self' plus 'unsafe-inline': the App Router streams its payload
 * in inline <script> tags and the root layout applies the theme from one
 * before paint. A nonce would remove that allowance, at the price of
 * rendering every page per request; the pages are static, and the request
 * origins are what this policy is here to pin. Styles need 'unsafe-inline'
 * for React style attributes. `next dev` additionally evaluates code for fast
 * refresh and talks to its server over a websocket.
 *
 * The browser contacts nothing but this origin and CONNECT_ORIGINS - Soroban
 * RPC, Horizon and friendbot. The wallet is reached through window messages,
 * which no directive governs.
 */
export function contentSecurityPolicy(dev: boolean): string {
  const directives: Record<string, string[]> = {
    'default-src': ["'self'"],
    'script-src': ["'self'", "'unsafe-inline'", ...(dev ? ["'unsafe-eval'"] : [])],
    'style-src': ["'self'", "'unsafe-inline'"],
    // data: for the checkbox tick drawn in CSS, blob: for image placeholders.
    'img-src': ["'self'", 'data:', 'blob:'],
    'font-src': ["'self'"],
    'media-src': ["'self'"],
    'connect-src': ["'self'", ...CONNECT_ORIGINS, ...(dev ? ['ws:'] : [])],
    'object-src': ["'none'"],
    'base-uri': ["'self'"],
    'form-action': ["'self'"],
    'frame-ancestors': ["'none'"],
  };
  return Object.entries(directives)
    .map(([name, sources]) => `${name} ${sources.join(' ')}`)
    .join('; ');
}

export function securityHeaders(dev: boolean): { key: string; value: string }[] {
  return [
    { key: 'Content-Security-Policy', value: contentSecurityPolicy(dev) },
    // frame-ancestors covers current browsers; this covers the rest.
    { key: 'X-Frame-Options', value: 'DENY' },
    { key: 'X-Content-Type-Options', value: 'nosniff' },
    // Nothing this app links to or calls needs to know which page sent the user.
    { key: 'Referrer-Policy', value: 'no-referrer' },
    { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=(), payment=()' },
  ];
}
