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
const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;

export const LOCAL_WORKTREE_ALLOWLIST = Object.freeze([
  "restaurant-os/.claude/settings.local.json",
]);

export const BETA_PROFILE = Object.freeze({
  PUBLIC_STOREFRONT: "true",
  PUBLIC_PICKUP: "true",
  PUBLIC_DELIVERY: "false",
  PUBLIC_PIX_ONLINE: "false",
  // Cartao esta em BLOCKED_EXTERNAL_CONTRACT (provider, KYC, 3DS, antifraude
  // e escopo PCI); Pix/iFood/writes permanecem paredes de certificacao. Em
  // ambos os casos producao resolve "false" ate a prova correspondente.
  PUBLIC_CARD_ONLINE: "false",
  // O link publico ainda nao foi revalidado no mesmo SHA.
  PUBLIC_VOUCHER_ON_DELIVERY: "false",
  // Certificados em 14/08/2026: AI read-only SOMENTE sobre o adapter
  // deterministico (docs/releases/ai01-readonly-certification-2026-08-14.md)
  // e o modulo admin de entregas via DL-01
  // (docs/releases/dl01-certification-2026-08-14.md). O preflight continua
  // recusando credencial/provider de rede de IA e o delivery do link publico.
  AI_MODE: "read-only",
  // INT-01 nao foi certificado. A auditoria de 20/08/2026 restaurou o
  // stop-ship: decisao de risco e credencial ausente nao substituem homologacao
  // nem evidence same-SHA de provider real.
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

/**
 * Estado desejado do ensaio integral. Ele nao e o perfil beta e nunca e lido
 * pelo runtime de producao: serve para tornar visivel, em um unico contrato,
 * quais superficies precisam funcionar juntas no sandbox antes de W9.
 */
export const FULL_CAPABILITY_SANDBOX_CAPABILITIES = Object.freeze({
  PUBLIC_STOREFRONT: "true",
  PUBLIC_PICKUP: "true",
  PUBLIC_DELIVERY: "true",
  PUBLIC_PIX_ONLINE: "true",
  PUBLIC_CARD_ONLINE: "true",
  PUBLIC_VOUCHER_ON_DELIVERY: "true",
  AI_MODE: "autonomous",
  IFOOD_ENABLED: "true",
  INTEGRATION_WRITES_ENABLED: "true",
  IMPERSONATION_ENABLED: "true",
  SELF_SERVICE_ONBOARDING: "true",
  DELIVERY_ENABLED: "true",
  PUBLIC_COUPON: "true",
  PUBLIC_ADDRESS_MAP: "true",
});

export const FULL_CAPABILITY_REQUIRED_ADAPTERS = Object.freeze([
  "ai",
  "billing",
  "captcha",
  "card",
  "delivery",
  "edge-print",
  "fiscal",
  "geocoding",
  "ifood",
  "integration-event-publisher",
  "mail",
  "media-storage",
  "pix",
  "tef",
]);

const SANDBOX_ADAPTER_MODES = new Set([
  "REAL_SANDBOX",
  "MISSING",
  "DISABLED",
  "FAKE",
  "MANUAL",
  "SHADOW",
  "DETERMINISTIC",
  "NOOP",
]);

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
  // ENUMS ADITIVOS POS-BASE. PostgreSQL nao remove estes valores de modo
  // simples; por isso cada statement e preso por digest e pela condicao que
  // impede writers novos durante a convivencia com N-1.
  {
    path: "services/api/prisma/migrations/20260816120000_recibo_da_secao_do_catalogo/migration.sql",
    rule: "alter-type-add-value",
    statementSha256:
      "e18b593c1d6cb1f921dcf29fa7da70f6c84e9758aa6bb628b8019eebe3fae417",
    rationale:
      "adiciona somente CREATE_CATALOG_CATEGORY ao diario, sem default ou backfill; o writer sincrono existe, mas a porta CatalogPublicationController permanece atras de INTEGRATION_WRITES_ENABLED hard-off durante N-1",
  },
  {
    path: "services/api/prisma/migrations/20260817230000_pix_online_metodo_proprio/migration.sql",
    rule: "alter-type-add-value",
    statementSha256:
      "377e37f995a4d6e427b0140cb0a3cb27c3338885bbc1d594cc720a7355d02e47",
    rationale:
      "adiciona PIX_ONLINE sem default nem backfill; PUBLIC_PIX_ONLINE barra tanto o fluxo publico quanto o registro central de pagamentos durante N-1",
  },
  {
    path: "services/api/prisma/migrations/20260818010000_vale_refeicao_no_link/migration.sql",
    rule: "alter-type-add-value",
    statementSha256:
      "a8a5df359faaecd5f5786220aa0d07c97e4e87a763779dae6556a8e5b426ba7f",
    rationale:
      "adiciona VOUCHER_ON_DELIVERY sem tocar linhas existentes; PUBLIC_VOUCHER_ON_DELIVERY e a politica da filial precisam estar ligadas e a global fica hard-off durante N-1",
  },
  {
    path: "services/api/prisma/migrations/20260818020000_cartao_online_no_link/migration.sql",
    rule: "alter-type-add-value",
    statementSha256:
      "dba7d8cb53b5acf8d8f72fb4ed293561029ac412649ee606790529735762bc8b",
    rationale:
      "adiciona CARD_ONLINE a PaymentMethod sem default ou backfill; PUBLIC_CARD_ONLINE barra fluxo publico e registro central antes da certificacao",
  },
  {
    path: "services/api/prisma/migrations/20260818020000_cartao_online_no_link/migration.sql",
    rule: "alter-type-add-value",
    statementSha256:
      "2e59d53aaf382b6b5a14c41b1af0e6bed1935a333781e7a0cd55522189c6ca41",
    rationale:
      "adiciona CARD_ONLINE a PublicOrderPaymentIntent sem default ou backfill; o mesmo stop-ship de cartao impede a intencao nova durante convivencia com N-1",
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

export const PROMOTION_BLOCKER_CODES = Object.freeze([
  "FULL_CAPABILITY_SANDBOX_BLOCKED",
  "PROGRAM_GATES_INCONCLUSIVE",
  "PROGRAM_TRUTH_EXTERNAL_ATTESTATION_MISSING",
  "RAILWAY_INVENTORY_AUTHENTICATED_PARTIAL",
  "REQUIRED_SERVICE_ABSENT",
  "ROLLBACK_TARGETS_NOT_ALL_EXECUTABLE",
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
      "migrationPolicy",
      "promotion",
      "railwayInventoryBinding",
      "releaseId",
      "runtimePrerequisites",
      "schemaActual",
      "schemaVersion",
      "services",
    ],
    "manifesto",
    problems,
  );
  if (manifest.schemaVersion !== 2) {
    problems.push("schemaVersion deve ser 2");
  }

  if (!plainObject(manifest.schemaActual)) {
    problems.push("schemaActual deve ser um objeto");
  } else {
    exactKeys(
      manifest.schemaActual,
      [
        "datamodelFingerprint",
        "migrationCount",
        "migrationHead",
        "schemaFingerprint",
        "source",
      ],
      "schemaActual",
      problems,
    );
    if (manifest.schemaActual.source !== "candidate-tree") {
      problems.push('schemaActual.source deve ser "candidate-tree"');
    }
    if (
      !/^\d{14}_[a-z0-9_]+$/u.test(
        String(manifest.schemaActual.migrationHead ?? ""),
      )
    ) {
      problems.push(
        "schemaActual.migrationHead deve identificar a ultima migration",
      );
    }
    if (
      !/^sha256:[0-9a-f]{16}$/u.test(
        String(manifest.schemaActual.schemaFingerprint ?? ""),
      )
    ) {
      problems.push("schemaActual.schemaFingerprint deve ser sha256:<16 hex>");
    }
    if (
      !/^sha256:[0-9a-f]{64}$/u.test(
        String(manifest.schemaActual.datamodelFingerprint ?? ""),
      )
    ) {
      problems.push(
        "schemaActual.datamodelFingerprint deve ser sha256:<64 hex>",
      );
    }
    if (
      !Number.isInteger(manifest.schemaActual.migrationCount) ||
      manifest.schemaActual.migrationCount < 1
    ) {
      problems.push("schemaActual.migrationCount deve ser inteiro positivo");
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
      ["branch", "shaBinding"],
      "candidate",
      problems,
    );
    if (!String(manifest.candidate.branch ?? "").trim()) {
      problems.push("candidate.branch e obrigatoria");
    }
    if (manifest.candidate.shaBinding !== "operator-supplied-full-sha") {
      problems.push(
        'candidate.shaBinding deve ser "operator-supplied-full-sha"',
      );
    }
  }

  if (!plainObject(manifest.migrationPolicy)) {
    problems.push("migrationPolicy deve ser um objeto");
  } else {
    exactKeys(
      manifest.migrationPolicy,
      ["baseSha"],
      "migrationPolicy",
      problems,
    );
    if (!FULL_SHA.test(String(manifest.migrationPolicy.baseSha ?? ""))) {
      problems.push("migrationPolicy.baseSha deve ser SHA completo");
    }
  }

  if (!plainObject(manifest.railwayInventoryBinding)) {
    problems.push("railwayInventoryBinding deve ser um objeto");
  } else {
    exactKeys(
      manifest.railwayInventoryBinding,
      ["path", "sha256", "state"],
      "railwayInventoryBinding",
      problems,
    );
    if (
      manifest.railwayInventoryBinding.path !==
      "restaurant-os/docs/releases/rel-00-railway-inventory-2026-08-20.json"
    ) {
      problems.push(
        "railwayInventoryBinding.path diverge do inventario canonico",
      );
    }
    if (
      !/^sha256:[0-9a-f]{64}$/u.test(
        String(manifest.railwayInventoryBinding.sha256 ?? ""),
      )
    ) {
      problems.push("railwayInventoryBinding.sha256 deve ser sha256:<64 hex>");
    }
    if (
      !["AUTHENTICATED_PARTIAL", "AUTHENTICATED_COMPLETE"].includes(
        manifest.railwayInventoryBinding.state,
      )
    ) {
      problems.push("railwayInventoryBinding.state e invalido");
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
      validateService(service, manifest.services[service], problems);
    }
  }

  if (!plainObject(manifest.promotion)) {
    problems.push("promotion deve ser um objeto");
  } else {
    exactKeys(
      manifest.promotion,
      ["blockerCodes", "decision", "promotionEligible", "waivers"],
      "promotion",
      problems,
    );
    const blockers = Array.isArray(manifest.promotion.blockerCodes)
      ? manifest.promotion.blockerCodes
      : [];
    if (!Array.isArray(manifest.promotion.blockerCodes)) {
      problems.push("promotion.blockerCodes deve ser um array");
    } else if (
      blockers.some(
        (code) =>
          typeof code !== "string" || !PROMOTION_BLOCKER_CODES.includes(code),
      ) ||
      new Set(blockers).size !== blockers.length ||
      blockers.join("\n") !== [...blockers].sort().join("\n")
    ) {
      problems.push(
        "promotion.blockerCodes deve conter apenas codigos reconhecidos, unicos e ordenados",
      );
    }
    if (!Array.isArray(manifest.promotion.waivers)) {
      problems.push("promotion.waivers deve ser um array");
    } else if (manifest.promotion.waivers.length > 0) {
      problems.push(
        "promotion.waivers deve permanecer vazio; waiver silencioso e proibido",
      );
    }
    if (blockers.length > 0) {
      if (manifest.promotion.decision !== "NO_GO") {
        problems.push("promotion com blocker deve declarar decision NO_GO");
      }
      if (manifest.promotion.promotionEligible !== false) {
        problems.push(
          "promotion com blocker deve declarar promotionEligible=false",
        );
      }
    } else if (
      manifest.promotion.decision !== "PENDING_FINAL_GATES" ||
      manifest.promotion.promotionEligible !== false
    ) {
      problems.push(
        "promotion sem blocker ainda deve aguardar W9 com PENDING_FINAL_GATES",
      );
    }
  }
  return problems;
}

/**
 * Valida o perfil FULL_CAPABILITY_SANDBOX sem transformar ausencia em waiver.
 * Adapter diferente de REAL_SANDBOX precisa aparecer nominalmente como
 * blocker, e qualquer blocker obriga NO_GO/promotionEligible=false.
 */
export function fullCapabilitySandboxProblems(profile) {
  const problems = [];
  if (!plainObject(profile)) return ["perfil sandbox deve ser um objeto JSON"];
  exactKeys(
    profile,
    [
      "adapters",
      "blockingAdapters",
      "capabilities",
      "decision",
      "environment",
      "profileId",
      "promotionEligible",
      "schemaVersion",
      "status",
    ],
    "perfil sandbox",
    problems,
  );
  if (profile.schemaVersion !== 1) {
    problems.push("perfil sandbox schemaVersion deve ser 1");
  }
  if (profile.profileId !== "FULL_CAPABILITY_SANDBOX") {
    problems.push(
      'perfil sandbox profileId deve ser "FULL_CAPABILITY_SANDBOX"',
    );
  }
  if (profile.environment !== "sandbox") {
    problems.push('perfil sandbox environment deve ser "sandbox"');
  }

  if (!plainObject(profile.capabilities)) {
    problems.push("perfil sandbox capabilities deve ser um objeto");
  } else {
    exactKeys(
      profile.capabilities,
      Object.keys(FULL_CAPABILITY_SANDBOX_CAPABILITIES),
      "perfil sandbox capabilities",
      problems,
    );
    for (const [name, expected] of Object.entries(
      FULL_CAPABILITY_SANDBOX_CAPABILITIES,
    )) {
      if (profile.capabilities[name] !== expected) {
        problems.push(
          `perfil sandbox capabilities.${name} deve ser ${JSON.stringify(expected)}`,
        );
      }
    }
  }

  const computedBlockers = [];
  if (!plainObject(profile.adapters)) {
    problems.push("perfil sandbox adapters deve ser um objeto");
  } else {
    exactKeys(
      profile.adapters,
      FULL_CAPABILITY_REQUIRED_ADAPTERS,
      "perfil sandbox adapters",
      problems,
    );
    for (const name of FULL_CAPABILITY_REQUIRED_ADAPTERS) {
      const adapter = profile.adapters[name];
      if (!plainObject(adapter)) {
        problems.push(`perfil sandbox adapters.${name} deve ser um objeto`);
        computedBlockers.push(name);
        continue;
      }
      exactKeys(
        adapter,
        ["evidenceId", "mode"],
        `perfil sandbox adapters.${name}`,
        problems,
      );
      if (!SANDBOX_ADAPTER_MODES.has(adapter.mode)) {
        problems.push(`perfil sandbox adapters.${name}.mode e invalido`);
      }
      if (adapter.mode === "REAL_SANDBOX") {
        if (
          typeof adapter.evidenceId !== "string" ||
          adapter.evidenceId.trim().length < 8
        ) {
          problems.push(
            `perfil sandbox adapters.${name} REAL_SANDBOX exige evidenceId`,
          );
        }
        problems.push(
          `perfil sandbox adapters.${name} REAL_SANDBOX exige receipt externo; schemaVersion 1 nao pode promover evidenceId declarativo`,
        );
      } else {
        computedBlockers.push(name);
        if (adapter.evidenceId !== null) {
          problems.push(
            `perfil sandbox adapters.${name} bloqueado deve usar evidenceId null`,
          );
        }
      }
    }
  }

  const declaredBlockers = Array.isArray(profile.blockingAdapters)
    ? [...profile.blockingAdapters]
    : [];
  if (!Array.isArray(profile.blockingAdapters)) {
    problems.push("perfil sandbox blockingAdapters deve ser um array");
  } else if (
    declaredBlockers.some((name) => typeof name !== "string") ||
    new Set(declaredBlockers).size !== declaredBlockers.length ||
    declaredBlockers.join("\n") !== [...declaredBlockers].sort().join("\n")
  ) {
    problems.push(
      "perfil sandbox blockingAdapters deve conter nomes unicos e ordenados",
    );
  }
  const expectedBlockers = [...computedBlockers].sort();
  if (declaredBlockers.join("\n") !== expectedBlockers.join("\n")) {
    problems.push(
      `perfil sandbox blockingAdapters diverge dos adapters nao reais: esperado ${JSON.stringify(expectedBlockers)}`,
    );
  }
  if (expectedBlockers.length > 0) {
    if (profile.status !== "BLOCKED") {
      problems.push(
        "perfil sandbox com adapter bloqueado deve declarar status BLOCKED",
      );
    }
    if (profile.decision !== "NO_GO") {
      problems.push("perfil sandbox com adapter bloqueado deve declarar NO_GO");
    }
    if (profile.promotionEligible !== false) {
      problems.push(
        "perfil sandbox com adapter bloqueado deve declarar promotionEligible=false",
      );
    }
  } else if (
    profile.status !== "READY_FOR_FINAL_GATES" ||
    profile.decision !== "PENDING_FINAL_GATES" ||
    profile.promotionEligible !== false
  ) {
    problems.push(
      "perfil sandbox sem blocker ainda deve aguardar W9 com status READY_FOR_FINAL_GATES, PENDING_FINAL_GATES e promotionEligible=false",
    );
  }
  return problems;
}

export function railwayInventoryProblems(
  inventory,
  { expectedEnvironment = "production" } = {},
) {
  const problems = [];
  if (!plainObject(inventory))
    return ["inventario Railway deve ser um objeto JSON"];
  exactKeys(
    inventory,
    [
      "capturedAt",
      "environment",
      "project",
      "repositoryHead",
      "schemaVersion",
      "services",
      "source",
      "state",
    ],
    "inventario Railway",
    problems,
  );
  if (inventory.schemaVersion !== 1) {
    problems.push("inventario Railway schemaVersion deve ser 1");
  }
  if (inventory.source !== "railway-authenticated-cli-read-only") {
    problems.push("inventario Railway source e invalida");
  }
  if (!FULL_SHA.test(String(inventory.repositoryHead ?? ""))) {
    problems.push("inventario Railway repositoryHead deve ser SHA completo");
  }
  if (
    !["AUTHENTICATED_PARTIAL", "AUTHENTICATED_COMPLETE"].includes(
      inventory.state,
    )
  ) {
    problems.push("inventario Railway state e invalido");
  }
  if (
    inventory.capturedAt !== null &&
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/u.test(
      String(inventory.capturedAt),
    )
  ) {
    problems.push("inventario Railway capturedAt deve ser ISO UTC ou null");
  }
  validateInventoryScope("project", inventory.project, problems);
  validateInventoryScope("environment", inventory.environment, problems);
  if (inventory.project?.name !== "zoological-energy") {
    problems.push(
      'inventario Railway project.name deve ser "zoological-energy"',
    );
  }
  if (inventory.environment?.name !== expectedEnvironment) {
    problems.push(
      `inventario Railway environment.name deve ser ${JSON.stringify(expectedEnvironment)}`,
    );
  }
  if (
    inventory.state === "AUTHENTICATED_COMPLETE" &&
    (inventory.capturedAt === null ||
      inventory.project?.id === null ||
      inventory.environment?.id === null)
  ) {
    problems.push(
      "inventario Railway AUTHENTICATED_COMPLETE exige timestamp e IDs de projeto/ambiente",
    );
  }

  if (!plainObject(inventory.services)) {
    problems.push("inventario Railway services deve ser um objeto");
  } else {
    exactKeys(
      inventory.services,
      RELEASE_SERVICES,
      "inventario Railway services",
      problems,
    );
    for (const service of RELEASE_SERVICES) {
      validateInventoryService(service, inventory.services[service], problems);
      const observed = inventory.services[service];
      if (
        inventory.state === "AUTHENTICATED_COMPLETE" &&
        observed?.observationState !== "ABSENT" &&
        (observed?.railwayServiceId === null ||
          observed?.railwayServiceName === null)
      ) {
        problems.push(
          `inventario Railway AUTHENTICATED_COMPLETE exige identidade do servico ${service}`,
        );
      }
    }
  }
  return problems;
}

/**
 * Prende candidato, bytes do inventario e perfil full-capability sem confundir
 * integridade local com elegibilidade de promocao. Estados bloqueados sao
 * aceitos somente quando aparecem nominalmente em promotion.blockerCodes.
 */
export function candidateInventoryBindingProblems({
  manifest,
  inventory,
  inventoryText,
  sandboxProfile,
}) {
  const problems = [];
  const inventoryBytes = byteSourceBuffer(inventoryText);
  const actualHash = inventoryBytes
    ? `sha256:${createHash("sha256").update(inventoryBytes).digest("hex")}`
    : null;
  if (actualHash === null) {
    problems.push("railwayInventoryBinding.bytes invalidos");
  } else if (manifest?.railwayInventoryBinding?.sha256 !== actualHash) {
    problems.push(
      `railwayInventoryBinding.sha256 diverge dos bytes versionados: atual=${actualHash}`,
    );
  }
  if (manifest?.railwayInventoryBinding?.state !== inventory?.state) {
    problems.push("railwayInventoryBinding.state diverge do inventario");
  }

  const derivedBlockers = new Set([
    "PROGRAM_GATES_INCONCLUSIVE",
    "PROGRAM_TRUTH_EXTERNAL_ATTESTATION_MISSING",
  ]);
  if ((sandboxProfile?.blockingAdapters ?? []).length > 0) {
    derivedBlockers.add("FULL_CAPABILITY_SANDBOX_BLOCKED");
  }
  if (inventory?.state === "AUTHENTICATED_PARTIAL") {
    derivedBlockers.add("RAILWAY_INVENTORY_AUTHENTICATED_PARTIAL");
  }
  for (const service of RELEASE_SERVICES) {
    const observed = inventory?.services?.[service];
    const rollback = manifest?.services?.[service]?.rollback;
    if (rollback?.strategy === "RETAIN") {
      if (
        rollback.targetRef !== null ||
        observed?.observationState !== "NO_GIT_DEPLOYMENT"
      ) {
        problems.push(
          `services.${service}.rollback RETAIN diverge do inventario Railway`,
        );
      }
      continue;
    }
    const target = observed?.[rollback?.targetRef];
    if (observed?.observationState === "ABSENT") {
      derivedBlockers.add("REQUIRED_SERVICE_ABSENT");
    }
    if (observed?.observationState === "BUILD_ONLY" || !plainObject(target)) {
      derivedBlockers.add("ROLLBACK_TARGETS_NOT_ALL_EXECUTABLE");
    }
  }
  const expected = [...derivedBlockers].sort();
  const declared = Array.isArray(manifest?.promotion?.blockerCodes)
    ? manifest.promotion.blockerCodes
    : [];
  if (declared.join("\n") !== expected.join("\n")) {
    problems.push(
      `promotion.blockerCodes diverge do estado derivado: esperado ${JSON.stringify(expected)}`,
    );
  }
  return problems;
}

function byteSourceBuffer(source) {
  if (typeof source === "string") return Buffer.from(source, "utf8");
  if (!ArrayBuffer.isView(source)) return null;
  return Buffer.from(source.buffer, source.byteOffset, source.byteLength);
}

function validateInventoryScope(label, value, problems) {
  if (!plainObject(value)) {
    problems.push(`inventario Railway ${label} deve ser um objeto`);
    return;
  }
  exactKeys(value, ["id", "name"], `inventario Railway ${label}`, problems);
  if (typeof value.name !== "string" || value.name.trim() === "") {
    problems.push(`inventario Railway ${label}.name e obrigatorio`);
  }
  if (value.id !== null && !UUID.test(String(value.id))) {
    problems.push(`inventario Railway ${label}.id deve ser UUID ou null`);
  }
}

function validateInventoryService(service, value, problems) {
  if (!plainObject(value)) {
    problems.push(`inventario Railway services.${service} deve ser um objeto`);
    return;
  }
  exactKeys(
    value,
    [
      "currentDeployment",
      "observationState",
      "previousSuccessfulDeployment",
      "railwayServiceId",
      "railwayServiceName",
    ],
    `inventario Railway services.${service}`,
    problems,
  );
  if (
    value.railwayServiceName !== null &&
    (typeof value.railwayServiceName !== "string" ||
      value.railwayServiceName.trim() === "")
  ) {
    problems.push(
      `inventario Railway services.${service}.railwayServiceName e invalido`,
    );
  }
  if (
    value.railwayServiceId !== null &&
    !UUID.test(String(value.railwayServiceId))
  ) {
    problems.push(
      `inventario Railway services.${service}.railwayServiceId deve ser UUID ou null`,
    );
  }
  const state = value.observationState;
  if (
    ![
      "DEPLOYMENT_SUCCESS",
      "BUILD_ONLY",
      "NO_GIT_DEPLOYMENT",
      "ABSENT",
    ].includes(state)
  ) {
    problems.push(
      `inventario Railway services.${service}.observationState e invalido`,
    );
  }
  if (["DEPLOYMENT_SUCCESS", "BUILD_ONLY"].includes(state)) {
    validateDeploymentRecord(
      `inventario Railway services.${service}.currentDeployment`,
      value.currentDeployment,
      problems,
    );
    validateDeploymentRecord(
      `inventario Railway services.${service}.previousSuccessfulDeployment`,
      value.previousSuccessfulDeployment,
      problems,
    );
  } else if (
    value.currentDeployment !== null ||
    value.previousSuccessfulDeployment !== null
  ) {
    problems.push(
      `inventario Railway services.${service} ${state} deve ter deployments null`,
    );
  }
}

function validateDeploymentRecord(label, value, problems) {
  if (!plainObject(value)) {
    problems.push(`${label} deve ser um objeto`);
    return;
  }
  exactKeys(value, ["deploymentId", "gitSha"], label, problems);
  if (!UUID.test(String(value.deploymentId ?? ""))) {
    problems.push(`${label}.deploymentId deve ser UUID`);
  }
  if (!FULL_SHA.test(String(value.gitSha ?? ""))) {
    problems.push(`${label}.gitSha deve ser SHA completo`);
  }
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
    .map(
      (line) => `migration historica alterada, removida ou renomeada: ${line}`,
    );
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

function validateService(service, value, problems) {
  if (!plainObject(value)) {
    problems.push(`services.${service} deve ser um objeto`);
    return;
  }
  exactKeys(value, ["platform", "rollback"], `services.${service}`, problems);
  if (value.platform !== "railway") {
    problems.push(`services.${service}.platform deve ser "railway"`);
  }
  if (!plainObject(value.rollback)) {
    problems.push(`services.${service}.rollback deve ser um objeto`);
    return;
  }
  exactKeys(
    value.rollback,
    ["strategy", "targetRef"],
    `services.${service}.rollback`,
    problems,
  );
  if (value.rollback.strategy === "RETAIN") {
    if (service !== "redpanda" || value.rollback.targetRef !== null) {
      problems.push(
        `services.${service}.rollback RETAIN so e valido para redpanda com targetRef null`,
      );
    }
  } else if (value.rollback.strategy === "REDEPLOY_OBSERVED_DEPLOYMENT") {
    if (
      !["currentDeployment", "previousSuccessfulDeployment"].includes(
        value.rollback.targetRef,
      )
    ) {
      problems.push(
        `services.${service}.rollback.targetRef deve referenciar deployment observado`,
      );
    }
  } else {
    problems.push(`services.${service}.rollback.strategy e invalida`);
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
