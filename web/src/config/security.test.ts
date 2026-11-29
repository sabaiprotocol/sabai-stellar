import { describe, expect, it } from 'vitest';
import { FRIENDBOT_URL, HORIZON_URL, RPC_URL } from './network';
import { contentSecurityPolicy, securityHeaders } from './security';

/** The policy as { directive: sources }. */
function parse(policy: string): Record<string, string[]> {
  return Object.fromEntries(
    policy.split(';').map((d) => {
      const [name = '', ...sources] = d.trim().split(/\s+/);
      return [name, sources];
    }),
  );
}

describe('content security policy', () => {
  const prod = parse(contentSecurityPolicy(false));

  it('lets the browser reach exactly this origin, RPC, Horizon and friendbot', () => {
    expect(prod['connect-src']).toEqual([
      "'self'",
      new URL(RPC_URL).origin,
      new URL(HORIZON_URL).origin,
      new URL(FRIENDBOT_URL).origin,
    ]);
  });

  it('cannot be framed and loads no plugins', () => {
    expect(prod['frame-ancestors']).toEqual(["'none'"]);
    expect(prod['object-src']).toEqual(["'none'"]);
  });

  it('allows eval and the dev websocket only under next dev', () => {
    expect(prod['script-src']).not.toContain("'unsafe-eval'");
    expect(prod['connect-src']).not.toContain('ws:');
    const dev = parse(contentSecurityPolicy(true));
    expect(dev['script-src']).toContain("'unsafe-eval'");
    expect(dev['connect-src']).toContain('ws:');
  });

  it('names no host in script-src, and loads fonts and media from this origin only', () => {
    expect(prod['default-src']).toEqual(["'self'"]);
    expect(prod['font-src']).toEqual(["'self'"]);
    expect(prod['media-src']).toEqual(["'self'"]);
    expect(prod['script-src']?.filter((s) => !s.startsWith("'"))).toEqual([]);
  });
});

describe('security headers', () => {
  it('sends the policy with nosniff, a referrer policy and a frame refusal', () => {
    const headers = Object.fromEntries(securityHeaders(false).map((h) => [h.key, h.value]));
    expect(headers['Content-Security-Policy']).toBe(contentSecurityPolicy(false));
    expect(headers['X-Content-Type-Options']).toBe('nosniff');
    expect(headers['Referrer-Policy']).toBe('no-referrer');
    expect(headers['X-Frame-Options']).toBe('DENY');
  });
});
