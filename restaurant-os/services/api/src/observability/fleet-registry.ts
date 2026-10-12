/**
 * REGISTRO DE FROTA — a parte pura: quem deveria estar no ar, como cada
 * processo se declara, e o veredito de "todos no mesmo SHA".
 *
 * POR QUE ISTO EXISTE. `check-published-sha.mjs` pergunta a duas origens
 * publicas (`web` e `menu`) qual commit elas servem — e so a elas, porque so
 * elas tem dominio publico. Os outros cinco processos (a API e os quatro
 * workers) respondem `/health/version` numa porta que so existe dentro da rede
 * privada da Railway, entao a unica forma de o CI saber o commit deles era
 * alguem abrir o painel e olhar. Foi exatamente o que a reauditoria de
 * 08/08/2026 apontou: "nao existe prova automatica de mesmo-SHA; existe uma
 * conferencia manual do operador". Conferencia manual nao sobrevive a um
 * domingo de madrugada.
 *
 * A SAIDA ESCOLHIDA, E POR QUE NAO A OBVIA. O obvio seria dar dominio publico
 * a cada worker e sondar cinco URLs. Isso troca um problema de observabilidade
 * por uma superficie de ataque: cinco processos que hoje nao aceitam conexao da
 * internet passariam a aceitar. Em vez disso, cada processo ESCREVE quem e num
 * registro compartilhado que todos ja alcancam (o mesmo Redis do BullMQ), com
 * TTL curto, e a API — que ja tem dominio publico e ja tem a politica de
 * METRICS_TOKEN — publica a leitura agregada numa unica rota. A frota inteira
 * cabe numa requisicao, e nenhum processo novo fica exposto.
 *
 * TTL, E POR QUE ELE E A PARTE IMPORTANTE. Um registro sem expiracao vira um
 * cemiterio: o worker que morreu ontem continua declarando o commit de ontem, e
 * o veredito passa a descrever um mundo que nao existe. Aqui o membro EXPIRA
 * sozinho (`MEMBER_TTL_SECONDS`) e e reescrito a cada batida
 * (`HEARTBEAT_INTERVAL_MS`, folgadamente menor que o TTL). Logo "presente no
 * registro" significa "vivo agora", e ausencia e um fato positivo — e por isso
 * que `fleetVerdict` trata membro faltando como REPROVACAO e nao como silencio.
 *
 * O QUE ESTE ARQUIVO NAO FAZ: nao fala com Redis, nao le process.env, nao
 * imprime. Recebe fotografia e devolve julgamento, para que o julgamento seja
 * provado sem infraestrutura.
 */

import { createHash } from 'node:crypto';

import { RELEASE_CAPABILITY_KEYS } from '../config/release-capabilities';

/**
 * Prefixo de chave. O mesmo namespace do BullMQ (`restaurant-os`) de proposito:
 * quem abre o Redis em producao ja sabe que tudo sob esse prefixo e desta
 * aplicacao, e um prefixo novo so criaria uma segunda coisa para explicar.
 */
export const FLEET_KEY_PREFIX = 'restaurant-os:fleet:';

/**
 * Quanto tempo o registro de um processo sobrevive sem ser reescrito.
 *
 * 90s e o teto da janela em que um processo morto ainda aparece vivo. Escolhido
 * contra o `drainingSeconds: 60` dos manifestos da Railway: durante um deploy
 * normal o processo velho drena por ate 60s, e um TTL menor que isso o faria
 * sumir do registro ENQUANTO ainda trabalha — a sonda acusaria "membro
 * ausente" em todo deploy, e alarme que sempre toca e igual a nao ter alarme.
 */
export const MEMBER_TTL_SECONDS = 90;

/**
 * Intervalo entre batidas. Um terco do TTL: duas batidas podem se perder (rede,
 * failover do Redis, pausa de GC) sem que um processo vivo seja declarado
 * morto. Com metade do TTL, UMA batida perdida ja bastaria.
 */
