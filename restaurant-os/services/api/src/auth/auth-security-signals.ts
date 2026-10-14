/** Fixed vocabulary: no account, tenant, email, address or IP label. These
 * process counters supplement the audit trail; they are not unique victims. */
export const AUTH_SECURITY_EVENTS = [
  'login_failure',
  'mfa_failure',
  'account_lockout',
  'refresh_reuse',
] as const;
export type AuthSecurityEvent = (typeof AUTH_SECURITY_EVENTS)[number];

export class AuthSecuritySignals {
  private readonly counts = new Map<AuthSecurityEvent, number>();
  record(event: AuthSecurityEvent) {
    if (!AUTH_SECURITY_EVENTS.includes(event)) return;
    this.counts.set(event, (this.counts.get(event) ?? 0) + 1);
  }
  render(): string[] {
    return [
      '# HELP restaurant_os_auth_security_events_total Authentication security events, not unique users or confirmed attacks.',
      '# TYPE restaurant_os_auth_security_events_total counter',
      ...AUTH_SECURITY_EVENTS.map(
        (event) =>
          `restaurant_os_auth_security_events_total{event="${event}"} ${this.counts.get(event) ?? 0}`,
      ),
    ];
  }
}

export const authSecuritySignals = new AuthSecuritySignals();
