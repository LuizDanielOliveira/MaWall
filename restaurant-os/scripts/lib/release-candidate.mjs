import { createHash, randomUUID } from "node:crypto";
import { mkdir, rename, unlink, writeFile } from "node:fs/promises";
import { basename, dirname } from "node:path";

import {
  alterTableActions,
  classifyStatement,
  splitSqlStatements,
} from "./migration-rollback.mjs";
import { versionManifestProblems } from "./release-identity.mjs";

const FULL_SHA = /^[0-9a-f]{40}$/u;
const EXACT_VERSION = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/u;

export const LOCAL_WORKTREE_ALLOWLIST = Object.freeze([
  "restaurant-os/.claude/settings.local.json",
]);

export const BETA_PROFILE = Object.freeze({
  PUBLIC_STOREFRONT: "true",
  PUBLIC_PICKUP: "true",
  PUBLIC_DELIVERY: "false",
  PUBLIC_PIX_ONLINE: "false",
  // Nao e uma escolha comercial como IFOOD_ENABLED: e parede. BLK-CARD-001
  // (provider, KYC, 3DS, antifraude e escopo PCI) e decisao humana pendente,
  // entao producao resolve "false" mesmo se alguem configurar o contrario.
  PUBLIC_CARD_ONLINE: "false",
  // Certificados em 14/08/2026: AI read-only SOMENTE sobre o adapter
  // deterministico (docs/releases/ai01-readonly-certification-2026-08-14.md)
  // e o modulo admin de entregas via DL-01
  // (docs/releases/dl01-certification-2026-08-14.md). O preflight continua
  // recusando credencial/provider de rede de IA e o delivery do link publico.
  AI_MODE: "read-only",
  // ESTES DOIS NAO SAO MAIS UMA PAREDE — SAO UMA ESCOLHA.
  // A trava de compilacao que os zerava em producao saiu em 16/08/2026 por
  // decisao do dono, SEM certificacao INT-01
  // (docs/releases/int01-owner-release-2026-08-16.md). Continuam "false" aqui
  // porque producao NAO tem nenhuma credencial do iFood: ligar sem clientId,
  // clientSecret e merchantId abriria uma tela que falha em toda chamada.
  // No dia em que a credencial existir, estas duas linhas, o
  // docs/releases/rel-00-beta-candidate.json e as variaveis do servico mudam
  // JUNTOS — o ensaio compara o perfil declarado com o que producao serve, e
  // mexer em so um dos lados deixa o gate vermelho contra a realidade.
  IFOOD_ENABLED: "false",
  INTEGRATION_WRITES_ENABLED: "false",
  IMPERSONATION_ENABLED: "false",
  SELF_SERVICE_ONBOARDING: "false",
  DELIVERY_ENABLED: "true",
  PUBLIC_COUPON: "false",
  PUBLIC_ADDRESS_MAP: "false",
});

export const BETA_BRANCH_CAPABILITIES = Object.freeze({
  CASH_CARD_ON_DELIVERY: "per-branch",
});

