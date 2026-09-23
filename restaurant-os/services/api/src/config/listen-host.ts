import { isIP } from 'node:net';

/** Keep Railway's public bind by default; isolated process proofs use loopback. */
export function resolveListenHost(value: string | undefined): string {
  if (value === undefined) return '0.0.0.0';
  if (isIP(value) === 0) {
    throw new Error('LISTEN_HOST must be an IPv4 or IPv6 address');
  }
  return value;
}
