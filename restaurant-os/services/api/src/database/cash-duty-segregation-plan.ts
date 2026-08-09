/**
 * PLANEJADOR DA SEGREGACAO DE FUNCAO NO CAIXA -- puro, sem banco.
 *
 * POR QUE ISTO EXISTE. A migracao 20260807230000_cash_register_duty_segregation
 * partiu `cash_register.manage` em tres chaves (manage / withdraw / adjust) e,
 * DE PROPOSITO, concedeu `withdraw` e `adjust` a todo cargo que ja tinha
 * `manage`. Isso foi a escolha certa para nao interromper turno nenhum no
 * deploy, e ela deixou uma pendencia declarada: em conta que ja existia, quem
 * fecha o caixa continua podendo sangrar e ajustar. Conta NOVA ja nasce
 * segregada (`FACTORY_WITHHELD_PERMISSIONS` retem `cash_register.adjust` do
 * cargo Caixa quando `clone-template-roles` copia a conta-modelo).
 *
 * O QUE ESTE ARQUIVO NAO E. Nao e uma migracao. Quem perde qual poder e decisao
 * do dono de CADA conta -- um `DO $$` silencioso numa migracao tiraria a
 * sangria do unico operador de um restaurante no meio do expediente, sem que
 * ninguem tivesse pedido. Aqui mora so o JULGAMENTO: dada a matriz atual de
 * cargos, o que seria revogado, o que seria preservado e o que exige uma
 * palavra do dono antes de qualquer escrita.
 *
 * TRES REGRAS QUE O PLANO OBEDECE:
 *
 *   1. SO REVOGA. Nenhuma linha deste arquivo concede chave a cargo nenhum. Uma
 *      ferramenta operacional que tambem concede vira um caminho lateral para
 *      ampliar autoridade sem passar pela tela de Cargos.
 *   2. POSTURA DE FABRICA E A PROPOSTA PADRAO, nao um decreto. Sem `--role`, o
 *      alvo e exatamente o que uma conta criada hoje receberia: cargo de
 *      sistema alinhado ao par SEED_ROLES/FACTORY_WITHHELD_PERMISSIONS. Cargo
 *      que o dono criou tem postura DESCONHECIDA e nunca entra por inferencia.
 *   3. NAO ORFANA UM DEVER. Se o plano deixaria a conta sem NENHUM cargo com
 *      usuario capaz de sangrar (ou de ajustar), a revogacao daquela chave e
 *      bloqueada e vira aviso. O caso real: restaurante de uma pessoa so, onde
 *      o unico cargo com gente e o Caixa -- ali "segregar" e trancar a porta.
 *      So sai do bloqueio com `--confirm-no-holder=<chave>`, digitado por quem
 *      leu o aviso.
 */
import { FACTORY_WITHHELD_PERMISSIONS, SEED_ROLES } from '../auth/rbac-catalog';

export const CASH_MANAGE_KEY = 'cash_register.manage';
export const CASH_WITHDRAW_KEY = 'cash_register.withdraw';
export const CASH_ADJUST_KEY = 'cash_register.adjust';

/** As duas chaves que esta ferramenta pode tirar. `manage` nunca sai. */
export const REVOCABLE_CASH_KEYS = [
  CASH_WITHDRAW_KEY,
  CASH_ADJUST_KEY,
] as const;

export type RevocableCashKey = (typeof REVOCABLE_CASH_KEYS)[number];

/** As tres chaves da gaveta -- o recorte que a matriz mostra. */
export const CASH_DUTY_KEYS: readonly string[] = [
  CASH_MANAGE_KEY,
  ...REVOCABLE_CASH_KEYS,
];

export function isRevocableCashKey(value: string): value is RevocableCashKey {
  return (REVOCABLE_CASH_KEYS as readonly string[]).includes(value);
}