// Excecoes revisadas para a janela base..candidate. A identidade inclui o
// statement normalizado pelo mesmo parser da policy: qualquer byte semantico
// diferente volta a ser bloqueado. Nunca adicione curingas aqui.
export const REVIEWED_BETA_MIGRATION_EXCEPTIONS = Object.freeze([
  {
    path: "services/api/prisma/migrations/20260812010000_tenant_isolation_public_coupon_relations/migration.sql",
    rule: "drop-constraint",
    statementSha256:
      "92b5d1069c0ca5f08fe2d2f1e4c8dfbe1b1e624ef9a94d8efef0f6200c21bad9",
    rationale:
      "remove FK simples redundante somente depois de ADD e VALIDATE da FK composta tenant-branch com o mesmo CASCADE",
  },
  {
    path: "services/api/prisma/migrations/20260812010000_tenant_isolation_public_coupon_relations/migration.sql",
    rule: "drop-constraint",
    statementSha256:
      "fc395f7db89a46c89f9a0331b574c8b95e22112ef44c854f2c060217a007e1e3",
    rationale:
      "remove FK SET NULL que anularia NO ACTION composta; N-1 nao possui rota de delete de Coupon",
  },
  {
    path: "services/api/prisma/migrations/20260812043000_money01_regionalization_expand/migration.sql",
    rule: "data-write",
    statementSha256:
      "48bd4bc2018eeef8b996a746fe5664626ee8a2672c1d0a3f2ee0c21f9355e8b4",
    rationale:
      "backfill Branch somente a partir da autoridade regional legada, sob lock e na mesma transacao",
  },
  {
    path: "services/api/prisma/migrations/20260812043000_money01_regionalization_expand/migration.sql",
    rule: "function-or-procedure",
    statementSha256:
      "d572f9d977aef5d4f1f8bca5b87c45a872f70d36900af41fa0e3965c5021681b",
    rationale:
      "funcao de espelhamento unidirecional que preserva writers N-1 durante rolling deploy",
  },
  {
    path: "services/api/prisma/migrations/20260812043000_money01_regionalization_expand/migration.sql",
    rule: "function-or-procedure",
    statementSha256:
      "26ea875203c672ae88b6be431ce485fbeb72f09a27b26df436801722f8e74293",
    rationale:
      "trigger de compatibilidade N-1 exercitado pela suite PostgreSQL MONEY-01",
  },
  {
    path: "services/api/prisma/migrations/20260812045000_pub01_public_order_idempotency/migration.sql",
    rule: "data-write",
    statementSha256:
      "3cf25903c2dd98213010c1953ccfe1fdef05be563a4b53a8bc2d69dbcad30a8b",
    rationale:
      "scrub fail-closed transforma receipt publico com bearer em FAILED legado sem abrir a lane retryable versionada",
  },
  {
    path: "services/api/prisma/migrations/20260815060000_backfill_default_floor_objects/migration.sql",
    rule: "data-write",
    statementSha256:
      "bdf016a14c9eb7fdfc4f16aa983ea4173b88e8490aa6bb805b650520e6dcfb19",
    rationale:
      "materializa o FloorObject que faltava nas plantas ATIVAS sem nenhuma linha, so a partir da geometria legada do proprio mapa e de mesa REAL da filial; idempotente pelo guard NOT EXISTS e executado verbatim por default-floor-objects-backfill.integration.spec.ts",
  },
  // PERMISSOES DE DOCUMENTO (document.*). As 9 chaves nasciam de um script
  // manual e nunca de migracao: conta cujo cargo owner foi clonado antes de
  // alguem rodar o script fica sem elas, o dono leva 403 ao imprimir, e como
  // owner e cargo protegido a tela recusa devolver a chave. Sem isto, a tela
  // honesta (que passou a LER o dado em vez de desenhar tudo marcado) exibiria
  // corretamente um buraco que o produto se recusa a fechar.
  {
    path: "services/api/prisma/migrations/20260815130000_document_permissions_backfill/migration.sql",
    rule: "data-write",
    statementSha256:
      "9bc9c3f6bb03c0ec876d394ba4f85711a84ab471a154604e3ea086cf58d51f49",
    rationale:
      "insere as 9 chaves document.* no catalogo GLOBAL de Permission com ids deterministicos, idempotente por ON CONFLICT (key) DO UPDATE apenas de rotulo/modulo",
  },
  {
    path: "services/api/prisma/migrations/20260815130000_document_permissions_backfill/migration.sql",
    rule: "data-write",
    statementSha256:
      "8183592f24b2ec8ca7ea433dc74e82f5354165fdf2e19d17f8a2c7128ad90fad",
    rationale:
      "vincula as chaves de documento SOMENTE aos cargos owner e admin (os que a tela nao deixa corrigir), alcancando tambem a conta-modelo para consertar clones futuros; cargos operacionais ficam de fora de proposito e idempotente por ON CONFLICT DO NOTHING",
  },
  // AUTORIDADE DE CORTESIA (bill.courtesy.apply). Perdoar ate 100% da conta
  // morava dentro de "bill.payment.register", a chave que o garcom precisa ter
  // para receber cartao. As tres escritas abaixo separam as duas autoridades
  // sem interromper turno de ninguem.
  {
    path: "services/api/prisma/migrations/20260815160000_bill_courtesy_authority/migration.sql",
    rule: "data-write",
    statementSha256:
      "8add4a3a9ea39203690243407d241374547fb402a7d2ff0be7a07c0355cd8085",
    rationale:
      "insere a chave nova no catalogo GLOBAL de Permission (sem tenantId no schema), idempotente por ON CONFLICT (key) DO NOTHING",
  },
  {
    path: "services/api/prisma/migrations/20260815160000_bill_courtesy_authority/migration.sql",
    rule: "data-write",
    statementSha256:
      "f39bafe0f3b5604cc229faa4e1ea81b85c376f79f6ade4efe86826babc5de209",
    rationale:
      "compatibilidade: concede a chave nova somente a cargo que JA tinha bill.payment.register, excluindo o cargo de sistema 'waiter' que e o defeito relatado; idempotente por ON CONFLICT (roleId, permissionId) DO NOTHING",
  },
  {
    path: "services/api/prisma/migrations/20260815160000_bill_courtesy_authority/migration.sql",
    rule: "data-write",
    statementSha256:
      "9a3be5abeb14101982e1613bd84b77696958971269ad132b5279b870e96a2826",
    rationale:
      "renomeia o rotulo da chave antiga, que passou a abranger menos do que dizia na tela de Cargos; guardado pelo proprio WHERE, reexecucao nao atualiza linha",
  },
  // AJUSTE NEGATIVO DE CAIXA. A checagem de 20260812044000 exigia
  // `amountCents BETWEEN 1 AND 1e8` para TODO CashMovement, e o dominio grava
  // valor NEGATIVO no ADJUSTMENT que reduz o esperado. "Reduzir esperado"
  // morria em erro cru do PostgreSQL desde 12/08/2026. O DROP abaixo so existe
  // porque PostgreSQL nao tem ALTER CONSTRAINT para CHECK: o par DROP+ADD roda
  // na MESMA transacao e o nome nao muda.
  {
    path: "services/api/prisma/migrations/20260815170000_money01_cash_adjustment_signed_amount/migration.sql",
    rule: "drop-constraint",
    statementSha256:
      "49e6764aed66916ccd9c700fad733368b86e607ccc68ab15d9598461d8648990",
    rationale:
      "derruba a checagem MONEY-01 de CashMovement so para recria-la com o MESMO nome na mesma transacao, em versao estritamente mais forte: os demais tipos seguem em 1..1e8 e o ADJUSTMENT ganha o sinal do delta e perde o zero",
  },
]);

