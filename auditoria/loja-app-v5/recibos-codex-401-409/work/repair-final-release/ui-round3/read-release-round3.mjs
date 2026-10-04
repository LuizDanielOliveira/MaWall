import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';

export const REPO = 'C:/Users/Luiz/Documents/GitHub/MaWall/restaurant-os';
export const CLI = 'C:/Users/Luiz/AppData/Roaming/npm/node_modules/@railway/cli/bin/railway.exe';
export const PROJECT = 'e479532f-934b-48c4-a03b-e4fb52b685e2';
export const ENVIRONMENT = '462e1f50-6a07-4673-8e63-d3251d91eb78';
export const API = 'https://intelligent-charm-production-277c.up.railway.app/api';
export const MENU = 'https://storefront-production-aa20.up.railway.app';
export const CUSTOM_MENU = 'https://pedir.mawall.com.br';
export const WEB = 'https://restaurant-os.up.railway.app';
export const EXPECTED_HEAD = '20261001005000_customer_persistent_identity';
export const EXPECTED_SQL = '60c2174c566abf359939b8bb3bdd620895fa4814296c83614e2e032f68e3ca80';
export const SERVICES = Object.freeze([
  { role: 'api', name: 'intelligent-charm', id: '28b1fb2a-f2a0-4a43-bb5a-5d628908decb', manifest: 'api' },
  { role: 'critical', name: 'restaurant-os-worker', id: '70ef1c61-4fba-4f1c-b23f-ab7534df8b4b', manifest: 'worker' },
  { role: 'kafka-consumer', name: 'restaurant-os-kafka-consumer', id: '71ea93b4-738c-4037-8254-935104163259', manifest: 'kafka-consumer' },
  { role: 'analytics', name: 'restaurant-os-worker-analytics', id: '8ff27a4a-b77b-4629-b898-2933969b604a', manifest: 'worker-analytics' },
  { role: 'outbound', name: 'restaurant-os-worker-outbound', id: 'ffae3e8b-5eae-4e8a-8ec5-f7f3dd244334', manifest: 'worker-outbound' },
  { role: 'web', name: 'MaWall', id: '8d45bc0e-6c3e-4b72-94f0-333180698999', manifest: 'web' },
  { role: 'menu', name: 'storefront', id: '4e203a13-c1c7-4b64-b9b1-a6a7c51ae156', manifest: 'menu' },
]);
const FLAGS = ['PUBLIC_CUSTOMER_PASSWORD_LOGIN', 'PUBLIC_CUSTOMER_LOGIN', 'CUSTOMER_SAVED_CARDS_ENABLED', 'PUBLIC_CARD_ONLINE', 'PUBLIC_PIX_ONLINE', 'PUBLIC_TABLE'];
const sha = (value) => typeof value === 'string' && /^[0-9a-f]{40}$/.test(value) ? value : null;
const uuid = (value) => typeof value === 'string' && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(value) ? value : null;
const head = (value) => typeof value === 'string' && /^\d{14}_[a-z0-9_]+$/.test(value) ? value : null;
const fingerprint = (value) => typeof value === 'string' && /^sha256:[0-9a-f]{16}$/.test(value) ? value : null;
const present = (value) => typeof value === 'string' && value.trim().length > 0;
const enumerated = (value, allowed) => value == null || value === '' ? null : allowed.includes(value) ? value : 'INVALID';
export const flag = (value) => value == null || value === '' ? null : value === 'true' ? true : value === 'false' ? false : 'INVALID';
const bool = (value) => typeof value === 'boolean' ? value : null;
const date = (value) => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/.test(value) ? value : null;
const hexKey = (value) => typeof value === 'string' && /^[a-fA-F0-9]{64}$/.test(value);