/**
 * As chaves revogaveis que a FABRICA concede a este cargo -- `null` quando o
 * cargo nao existe no catalogo de sistema.
 *
 * `null` nao e "nenhuma": e "nao sei". A diferenca importa, porque tratar
 * desconhecido como vazio faria o plano revogar tudo de todo cargo que o dono
 * criou com as proprias maos.
 */
export function factoryCashPosture(
  roleKey: string,
): readonly RevocableCashKey[] | null {
  const seed = SEED_ROLES.find((candidate) => candidate.key === roleKey);
  if (!seed) return null;
  const withheld: readonly string[] =
    FACTORY_WITHHELD_PERMISSIONS[roleKey] ?? [];
  return REVOCABLE_CASH_KEYS.filter(
    (key) => seed.permissions.includes(key) && !withheld.includes(key),
  );
}

export type CashRoleSnapshot = {
  id: string;
  /** Chave do cargo (`cashier`, `manager`, ou a que o dono criou). */
  key: string;
  name: string;
  isSystem: boolean;
  /** Quantos usuarios estao NESTE cargo. Zero muda o julgamento do orfao. */
  userCount: number;
  /** As chaves de caixa que o cargo tem HOJE (subconjunto de CASH_DUTY_KEYS). */
  cashKeys: readonly string[];
};

export type CashTenantSnapshot = {
  id: string;
  slug: string;
  name: string;
  roles: readonly CashRoleSnapshot[];
};

export type CashSegregationSelection = {
  /** Chaves elegiveis. Padrao: as duas. */
  keys: readonly RevocableCashKey[];
  /** Cargos nomeados pelo dono. Vazio = usar a postura de fabrica. */
  roleKeys: readonly string[];
  /** Chaves cuja orfandade o dono confirmou por escrito. */
  confirmedNoHolder: readonly RevocableCashKey[];
};

export const DEFAULT_SELECTION: CashSegregationSelection = {
  keys: REVOCABLE_CASH_KEYS,
  roleKeys: [],
  confirmedNoHolder: [],
};

export type RevocationOrigin = 'factory-posture' | 'owner-selected';

export type CashRevocation = {
  tenantId: string;
  tenantSlug: string;
  roleId: string;
  roleKey: string;
  roleName: string;
  permissionKey: RevocableCashKey;
  /** Usuarios que perdem o poder junto com o cargo. */
  userCount: number;
  origin: RevocationOrigin;
};

export type CashRevocationBlock = {
  permissionKey: RevocableCashKey;
  reason: string;
  /** O que teria sido revogado se o dono confirmasse. */
  withheld: readonly CashRevocation[];
};

export type CashRoleRow = {
  roleId: string;
  roleKey: string;
  roleName: string;
  isSystem: boolean;
  userCount: number;
  manage: boolean;
  withdraw: boolean;
  adjust: boolean;
  /** `null` = cargo criado pela conta; a fabrica nao tem opiniao sobre ele. */
  posture: readonly RevocableCashKey[] | null;
  held: readonly RevocableCashKey[];
  /** O que o plano tira deste cargo (ja descontado o que ficou bloqueado). */
  proposed: readonly RevocableCashKey[];
};

export type CashTenantPlan = {
  tenantId: string;
  tenantSlug: string;
  tenantName: string;
  roles: readonly CashRoleRow[];
  revocations: readonly CashRevocation[];
  blocked: readonly CashRevocationBlock[];
  warnings: readonly string[];
};

/**
 * O julgamento inteiro, por conta. Nao toca banco, nao le argv, nao imprime:
 * recebe a fotografia e devolve o que mudaria.
 */