export const RELEASE_SERVICES = Object.freeze([
  "api",
  "db-backup",
  "db-backup-watchdog",
  "kafka-consumer",
  "menu",
  "redpanda",
  "synthetic-monitor",
  "web",
  "worker",
  "worker-analytics",
  "worker-outbound",
]);

/**
 * Extrai somente versoes exatas do contrato versionado. Faixas como `>=22`
 * tornariam duas maquinas diferentes igualmente "aprovadas", eliminando a
 * reprodutibilidade que este gate existe para criar.
 */
export function parseExpectedToolchain(packageJson) {
  const node = String(packageJson?.engines?.node ?? "").trim();
  const packageManager = String(packageJson?.packageManager ?? "").trim();
  const pnpm = packageManager.match(/^pnpm@([^+]+)(?:\+.+)?$/u)?.[1] ?? "";
  if (!EXACT_VERSION.test(node)) {
    throw new Error(
      `package.json engines.node deve declarar versao exata; recebido ${JSON.stringify(node)}`,
    );
  }
  if (!EXACT_VERSION.test(pnpm)) {
    throw new Error(
      `package.json packageManager deve declarar pnpm em versao exata; recebido ${JSON.stringify(packageManager)}`,
    );
  }
  return { node, pnpm };
}

export function toolchainProblems({ expected, actual }) {
  const problems = [];
  if (actual.node !== expected.node) {
    problems.push(
      `Node ${actual.node || "ausente"}; esperado exatamente ${expected.node}`,
    );
  }
  if (actual.pnpm !== expected.pnpm) {
    problems.push(
      `pnpm ${actual.pnpm || "ausente"}; esperado exatamente ${expected.pnpm}`,
    );
  }
  return problems;
}

