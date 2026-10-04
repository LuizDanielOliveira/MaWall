import test from 'node:test';
import assert from 'node:assert/strict';
import { SERVICES, PROJECT, ENVIRONMENT, API, MENU, CUSTOM_MENU, EXPECTED_HEAD, assertReadonlyCommand, projectVariables, projectStatus, projectDesign, projectFleet, urlShape, originsShape, manifestProjection, flag } from './read-release-round3.mjs';

test('only exact read-only CLI commands for seven production services are admitted', () => {
  assert.doesNotThrow(() => assertReadonlyCommand(['status', '--json']));
  for (const s of SERVICES) assert.doesNotThrow(() => assertReadonlyCommand(['variable', 'list', '-p', PROJECT, '-e', 'production', '-s', s.name, '--json']));
  for (const args of [['up'], ['deploy'], ['variable', 'set', 'PUBLIC_CUSTOMER_LOGIN=true'], ['status', '--json', '--shell'], ['variable', 'list', '-p', PROJECT, '-e', 'homologacao', '-s', 'intelligent-charm', '--json'], ['variable', 'list', '-p', PROJECT, '-e', 'production', '-s', 'Postgres', '--json']]) assert.throws(() => assertReadonlyCommand(args), /READ_ONLY_COMMAND_REQUIRED/);
});

test('secret values, raw references, arbitrary configuration and metric tokens are excluded', () => {
  const forbidden = ['SUPER_SECRET_VALUE', 'SEALED_CUSTOMER_REFERENCE', 'PRIVATE_METRICS_TOKEN', 'secret-path', 'secret-user', 'secret-pass'];
  const values = {
    PUBLIC_CUSTOMER_LOGIN: 'true', CUSTOMER_OTP_CHANNEL: 'sms', CUSTOMER_SAVED_CARDS_ENABLED: 'false',
    PUBLIC_STORE_TOKEN_SECRET: '11'.repeat(32), SECRETS_MASTER_KEY: '22'.repeat(32),
    PUBLIC_CHECKOUT_CAPTCHA_PROVIDER: 'turnstile', PUBLIC_CHECKOUT_CAPTCHA_SECRET: forbidden[0],
    MESSAGING_PROVIDER_SECRET_REF: forbidden[1], METRICS_TOKEN: forbidden[2],
    DATABASE_URL: 'postgresql://PRIVATE',
    STOREFRONT_API_URL: 'https://secret-user:secret-pass@example.test/secret-path',
    PUBLIC_STORE_ORIGIN: 'https://secret-user:secret-pass@example.test/secret-path',
    CUSTOMER_ACCOUNT_PUBLIC_ORIGIN: 'https://secret-user:secret-pass@example.test/secret-path',
    APP_SCHEMA_MIGRATION_HEAD: EXPECTED_HEAD,
  };
  const result = projectVariables(values, 'menu');
  const serialized = JSON.stringify(result);
  for (const value of forbidden) assert.equal(serialized.includes(value), false);
  assert.equal(serialized.includes(values.PUBLIC_STORE_TOKEN_SECRET), false);
  assert.equal(serialized.includes(values.SECRETS_MASTER_KEY), false);
  assert.equal(result.flags.PUBLIC_CUSTOMER_LOGIN, true);
  assert.equal(result.flags.CUSTOMER_SAVED_CARDS_ENABLED, false);
  assert.equal(result.captcha.secretPresent, true);
  assert.equal(result.otp.smsEnabledByConfiguredLoginAndChannel, true);
  assert.equal(result.keyring.tokenAndMasterDistinct, true);
  assert.equal(result.configuredBuildIdentity.schemaHeadMatchesRound3, true);
  assert.equal(result.storefrontUpstream.credentialsAbsent, false);
});

test('URL projection classifies expected origins and rejects credentials/query without disclosure', () => {
  assert.deepEqual(urlShape(API), { present: true, parsed: true, https: true, credentialsAbsent: true, queryAbsent: true, fragmentAbsent: true, originClass: 'EXPECTED_API', pathClass: 'API' });
  assert.equal(urlShape('https://user:private@other.test/api?secret=x#opaque').credentialsAbsent, false);
  assert.equal(urlShape('https://user:private@other.test/api?secret=x#opaque').queryAbsent, false);
  assert.equal(JSON.stringify(urlShape('invalid secret text')).includes('secret'), false);
  assert.equal(originsShape(`${MENU},${CUSTOM_MENU}`).allValidHttpsOrigins, true);
  assert.equal(originsShape(`${MENU},${CUSTOM_MENU}`).containsCustomMenu, true);
  assert.equal(originsShape('http://other.test').allValidHttpsOrigins, false);
});