// No unrecognized host/path/error string is ever returned or written.
export function urlShape(value) {
  if (!present(value)) return { present: false };
  try {
    const url = new URL(value.trim());
    return {
      present: true, parsed: true, https: url.protocol === 'https:',
      credentialsAbsent: !url.username && !url.password,
      queryAbsent: !url.search, fragmentAbsent: !url.hash,
      originClass: url.origin === new URL(API).origin ? 'EXPECTED_API' : url.origin === MENU ? 'EXPECTED_MENU' : url.origin === CUSTOM_MENU ? 'EXPECTED_CUSTOM_MENU' : url.origin === WEB ? 'EXPECTED_WEB' : 'OTHER',
      pathClass: /^\/api\/?$/.test(url.pathname) ? 'API' : url.pathname === '/' ? 'ROOT' : 'OTHER',
    };
  } catch { return { present: true, parsed: false }; }
}
export function originsShape(value) {
  const entries = present(value) ? value.split(',').map((v) => v.trim()).filter(Boolean) : [];
  const shapes = entries.map(urlShape);
  return {
    present: entries.length > 0, count: entries.length,
    allValidHttpsOrigins: shapes.every((s) => s.parsed && s.https && s.credentialsAbsent && s.queryAbsent && s.fragmentAbsent && s.pathClass === 'ROOT'),
    containsMenu: entries.includes(MENU), containsCustomMenu: entries.includes(CUSTOM_MENU),
    containsAdmin: entries.includes(WEB), containsUnexpectedOrigin: shapes.some((s) => s.originClass === 'OTHER'),
  };
}

export function projectVariables(values = {}, role) {
  const keyCurrent = values.PUBLIC_STORE_TOKEN_SECRET;
  const keyPrevious = values.PUBLIC_STORE_TOKEN_SECRET_PREVIOUS;
  const masterCurrent = values.SECRETS_MASTER_KEY;
  const masterPrevious = values.SECRETS_MASTER_KEY_PREVIOUS;
  return {
    flags: Object.fromEntries(FLAGS.map((name) => [name, flag(values[name])])),
    walletEffectiveGlobal: values.CUSTOMER_SAVED_CARDS_ENABLED === 'true',
    otp: {
      channel: enumerated(values.CUSTOMER_OTP_CHANNEL, ['whatsapp', 'sms', 'fake', 'noop']),
      smsProvider: enumerated(values.CUSTOMER_OTP_SMS_PROVIDER, ['twilio-messaging', 'twilio-verify']),
      trialMode: flag(values.CUSTOMER_OTP_TRIAL_MODE),
      messagingSecretRefPresent: present(values.MESSAGING_PROVIDER_SECRET_REF),
      twilioVerifyServicePresent: present(values.MESSAGING_TWILIO_VERIFY_SERVICE_SID),
      smsEnabledByConfiguredLoginAndChannel: values.PUBLIC_CUSTOMER_LOGIN === 'true' && values.CUSTOMER_OTP_CHANNEL === 'sms',
    },
    captcha: {
      provider: enumerated(values.PUBLIC_CHECKOUT_CAPTCHA_PROVIDER, ['turnstile', 'recaptcha']),
      secretPresent: present(values.PUBLIC_CHECKOUT_CAPTCHA_SECRET),
      siteKeyPresent: present(values.PUBLIC_CHECKOUT_CAPTCHA_SITE_KEY),
      hostnamesPresent: present(values.PUBLIC_CHECKOUT_CAPTCHA_HOSTNAMES),
      containsMenuHostname: (values.PUBLIC_CHECKOUT_CAPTCHA_HOSTNAMES ?? '').split(',').map((v) => v.trim()).includes(new URL(MENU).hostname),
      containsCustomMenuHostname: (values.PUBLIC_CHECKOUT_CAPTCHA_HOSTNAMES ?? '').split(',').map((v) => v.trim()).includes(new URL(CUSTOM_MENU).hostname),
      sendIp: flag(values.PUBLIC_CHECKOUT_CAPTCHA_SEND_IP),
    },
    keyring: {
      publicStoreCurrentPresent: present(keyCurrent), publicStoreCurrentHex256: hexKey(keyCurrent),
      publicStorePreviousPresent: present(keyPrevious), publicStorePreviousHex256: present(keyPrevious) ? hexKey(keyPrevious) : null,
      publicStorePreviousDistinct: present(keyPrevious) ? keyPrevious !== keyCurrent : null,
      publicStoreVersionsPresent: present(values.PUBLIC_STORE_HMAC_VERSION),
      publicStorePreviousVersionPresent: present(values.PUBLIC_STORE_HMAC_PREVIOUS_VERSION),
      masterCurrentPresent: present(masterCurrent), masterCurrentHex256: hexKey(masterCurrent),
      masterVersionDeclared: present(values.SECRETS_MASTER_KEY_VERSION),
      masterPreviousPresent: present(masterPrevious), masterPreviousHex256: present(masterPrevious) ? hexKey(masterPrevious) : null,
      masterPreviousVersionDeclared: present(values.SECRETS_MASTER_KEY_PREVIOUS_VERSION),
      tokenAndMasterDistinct: present(masterCurrent) && present(keyCurrent) ? masterCurrent !== keyCurrent : null,
      ipHashSaltPresent: present(values.PUBLIC_STORE_IP_HASH_SALT),
    },
    publicStoreOrigins: originsShape(values.PUBLIC_STORE_ORIGIN),
    accountPublicOrigin: urlShape(values.CUSTOMER_ACCOUNT_PUBLIC_ORIGIN),
    storefrontUpstream: role === 'menu' ? urlShape(values.STOREFRONT_API_URL ?? values.VITE_API_URL) : null,
    storefrontPublicOrigin: role === 'menu' ? urlShape(values.STOREFRONT_PUBLIC_ORIGIN) : null,
    configuredBuildIdentity: {
      appCommit: sha(values.APP_GIT_SHA), platformCommit: sha(values.RAILWAY_GIT_COMMIT_SHA),
      migrationHead: head(values.APP_SCHEMA_MIGRATION_HEAD), schemaFingerprint: fingerprint(values.APP_SCHEMA_FINGERPRINT),
      schemaHeadMatchesRound3: head(values.APP_SCHEMA_MIGRATION_HEAD) === EXPECTED_HEAD,
    },
  };
}

