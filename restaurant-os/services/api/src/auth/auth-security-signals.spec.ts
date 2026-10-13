import {
  AUTH_SECURITY_EVENTS,
  AuthSecuritySignals,
  type AuthSecurityEvent,
} from './auth-security-signals';

describe('authentication security signals', () => {
  it('publishes only the bounded vocabulary, including initial zeroes', () => {
    const signals = new AuthSecuritySignals();
    signals.record('mfa_failure');
    signals.record('mfa_failure');
    signals.record('account_lockout');
    signals.record('someone@example.test' as AuthSecurityEvent);
    const output = signals.render().join('\n');
    expect(output).toContain('{event="mfa_failure"} 2');
    expect(output).toContain('{event="account_lockout"} 1');
    expect(output).toContain('{event="refresh_reuse"} 0');
    expect(output).not.toContain('someone');
    expect(
      signals.render().filter((line) => !line.startsWith('#')),
    ).toHaveLength(AUTH_SECURITY_EVENTS.length);
  });
});