export const HEARTBEAT_INTERVAL_MS = 30_000;

/**
 * ELENCO ESPERADO — um por processo que roda codigo deste repositorio.
 *
 * `component` e o que o processo escreve de si mesmo; `railwayService` amarra a
 * linha ao manifesto que a cria. A amarra nao e decorativa: `check-fleet-roster`
 * reprova quando existe `deploy/railway/<servico>/` sem linha aqui, para que um
 * worker novo nao nasca invisivel para a sonda — que e precisamente o modo de
 * falha que o incidente do `menu` (fora dos watchPatterns, quatro commits
 * atrasado, ninguem sabendo) ensinou.
 *
 * `web` e `menu` NAO estao aqui: eles nao alcancam este Redis nem deveriam
 * (sao contêineres que servem estatico). A prova deles e `/version.json`, que a
 * sonda ja consulta. Os dois caminhos se somam para cobrir os sete.
 */
export type FleetRosterEntry = {
  component: string;
  role: FleetProcessRole;
  railwayService: string;
  description: string;
};

export const FLEET_PROCESS_ROLES = [
  'api',
  'critical',
  'outbound',
  'analytics',
  'kafka',
] as const;

export type FleetProcessRole = (typeof FLEET_PROCESS_ROLES)[number];

export const FLEET_ROSTER: readonly FleetRosterEntry[] = [
  {
    component: 'api',
    role: 'api',
    railwayService: 'api',
    description: 'API HTTP + realtime',
  },
  {
    component: 'worker-critical',
    role: 'critical',
    railwayService: 'worker',
    description: 'Fila critica (lanes=critical) + drenagem legada',
  },
  {
    component: 'worker-outbound',
    role: 'outbound',
    railwayService: 'worker-outbound',
    description: 'Outbox relay e webhooks de saida',
  },
  {
    component: 'worker-analytics',
    role: 'analytics',
    railwayService: 'worker-analytics',
    description: 'Projecoes, analitico e monitores',
  },
  {
    component: 'kafka-consumer',
    role: 'kafka',
    railwayService: 'kafka-consumer',
    description: 'Inbox de Kafka/Redpanda',
  },
];

/**
 * Serviços da Railway que NAO participam do registro, com o motivo. Existe para
 * que `check-fleet-roster` distinga "faltou cadastrar" de "nao se aplica" — sem
 * esta lista, a unica forma de o gate passar seria afrouxar a regra.
 */
export const FLEET_ROSTER_EXEMPT: Readonly<Record<string, string>> = {
  'db-backup':
    'Cron finito e independente; a prova vive no manifest R2 verificado e no watchdog de idade.',
  'db-backup-watchdog':
    'Cron finito de continuidade; prova o ultimo ciphertext no R2 e termina a cada verificacao.',
  'synthetic-monitor':
    'Cron finito e independente; executa sondas externas e termina ao concluir cada rodada.',
  web: 'Contêiner que serve estatico; a prova dele e /version.json, lido pela sonda.',
  menu: 'Contêiner que serve estatico; a prova dele e /version.json, lido pela sonda.',
  redpanda: 'Broker de terceiros; nao roda codigo deste repositorio.',
  /*
   * O UNICO ISENTO QUE NAO E PRODUCAO. Os demais desta lista sao isentos por
   * FORMA (cron que termina, container estatico, broker de terceiros); este e
   * isento por NATUREZA: ele nao pertence a frota cuja convergencia a sonda de
   * mesmo-SHA existe para provar. Ele roda com `NODE_ENV=development` e banco
   * proprio, porque a homologacao do iFood nao pode rodar em producao — o
   * stop-ship `INT_01_NOT_CERTIFIED` desliga `IFOOD_ENABLED` e
   * `INTEGRATION_WRITES_ENABLED` ali (`release-capabilities.ts:178-179`).
   *
   * Cadastra-lo no elenco faria a sonda EXIGIR que um sandbox convergisse no
   * SHA de producao, e um sandbox desligado (o estado normal dele, fora de
   * janela de ensaio) pintaria a frota de divergente sem que nada de verdade
   * estivesse errado. O contrario tambem vale e e o motivo de a isencao ser
   * ESCRITA e nao silenciosa: se um dia este servico servir cliente, esta linha
   * tem de cair junto.
   */
  'api-homologacao':
    'Ambiente de ensaio do iFood; roda fora de producao com banco proprio e nao participa da convergencia da frota.',
};