export function manifestProjection(manifest = {}, role) {
  const deploy = manifest.deploy ?? {};
  const start = typeof deploy.startCommand === 'string' ? deploy.startCommand : '';
  const pre = Array.isArray(deploy.preDeployCommand) ? deploy.preDeployCommand.join('\n') : typeof deploy.preDeployCommand === 'string' ? deploy.preDeployCommand : '';
  return {
    builder: enumerated(manifest.build?.builder, ['RAILPACK', 'NIXPACKS', 'DOCKERFILE']),
    preDeployRunsPrismaMigrate: /\bdb:migrate:deploy\b/.test(pre),
    preDeployStrictOnda3: /\bdb:preflight:onda3:strict\b/.test(pre),
    preDeployWaitsOnda3: /\bdb:preflight:onda3:wait\b/.test(pre),
    startStrictOnda3: /\bdb:preflight:onda3:strict\b/.test(start),
    coordinatedReleaseTriggerWatched: (manifest.build?.watchPatterns ?? []).includes('/restaurant-os/deploy/railway/RELEASE_TRIGGER.md'),
    healthcheckMatchesRole: deploy.healthcheckPath === (role === 'api' ? '/api/health/ready' : ['menu', 'web'].includes(role) ? '/healthz' : '/health/ready'),
  };
}
function deploymentProjection(value, role) {
  if (!value) return null;
  const meta = value.meta ?? {};
  return {
    id: uuid(value.id), sha: sha(meta.commitHash),
    status: enumerated(value.status, ['SUCCESS', 'FAILED', 'CRASHED', 'REMOVED', 'BUILDING', 'DEPLOYING', 'INITIALIZING', 'QUEUED', 'WAITING', 'SLEEPING', 'SKIPPED', 'NEEDS_APPROVAL']),
    stopped: bool(value.deploymentStopped), createdAt: date(value.createdAt),
    usesExpectedConfig: meta.configFile === `/restaurant-os/deploy/railway/${SERVICES.find((s) => s.role === role).manifest}/railway.json` || (role === 'web' && meta.configFile === '/restaurant-os/railway.json'),
    usesLegacyRootWebAlias: role === 'web' && meta.configFile === '/restaurant-os/railway.json',
    rootDirectoryMatches: meta.rootDirectory === '/restaurant-os',
    deployedManifest: manifestProjection(meta.serviceManifest ?? meta.fileServiceManifest, role),
  };
}
export function projectStatus(status) {
  const environment = status.environments?.edges?.find((entry) => entry.node?.id === ENVIRONMENT)?.node;
  const instances = environment?.serviceInstances?.edges?.map((entry) => entry.node) ?? [];
  return {
    projectMatches: status.id === PROJECT, productionEnvironmentFound: !!environment,
    services: SERVICES.map((service) => {
      const instance = instances.find((entry) => entry.serviceId === service.id);
      return {
        role: service.role, service: service.name, serviceId: service.id, found: !!instance,
        latest: deploymentProjection(instance?.latestDeployment, service.role),
        active: (instance?.activeDeployments ?? []).map((d) => deploymentProjection(d, service.role)),
      };
    }),
  };
}