export function planCashSegregation(
  tenant: CashTenantSnapshot,
  selection: CashSegregationSelection = DEFAULT_SELECTION,
): CashTenantPlan {
  const warnings: string[] = [];
  const byOwner = selection.roleKeys.length > 0;

  for (const requested of selection.roleKeys) {
    if (!tenant.roles.some((role) => role.key === requested)) {
      warnings.push(
        `--role=${requested} nao existe na conta ${tenant.slug}: nenhuma chave foi planejada para ele.`,
      );
    }
  }

  const candidates: CashRevocation[] = [];

  for (const role of tenant.roles) {
    const held = REVOCABLE_CASH_KEYS.filter((key) =>
      role.cashKeys.includes(key),
    );
    if (held.length === 0) continue;

    const posture = factoryCashPosture(role.key);

    if (byOwner) {
      if (!selection.roleKeys.includes(role.key)) continue;
      for (const key of held) {
        if (!selection.keys.includes(key)) continue;
        candidates.push(revocation(tenant, role, key, 'owner-selected'));
      }
      continue;
    }

    if (posture === null) {
      // Postura desconhecida: o produto nao reescreve o RBAC que o cliente
      // montou. Ele aparece na matriz e o dono decide com `--role`.
      warnings.push(
        `Cargo "${role.name}" (chave ${role.key}) foi criado nesta conta e tem ` +
          `${held.join(', ')}. A fabrica nao tem postura para ele: o dono precisa ` +
          `nomea-lo com --role=${role.key} para que perca alguma chave.`,
      );
      continue;
    }

    for (const key of held) {
      if (!selection.keys.includes(key)) continue;
      if (posture.includes(key)) continue;
      candidates.push(revocation(tenant, role, key, 'factory-posture'));
    }
  }

  // GUARDA DO ULTIMO PORTADOR. Medida sobre cargo COM USUARIO: a pergunta
  // operacional e "amanha alguem consegue sangrar?", nao "existe uma linha de
  // RolePermission em algum cargo vazio?".
  const blocked: CashRevocationBlock[] = [];
  const revocations: CashRevocation[] = [];
  const survivors = new Set(candidates);

  for (const key of REVOCABLE_CASH_KEYS) {
    const planned = candidates.filter(
      (candidate) => candidate.permissionKey === key,
    );
    if (planned.length === 0) continue;

    const staffedHolders = tenant.roles.filter(
      (role) => role.userCount > 0 && role.cashKeys.includes(key),
    );
    if (staffedHolders.length === 0) continue;

    const losing = new Set(planned.map((candidate) => candidate.roleId));
    const survivingHolders = staffedHolders.filter(
      (role) => !losing.has(role.id),
    );
    if (survivingHolders.length > 0) continue;

    if (selection.confirmedNoHolder.includes(key)) {
      warnings.push(
        `CONFIRMADO PELO DONO: apos esta execucao nenhum cargo com usuario da conta ` +
          `${tenant.slug} tera ${key}.`,
      );
      continue;
    }

    for (const candidate of planned) survivors.delete(candidate);
    const nomes = staffedHolders
      .map((role) => `"${role.name}"`)
      .sort()
      .join(', ');
    blocked.push({
      permissionKey: key,
      reason:
        `Revogar ${key} deixaria a conta ${tenant.slug} sem NENHUM cargo com usuario ` +
        `capaz desse ato (hoje so ${nomes}). Nada foi revogado desta chave. Se e ` +
        `mesmo isso que o dono quer, repita com --confirm-no-holder=${key}.`,
      withheld: planned,
    });
    warnings.push(
      `BLOQUEADO: ${key} nao foi revogado na conta ${tenant.slug} -- deixaria ninguem ` +
        `com esse poder. Veja o motivo no relatorio.`,
    );
  }

  for (const candidate of candidates) {
    if (survivors.has(candidate)) revocations.push(candidate);
  }

  const roles = tenant.roles.map((role) => describeRole(role, revocations));

  return {
    tenantId: tenant.id,
    tenantSlug: tenant.slug,
    tenantName: tenant.name,
    roles,
    revocations,
    blocked,
    warnings,
  };
}