export type FleetMember = {
  component: string;
  /** Papel operacional canonico, independente do nome do servico Railway. */
  role: FleetProcessRole;
  /** Instancia concreta: distingue duas replicas do mesmo componente. */
  instance: string;
  /** Commit COMPLETO; prefixo curto nao e identidade de release. */
  commit: string | null;
  commitSource: string | null;
  builtAt: string | null;
  configFingerprint: string | null;
  migrationHead: string | null;
  schemaFingerprint: string | null;
  tenantGuardMode: 'off' | 'log' | 'canary' | 'enforce' | null;
  tenantGuardScopeHash: string | null;
  /**
   * As capacidades de release PEDIDAS por este processo (a env crua,
   * normalizada por `fleetCapabilitySnapshot`). Opcional e anulavel porque
   * um processo de build anterior nao a declara — e ai nao ha o que comparar.
   */
  releaseCapabilities?: FleetCapabilitySnapshot | null;
  /** Quando o processo subiu (ISO-8601). Nao e o instante do build. */
  startedAt: string;
  /** Quando esta declaracao foi escrita (ISO-8601). */
  seenAt: string;
};

/**
 * AS CAPACIDADES DE RELEASE TEM DE SER AS MESMAS NOS CINCO PROCESSOS
 * (09/10/2026).
 *
 * O QUE ACONTECEU. Em 26/09/2026 a leitura da Railway achou `PUBLIC_DELIVERY`,
 * `PUBLIC_ADDRESS_MAP`, `PUBLIC_CARD_ONLINE` e `PUBLIC_PIX_ONLINE` em `true`
 * na API e em `false` nos quatro workers
 * (docs/releases/evidence/owner-reports-2026-09-26-sessao-local.md, A6). Nada
 * no sistema percebeu: o pre-deploy de cada servico so enxerga a propria env,
 * o inventario guarda so NOMES de variavel, e o fingerprint de configuracao
 * so compara replicas do MESMO componente. Nao era inocuo: o worker critico
 * libera o pedido pago pela varredura (`payment.reconcile`,
 * `public-order.expire`) e chama o MESMO aceite automatico da API
 * (`PublicOrderInboxService.aceitarTicket`), que le `PUBLIC_DELIVERY`,
 * `PUBLIC_PIX_ONLINE` e `PUBLIC_CARD_ONLINE` do processo que roda. Pedido de
 * entrega pago cujo webhook chegou era aceito sozinho; o mesmo pedido liberado
 * pela varredura caia na fila humana com "Entrega indisponivel neste momento".
 *
 * O QUE SE COMPARA: o valor PEDIDO (env crua), nao o resolvido. O resolvido
 * diverge por desenho — `PUBLIC_CUSTOMER_LOGIN` resolve `false` nos workers
 * sem captcha (`servesAnonymousRoutes`) —, e o pedido e o que o dono escreve
 * em cada servico da Railway e o que `deploy/railway/capability-inventory.json`
 * obriga a existir nos cinco. Ausente e invalido entram como valores proprios:
 * "ausente num, `false` noutro" tambem e divergencia.
 *
 * `PUBLIC_STORE_ENABLED` entra junto: e o pre-requisito de runtime do manifesto
 * beta (`runtimePrerequisites`) e a cascata da vitrine depende dele.
 *
 * Nenhum valor aqui e segredo: sao interruptores ja publicados por
 * `/health/version` (`featureFlags`) e listados em `.env.example`.
 */