export function candidateIdentityProblems({
  candidateSha,
  candidateBranch,
  actualSha,
  actualBranch,
}) {
  const problems = [];
  if (!FULL_SHA.test(String(candidateSha ?? ""))) {
    problems.push(
      "--candidate-sha deve ser um SHA completo de 40 hex minusculos",
    );
  } else if (candidateSha !== actualSha) {
    problems.push(`candidate SHA ${candidateSha} diverge do HEAD ${actualSha}`);
  }
  if (!String(candidateBranch ?? "").trim()) {
    problems.push("--candidate-branch e obrigatorio");
  } else if (candidateBranch !== actualBranch) {
    problems.push(
      `candidate branch ${JSON.stringify(candidateBranch)} diverge da branch atual ${JSON.stringify(actualBranch)}`,
    );
  }
  return problems;
}

/**
 * Parser propositalmente pequeno para `git status --porcelain=v1`. O gate usa
 * caminhos ASCII conhecidos e desliga quotePath no comando; renames conservam
 * origem e destino para que mover um arquivo PARA a allowlist nao esconda a
 * origem modificada.
 */
export function parseGitStatus(output) {
  return String(output ?? "")
    .split(/\r?\n/u)
    .filter(Boolean)
    .map((line) => {
      const status = line.slice(0, 2);
      const payload = line.slice(3);
      const paths = payload.includes(" -> ")
        ? payload.split(" -> ").map(normalizeGitPath)
        : [normalizeGitPath(payload)];
      return { status, paths };
    });
}

export function worktreeProblems(
  entries,
  allowlist = LOCAL_WORKTREE_ALLOWLIST,
) {
  const allowed = new Set(allowlist);
  const problems = [];
  for (const entry of entries) {
    const explicitlyAllowed =
      entry.status === "??" &&
      entry.paths.length === 1 &&
      allowed.has(entry.paths[0]);
    if (!explicitlyAllowed) {
      problems.push(
        `${entry.status || "??"} ${entry.paths.join(" -> ")} nao esta na allowlist local`,
      );
    }
  }
  return problems;
}

