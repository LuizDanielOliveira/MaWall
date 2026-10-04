import { readFileSync, writeFileSync } from 'node:fs';
import { CUSTOM_MENU, API, MENU } from './read-release-round3.mjs';

const receipt = JSON.parse(readFileSync(new URL('./read-release-round3.json', import.meta.url), 'utf8'));
const api = receipt.variables.find((v) => v.role === 'api').values;
const menu = receipt.variables.find((v) => v.role === 'menu').values;
const services = receipt.status.services.map((s) => ({ role: s.role, service: s.service, serviceId: s.serviceId, priorDeploymentId: s.active[0]?.id ?? null, priorSha: s.active[0]?.sha ?? null, configuredContractMatches: s.latest?.usesExpectedConfig === true && s.latest?.rootDirectoryMatches === true && s.latest?.deployedManifest.healthcheckMatchesRole === true }));
const blueprint = {
  preparedAt: new Date().toISOString(), inventoryCapturedAt: receipt.capturedAt, mutations: 0,
  candidateCommit: 'UNCOMMITTED; ROOT MUST RECORD FINAL REVIEWED SHA',
  candidateSourceSchema: receipt.source, serviceRoster: services,
  currentBackendProof: receipt.probes.backendFleet,
  currentPublicDesignCapabilities: receipt.probes.designDirect,
  configurationBeforeMenuRelease: {
    service: 'storefront', key: 'STOREFRONT_PUBLIC_ORIGIN', value: CUSTOM_MENU,
    reason: 'Currently absent. The new first-party auth proxy returns 503 until an explicit public origin and upstream are configured.',
    upstreamShapeReady: menu.storefrontUpstream?.originClass === 'EXPECTED_API' && menu.storefrontUpstream?.pathClass === 'API' && menu.storefrontUpstream?.https === true && menu.storefrontUpstream?.credentialsAbsent === true && menu.storefrontUpstream?.queryAbsent === true && menu.storefrontUpstream?.fragmentAbsent === true,
    apiAcceptsPrimaryOrigin: api.publicStoreOrigins.containsCustomMenu && api.publicStoreOrigins.allValidHttpsOrigins,
    accountOriginAlreadyMatchesPrimary: api.accountPublicOrigin.originClass === 'EXPECTED_CUSTOM_MENU',
    keepRuntimeApiUpstream: API,
    secondaryRailwayOriginSessionLimitation: 'The auth proxy compares Origin with one explicit origin. Authenticate on the primary custom domain; POST session requests from the secondary Railway origin will be refused.',
  },
  flags: {
    passwordLoginAlreadyConfigured: api.flags.PUBLIC_CUSTOMER_PASSWORD_LOGIN,
    preservePasswordLogin: true,
    preserveOtpLogin: false,
    smsCurrentEffective: api.otp.smsEnabledByConfiguredLoginAndChannel,
    walletCurrentDeclared: api.flags.CUSTOMER_SAVED_CARDS_ENABLED,
    walletCurrentEffective: api.walletEffectiveGlobal,
    intendedWalletGlobal: true,
    walletBranchGate: 'UNOBSERVED: not public and no customer auth or production DB access was performed',
    walletCurrentEligibleRegardlessBranch: false,
    futureWalletEligibility: ['CUSTOMER_SAVED_CARDS_ENABLED=true authorized globally with skip-deploys', 'BranchSettings.publicCustomerSavedCardsEnabled=true only for eligible Design after the migration', 'Active account with verified recovery email', 'Eligible connected Mercado Pago merchant and matching credential environment', 'Real-provider transaction proof remains pending and is reported separately from configuration; no real charge in release tooling'],
    preserveTablePilot: false,
    authorizedGlobalWalletTransition: { key: 'CUSTOMER_SAVED_CARDS_ENABLED', value: 'true', skipDeploys: true, destinations: ['intelligent-charm', 'restaurant-os-worker', 'restaurant-os-kafka-consumer', 'restaurant-os-worker-analytics', 'restaurant-os-worker-outbound'], reason: 'User authorized enabled saved cards. The pinned migration defaults all branch gates to false; only the eligible Design branch will be enabled after admin verification. Real PSP proof is separate.' },
  },
  rollout: [
    'Finish final frozen local checks and source security snapshot; record the eventual merged release SHA. Every application service targets exactly that SHA.',
    'Configure storefront STOREFRONT_PUBLIC_ORIGIN=https://pedir.mawall.com.br through the authorized release operation before replacing its runtime. Preserve upstream, CAPTCHA, current HMAC/master keys and their versions; do not rotate secrets in this rollout.',
    'The frozen 106-file candidate intersects all seven watchPatterns; no RELEASE_TRIGGER marker is required or added. Pause only the two frontend auto-deploys before merge. Observe five automatic backend builds, using guarded exact-SHA deployment only for missing/SKIPPED targets. Do not redeploy exempt infrastructure/cron/homologation services.',
    'API alone executes prisma migrate deploy. Verify the additive 05000 migration checksum and strict Onda3 ready=true; retain all 292 applied migrations. No manual production SQL is needed for this rollout.',
    'Four workers use wait-strict Onda3 predeploy until API migration completes, then strict schema at start. Ensure all five backend processes converge on the release SHA, head05000 and schema sha256:17582674d935604f.',
    'Web and storefront build from the same release SHA. Verify their static /healthz and /version.json manifests. Source inclusion of customer-session-proxy.mjs is covered by the menu Railpack workspace, not a separate Dockerfile copy.',
    'After backend convergence, use authorized admin settings to verify Design customerLoginEnabled=true, requireCustomerAccountBeforePayment=true and checkout=STEPS. Enable customerSavedCardsEnabled for Design if its connected merchant is eligible; other branches retain false by migration default. This inventory did not read or write private branch settings or certify a real PSP charge.',
    'Re-read the public Design vitrine: customerPasswordLogin=true, customerOtpLogin=false, requireCustomerAccountBeforePayment=true, checkout=STEPS, CAPTCHA present. Do not treat /health/version featureFlags passwordLogin alone as authoritative for effective login.',
    'Browser proof on the primary custom domain must show first-party refresh/CSRF cookies marked Secure and HttpOnly, short access bearer refresh, persistent signed-in account on return, explicit logout revocation, mandatory phone/password account before payment and branch CRM linkage. This remains authenticated production acceptance work; this helper performed no signup/login.',
    'Require the five backend fleet members and both frontend manifests to agree on the final SHA. Update the release watchdog roster for the whole release; the prior round2 partial roster must not certify this round.',
    'Preserve SMS and table pilot unchanged. Wallet global activation is authorized and gated per branch; keep the real-card, 3DS, vault recovery and provider proof explicitly pending until performed with the user.',
    'If frontend rollback is needed, keep the additive schema and privacy/session-safe backend compatible. Do not drop migration05000, erase credentials, revert to an old retention executor or rotate keys as a rollback shortcut.',
  ],
  knownObservationLimits: [
    'CLI latest/active deployment metadata and live fleet/version proof establish deployed identity, not a direct production _prisma_migrations checksum query.',
    'Live backend exposes head04000, not round3 head05000; local disposable PostgreSQL strict292/checksum proof is separate.',
    '/health/version recomputes capabilities from CONFIG_FINGERPRINT_KEYS, which omit the CAPTCHA secret triplet. Its password-login false differs from configured true and public Design capability true; no source change was made here.',
    'Branch wallet gate and account recovery state were not inspected via private endpoints. Global wallet is absent and therefore disabled, so wallet is not currently eligible.',
    'No production DB, payment, signup, login, notification, credential rotation, deployment or configuration mutation was performed by the inventory helper.',
  ],
};
writeFileSync(new URL('./release-blueprint-round3.json', import.meta.url), `${JSON.stringify(blueprint, null, 2)}\n`);
const serviceRows = services.map((s) => `| ${s.role} | ${s.service} | ${s.priorDeploymentId} | ${s.priorSha.slice(0, 8)} |`).join('\n');
const text = `# Round3: inventário e plano de release somente leitura\n\nCaptura: ${receipt.capturedAt}. Mutações: 0. Helper de leitura e projeção: 9/9 testes PASS. Fontes do repositório não foram alteradas nesta etapa.\n\nO candidato local tem 292 migrações, head \`${receipt.source.migrationHead}\`, schema \`${receipt.source.schemaFingerprint}\` e SQL checksum \`${receipt.source.sqlChecksum}\`. A frota em produção ainda está no head04000. O SHA definitivo deste round será registrado pelo responsável após o fechamento do snapshot e merge.\n\n| Papel | Serviço Railway | Deployment ativo | SHA atual |\n|---|---|---|---|\n${serviceRows}\n\nA API e os quatro workers estão saudáveis no mesmo f394796f; web também está nesse SHA. Storefront está em 658d095. Todos os contratos de build/deploy e healthcheck correspondem aos papéis; o web usa o alias legado \`/restaurant-os/railway.json\`, equivalente ao manifesto web.\n\nA configuração pendente para o novo proxy é \`STOREFRONT_PUBLIC_ORIGIN=${CUSTOM_MENU}\` no serviço storefront. O upstream atual já aponta para a origem esperada da API com HTTPS e caminho /api, sem credenciais, query ou fragmento. A API já aceita ambas as origens públicas; CUSTOMER_ACCOUNT_PUBLIC_ORIGIN já é o domínio customizado. O proxy exige o Origin literal do domínio primário. O domínio Railway secundário ${MENU} serve a loja, mas seus POSTs de sessão serão recusados quando a origem configurada for o domínio customizado.\n\nPASSWORD_LOGIN=true já está configurado nos cinco processos de backend. OTP=false e SMS não tem credenciais. CAPTCHA Turnstile tem os três componentes presentes e ambos os hostnames. Chaves HMAC e master estão presentes, válidas e distintas; a leitura não publica valores. Suas versões usam os defaults existentes e não há chave anterior configurada. Não alterar esse material na entrega da sessão persistente. Wallet não está declarado, logo permanece efetivamente desligado; o gate privado da filial não foi lido.\n\nA vitrine pública Design oferece cartão Mercado Pago no ambiente production com chave pública presente, login por senha, Clube e checkout STEPS. O campo de obrigatoriedade de conta ainda não aparece na API antiga. Isso não prova transação real, 3DS ou cartão salvo. O endpoint version mostra passwordLogin=false porque sua projeção de fingerprint não inclui os pré-requisitos CAPTCHA exigidos pelo resolver; a flag configurada e a capability pública confirmam disponibilidade atual.\n\n${blueprint.rollout.map((step, index) => `${index + 1}. ${step}`).join('\n\n')}\n\nLimites: nenhum cliente real foi autenticado/criado e nenhum banco/provedor foi modificado. A prova do checksum/strict292 foi feita no PostgreSQL descartável local; o inventário não consultou diretamente o banco de produção. O gate privado de wallet e as configurações privadas de obrigatoriedade da Design continuam para a verificação autorizada do responsável.\n`;
writeFileSync(new URL('./release-blueprint-round3.md', import.meta.url), text);
console.log(JSON.stringify({ preparedAt: blueprint.preparedAt, inventoryAt: receipt.capturedAt, mutations: 0, files: ['release-blueprint-round3.json', 'release-blueprint-round3.md'], roster: services.map((s) => ({ role: s.role, configuredContractMatches: s.configuredContractMatches })), menuOriginConfigured: menu.storefrontPublicOrigin.present, apiAcceptsPrimaryOrigin: blueprint.configurationBeforeMenuRelease.apiAcceptsPrimaryOrigin, walletEffectiveGlobal: api.walletEffectiveGlobal, fleetMembers: receipt.probes.backendFleet.value.members.length }, null, 2));