export const FLEET_CAPABILITY_KEYS: readonly string[] = Object.freeze(
  [...RELEASE_CAPABILITY_KEYS, 'PUBLIC_STORE_ENABLED'].sort(),
);

export type FleetCapabilitySnapshot = Readonly<Record<string, string>>;

const FLEET_CAPABILITY_ABSENT = 'ausente';
const FLEET_CAPABILITY_INVALID = 'invalido';
// `confirm` entrou no vocabulario em 12/10/2026, quando producao passou a ele
// (decisao do dono). Sem ele, os cinco servicos apareciam como "invalido" e
// um erro de digitacao num so deles ficava igual aos outros.
const FLEET_CAPABILITY_VALUE =
  /^(?:true|false|off|shadow|read-only|confirm|autonomous|ausente|invalido)$/;
const AI_MODE_VALUES = new Set([
  'off',
  'shadow',
  'read-only',
  'confirm',
  'autonomous',
]);

/**
 * Fotografia normalizada das capacidades pedidas. Le SOMENTE as chaves de
 * `FLEET_CAPABILITY_KEYS` do que receber — passar `process.env` inteiro e
 * seguro por construcao, como em `computeConfigFingerprint`.
 */
export function fleetCapabilitySnapshot(
  values: Record<string, unknown>,
): FleetCapabilitySnapshot {
  const snapshot: Record<string, string> = {};
  for (const key of FLEET_CAPABILITY_KEYS) {
    const value = values[key];
    if (value === undefined) {
      snapshot[key] = FLEET_CAPABILITY_ABSENT;
    } else if (key === 'AI_MODE') {
      snapshot[key] =
        typeof value === 'string' && AI_MODE_VALUES.has(value)
          ? value
          : FLEET_CAPABILITY_INVALID;
    } else {
      snapshot[key] =
        value === 'true' || value === 'false'
          ? value
          : FLEET_CAPABILITY_INVALID;
    }
  }
  return Object.freeze(snapshot);
}

/**
 * Impressao digital publicavel da fotografia (`sha256:<16 hex>`). E o que
 * `/health/fleet` mostra por processo: dois processos com o mesmo valor pedem
 * as mesmas capacidades. A lista do que diverge sai no problema
 * `capability-drift`, nunca como mapa por membro — um mapa com
 * `PUBLIC_ADDRESS_MAP: "false"` (texto) dispara o detector de vazamento do
 * vigia externo pela palavra "address" (services/external-watchdog,
 * `assertNoSensitiveKeys`).
 */
export function fleetCapabilityFingerprint(
  snapshot: FleetCapabilitySnapshot | null | undefined,
): string | null {
  if (!snapshot) return null;
  const lines = Object.keys(snapshot)
    .sort()
    .map((key) => `${key}=${snapshot[key]}`);
  return `sha256:${createHash('sha256').update(lines.join('\n')).digest('hex').slice(0, 16)}`;
}

export type FleetCapabilityDrift = {
  key: string;
  values: { value: string; components: string[] }[];
};

/**
 * Por chave, quem pede o que — so as chaves em que a frota discorda. Membros
 * sem fotografia (build anterior) ficam fora: a deriva de commit ja reprova
 * a frota nesse caso, e "nao declarou" nao e um valor.
 */
export function fleetCapabilityDrift(
  members: readonly FleetMember[],
): FleetCapabilityDrift[] {
  const byKey = new Map<string, Map<string, Set<string>>>();
  for (const member of members) {
    const snapshot = member.releaseCapabilities;
    if (!snapshot) continue;
    for (const [key, value] of Object.entries(snapshot)) {
      const values = byKey.get(key) ?? new Map<string, Set<string>>();
      const components = values.get(value) ?? new Set<string>();
      components.add(member.component);
      values.set(value, components);
      byKey.set(key, values);
    }
  }
  const drift: FleetCapabilityDrift[] = [];
  for (const key of [...byKey.keys()].sort()) {
    const values = byKey.get(key)!;
    if (values.size < 2) continue;
    drift.push({
      key,
      values: [...values.entries()]
        .map(([value, components]) => ({
          value,
          components: [...components].sort(),
        }))
        .sort((left, right) => left.value.localeCompare(right.value)),
    });
  }
  return drift;
}