export function candidateManifestProblems(manifest) {
  const problems = [];
  if (!plainObject(manifest)) return ["manifesto deve ser um objeto JSON"];

  exactKeys(
    manifest,
    [
      "betaProfile",
      "branchCapabilities",
      "candidate",
      "releaseId",
      "runtimePrerequisites",
      "schema",
      "schemaVersion",
      "services",
    ],
    "manifesto",
    problems,
  );
  if (manifest.schemaVersion !== 1) {
    problems.push("schemaVersion deve ser 1");
  }

  if (!plainObject(manifest.schema)) {
    problems.push("schema deve ser um objeto");
  } else {
    exactKeys(
      manifest.schema,
      ["migrationCount", "migrationHead", "schemaFingerprint"],
      "schema",
      problems,
    );
    if (
      !/^\d{14}_[a-z0-9_]+$/u.test(String(manifest.schema.migrationHead ?? ""))
    ) {
      problems.push("schema.migrationHead deve identificar a ultima migration");
    }
    if (
      !/^sha256:[0-9a-f]{16}$/u.test(
        String(manifest.schema.schemaFingerprint ?? ""),
      )
    ) {
      problems.push("schema.schemaFingerprint deve ser sha256:<16 hex>");
    }
    if (
      !Number.isInteger(manifest.schema.migrationCount) ||
      manifest.schema.migrationCount < 1
    ) {
      problems.push("schema.migrationCount deve ser inteiro positivo");
    }
  }
  if (!/^[a-z0-9][a-z0-9-]{2,63}$/u.test(String(manifest.releaseId ?? ""))) {
    problems.push("releaseId deve ser um identificador humano em kebab-case");
  }

  if (!plainObject(manifest.runtimePrerequisites)) {
    problems.push("runtimePrerequisites deve ser um objeto");
  } else {
    exactKeys(
      manifest.runtimePrerequisites,
      ["PUBLIC_STORE_ENABLED"],
      "runtimePrerequisites",
      problems,
    );
    if (manifest.runtimePrerequisites.PUBLIC_STORE_ENABLED !== "true") {
      problems.push(
        'runtimePrerequisites.PUBLIC_STORE_ENABLED deve ser "true" para compatibilidade N-1',
      );
    }
  }

  if (!plainObject(manifest.branchCapabilities)) {
    problems.push("branchCapabilities deve ser um objeto");
  } else {
    exactKeys(
      manifest.branchCapabilities,
      Object.keys(BETA_BRANCH_CAPABILITIES),
      "branchCapabilities",
      problems,
    );
    for (const [capability, expected] of Object.entries(
      BETA_BRANCH_CAPABILITIES,
    )) {
      if (manifest.branchCapabilities[capability] !== expected) {
        problems.push(
          `branchCapabilities.${capability} deve ser ${JSON.stringify(expected)}`,
        );
      }
    }
  }

  if (!plainObject(manifest.candidate)) {
    problems.push("candidate deve ser um objeto");
  } else {
    exactKeys(
      manifest.candidate,
      ["baseSha", "branch", "shaBinding"],
      "candidate",
      problems,
    );
    if (!FULL_SHA.test(String(manifest.candidate.baseSha ?? ""))) {
      problems.push("candidate.baseSha deve ser SHA completo");
    }
    if (!String(manifest.candidate.branch ?? "").trim()) {
      problems.push("candidate.branch e obrigatoria");
    }
    if (manifest.candidate.shaBinding !== "operator-supplied-full-sha") {
      problems.push(
        'candidate.shaBinding deve ser "operator-supplied-full-sha"',
      );
    }
  }

  if (!plainObject(manifest.betaProfile)) {
    problems.push("betaProfile deve ser um objeto");
  } else {
    exactKeys(
      manifest.betaProfile,
      Object.keys(BETA_PROFILE),
      "betaProfile",
      problems,
    );
    for (const [flag, expected] of Object.entries(BETA_PROFILE)) {
      if (manifest.betaProfile[flag] !== expected) {
        problems.push(
          `betaProfile.${flag} deve ser ${JSON.stringify(expected)}; recebido ${JSON.stringify(manifest.betaProfile[flag])}`,
        );
      }
    }
  }

  if (!plainObject(manifest.services)) {
    problems.push("services deve ser um objeto");
  } else {
    exactKeys(manifest.services, RELEASE_SERVICES, "services", problems);
    for (const service of RELEASE_SERVICES) {
      validateService(
        service,
        manifest.services[service],
        manifest.candidate?.baseSha,
        problems,
      );
    }
  }
  return problems;
}

/**
 * Liga o snapshot aos nomes que o backend realmente trata como kill switches.
 * A fonte TypeScript e lida no proprio SHA candidato; regex ancora em duas
 * colunas para capturar apenas as propriedades de primeiro nivel do objeto.
 */