function revocation(
  tenant: CashTenantSnapshot,
  role: CashRoleSnapshot,
  permissionKey: RevocableCashKey,
  origin: RevocationOrigin,
): CashRevocation {
  return {
    tenantId: tenant.id,
    tenantSlug: tenant.slug,
    roleId: role.id,
    roleKey: role.key,
    roleName: role.name,
    permissionKey,
    userCount: role.userCount,
    origin,
  };
}

function describeRole(
  role: CashRoleSnapshot,
  revocations: readonly CashRevocation[],
): CashRoleRow {
  const held = REVOCABLE_CASH_KEYS.filter((key) => role.cashKeys.includes(key));
  return {
    roleId: role.id,
    roleKey: role.key,
    roleName: role.name,
    isSystem: role.isSystem,
    userCount: role.userCount,
    manage: role.cashKeys.includes(CASH_MANAGE_KEY),
    withdraw: held.includes(CASH_WITHDRAW_KEY),
    adjust: held.includes(CASH_ADJUST_KEY),
    // A postura de fabrica aparece na matriz mesmo quando o dono nomeou os
    // cargos: e a referencia contra a qual ele esta decidindo.
    posture: factoryCashPosture(role.key),
    held,
    proposed: revocations
      .filter((item) => item.roleId === role.id)
      .map((item) => item.permissionKey),
  };
}

/* ------------------------------------------------------------------ *
 * RELATORIO -- a evidencia que o dono assina antes do --execute
 * ------------------------------------------------------------------ */

export type CashSegregationReportMeta = {
  /** Alvo resolvido, ja sem credencial (vem de describeDestructivePlan). */
  target: string;
  generatedAt: Date;
  executed: boolean;
  selection: CashSegregationSelection;
  /** Preenchido apos a escrita: quantas linhas sairam de fato. */
  applied?: { revoked: number; alreadyAbsent: number; sessionsReset: number };
};

const SIM = 'sim';
const NAO = '-';

/**
 * Markdown copiavel. E de proposito que ele nao usa acento: esta saida nasce no
 * terminal e viaja por e-mail; um relatorio de autoridade nao pode chegar ao
 * dono com o texto embaralhado pela pagina de codigo do console.
 */