function parseCapabilitySnapshot(
  value: unknown,
): FleetCapabilitySnapshot | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const known = new Set(FLEET_CAPABILITY_KEYS);
  const snapshot: Record<string, string> = {};
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    // Chave desconhecida (build mais novo) ou valor fora do vocabulario
    // ficam de fora: lixo no Redis nao pode virar divergencia inventada.
    if (!known.has(key)) continue;
    if (typeof entry !== 'string' || !FLEET_CAPABILITY_VALUE.test(entry)) {
      continue;
    }
    snapshot[key] = entry;
  }
  return Object.keys(snapshot).length > 0 ? Object.freeze(snapshot) : null;
}

export function fleetMemberKey(component: string, instance: string): string {
  return `${FLEET_KEY_PREFIX}${component}:${instance}`;
}

/** `SCAN`/`KEYS` pattern que pega todos os membros e nada mais. */
export const FLEET_KEY_PATTERN = `${FLEET_KEY_PREFIX}*`;

export function serializeFleetMember(member: FleetMember): string {
  return JSON.stringify(member);
}

/**
 * Le uma declaracao do registro. Devolve `null` para qualquer coisa que nao
 * seja um membro reconhecivel — lixo no Redis (chave de outra versao, escrita
 * manual, valor truncado) nao pode virar um membro com campos `undefined` que
 * o veredito depois trataria como "commit desconhecido, mas presente".
 */
export function parseFleetMember(raw: string | null): FleetMember | null {
  if (!raw) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object') return null;
  const record = parsed as Record<string, unknown>;
  const component = text(record.component);
  const role = fleetProcessRole(record.role);
  const instance = text(record.instance);
  const seenAt = text(record.seenAt);
  if (!component || !role || !instance || !seenAt) return null;
  const releaseCapabilities = parseCapabilitySnapshot(
    record.releaseCapabilities,
  );
  return {
    component,
    role,
    instance,
    commit: validCommit(record.commit),
    commitSource: text(record.commitSource) || null,
    builtAt: text(record.builtAt) || null,
    configFingerprint: text(record.configFingerprint) || null,
    migrationHead: text(record.migrationHead) || null,
    schemaFingerprint: text(record.schemaFingerprint) || null,
    tenantGuardMode: tenantGuardMode(record.tenantGuardMode),
    tenantGuardScopeHash: safeScopeHash(record.tenantGuardScopeHash),
    // Ausente fica ausente (membro de build anterior), para o codec continuar
    // sendo ida e volta exata.
    ...(releaseCapabilities ? { releaseCapabilities } : {}),
    startedAt: text(record.startedAt) || seenAt,
    seenAt,
  };
}

function tenantGuardMode(value: unknown): FleetMember['tenantGuardMode'] {
  return value === 'off' ||
    value === 'log' ||
    value === 'canary' ||
    value === 'enforce'
    ? value
    : null;
}

function safeScopeHash(value: unknown): string | null {
  return typeof value === 'string' && /^sha256:[a-f0-9]{64}$/.test(value)
    ? value
    : null;
}

export type FleetProblem =
  | { kind: 'missing'; component: string; detail: string }
  | { kind: 'stale'; component: string; instance: string; detail: string }
  | { kind: 'no-commit'; component: string; instance: string; detail: string }
  | { kind: 'no-schema'; component: string; instance: string; detail: string }
  | { kind: 'commit-drift'; component: string; detail: string }
  | { kind: 'schema-drift'; component: string; detail: string }
  | { kind: 'config-drift'; component: string; detail: string }
  | { kind: 'capability-drift'; component: string; detail: string }
  | {
      kind: 'role-mismatch';
      component: string;
      instance: string;
      detail: string;
    }
  | { kind: 'jobs-unready'; component: string; detail: string }
  | { kind: 'unexpected'; component: string; detail: string };