export function canonicalCapabilityKeyProblems({ source, manifestProfile }) {
  const block = String(source ?? "").match(
    /export const RELEASE_CAPABILITY_DEFINITIONS\s*=\s*\{([\s\S]*?)^\}\s+as const;/mu,
  )?.[1];
  if (!block) {
    return ["catalogo RELEASE_CAPABILITY_DEFINITIONS nao foi encontrado"];
  }
  const sourceKeys = [...block.matchAll(/^  ([A-Z][A-Z0-9_]+):/gmu)].map(
    (match) => match[1],
  );
  const manifestKeys = plainObject(manifestProfile)
    ? Object.keys(manifestProfile)
    : [];
  if (
    [...sourceKeys].sort().join("\n") !== [...manifestKeys].sort().join("\n")
  ) {
    return [
      `flags do manifesto ${JSON.stringify(manifestKeys.sort())} divergem do catalogo canonico ${JSON.stringify(sourceKeys.sort())}`,
    ];
  }
  return [];
}

/**
 * Inspeciona apenas migrations que entraram na janela base..candidate. O
 * parser e o mesmo do ensaio de rollback, inclusive a quebra de ALTER TABLE
 * multiacao que ja encontrou inversos pela metade no corpus real.
 *
 * O resultado nunca carrega SQL cru: evidence de release nao e lugar para
 * dados literais de backfill ou comentarios acidentalmente sensiveis.
 */
export function migrationPolicyFindings(files) {
  const findings = [];
  for (const file of files) {
    const entries = splitSqlStatements(file.sql)
      .flatMap((statement) => alterTableActions(statement) ?? [statement])
      .map(classifyStatement);
    for (const entry of entries) {
      if (!blocksBetaMigration(entry)) continue;
      const statementSha256 = createHash("sha256")
        .update(entry.statement, "utf8")
        .digest("hex");
      if (
        REVIEWED_BETA_MIGRATION_EXCEPTIONS.some(
          (exception) =>
            exception.path === file.path &&
            exception.rule === entry.rule &&
            exception.statementSha256 === statementSha256,
        )
      ) {
        continue;
      }
      findings.push({
        path: file.path,
        rule: entry.rule,
        statementSha256,
        reason: migrationFindingReason(entry),
      });
    }
  }
  return findings;
}

export function migrationHistoryProblems(nameStatusOutput) {
  return String(nameStatusOutput ?? "")
    .split(/\r?\n/u)
    .filter(Boolean)
    .map((line) => `migration historica alterada, removida ou renomeada: ${line}`);
}

export function strictVersionIdentityProblems(
  manifest,
  { expectedService, expectedCommit },
) {
  const problems = versionManifestProblems(manifest, { expectedService });
  if (!plainObject(manifest)) return problems;
  if (manifest.commit === null || manifest.commit === undefined) {
    problems.push("commit nulo e proibido em release candidate strict");
  } else if (manifest.commit !== expectedCommit) {
    problems.push(
      `commit ${JSON.stringify(manifest.commit)} diverge do candidate SHA ${expectedCommit}`,
    );
  }
  return [...new Set(problems)];
}

/** Defesa em profundidade. O evidence usa campos curados, e esta funcao ainda
 * redige qualquer mensagem de erro antes de persisti-la. */
export function sanitizeEvidenceText(value) {
  return String(value ?? "")
    .replace(
      /\b([a-z][a-z0-9+.-]*:\/\/)[^\s/@:]+:[^\s/@]+@/giu,
      "$1[REDACTED]@",
    )
    .replace(
      /\b([A-Z0-9_]*(?:TOKEN|SECRET|PASSWORD|PASSWD|API_KEY|DATABASE_URL)[A-Z0-9_]*)\s*=\s*(?:"[^"]*"|'[^']*'|[^\s]+)/giu,
      "$1=[REDACTED]",
    )
    .replace(
      /\b(?:sk|tk)\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/gu,
      "[REDACTED_TOKEN]",
    )
    .replace(/\bBearer\s+[A-Za-z0-9._~-]{12,}/giu, "Bearer [REDACTED]")
    .slice(0, 500);
}