export function assertReadonlyCommand(args) {
  const statusArgs = JSON.stringify(['status', '--json']);
  if (JSON.stringify(args) === statusArgs) return;
  const correct = SERVICES.some((s) => JSON.stringify(args) === JSON.stringify(['variable', 'list', '-p', PROJECT, '-e', 'production', '-s', s.name, '--json']));
  if (!correct) throw new Error('READ_ONLY_COMMAND_REQUIRED');
}
async function cliJson(args) {
  assertReadonlyCommand(args);
  try {
    const { stdout } = await promisify(execFile)(CLI, args, { cwd: REPO, windowsHide: true, encoding: 'utf8', timeout: 45000, maxBuffer: 8 * 1024 * 1024 });
    return { ok: true, value: JSON.parse(stdout) };
  } catch (error) {
    return { ok: false, errorType: typeof error?.code === 'number' ? 'CLI_EXIT' : error?.code === 'ETIMEDOUT' ? 'TIMEOUT' : 'CLI_OR_JSON_FAILED' };
  }
}

export function projectDesign(value = {}) {
  const card = value.onlinePayment?.card;
  const captcha = value.captcha;
  return {
    capabilities: Object.fromEntries(['customerLogin', 'customerPasswordLogin', 'customerOtpLogin', 'reviews', 'loyalty', 'couponsList', 'table'].map((key) => [key, bool(value.capabilities?.[key])])),
    checkout: enumerated(value.variants?.checkout, ['SINGLE', 'STEPS']),
    requireCustomerAccountBeforePayment: bool(value.requireCustomerAccountBeforePayment),
    card: { mode: enumerated(card?.mode, ['disabled', 'offered', 'required', 'optional', 'enabled']), provider: enumerated(card?.provider, ['mercadopago']), environment: enumerated(card?.environment, ['sandbox', 'production']), publicKeyPresent: present(card?.publicKey), threeDSecure: enumerated(card?.threeDSecure, ['optional', 'mandatory', 'not_supported']) },
    captcha: { provider: enumerated(captcha?.provider, ['turnstile', 'recaptcha']), siteKeyPresent: present(captcha?.siteKey) },
    loyaltyPresent: value.loyalty != null,
    branchWalletGate: 'NOT_EXPOSED_BY_PUBLIC_VITRINE; NO_AUTH_OR_DB_PROBE',
  };
}
function projectVersion(value = {}) {
  return { commit: sha(value.commit), migrationHead: head(value.migrationHead), schemaFingerprint: fingerprint(value.schemaFingerprint), flags: Object.fromEntries(FLAGS.map((key) => [key, bool(value.featureFlags?.[key])])) };
}
export function projectFleet(value = {}) {
  const roles = { api: 'api', 'worker-critical': 'critical', 'worker-outbound': 'outbound', 'worker-analytics': 'analytics', 'kafka-consumer': 'kafka-consumer' };
  return { ok: bool(value.ok), registryConfigured: bool(value.registryConfigured), members: (value.members ?? []).filter((entry) => Object.hasOwn(roles, entry.component)).map((entry) => ({ role: roles[entry.component], commit: sha(entry.commit), migrationHead: head(entry.migrationHead), schemaFingerprint: fingerprint(entry.schemaFingerprint), stale: bool(entry.stale) })) };
}
async function fetchProjection(url, project, token) {
  try {
    const response = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(15000), headers: token ? { Authorization: `Bearer ${token}` } : {} });
    if (!response.ok) { await response.body?.cancel(); return { http: response.status, value: null }; }
    const reader = response.body?.getReader();
    if (!reader) return { http: response.status, value: null };
    let length = 0; const chunks = [];
    while (true) { const { done, value } = await reader.read(); if (done) break; length += value.length; if (length > 5 * 1024 * 1024) { await reader.cancel(); return { http: response.status, errorType: 'TOO_LARGE' }; } chunks.push(Buffer.from(value)); }
    return { http: response.status, value: project(JSON.parse(Buffer.concat(chunks).toString('utf8'))) };
  } catch { return { http: null, errorType: 'HTTP_OR_JSON_FAILED' }; }
}