export type FleetVerdict = {
  /** Todos os membros esperados presentes, frescos e no MESMO commit. */
  ok: boolean;
  /** Commits distintos observados, ordenados. Mais de um = deriva. */
  commits: string[];
  migrationHeads: string[];
  schemaFingerprints: string[];
  /** Chaves de capacidade em que os processos vivos discordam. */
  capabilityDrift: FleetCapabilityDrift[];
  members: FleetMember[];
  problems: FleetProblem[];
  /** Commit unico da frota quando ha exatamente um; `null` caso contrario. */
  commit: string | null;
};

/**
 * O julgamento.
 *
 * DUAS DECISOES QUE NAO SAO OBVIAS:
 *
 * 1. COMPARACAO POR PREFIXO. Um processo pode conhecer o commit completo (40
 *    hex, via RAILWAY_GIT_COMMIT_SHA) e outro so os 12 primeiros (o que a rota
 *    HTTP publica). Comparar as strings cruas acusaria deriva entre dois
 *    processos identicos. Entao a igualdade e "um e prefixo do outro", com piso
 *    de 7 hex — abaixo disso a coincidencia deixa de ser evidencia.
 * 2. AUSENCIA E REPROVACAO. Um componente esperado que nao aparece nao e
 *    "desconhecido": e um processo que nao esta batendo, e portanto nao esta
 *    vivo ou nao esta neste build. Tratar isso como silencio faria a sonda ficar
 *    verde exatamente no caso em que um worker morreu.
 */