export async function writeJsonAtomic(target, value) {
  const directory = dirname(target);
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const temporary = `${directory}/.${basename(target)}.${process.pid}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporary, `${JSON.stringify(value, null, 2)}\n`, {
      encoding: "utf8",
      mode: 0o600,
    });
    await rename(temporary, target);
  } catch (error) {
    await unlink(temporary).catch(() => undefined);
    throw error;
  }
}

function validateService(service, value, baseSha, problems) {
  if (!plainObject(value)) {
    problems.push(`services.${service} deve ser um objeto`);
    return;
  }
  exactKeys(
    value,
    ["platform", "rollbackTarget"],
    `services.${service}`,
    problems,
  );
  if (value.platform !== "railway") {
    problems.push(`services.${service}.platform deve ser "railway"`);
  }
  if (!plainObject(value.rollbackTarget)) {
    problems.push(`services.${service}.rollbackTarget deve ser um objeto`);
    return;
  }
  exactKeys(
    value.rollbackTarget,
    ["deploymentId", "deploymentIdState", "gitSha"],
    `services.${service}.rollbackTarget`,
    problems,
  );
  if (!FULL_SHA.test(String(value.rollbackTarget.gitSha ?? ""))) {
    problems.push(
      `services.${service}.rollbackTarget.gitSha deve ser SHA completo`,
    );
  } else if (value.rollbackTarget.gitSha !== baseSha) {
    problems.push(
      `services.${service}.rollbackTarget.gitSha deve coincidir com candidate.baseSha`,
    );
  }
  if (value.rollbackTarget.deploymentId !== null) {
    problems.push(
      `services.${service}.rollbackTarget.deploymentId deve ser null ate inventario externo verificado`,
    );
  }
  if (value.rollbackTarget.deploymentIdState !== "EXTERNAL_INVENTORY_PENDING") {
    problems.push(
      `services.${service}.rollbackTarget.deploymentIdState deve declarar EXTERNAL_INVENTORY_PENDING`,
    );
  }
}

function blocksBetaMigration(entry) {
  const definitelyBlocked = new Set([
    "alter-column-type",
    "alter-type-add-value",
    "do-block",
    "drop-column",
    "drop-constraint",
    "drop-default",
    "drop-index",
    "drop-routine",
    "drop-table",
    "function-or-procedure",
    "rename",
    "desconhecido",
  ]);
  if (definitelyBlocked.has(entry.rule)) return true;
  if (entry.rule === "data-write") return true;
  return /^DROP\b|\bDROP\s+(?:COLUMN|CONSTRAINT|DEFAULT|NOT\s+NULL)\b/iu.test(
    entry.statement,
  );
}

function migrationFindingReason(entry) {
  if (
    ["do-block", "function-or-procedure", "desconhecido"].includes(entry.rule)
  ) {
    return "efeito nao demonstravelmente aditivo; revisao explicita obrigatoria";
  }
  if (entry.rule === "data-write") {
    return "escrita de dados exige excecao exata e revisada no candidato beta";
  }
  return "operacao destrutiva, irreversivel ou incompativel com N-1";
}

function normalizeGitPath(value) {
  return String(value).replaceAll("\\", "/");
}

function plainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function exactKeys(value, expected, label, problems) {
  const actual = plainObject(value) ? Object.keys(value).sort() : [];
  const wanted = [...expected].sort();
  if (actual.join("\n") !== wanted.join("\n")) {
    problems.push(
      `${label} tem chaves ${JSON.stringify(actual)}; esperado exatamente ${JSON.stringify(wanted)}`,
    );
  }
}
