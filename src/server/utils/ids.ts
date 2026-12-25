import { randomBytes, randomInt } from 'node:crypto';

export function genPairToken(): string {
  // 32 bytes -> base64url ~ 43 chars
  return randomBytes(32).toString('base64url');
}

export function gen6DigitCode(): string {
  return String(randomInt(100000, 1000000));
}