export function fleetVerdict(input: {
  members: readonly FleetMember[];
  now: Date;
  roster?: readonly FleetRosterEntry[];
  ttlSeconds?: number;
}): FleetVerdict {
  const roster = input.roster ?? FLEET_ROSTER;
  const ttlSeconds = input.ttlSeconds ?? MEMBER_TTL_SECONDS;
  const nowMs = input.now.getTime();
  const problems: FleetProblem[] = [];

  const fresh: FleetMember[] = [];
  for (const member of input.members) {
    const seenMs = Date.parse(member.seenAt);
    const ageSeconds = Number.isFinite(seenMs)
      ? Math.round((nowMs - seenMs) / 1000)
      : Number.POSITIVE_INFINITY;
    if (ageSeconds > ttlSeconds) {
      // O Redis deveria ter expirado esta chave sozinho. Ver isso significa
      // relogio torto ou TTL nao aplicado — e um membro velho travestido de
      // vivo e pior que membro ausente, porque mente com aparencia de prova.
      problems.push({
        kind: 'stale',
        component: member.component,
        instance: member.instance,
        detail: `declaracao de ${ageSeconds}s atras, acima do TTL de ${ttlSeconds}s — o registro deveria ter expirado sozinho`,
      });
      continue;
    }
    fresh.push(member);
  }

  const byComponent = new Map<string, FleetMember[]>();
  for (const member of fresh) {
    const list = byComponent.get(member.component) ?? [];
    list.push(member);
    byComponent.set(member.component, list);
  }

  for (const entry of roster) {
    if (!byComponent.has(entry.component)) {
      problems.push({
        kind: 'missing',
        component: entry.component,
        detail: `nenhum processo vivo declarando "${entry.component}" (${entry.description}, servico Railway "${entry.railwayService}")`,
      });
    }
  }

  const expected = new Set(roster.map((entry) => entry.component));
  for (const component of byComponent.keys()) {
    if (!expected.has(component)) {
      problems.push({
        kind: 'unexpected',
        component,
        detail: `componente "${component}" esta no registro mas nao no elenco — ou nasceu sem cadastro, ou o cadastro mudou de nome`,
      });
    }
  }

  const expectedRoles = new Map(
    roster.map((entry) => [entry.component, entry.role] as const),
  );
  for (const member of fresh) {
    const expectedRole = expectedRoles.get(member.component);
    if (expectedRole && member.role !== expectedRole) {
      // Durante o handover de deploy a Railway mantem o container antigo vivo
      // ate o novo passar no healthcheck; um build anterior (heartbeat de
      // schema legado, sem role) coexiste por ate TTL+drain. Se um membro
      // FRESCO com o role correto ja cobre o componente, o intruso e ruido de
      // drenagem e nao pode reprovar readiness — senao nenhum deploy futuro
      // completa o aperto de mao (medido em producao, 14/08/2026).
      const covered = fresh.some(
        (other) =>
          other.component === member.component &&
          other.instance !== member.instance &&
          other.role === expectedRole,
      );
      problems.push(
        covered
          ? {
              kind: 'unexpected',
              component: member.component,
              detail: `instancia ${member.instance} com role="${member.role}" coexiste com membro valido do roster — predecessor em drenagem`,
            }
          : {
              kind: 'role-mismatch',
              component: member.component,
              instance: member.instance,
              detail: `componente "${member.component}" declarou role="${member.role}", esperado role="${expectedRole}"`,
            },
      );
    }
  }

  const commits: string[] = [];
  for (const member of fresh) {
    const memberCommit = validCommit(member.commit);
    if (!memberCommit) {
      problems.push({
        kind: 'no-commit',
        component: member.component,
        instance: member.instance,
        detail:
          'processo vivo sem procedencia de build (nem APP_GIT_SHA, nem RAILWAY_GIT_COMMIT_SHA, nem build-info.json)',
      });
      continue;
    }
    if (!commits.some((known) => sameCommit(known, memberCommit))) {
      commits.push(memberCommit);
    }
  }
  commits.sort();

  if (commits.length > 1) {
    const detalhe = fresh
      .filter((member) => member.commit)
      .map((member) => `${member.component}=${member.commit?.slice(0, 12)}`)
      .sort()
      .join(', ');
    problems.push({
      kind: 'commit-drift',
      component: '*',
      detail: `a frota serve ${commits.length} commits distintos ao mesmo tempo: ${detalhe}`,
    });
  }

  const migrationHeads = distinct(
    fresh.map((member) => member.migrationHead).filter(isText),
  );
  const schemaFingerprints = distinct(
    fresh.map((member) => member.schemaFingerprint).filter(isText),
  );
  for (const member of fresh) {
    if (
      !validMigrationHead(member.migrationHead) ||
      !validSchemaFingerprint(member.schemaFingerprint)
    ) {
      problems.push({
        kind: 'no-schema',
        component: member.component,
        instance: member.instance,
        detail: 'processo vivo sem identidade do corpus de migrations',
      });
    }
  }
  if (migrationHeads.length > 1 || schemaFingerprints.length > 1) {
    problems.push({
      kind: 'schema-drift',
      component: '*',
      detail: `a frota diverge em schema: heads=${migrationHeads.join(',') || 'ausente'} fingerprints=${schemaFingerprints.join(',') || 'ausente'}`,
    });
  }

  // Roles diferentes possuem configuracoes diferentes por desenho. A deriva
  // perigosa e entre REPLICAS do mesmo componente, onde uma recebeu painel ou
  // restart diferente da outra.
  for (const [component, members] of byComponent) {
    const fingerprints = distinct(
      members.map((member) => member.configFingerprint).filter(isText),
    );
    if (fingerprints.length > 1) {
      problems.push({
        kind: 'config-drift',
        component,
        detail: `${members.length} replicas de ${component} publicam ${fingerprints.length} fingerprints`,
      });
    }
  }

  // ...mas as CAPACIDADES DE RELEASE nao variam por papel: a mesma regra de
  // aceite, de cobranca e de entrega roda na API e no worker que libera o
  // pedido pago. Divergencia aqui e entre COMPONENTES, nao so replicas (ver
  // `FLEET_CAPABILITY_KEYS`). Fica fora de `isOperationalFleetProblem`, como
  // a deriva de commit: reprova a frota (`ok: false`) sem tocar o SEV1 da
  // metrica a cada troca de variavel em andamento.
  const capabilityDrift = fleetCapabilityDrift(fresh);
  if (capabilityDrift.length > 0) {
    problems.push({
      kind: 'capability-drift',
      component: '*',
      detail: `a frota diverge em capacidades de release: ${capabilityDrift
        .map(
          (entry) =>
            `${entry.key} ${entry.values
              .map((item) => `${item.components.join('+')}=${item.value}`)
              .join(' ')}`,
        )
        .join('; ')}`,
    });
  }

  return {
    ok: problems.length === 0,
    commits,
    migrationHeads,
    schemaFingerprints,
    capabilityDrift,
    members: fresh,
    problems,
    commit: commits.length === 1 ? commits[0] : null,
  };
}