export async function capture() {
  const { schemaIdentity } = await import(pathToFileURL(`${REPO}/scripts/lib/schema-identity.mjs`).href);
  const schema = schemaIdentity(`${REPO}/services/api/prisma/migrations`);
  const sqlChecksum = createHash('sha256').update(readFileSync(`${REPO}/services/api/prisma/migrations/${EXPECTED_HEAD}/migration.sql`)).digest('hex');
  const status = await cliJson(['status', '--json']);
  let apiVariables;
  const variables = [];
  // Sequential service reads keep CLI credentials and raw variables in memory only.
  for (const service of SERVICES) {
    const result = await cliJson(['variable', 'list', '-p', PROJECT, '-e', 'production', '-s', service.name, '--json']);
    if (service.role === 'api' && result.ok) apiVariables = result.value;
    variables.push({ role: service.role, service: service.name, ok: result.ok, ...(result.ok ? { values: projectVariables(result.value, service.role) } : { errorType: result.errorType }) });
  }
  const probes = await Promise.all([
    fetchProjection(`${API}/public/v1/s/design`, projectDesign),
    fetchProjection(`${MENU}/healthz`, (value) => ({ ok: bool(value.ok), commit: sha(value.commit), healthyStatus: enumerated(value.status, ['ok', 'healthy']) })),
    fetchProjection(`${API}/health/version`, projectVersion, apiVariables?.METRICS_TOKEN),
    fetchProjection(`${API}/health/fleet`, projectFleet, apiVariables?.METRICS_TOKEN),
    fetchProjection(`${MENU}/version`, projectVersion),
    fetchProjection(`${WEB}/version`, projectVersion),
  ]);
  const result = {
    capturedAt: new Date().toISOString(), mutations: 0,
    credentialsInOutput: false, businessDataInOutput: false, readsOnly: true,
    source: { ...schema, sqlChecksum, expectedHeadMatches: schema.migrationHead === EXPECTED_HEAD, expectedCountMatches: schema.migrationCount === 292, expectedChecksumMatches: sqlChecksum === EXPECTED_SQL },
    status: status.ok ? projectStatus(status.value) : { errorType: status.errorType }, variables,
    sourceContracts: SERVICES.map((s) => ({ role: s.role, contract: manifestProjection(JSON.parse(readFileSync(`${REPO}/deploy/railway/${s.manifest}/railway.json`, 'utf8')), s.role) })),
    probes: Object.fromEntries(['designDirect', 'menuHealth', 'apiVersion', 'backendFleet', 'menuVersion', 'webVersion'].map((name, index) => [name, probes[index]])),
  };
  writeFileSync(new URL('./read-release-round3.json', import.meta.url), `${JSON.stringify(result, null, 2)}\n`);
  return result;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === fileURLToPath(pathToFileURL(process.argv[1]))) {
  const result = await capture();
  console.log(JSON.stringify({ capturedAt: result.capturedAt, mutations: result.mutations, receipt: 'read-release-round3.json', source: result.source, services: result.status.services?.map((s) => ({ role: s.role, latest: s.latest, active: s.active })), variablesRead: result.variables.map((v) => ({ role: v.role, ok: v.ok })), probes: result.probes }, null, 2));
}