test('status projects only seven production services and never deployment metadata payload', () => {
  const deploy = { id: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', status: 'SUCCESS', createdAt: '2026-10-01T00:00:00Z', meta: { commitHash: 'a'.repeat(40), commitMessage: 'CONFIDENTIAL', privateRegistryCredentials: 'SECRET', configFile: '/restaurant-os/deploy/railway/api/railway.json', rootDirectory: '/restaurant-os' } };
  const status = { id: PROJECT, environments: { edges: [{ node: { id: ENVIRONMENT, serviceInstances: { edges: [{ node: { serviceId: SERVICES[0].id, latestDeployment: deploy, activeDeployments: [deploy] } }, { node: { serviceId: 'Postgres', secretUrl: 'PRIVATE' } }] } } }] } };
  const result = projectStatus(status);
  assert.equal(result.services.length, 7);
  assert.equal(result.services[0].latest.sha, 'a'.repeat(40));
  assert.equal(result.services[0].latest.usesExpectedConfig, true);
  for (const text of ['CONFIDENTIAL', 'SECRET', 'PRIVATE', 'Postgres']) assert.equal(JSON.stringify(result).includes(text), false);
});

test('public Design projection excludes customer/store/menu data and publishes key presence only', () => {
  const result = projectDesign({ name: 'PrivateBusiness', address: 'PrivateStreet', phone: 'PrivatePhone', tenantRef: 'PrivateTenant', menu: [{ name: 'PrivateDish' }], capabilities: { customerLogin: true }, variants: { checkout: 'STEPS' }, onlinePayment: { card: { mode: 'enabled', provider: 'mercadopago', publicKey: 'PrivatePublicKey', environment: 'production' } }, captcha: { provider: 'turnstile', siteKey: 'PrivateCaptchaKey' }, loyalty: { personalInformation: 'PRIVATE' } });
  for (const key of ['PrivateBusiness', 'PrivateStreet', 'PrivatePhone', 'PrivateTenant', 'PrivateDish', 'PrivatePublicKey', 'PrivateCaptchaKey', 'PRIVATE']) assert.equal(JSON.stringify(result).includes(key), false);
  assert.equal(result.card.publicKeyPresent, true);
  assert.equal(result.card.environment, 'production');
  assert.equal(result.capabilities.customerLogin, true);
});

test('absent and invalid flags are distinct from explicit disabled flags', () => {
  assert.equal(flag(undefined), null); assert.equal(flag('false'), false); assert.equal(flag('true'), true); assert.equal(flag('SECRET'), 'INVALID');
});

test('deployment strict-schema contracts are projected, command text never emitted', () => {
  const result = manifestProjection({ build: { builder: 'RAILPACK', watchPatterns: ['/restaurant-os/deploy/railway/RELEASE_TRIGGER.md'] }, deploy: { preDeployCommand: ['PRIVATE db:migrate:deploy db:preflight:onda3:strict'], startCommand: 'PRIVATE db:preflight:onda3:strict', healthcheckPath: '/api/health/ready' } }, 'api');
  assert.equal(result.preDeployRunsPrismaMigrate, true);
  assert.equal(result.startStrictOnda3, true);
  assert.equal(result.healthcheckMatchesRole, true);
  assert.equal(JSON.stringify(result).includes('PRIVATE'), false);
});

test('all five backend components are covered without process identifiers', () => {
  const result = projectFleet({ ok: true, registryConfigured: true, members: ['api', 'worker-critical', 'worker-outbound', 'worker-analytics', 'kafka-consumer'].map((component) => ({ component, instance: 'PRIVATE_INSTANCE', commit: 'b'.repeat(40), migrationHead: EXPECTED_HEAD })) });
  assert.equal(result.members.length, 5);
  assert.equal(JSON.stringify(result).includes('PRIVATE_INSTANCE'), false);
  assert.deepEqual(result.members.map((m) => m.role), ['api', 'critical', 'outbound', 'analytics', 'kafka-consumer']);
});

test('an absent global wallet flag fails closed and a web healthcheck uses its static /healthz', () => {
  assert.equal(projectVariables({}, 'api').walletEffectiveGlobal, false);
  assert.equal(projectVariables({ CUSTOMER_SAVED_CARDS_ENABLED: 'true' }, 'api').walletEffectiveGlobal, true);
  assert.equal(manifestProjection({ deploy: { healthcheckPath: '/healthz' } }, 'web').healthcheckMatchesRole, true);
});