/**
 * Quais problemas do veredito significam INDISPONIBILIDADE OPERACIONAL — um
 * processo que nao esta batendo, uma declaracao velha demais para ser crida,
 * um processo no papel errado. E o subconjunto que a metrica
 * `restaurant_os_dependency_ready{dependency="fleet"}` (alerta
 * `MaWallFleetUnhealthy`) mede.
 *
 * Deriva de commit, schema ou configuracao fica FORA de proposito: durante
 * um rollout a frota serve dois commits por ate TTL+drain, e uma metrica que
 * fosse a 0 nesse intervalo faria todo deploy tocar um SEV1. Deriva reprova
 * a promocao (`/health/fleet` responde `ok: false`), nao a operacao.
 */
export function isOperationalFleetProblem(problem: FleetProblem): boolean {
  return (
    problem.kind === 'missing' ||
    problem.kind === 'stale' ||
    problem.kind === 'role-mismatch'
  );
}

/**
 * O valor da metrica `dependency_ready{fleet}`, numa funcao so.
 *
 * Duas casas emitem a serie — o observador em processo da API
 * (`FleetHealthObserver`, a cada 60 s) e a rota `/health/fleet` — e as duas
 * precisam responder a MESMA pergunta com a MESMA regra; senao a serie
 * oscilaria conforme quem a escreveu por ultimo. Registro nao configurado ou
 * ilegivel conta como indisponivel: sem leitura nao ha prova de frota.
 */
export function fleetOperationalReady(input: {
  configured: boolean;
  error: unknown;
  problems: readonly FleetProblem[];
}): boolean {
  return (
    input.configured &&
    input.error === null &&
    !input.problems.some((problem) => isOperationalFleetProblem(problem))
  );
}

function distinct(values: string[]) {
  return [...new Set(values)].sort();
}

function isText(value: string | null): value is string {
  return typeof value === 'string' && value.length > 0;
}

/**
 * Igualdade de identidade de release. Prefixo e adequado para exibicao humana,
 * nunca para aprovar uma frota: ambos os lados precisam ser SHA completo.
 */
export function sameCommit(left: string, right: string): boolean {
  const a = validCommit(left);
  const b = validCommit(right);
  return a !== null && b !== null && a === b;
}

function validCommit(value: unknown): string | null {
  const candidate = text(value).toLowerCase();
  return /^[0-9a-f]{40}$/.test(candidate) ? candidate : null;
}

function validMigrationHead(value: unknown): string | null {
  const candidate = text(value);
  return /^\d{14}_[a-z0-9_]+$/.test(candidate) ? candidate : null;
}

function validSchemaFingerprint(value: unknown): string | null {
  const candidate = text(value);
  return /^sha256:[0-9a-f]{16}$/.test(candidate) ? candidate : null;
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function fleetProcessRole(value: unknown): FleetProcessRole | null {
  const candidate = text(value);
  return FLEET_PROCESS_ROLES.includes(candidate as FleetProcessRole)
    ? (candidate as FleetProcessRole)
    : null;
}