export function renderCashSegregationReport(
  plans: readonly CashTenantPlan[],
  meta: CashSegregationReportMeta,
): string {
  const linhas: string[] = [];
  const modo = meta.executed ? 'EXECUCAO' : 'DIAGNOSTICO (nada foi escrito)';

  linhas.push('# Matriz de segregacao de funcao no caixa');
  linhas.push('');
  linhas.push(`- Alvo: ${meta.target}`);
  linhas.push(`- Gerado em: ${meta.generatedAt.toISOString()}`);
  linhas.push(`- Modo: ${modo}`);
  linhas.push(
    `- Chaves elegiveis: ${meta.selection.keys.join(', ') || 'nenhuma'}`,
  );
  linhas.push(
    `- Cargos alvo: ${
      meta.selection.roleKeys.length > 0
        ? meta.selection.roleKeys.join(', ') + ' (escolha do dono)'
        : 'postura de fabrica (cargo de sistema alinhado ao que uma conta nova recebe)'
    }`,
  );
  if (meta.selection.confirmedNoHolder.length > 0) {
    linhas.push(
      `- Orfandade confirmada pelo dono: ${meta.selection.confirmedNoHolder.join(', ')}`,
    );
  }
  if (meta.applied) {
    linhas.push(
      `- Aplicado: ${meta.applied.revoked} revogacao(oes), ` +
        `${meta.applied.alreadyAbsent} ja ausente(s), ` +
        `${meta.applied.sessionsReset} sessao(oes) derrubada(s)`,
    );
  }
  linhas.push('');

  if (plans.length === 0) {
    linhas.push('Nenhuma conta encontrada para o alvo informado.');
    return linhas.join('\n');
  }

  for (const plan of plans) {
    linhas.push(`## Conta \`${plan.tenantSlug}\` -- ${plan.tenantName}`);
    linhas.push('');
    linhas.push(
      '| Cargo | Chave | Usuarios | manage | withdraw | adjust | Postura de fabrica | Mudanca |',
    );
    linhas.push('| --- | --- | ---: | :---: | :---: | :---: | --- | --- |');
    // O que ficou retido pela guarda entra na propria linha do cargo: uma
    // matriz que diz "mantem" onde a verdade e "seria revogado, mas nao pode"
    // esconde justamente a decisao que o dono precisa tomar.
    const retido = new Set(
      plan.blocked.flatMap((block) =>
        block.withheld.map((item) => `${item.roleId}:${item.permissionKey}`),
      ),
    );
    for (const role of plan.roles) {
      linhas.push(
        `| ${role.roleName} | \`${role.roleKey}\` | ${role.userCount} | ` +
          `${role.manage ? SIM : NAO} | ${role.withdraw ? SIM : NAO} | ` +
          `${role.adjust ? SIM : NAO} | ${describePosture(role)} | ` +
          `${describeChange(role, retido)} |`,
      );
    }
    linhas.push('');

    if (plan.revocations.length === 0) {
      linhas.push(
        plan.blocked.length > 0
          ? 'Nada sera revogado nesta conta: a mudanca possivel esta bloqueada pela guarda abaixo.'
          : 'Nada a revogar nesta conta com a selecao atual.',
      );
    } else {
      linhas.push('Revogacoes planejadas:');
      for (const item of plan.revocations) {
        linhas.push(
          `- \`${item.permissionKey}\` sai de **${item.roleName}** ` +
            `(\`${item.roleKey}\`, ${item.userCount} usuario(s)) -- origem: ${item.origin}`,
        );
      }
    }
    linhas.push('');

    for (const block of plan.blocked) {
      linhas.push(`> BLOQUEADO -- \`${block.permissionKey}\`: ${block.reason}`);
      linhas.push('');
    }

    const avisos = plan.warnings.filter(
      (warning) => !warning.startsWith('BLOQUEADO:'),
    );
    if (avisos.length > 0) {
      linhas.push('Avisos:');
      for (const warning of avisos) linhas.push(`- ${warning}`);
      linhas.push('');
    }
  }

  const totalRevogacoes = plans.reduce(
    (total, plan) => total + plan.revocations.length,
    0,
  );
  const totalBloqueios = plans.reduce(
    (total, plan) => total + plan.blocked.length,
    0,
  );
  linhas.push('## Resumo');
  linhas.push('');
  linhas.push(`- Contas analisadas: ${plans.length}`);
  linhas.push(`- Revogacoes planejadas: ${totalRevogacoes}`);
  linhas.push(
    `- Chaves bloqueadas pela guarda do ultimo portador: ${totalBloqueios}`,
  );
  linhas.push('');

  if (!meta.executed && totalRevogacoes > 0) {
    linhas.push(
      'Este relatorio e a evidencia que o dono aprova por escrito ANTES do `--execute`. ' +
        'Nenhuma linha acima foi gravada.',
    );
    linhas.push('');
  }

  return linhas.join('\n');
}

function describePosture(role: CashRoleRow): string {
  if (role.posture === null) return 'desconhecida (cargo da conta)';
  if (role.posture.length === 0) return 'nenhuma chave revogavel';
  return role.posture.map((key) => `\`${key}\``).join(' + ');
}

function describeChange(
  role: CashRoleRow,
  retido: ReadonlySet<string>,
): string {
  const bloqueadas = role.held.filter((key) =>
    retido.has(`${role.roleId}:${key}`),
  );
  const partes = [
    ...role.proposed.map((key) => `revogar \`${key}\``),
    ...bloqueadas.map((key) => `BLOQUEADO \`${key}\``),
  ];
  return partes.length === 0 ? 'mantem' : partes.join(', ');
}
