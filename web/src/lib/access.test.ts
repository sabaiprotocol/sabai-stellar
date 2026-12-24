import { describe, expect, it } from 'vitest';
import { DEPLOYMENT } from '@/config/deployment';
import { hasConsoleAccess } from './access';

describe('hasConsoleAccess', () => {
  it('opens for the operator and the admin account only', () => {
    expect(hasConsoleAccess(DEPLOYMENT.accounts.operator)).toBe(true);
    expect(hasConsoleAccess(DEPLOYMENT.accounts.admin)).toBe(true);
    expect(hasConsoleAccess(DEPLOYMENT.accounts.treasury)).toBe(false);
    expect(hasConsoleAccess(null)).toBe(false);
  });
});
