import { generate, generateSecret, verify } from 'otplib';
import { generateTOTP } from '@otplib/uri';

const epoch = 1_800_000_000;
const secret = generateSecret();
const token = await generate({ strategy: 'totp', secret, epoch });
const accepted = await verify({
  strategy: 'totp',
  secret,
  token,
  epoch,
  epochTolerance: 0,
});

if (!accepted.valid) {
  throw new Error('The generated TOTP was not accepted by the runtime');
}

const replay = await verify({
  strategy: 'totp',
  secret,
  token,
  epoch,
  epochTolerance: 0,
  afterTimeStep: accepted.timeStep,
});
if (replay.valid) {
  throw new Error('TOTP replay protection did not reject a consumed timestep');
}

const uri = generateTOTP({
  issuer: 'MaWall Runtime Check',
  label: 'runtime-check@example.invalid',
  secret,
});
if (!uri.startsWith('otpauth://totp/')) {
  throw new Error('The TOTP provisioning URI is invalid');
}

console.log('MFA runtime check passed: generate, verify, replay and URI');
