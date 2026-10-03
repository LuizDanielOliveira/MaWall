/**
 * Gate de isolamento do storefront público — baseline ZERO.
 *
 * O gate global (`check:tenant-query-scoping`) trabalha com catraca: aceita a
 * dívida herdada de centenas de consultas sem escopo e só impede que ela cresça.
 * Isso é razoável para código que já existia. Não é razoável aqui.
 *
 * `services/api/src/public-store/**` é a única superfície do sistema onde o
 * tenant vem de ENTRADA DO VISITANTE (o slug na URL) em vez do JWT. Uma consulta
 * sem escopo aqui não é dívida técnica: é o cardápio, o preço ou o pedido de
 * outro restaurante entregue a um estranho. Então este módulo não tem catraca —
 * tem zero.
 *
 * Três regras:
 *
 *   1. Toda chamada Prisma precisa de `tenantId` E `branchId` DENTRO do
 *      container que decide o escopo: `where` para ler/atualizar/apagar, `data`
 *      para criar, os dois para `upsert` — como PROPRIEDADE do primeiro nível
 *      do literal (ou dentro de `AND`), lida da árvore e não do texto: chave
 *      em ramo `OR`/`NOT`, em comentário ou como valor de string não escopa
 *      nada (29/09/2026, revisão adversarial da onda 0). Exceção única e
 *      nomeada: o resolvedor de slug, que por definição consulta ANTES de
 *      saber qual é o tenant.
 *
 *   2. Nenhum `include:` ou `select:` de relação. O guard de runtime do Prisma
 *      só inspeciona linhas de TOPO do resultado — um registro trazido por
 *      `include` viaja como filho e passa direto. Ler cada tabela numa consulta
 *      própria e cruzar em memória custa pouco e não depende dessa lacuna.
 *
 *   3. Varredura global (a que atravessa tenants de propósito) só existe se
 *      estiver ESCRITA À MÃO em `GLOBAL_SWEEP_ALLOWLIST`, com motivo — e mesmo
 *      declarada, só pode LER as chaves de escopo.
 *
 * POR QUE A REGRA 1 FALA DE CONTAINER, E NÃO DO ARGUMENTO INTEIRO. A versão
 * anterior perguntava `argsText.includes('tenantId')` sobre o texto bruto de
 * TODOS os argumentos. Isso é casamento de substring, não análise de escopo: a
 * consulta
 *
 *     publicOrderTicket.findMany({
 *       where: { status: 'PENDING_REVIEW' },
 *       select: { tenantId: true, branchId: true,
 *                 customerName: true, customerPhone: true },
 *     })
 *
 * passava com nota máxima — as duas palavras aparecem no `select` — e devolvia
 * nome e telefone de cliente de TODOS os tenants. Rodado contra o gate antigo:
 * `22 arquivos, 42 queries analisadas, 0 violacoes`. O `where`, que é o que
 * realmente decide o escopo, nunca era olhado.
 *
 * AUTOTESTE. O gate roda os próprios casos de prova antes de varrer o módulo
 * (incluindo a consulta acima). Um gate de isolamento que não demonstra pegar o
 * vazamento que ele existe para pegar é um verde sem conteúdo — foi exatamente
 * assim que este arquivo passou a ser citado como prova de algo que ele não
 * verificava.
 */
import { readdirSync, readFileSync, statSync, existsSync } from "node:fs";
import { join, relative } from "node:path";
import process from "node:process";
import ts from "typescript";

// `decodeURIComponent` antes do replace: `URL#pathname` vem percent-encoded, e
// sem isto um checkout debaixo de "C:\Users\Joao Silva\" vira ".../Joao%20Silva"
// e o gate morre com ENOENT apontando para um caminho que existe.
const ROOT = decodeURIComponent(
  new URL("..", import.meta.url).pathname,
).replace(/^\/([A-Za-z]:)/, "$1");
const MODULE_DIR = join(ROOT, "services", "api", "src", "public-store");
const CONTRACT_PATH = join(
  ROOT,
  "services",
  "api",
  "prisma",
  "tenant-isolation.contract.json",
);

/**
 * O ÚNICO arquivo autorizado a consultar sem tenant conhecido. Ele traduz slug
 * -> (tenantId, branchId) e é o que estabelece o escopo para todo o resto; se
 * ele mesmo exigisse escopo, seria impossível resolver a loja.
 *
 * A exceção é por ARQUIVO e não por chamada de propósito: concentra num lugar
 * revisável a única query cega do módulo.
 */
const RESOLVER_FILE = "public-store-resolver.service.ts";

/**
 * VARREDURAS GLOBAIS AUTORIZADAS — lista fechada, escrita à mão.
 *
 * Um job de manutenção precisa descobrir em QUAIS filiais existe trabalho antes
 * de poder trabalhar filial por filial. Essa descoberta atravessa tenants por
 * definição. O que ela NÃO pode é ler conteúdo: a autorização vale apenas
 * enquanto a consulta lê exclusivamente `tenantId`/`branchId` (verificado
 * abaixo em `sweepReadsOnlyScopeKeys`), e vale por (arquivo, modelo, operação)
 * — mover a consulta de arquivo, trocar de modelo ou trocar `groupBy` por
 * `findMany` invalida a entrada e o gate volta a reprovar.
 *
 * Entrada que não casa com nenhuma consulta também reprova: allowlist morta é
 * permissão que ninguém está usando e que o próximo vai herdar de graça.
 */
const GLOBAL_SWEEP_ALLOWLIST = [
  {
    file: "services/api/src/public-store/public-order-expiry.service.ts",
    model: "PublicOrderTicket",
    operation: "groupBy",
    reason:
      "Descoberta das varreduras de ticket deste arquivo, e todas têm a mesma forma: " +
      "precisam saber QUAIS (tenant, filial) têm trabalho antes de processar cada " +
      "uma com escopo explícito. `expireDue` procura ticket vencido; " +
      "`releaseStrandedPaid` procura ticket retido cuja cobrança já foi paga — o " +
      "pedido que o cliente pagou e que ninguém entregou à loja — e, desde " +
      "02/09/2026, também o ticket já liberado cujo aviso não saiu " +
      "(`releaseEffectsPendingAt` mais velho que a carência): a liberação commitou " +
      "e o processo morreu antes do efeito. Todas leem apenas as chaves de escopo " +
      "e a contagem; o trabalho roda uma filial por vez.",
  },
  {
    file: "services/api/src/public-store/public-order-expiry.service.ts",
    model: "PaymentCharge",
    operation: "groupBy",
    reason:
      "A TERCEIRA varredura do arquivo, e ela existe por um buraco medido em " +
      "produção: o trilho do cartão não tinha conciliação nenhuma. Ele liquidava " +
      "só na resposta síncrona da cobrança, então `in_process`, um soluço de rede " +
      "ou um 5xx deixavam a cobrança PENDING para sempre — e o ticket do pedido " +
      "RETIDO junto, invisível na fila, na cozinha e na lista. O cliente pagou, a " +
      'tela dele dizia "aguardando a confirmação da loja", e a loja nunca soube ' +
      "que ele existia. `reconcileStuckPublicOrderCharges` (cartão E Pix desde " +
      "27/08/2026) descobre QUAIS (tenant, filial) têm cobrança de link presa; lê " +
      "apenas as chaves de escopo e a contagem, e reconsulta o provedor uma " +
      "filial por vez, com escopo explícito.",
  },
  // ── Onda 1b / B3 — clube de pontos e avaliacoes (29/09/2026) ──────────────
  {
    file: "services/api/src/public-store/loyalty/loyalty.service.ts",
    model: "PublicOrderTicket",
    operation: "groupBy",
    reason:
      "A descoberta da varredura de GANHO do clube (`sweepEarn`, job loyalty.reconcile): " +
      "QUAIS (tenant, filial) tem ticket ACEITO vinculado a conta e revisado na ultima " +
      "semana. Le so as chaves de escopo e a contagem; o trabalho (ler tickets, pedidos, " +
      "corridas e creditar) roda uma filial por vez com tenantId + branchId literais. " +
      "E a rede que garante o credito enquanto o gancho da transicao terminal nao esta ligado.",
  },
  {
    file: "services/api/src/public-store/loyalty/loyalty.service.ts",
    model: "RefundIntent",
    operation: "groupBy",
    reason:
      "A descoberta da varredura de REVERSAO (`sweepReverse`): QUAIS (tenant, filial) tem " +
      "estorno de ticket do link concluido (SUCCEEDED/REFUNDED) nos ultimos 30 dias. " +
      "SO LEITURA da tabela do trilho de pagamento congelado — nada em payments/** e " +
      "tocado; le so as chaves de escopo e a contagem, e reverte uma filial por vez.",
  },
  {
    file: "services/api/src/public-store/loyalty/loyalty.service.ts",
    model: "LoyaltyProgram",
    operation: "findMany",
    reason:
      "A descoberta da varredura de EXPIRACAO por inatividade (`sweepExpire`): QUAIS " +
      "tenants tem clube ligado com pointsExpireMonths > 0. O programa e do tenant (sem " +
      "branchId); a consulta le SO o tenantId, e cada tenant e processado em seguida " +
      "com escopo explicito e em lotes de 200 contas.",
  },
  {
    file: "services/api/src/public-store/reviews/store-order-review.service.ts",
    model: "StoreOrderReview",
    operation: "groupBy",
    reason:
      "A descoberta do executor de retencao `redactExpiredComments` (job " +
      "store-order-review.redact, diario): QUAIS (tenant, filial) tem comentario livre com " +
      "mais de 365 dias ainda nao redigido. Le so as chaves de escopo e a contagem; a " +
      "redacao (comment -> null, commentRedactedAt) roda uma filial por vez.",
  },
];

/**
 * LEITURAS DE TENANT INTEIRO AUTORIZADAS — lista fechada, escrita à mão
 * (Loja App v5, onda 0 — 29/09/2026, plano 09-plan-v1 §3.2 / D24).
 *
 * A regra 1 exige `tenantId` E `branchId`. Ela está certa para tudo o que
 * este módulo fazia até aqui: cardápio, preço, pedido, cotação — coisas de UMA
 * filial. A Loja App v5 traz três coisas que são do TENANT por definição, e
 * não de uma filial: a conta do cliente (uma pessoa, um telefone, várias
 * filiais da mesma rede), o clube de pontos (programa da rede) e a lista de
 * filiais irmãs (que existe para ATRAVESSAR filiais). Exigir `branchId`
 * nessas consultas não protege nada — e um `branchId` colocado "para passar no
 * gate" quebraria em silêncio a conta de quem pede em duas filiais.
 *
 * A alternativa (mover esses serviços para fora de `public-store/**`) foi
 * rejeitada em D24: colocaria rotas cuja entrada é o slug do visitante debaixo
 * do gate global de catraca, que tolera dívida herdada — exatamente a
 * situação para a qual este gate de zero existe.
 *
 * O QUE UMA ENTRADA RELAXA, E O QUE ELA NÃO RELAXA. Ela relaxa APENAS a regra
 * `sem-branch`. Continua obrigatório o `tenantId` literal no container que
 * decide a linha, e passa a ser obrigatória PELO MENOS UMA das chaves de
 * identidade declaradas em `identityKeys` no mesmo container — a coluna que
 * prende a consulta a UMA conta, UMA sessão, UM programa (`tokenHash`,
 * `accountId`, `phoneE164`, `id` ...). Sem isso, `storeCustomerSession.findFirst({
 * where: { tenantId } })` seria "a primeira sessão de qualquer cliente do
 * tenant" — o vazamento que a regra existe para impedir. A CHAVE É ESTRUTURAL:
 * precisa ser propriedade do PRIMEIRO NÍVEL do container (ou de um objeto
 * dentro de `AND`); `OR: [{ tokenHash }, { revokedAt: null }]`, `NOT: {
 * tokenHash }`, um comentário ou um valor `'tokenHash'` não prendem nada e
 * reprovam por `sem-identidade` (ver `firstLevelKeys`). `include` continua
 * proibido; a autorização vale por (arquivo, modelo, operação), como a de
 * varredura global.
 *
 * ENTRADA MORTA REPROVA (`allowlist-morta`), pelo mesmo motivo da lista acima:
 * permissão órfã é herança gratuita para a próxima consulta do mesmo formato.
 * ENTRADA SEM `identityKeys` OU SEM `reason` REPROVA (`allowlist-invalida`):
 * uma autorização sem coluna de identidade seria a regra 1 desligada.
 *
 * ZERO ENTRADAS HOJE, de propósito. Esta onda entrega o MECANISMO e as provas
 * dele; cada onda seguinte (1b: `public-branches.service.ts`, `customer/**`,
 * `loyalty/**`) acrescenta as SUAS linhas aqui, na PR que cria a consulta —
 * append-only, com a coluna de identidade que o plano §3.2 lista para cada
 * uma. Uma entrada que chegar sem consulta correspondente reprova no mesmo
 * instante.
 *
 * @type {Array<{ file: string, model: string, operation: string, identityKeys: string[], reason: string }>}
 */
const TENANT_WIDE_ALLOWLIST = [
  {
    file: "services/api/src/public-store/public-order-context.service.ts",
    model: "StoreCustomerAccount",
    operation: "findFirst",
    identityKeys: ["id"],
    reason:
      "D24: conta da rede revalidada por tenantId + id ja autenticado, sob trava " +
      "da sessao original, antes da execucao v5; nao consulta telefone nem historico.",
  },
  // ── Onda 1b / B1 — Loja App v5 (29/09/2026) ───────────────────────────────
  {
    file: "services/api/src/public-store/public-branches.service.ts",
    model: "BranchStorefrontSlug",
    operation: "findMany",
    identityKeys: ["status"],
    reason:
      "A folha 'Escolha a filial' (D13) lista as filiais IRMAS da rede que publicam a " +
      "loja: a lista existe para ATRAVESSAR filiais, e um branchId aqui devolveria uma " +
      "filial so. A consulta le apenas os slugs ATIVOS do tenant (status), e o resultado " +
      "e cacheado por tenant por 25 s.",
  },
  {
    file: "services/api/src/public-store/public-branches.service.ts",
    model: "Branch",
    operation: "findMany",
    identityKeys: ["id", "publicOrderingEnabled"],
    reason:
      "A segunda metade da folha de filiais irmas (D13/S-15): as filiais dos slugs " +
      "ativos, e SO as que publicam (publicOrderingEnabled), presas pelos ids que a " +
      "consulta anterior devolveu. Coordenada so sai onde publicShowDistance e true, " +
      "decidido linha a linha no servico.",
  },
  {
    file: "services/api/src/public-store/public-store-vitrine.service.ts",
    model: "LoyaltyProgram",
    operation: "findFirst",
    identityKeys: ["enabled"],
    reason:
      "O clube de pontos e da REDE (D7): um programa por tenant, sem branchId por " +
      "desenho. O cabecalho da loja publica nome, pontos por real e niveis SO do " +
      "programa LIGADO (enabled), e so quando a capacidade de login do cliente esta " +
      "resolvida — sem ela o payload devolve null.",
  },
  // ── Onda 1b / B3 — clube de pontos (`loyalty/loyalty.service.ts`), 29/09/2026 ──
  // O clube e do TENANT (D7): conta, programa, recompensa e razao sao da rede e
  // nao de uma filial. Cada entrada nomeia a coluna que prende a consulta a UMA
  // conta/UM programa/UMA recompensa; ticket, pedido, corrida, estorno e cupom
  // continuam com tenantId E branchId pela regra 1.
  {
    file: "services/api/src/public-store/loyalty/loyalty.service.ts",
    model: "LoyaltyProgram",
    operation: "findFirst",
    identityKeys: ["enabled"],
    reason:
      "Um programa por tenant, sem branchId por desenho. O caminho publico le SO o " +
      "programa LIGADO (enabled: true); o lado do dono le o ligado e, se nao houver, " +
      "o desligado (enabled: false) em duas consultas — `enabled` e a unica coluna " +
      "alem de tenantId que um singleton tem para se identificar.",
  },
  {
    file: "services/api/src/public-store/loyalty/loyalty.service.ts",
    model: "LoyaltyProgram",
    operation: "create",
    identityKeys: ["enabled"],
    reason:
      "A primeira gravacao do programa da rede pelo dono (PUT /v1/storefront/loyalty, " +
      "tenant.manage): nasce com `enabled` explicito e o `tenantId` do JWT; o unico " +
      "(tenantId) do banco impede a segunda linha.",
  },
  {
    file: "services/api/src/public-store/loyalty/loyalty.service.ts",
    model: "LoyaltyProgram",
    operation: "updateMany",
    identityKeys: ["id"],
    reason:
      "A edicao do programa da rede pelo dono, presa pelo id lido na consulta " +
      "anterior (tenantId + id): nunca um update por tenant inteiro.",
  },
  {
    file: "services/api/src/public-store/loyalty/loyalty.service.ts",
    model: "LoyaltyReward",
    operation: "findFirst",
    identityKeys: ["id"],
    reason:
      "UMA recompensa da rede, pelo id que o cliente pediu no resgate ou que o dono " +
      "esta editando; recompensa e tenant-wide porque o produto pode ser de qualquer " +
      "filial da rede.",
  },
  {
    file: "services/api/src/public-store/loyalty/loyalty.service.ts",
    model: "LoyaltyReward",
    operation: "findMany",
    identityKeys: ["active"],
    reason:
      "O catalogo de recompensas da rede: o cliente ve as ATIVAS (active: true, para a " +
      "proxima recompensa do resumo); o dono ve ativas e inativas em duas consultas " +
      "identificadas por `active`. Nada pessoal: e catalogo.",
  },
  {
    file: "services/api/src/public-store/loyalty/loyalty.service.ts",
    model: "LoyaltyReward",
    operation: "create",
    identityKeys: ["productId"],
    reason:
      "Cadastro de recompensa pelo dono (tenant.manage): presa ao produto da rede que " +
      "ela da (productId, conferido ativo antes) e ao tenantId do JWT.",
  },
  {
    file: "services/api/src/public-store/loyalty/loyalty.service.ts",
    model: "LoyaltyReward",
    operation: "updateMany",
    identityKeys: ["id"],
    reason: "Edicao de UMA recompensa da rede pelo dono, presa por tenantId + id.",
  },
  {
    file: "services/api/src/public-store/loyalty/loyalty.service.ts",
    model: "LoyaltyReward",
    operation: "deleteMany",
    identityKeys: ["id"],
    reason: "Remocao de UMA recompensa da rede pelo dono, presa por tenantId + id.",
  },
  {
    file: "services/api/src/public-store/loyalty/loyalty.service.ts",
    model: "StoreCustomerAccount",
    operation: "findFirst",
    identityKeys: ["id"],
    reason:
      "A conta do cliente e da REDE (um telefone, varias filiais): lida pelo id que o " +
      "ticket ou a sessao apontam, para conferir telefone, lapide e saldo antes de " +
      "creditar, reverter, expirar ou resgatar.",
  },
  {
    file: "services/api/src/public-store/loyalty/loyalty.service.ts",
    model: "StoreCustomerAccount",
    operation: "findMany",
    identityKeys: ["id", "pointsBalance"],
    reason:
      "Duas varreduras da razao: as contas dos tickets entregues do lote (id in) e, " +
      "na expiracao por inatividade, as contas do tenant COM saldo (pointsBalance > 0, " +
      "sem lapide), em lotes de 200 — a expiracao e por natureza sobre o tenant inteiro.",
  },
  {
    file: "services/api/src/public-store/loyalty/loyalty.service.ts",
    model: "StoreCustomerAccount",
    operation: "updateMany",
    identityKeys: ["id"],
    reason:
      "O saldo: incremento no ganho, CAS `pointsBalance >= custo + imaturos` no resgate " +
      "(count === 1 obrigatorio), CAS na reversao e na expiracao — sempre tenantId + id, " +
      "sob trava consultiva por conta.",
  },
  {
    file: "services/api/src/public-store/loyalty/loyalty.service.ts",
    model: "LoyaltyLedgerEntry",
    operation: "aggregate",
    identityKeys: ["accountId"],
    reason:
      "As duas somas por CONTA que decidem o clube: o que ja ganhou nas ultimas 24 h " +
      "(teto do dia) e o que ainda nao amadureceu (availableAt > agora); a conta e da " +
      "rede, entao a soma atravessa filiais de proposito.",
  },
  {
    file: "services/api/src/public-store/loyalty/loyalty.service.ts",
    model: "LoyaltyLedgerEntry",
    operation: "create",
    identityKeys: ["accountId"],
    reason:
      "Todo lancamento nasce preso a UMA conta (accountId). EARN/REDEEM/REVERSE levam " +
      "tambem o branchId do ticket/produto; EXPIRE e da conta inteira e nao tem filial " +
      "(branchOptional) — e por isso a entrada existe.",
  },
  {
    file: "services/api/src/public-store/loyalty/loyalty.service.ts",
    model: "LoyaltyLedgerEntry",
    operation: "findMany",
    identityKeys: ["accountId", "ticketId"],
    reason:
      "As leituras por lote das varreduras: os EARN_ORDER/REVERSE dos tickets do lote " +
      "(tenantId + branchId + ticketId in) — a entrada existe para que a mesma " +
      "operacao continue exigindo a chave do ticket ou da conta.",
  },
  {
    file: "services/api/src/public-store/loyalty/loyalty.service.ts",
    model: "LoyaltyLedgerEntry",
    operation: "groupBy",
    identityKeys: ["accountId"],
    reason:
      "Na expiracao: o ultimo ganho de CADA conta do lote (accountId in, _max " +
      "createdAt) numa consulta so, em vez de uma por conta.",
  },
  {
    file: "services/api/src/public-store/loyalty/loyalty.service.ts",
    model: "Product",
    operation: "findFirst",
    identityKeys: ["id"],
    reason:
      "O produto da recompensa e de UMA filial da rede e a recompensa nao sabe qual: a " +
      "busca por tenantId + id descobre a filial e o preco que o cupom FIXED vai dar " +
      "(e confere que esta ativo, no cadastro e no resgate).",
  },
  // --- Loja App v5, onda 1b / B2 — a conta do cliente (`customer/**`). ---
  ...[
    ["StoreCustomerSession", "findFirst", ["tokenHash"], "Vincula somente o bearer apresentado ao device autenticado, sob tenantId; nao procura sessoes por dados livres."],
    ["StoreCustomerAccount", "findFirst", ["id"], "Confirma a conta do device no mesmo tenant, por id, sob trava e erasedAt nulo."],
    ["StoreCustomerSession", "updateMany", ["accountId"], "Rotaciona/revoga somente as sessoes da conta e device autenticados; o tenantId permanece literal em toda escrita."],
    ["StoreCustomerSession", "create", ["accountId"], "Emite bearer curto para uma conta ativa e device do mesmo tenant; FK composta impede cruzar contas."],
    ["StoreCustomerAccount", "updateMany", ["id"], "Atualiza lastLoginAt apenas da conta do device autenticado no tenant, nunca de outra pessoa por telefone."],
    ["StoreCustomerDeviceSession", "create", ["accountId"], "Cria autoridade revogavel somente para a conta autenticada do tenant, com hashes de refresh/CSRF e validade limitada."],
    ["StoreCustomerDeviceSession", "findFirst", ["id", "refreshTokenHash", "previousRefreshTokenHash"], "Resolve exclusivamente o digest opaco apresentado ou id confirmado na mesma conta; rotação e logout nao varrem devices por telefone."],
    ["StoreCustomerDeviceSession", "updateMany", ["accountId"], "CAS/rotacao/revogacao conservam tenantId, accountId e id do device autenticado; nenhum outro device e adotado."],
  ].map(([model, operation, identityKeys, reason]) => ({ file: "services/api/src/public-store/customer/store-customer-device-session.service.ts", model, operation, identityKeys, reason })),
  ...[
    ["StoreCustomerAccount", "findFirst", ["id"], "Associa a conta autenticada pelo id e tenant a um contato explicitamente pertencente a filial solicitada."],
    ["Customer", "findFirst", ["id"], "Recupera exclusivamente crmCustomerId legado explicitamente ligado a conta; descobre sua filial no tenant, sem associar historico por coincidencia de telefone."],
  ].map(([model, operation, identityKeys, reason]) => ({ file: "services/api/src/public-store/customer/store-customer-crm.ts", model, operation, identityKeys, reason })),
  { file: "services/api/src/public-store/customer/store-customer-crm.ts", model: "StoreCustomerBranchContact", operation: "findFirst", identityKeys: ["accountId", "customerId"], reason: "Recupera o contato explicitamente vinculado a conta ou confirma que seu CRM legado nao pertence a outra conta do tenant, inclusive em outra filial; nunca busca identidade por telefone ou email." },
  { file: "services/api/src/public-store/customer/store-customer-crm.ts", model: "StoreCustomerBranchContact", operation: "findMany", identityKeys: ["accountId"], reason: "Espelha nome/opt-in somente nos contatos explicitamente associados a esta conta do tenant; nao adota contatos por telefone ou email." },
  ...[
    ["StoreCustomerDeviceSession", "updateMany", ["id"], "Revoga o device explicitamente associado a sessao apresentada ou limpa ids do lote expirado com CAS; limite1000 e cutoff literal de rotationValidUntil."],
    ["StoreCustomerDeviceSession", "findMany", ["rotationValidUntil"], "Monitor interno de envelopes expirados, tenant e cutoff literais, take1000/orderBy; sem retornar perfis pessoais ao cliente."],
    // Seguranca M2 da R1+R2 (02/10/2026): o `GET /me` diz "Senha redefinida
    // pela loja em ..." quando a senha atual veio de um link da equipe. O token
    // e da conta (rede), sem filial; a busca e por tenantId + accountId da
    // sessao autenticada, devolve so o id e nunca o hash.
    ["StoreCustomerAuthToken", "findFirst", ["accountId"], "Confere se a senha atual da conta AUTENTICADA veio de um link emitido pela equipe (staffIssued, consumido no mesmo instante de passwordChangedAt); tenantId + accountId literais, select so do id, sem procurar pessoa por telefone ou e-mail."],
  ].map(([model, operation, identityKeys, reason]) => ({ file: "services/api/src/public-store/customer/store-customer-account.service.ts", model, operation, identityKeys, reason })),
  { file: "services/api/src/public-store/customer/store-customer-password.service.ts", model: "StoreCustomerDeviceSession", operation: "updateMany", identityKeys: ["accountId"], reason: "Reset autenticado por token consumido revoga todos os devices da mesma conta do tenant, sem alterar devices de outras pessoas." },
  ...[
    ["StoreCustomerAccount", "findFirst", ["id"], "Revalida a conta autenticada por tenantId + id, inclusive erasedAt e e-mail confirmado, antes de operar a carteira; nao procura pessoa por telefone ou e-mail."],
    ["StoreCustomerPaymentProfile", "findFirst", ["accountId"], "A carteira acompanha a conta na rede, mas a busca mantem tenantId + accountId + merchantAccountRef + environment; nunca cruza conta recebedora ou ambiente."],
    ["StoreCustomerPaymentProfile", "upsert", ["accountId"], "Perfil unico por tenant, conta autenticada, recebedor e ambiente; a criacao conserva accountId sob trava da conta ativa. A chave composta e o create tem o mesmo escopo."],
    ["StoreCustomerPaymentProfile", "updateMany", ["accountId", "id"], "Confirma somente o perfil id + accountId do mesmo tenant; conserva o identificador externo apos anonimizacao. A rotacao interna da purga atualiza apenas os ids do lote de ate100 perfis com account.erasedAt, sem mudar dados do PSP."],
    ["StoreCustomerPaymentProfile", "update", ["accountId", "id"], "Grava a intencao cifrada e a referencia PSP somente no perfil id/accountId do tenant autenticado, mantendo recebedor e ambiente congelados."],
    ["StoreCustomerPaymentProfile", "findMany", ["account"], "Varredura interna e limitada a 100 perfis do tenant cujo account.erasedAt nao e nulo; executa exclusao externa por perfil, inclusive entre filiais e apos encerramento do tenant. Nao serve dados a rota publica."],
    ["StoreCustomerPaymentProfile", "deleteMany", ["accountId"], "Elimina somente id + accountId + tenantId de conta anonimizada depois da confirmacao de exclusao no PSP; falha externa preserva o vinculo para reconciliacao."],
    ["PaymentProviderAccount", "findFirst", ["externalAccountRef"], "A purga escolhe credencial ativa do mesmo tenant, recebedor congelado e ambiente do perfil; retorna apenas branchId e revalida accountRef/ambiente no cliente PSP antes de remover o cliente externo."],
  ].map(([model, operation, identityKeys, reason]) => ({
    file: "services/api/src/public-store/customer/store-customer-wallet.service.ts",
    model, operation, identityKeys, reason,
  })),
  ...[
    ["StoreCustomerAccount", "create", ["phoneE164"]],
    ["StoreCustomerAccount", "findFirst", ["id", "phoneE164"]],
    ["StoreCustomerAccount", "updateMany", ["id"]],
    ["StoreCustomerSession", "create", ["accountId"]],
    ["StoreCustomerSession", "updateMany", ["accountId"]],
    ["StoreCustomerAuthToken", "findFirst", ["tokenHash"]],
    ["StoreCustomerAuthToken", "create", ["accountId"]],
    ["StoreCustomerAuthToken", "updateMany", ["accountId"]],
  ].map(([model, operation, identityKeys]) => ({
    file: "services/api/src/public-store/customer/store-customer-password.service.ts",
    model, operation, identityKeys,
    reason: "Conta por tenant e telefone normalizado; senha Argon2id e sessoes opacas. Recuperacao usa digest unico com validade e consumo atomico. Cada leitura/escrita conserva tenantId literal e chave da pessoa/sessao/token; nenhuma busca global nem ligacao de historico por telefone livre.",
  })),
  {
    file: "services/api/src/public-store/customer/store-customer-address.service.ts",
    model: "StoreCustomerAddress",
    operation: "updateMany",
    identityKeys: ["accountId"],
    reason: "Edicao de endereco da conta autenticada no tenant, restrita tambem pelo id do endereco e quote assinado com accountId. Enderecos acompanham a pessoa entre filiais; taxa sempre recotada.",
  },
  // Modelos `tenant`-class (conta, sessao, endereco) e a leitura dos tickets
  // pelo vinculo da conta. Cada entrada nomeia a coluna que prende a consulta
  // a UMA pessoa/sessao/conta. `StoreCustomerOtp` e por filial e segue a
  // regra 1 em toda leitura e escrita, com UMA excecao declarada abaixo: o
  // supersede da reemissao, que e por telefone na rede (revisao 1b, M4).
  {
    file: "services/api/src/public-store/customer/store-customer-otp.service.ts",
    model: "StoreCustomerOtp",
    operation: "updateMany",
    identityKeys: ["phoneE164", "id"],
    reason:
      "O desafio e da PESSOA, nao da filial: a reemissao substitui todo desafio vivo do mesmo telefone na REDE (tenantId + phoneE164), senao N filiais publicando dariam N codigos vivos ao mesmo numero e multiplicariam por N as tentativas do atacante (revisao adversarial 1b, M4). A catraca de tentativas e o consumo continuam por tenantId + branchId + id — `id` esta na lista so para que essas duas escritas, no mesmo arquivo, sigam exigindo a chave do desafio.",
  },
  {
    file: "services/api/src/public-store/customer/store-customer.guard.ts",
    model: "StoreCustomerSession",
    operation: "findFirst",
    identityKeys: ["tokenHash"],
    reason:
      "A sessao do cliente e do TENANT (uma pessoa, varias filiais): o Bearer e procurado pelo SHA-256 do token dentro do tenant da loja; sem `tokenHash` a consulta leria a primeira sessao de qualquer cliente (S-07).",
  },
  {
    file: "services/api/src/public-store/customer/store-customer.guard.ts",
    model: "StoreCustomerSession",
    operation: "updateMany",
    identityKeys: ["id"],
    reason:
      "O carimbo de uso (`lastSeenAt`) da janela deslizante escreve UMA sessao, pelo id que a leitura acima acabou de devolver, e so se ainda nao revogada (S-07).",
  },
  {
    file: "services/api/src/public-store/customer/store-customer-account.service.ts",
    model: "StoreCustomerAccount",
    operation: "findFirst",
    identityKeys: ["phoneE164","id"],
    reason:
      "Conta tenant-wide por definicao (D24): no login e encontrada pelo telefone normalizado; no perfil pelo id que a sessao vinculou. Nunca sem uma das duas chaves.",
  },
  {
    file: "services/api/src/public-store/customer/store-customer-account.service.ts",
    model: "StoreCustomerAccount",
    operation: "create",
    identityKeys: ["phoneE164"],
    reason:
      "A conta nasce no `verify` do codigo, com o telefone provado como identidade e o consentimento carimbado pelo servidor (S-11); o `@@unique([tenantId, phoneE164])` e a segunda rede.",
  },
  {
    file: "services/api/src/public-store/customer/store-customer-account.service.ts",
    model: "StoreCustomerAccount",
    operation: "updateMany",
    identityKeys: ["id"],
    reason:
      "Carimbo de login, consentimento e perfil (nome, filial preferida) escrevem UMA conta pelo id vinculado pela sessao; `erasedAt: null` protege a lapide de ser reescrita.",
  },
  {
    file: "services/api/src/public-store/customer/store-customer-account.service.ts",
    model: "StoreCustomerAccount",
    operation: "findMany",
    identityKeys: ["lastLoginAt"],
    reason:
      "O relogio da anonimizacao por inatividade (executor `anonymizeInactiveAccounts`, retencao store-customer-account): a varredura e por definicao de todas as contas do tenant sem login ha 730 d — `lastLoginAt` e a coluna que a prende ao prazo, e `erasedAt: null` exclui as lapides.",
  },
  // ── Onda R1 (02/10/2026) — a conta com senha parada ha 24 meses ─────────
  // O aviso de privacidade 2026-10-02 promete "conta e pontos apagados depois
  // de 24 meses sem nenhum pedido ou acesso". As quatro entradas abaixo sao o
  // relogio disso: ler a atividade das contas candidatas (pedido ligado a
  // conta, sessao usada) e avisar por e-mail quem confirmou o e-mail.
  {
    file: "services/api/src/public-store/customer/store-customer-account.service.ts",
    model: "PublicOrderTicket",
    operation: "groupBy",
    identityKeys: ["storeCustomerAccountId"],
    reason:
      "A conta e da REDE: um pedido em QUALQUER filial mantem a conta viva. Conta, por " +
      "conta do lote (storeCustomerAccountId in, no maximo 1000), os tickets ligados a " +
      "ela desde o corte de 24 meses — so a contagem; nada do pedido e lido.",
  },
  {
    file: "services/api/src/public-store/customer/store-customer-account.service.ts",
    model: "StoreCustomerSession",
    operation: "groupBy",
    identityKeys: ["accountId"],
    reason:
      "A sessao e da conta (tenant-wide): uma sessao usada desde o corte e acesso, e " +
      "mantem a conta viva. Conta, por conta do lote (accountId in), as sessoes com " +
      "lastSeenAt desde o corte — so a contagem, nunca o hash.",
  },
  {
    file: "services/api/src/public-store/customer/store-customer-inactivity-notice.service.ts",
    model: "StoreCustomerAccount",
    operation: "findMany",
    identityKeys: ["lastLoginAt"],
    reason:
      "O aviso de 30 dias antes de apagar a conta com senha parada: le, em lotes de ate " +
      "500 paginados por id, as contas do tenant com ultimo acesso antes do corte (o " +
      "prazo e da conta, que e da rede) e e-mail CONFIRMADO; lapides ficam de fora.",
  },
  {
    file: "services/api/src/public-store/customer/store-customer-inactivity-notice.service.ts",
    model: "StoreCustomerAccount",
    operation: "updateMany",
    identityKeys: ["id"],
    reason:
      "Carimba inactivityNoticeSentAt em UMA conta (tenantId + id), so depois de o " +
      "e-mail sair, e so se ela nao virou lapide no meio (erasedAt nulo).",
  },
  {
    file: "services/api/src/public-store/customer/store-customer-account.service.ts",
    model: "StoreCustomerAddress",
    operation: "deleteMany",
    identityKeys: ["accountId"],
    reason:
      "Reativacao apos 180 d sem login (S-08): os enderecos da CONTA que volta sao apagados antes de a sessao nascer, porque o numero pode ter trocado de dono.",
  },
  {
    file: "services/api/src/public-store/customer/store-customer-account.service.ts",
    model: "StoreCustomerSession",
    operation: "updateMany",
    identityKeys: ["id"],
    reason:
      "Rotacao no `verify` (S-07) e `logout`: a sessao apresentada pelo aparelho e revogada pelo id (e, na rotacao, so se for da mesma conta).",
  },
  {
    file: "services/api/src/public-store/customer/store-customer-account.service.ts",
    model: "StoreCustomerSession",
    operation: "findFirst",
    identityKeys: ["id"],
    reason: "Logout resolve exclusivamente o id da sessao autenticada no tenant e descobre o device explicitamente vinculado, nunca usa telefone como identidade.",
  },
  {
    file: "services/api/src/public-store/customer/store-customer-account.service.ts",
    model: "StoreCustomerSession",
    operation: "create",
    identityKeys: ["accountId"],
    reason:
      "A sessao nova do `verify`: token opaco de 32 bytes, SHA-256 gravado, presa a conta que acabou de provar o telefone; validade absoluta de CUSTOMER_SESSION_DAYS.",
  },
  {
    file: "services/api/src/public-store/customer/store-customer-account.service.ts",
    model: "BranchStorefrontSlug",
    operation: "findFirst",
    identityKeys: ["slug","status"],
    reason:
      "A filial preferida viaja como SLUG publico (o id da filial nao circula na superficie anonima): slug ativo vira branchId dentro do tenant, e branchId vira slug para o perfil. O slug e unico global; `status` prende ao ativo.",
  },
  {
    file: "services/api/src/public-store/customer/store-customer-address.service.ts",
    model: "StoreCustomerAddress",
    operation: "findMany",
    identityKeys: ["accountId"],
    reason:
      "A agenda e da PESSOA (tenant-wide): lista os enderecos da conta vinculada pela sessao, no maximo 5, mascarados (S-08).",
  },
  {
    file: "services/api/src/public-store/customer/store-customer-address.service.ts",
    model: "StoreCustomerAddress",
    operation: "findFirst",
    identityKeys: ["accountId"],
    reason:
      "O \"mostrar\" (S-08): UM endereco inteiro, sempre dentro da conta da sessao (`accountId` + `id`); id alheio nao encontra nada.",
  },
  {
    file: "services/api/src/public-store/customer/store-customer-address.service.ts",
    model: "StoreCustomerAddress",
    operation: "count",
    identityKeys: ["accountId"],
    reason:
      "O teto de 5 enderecos por conta e conferido dentro da transacao que grava, pela conta da sessao.",
  },
  {
    file: "services/api/src/public-store/customer/store-customer-address.service.ts",
    model: "StoreCustomerAddress",
    operation: "create",
    identityKeys: ["accountId"],
    reason:
      "Novo endereco copiado do token de cotacao verificado por HMAC (S-17), gravado na conta da sessao — nenhuma coordenada vem do cliente.",
  },
  {
    file: "services/api/src/public-store/customer/store-customer-address.service.ts",
    model: "StoreCustomerAddress",
    operation: "deleteMany",
    identityKeys: ["accountId"],
    reason:
      "Remocao dentro da conta da sessao (`accountId` + `id`): um id de outra conta nao apaga nada.",
  },
  {
    file: "services/api/src/public-store/customer/store-customer-orders.service.ts",
    model: "PublicOrderTicket",
    operation: "findMany",
    identityKeys: ["storeCustomerAccountId"],
    reason:
      "\"Meus pedidos\" (S-09): os ultimos 20 tickets da CONTA na rede inteira, pelo vinculo gravado no envio sob Bearer valido — nunca por customerPhone. Tudo o que os completa (filial, slug, pedido, corrida, avaliacao) e lido por filial com branchId literal.",
  },
];

/**
 * Uma entrada de tenant inteiro está bem formada? Sem `identityKeys` (ou com
 * uma chave que é só de escopo) ela seria a regra 1 desligada; sem `reason`
 * ninguém saberia por que ela existe daqui a seis meses.
 */
function invalidTenantWideEntries(allowlist) {
  const findings = [];
  for (const entry of allowlist) {
    const keys = Array.isArray(entry.identityKeys)
      ? entry.identityKeys.filter(
          (key) => typeof key === "string" && key.length > 0 && !SCOPE_KEYS.has(key),
        )
      : [];
    const problems = [];
    if (keys.length === 0) {
      problems.push(
        "precisa de pelo menos uma chave de identidade em `identityKeys` (e tenantId/branchId nao contam)",
      );
    }
    if (typeof entry.reason !== "string" || entry.reason.trim().length < 40) {
      problems.push("precisa de `reason` escrita (>= 40 caracteres)");
    }
    if (!OPERATIONS.has(entry.operation)) {
      problems.push(`operacao desconhecida: ${entry.operation}`);
    }
    if (problems.length > 0) {
      findings.push({
        file: String(entry.file),
        line: 0,
        rule: "allowlist-invalida",
        detail: `${entry.model}.${entry.operation}: ${problems.join("; ")}`,
      });
    }
  }
  return findings;
}

/**
 * As entradas que nenhuma consulta usou. Compartilhada entre `main` e o
 * autoteste para que a regra "allowlist morta reprova" seja provada, e não só
 * executada.
 */
function deadEntries(allowlist, listName) {
  return allowlist
    .filter((entry) => !entry.used)
    .map((entry) => ({
      file: entry.file,
      line: 0,
      rule: "allowlist-morta",
      detail:
        `nenhuma consulta ${entry.model}.${entry.operation} neste arquivo. ` +
        `Remova a entrada de ${listName}.`,
    }));
}

const OPERATIONS = new Set([
  "findMany",
  "findFirst",
  "findFirstOrThrow",
  "findUnique",
  "findUniqueOrThrow",
  "create",
  "createMany",
  "createManyAndReturn",
  "update",
  "updateMany",
  "upsert",
  "delete",
  "deleteMany",
  "count",
  "aggregate",
  "groupBy",
]);

/** Operações em que o escopo mora na LINHA que está sendo criada. */
const CREATE_OPS = new Set(["create", "createMany", "createManyAndReturn"]);

/** Operações que devolvem linhas inteiras — nelas, `select` não é opcional. */
const ROW_OPS = new Set([
  "findMany",
  "findFirst",
  "findFirstOrThrow",
  "findUnique",
  "findUniqueOrThrow",
]);

/** Só leitura pode ser autorizada como varredura global. Escrita, nunca. */
const READ_OPS = new Set([...ROW_OPS, "count", "aggregate", "groupBy"]);

const SCOPE_KEYS = new Set(["tenantId", "branchId"]);

/** Agregações que não revelam conteúdo. `_max: { customerPhone: true }` revela. */
const CONTENT_FREE_AGGREGATES = new Set(["_count"]);

const RECEIVER_RE = /(prisma|tx|client|database|db)/i;

function lowerFirst(name) {
  return name.charAt(0).toLowerCase() + name.slice(1);
}

function walk(dir, out = []) {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      walk(full, out);
    } else if (
      full.endsWith(".ts") &&
      !full.endsWith(".d.ts") &&
      !/\.(spec|test)\.ts$/.test(full)
    ) {
      out.push(full);
    }
  }
  return out;
}

function loadScopedDelegates() {
  const contract = JSON.parse(readFileSync(CONTRACT_PATH, "utf8"));
  const delegates = new Map();
  for (const klass of ["tenant", "branchRequired", "branchOptional"]) {
    for (const model of contract.scopeClasses?.[klass] ?? []) {
      delegates.set(lowerFirst(model), model);
    }
  }
  return delegates;
}

/** Onde o escopo TEM de estar, por operação. */
function scopeContainersFor(op) {
  if (CREATE_OPS.has(op)) return ["data"];
  // `upsert` decide por `where` e escreve por `create`: os dois precisam de
  // escopo, senão a linha nasce fora do tenant que a consulta filtrou.
  if (op === "upsert") return ["where", "create"];
  return ["where"];
}

/**
 * Analisa UM arquivo. Separado de `main` para que o autoteste possa alimentar
 * fontes sintéticas — inclusive a consulta que derrubou a versão anterior.
 */
function analyzeSource(rel, text, allowlist, tenantWideAllowlist = []) {
  const scopedDelegates = loadScopedDelegatesCached();
  const base = rel.split("/").pop();
  const findings = [];
  let scannedCalls = 0;

  const source = ts.createSourceFile(rel, text, ts.ScriptTarget.Latest, true);

  const lineOf = (node) =>
    source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;

  const report = (node, rule, detail) => {
    findings.push({ file: rel, line: lineOf(node), rule, detail });
  };

  const keyOf = (property) =>
    property.name ? property.name.getText(source).replace(/['"]/g, "") : "";

  const propertyOf = (objectLiteral, key) => {
    for (const property of objectLiteral.properties) {
      if (!ts.isPropertyAssignment(property)) continue;
      if (keyOf(property) === key) return property;
    }
    return undefined;
  };

  /**
   * As chaves que PRENDEM uma consulta, lidas da arvore: as propriedades do
   * primeiro nivel do literal de objeto (`{ tenantId }` e `{ tenantId: x }`
   * contam igual), mais as dos objetos dentro de `AND` (uma conjuncao so
   * estreita) e as de dentro de um SELETOR DE UNICA COMPOSTA — `tenantId_id:
   * { tenantId, id }`, `tenantId_branchId_date: { ... }` —, que e a forma que
   * o Prisma da a um `findUnique`/`upsert` por chave composta e tambem e uma
   * conjuncao (todas as colunas do nome, e a chave e um nome com `_`).
   *
   * `OR` e `NOT` ficam de fora de proposito — uma chave la dentro nao
   * restringe nada —, e um `...spread` e opaco: o gate nao le o que ele traz,
   * entao nao conta. Container que nao e literal de objeto devolve o conjunto
   * vazio, e a consulta reprova por sem-tenant/sem-branch com a explicacao no
   * `detail`.
   */
  const firstLevelEntries = (node) => {
    /** chave -> no do valor (`null` no shorthand `{ tenantId }`). */
    const entries = new Map();
    if (!node || !ts.isObjectLiteralExpression(node)) return entries;
    for (const property of node.properties) {
      if (ts.isShorthandPropertyAssignment(property)) {
        entries.set(property.name.text, null);
        continue;
      }
      if (!ts.isPropertyAssignment(property)) continue;
      const key = keyOf(property);
      if (key === "AND") {
        const branches = ts.isArrayLiteralExpression(property.initializer)
          ? property.initializer.elements
          : [property.initializer];
        for (const branch of branches) {
          for (const [nested, value] of firstLevelEntries(branch)) entries.set(nested, value);
        }
        continue;
      }
      if (
        /^[A-Za-z0-9]+(?:_[A-Za-z0-9]+)+$/.test(key) &&
        ts.isObjectLiteralExpression(property.initializer)
      ) {
        // Seletor de unica composta: as colunas do nome, todas em conjuncao.
        for (const [nested, value] of firstLevelEntries(property.initializer)) {
          entries.set(nested, value);
        }
      }
      entries.set(key, property.initializer);
    }
    return entries;
  };
  const firstLevelKeys = (node) => new Set(firstLevelEntries(node).keys());

  /**
   * As chaves do CONTAINER, que nem sempre e um unico literal: em `createMany`
   * o `data` e uma lista — literal (`[{...}, {...}]`) ou `linhas.map((l) =>
   * ({...}))` — e TODA linha precisa carregar o escopo, entao o resultado e a
   * INTERSECAO das chaves das linhas. Qualquer outra forma (uma variavel, uma
   * chamada que nao e `.map` com literal de objeto no corpo) e opaca e devolve
   * vazio: o gate prefere reprovar o que nao consegue ler a aprovar no escuro.
   */
  const containerEntries = (node) => {
    if (!node) return new Map();
    if (ts.isParenthesizedExpression(node)) return containerEntries(node.expression);
    if (ts.isAsExpression(node) || ts.isSatisfiesExpression?.(node)) {
      return containerEntries(node.expression);
    }
    if (ts.isObjectLiteralExpression(node)) return firstLevelEntries(node);
    if (ts.isArrayLiteralExpression(node)) {
      let common = null;
      for (const element of node.elements) {
        const entries = containerEntries(element);
        if (common === null) {
          common = entries;
        } else {
          for (const key of [...common.keys()]) if (!entries.has(key)) common.delete(key);
        }
      }
      return common ?? new Map();
    }
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      node.expression.name.text === "map"
    ) {
      const fn = node.arguments[0];
      if (fn && (ts.isArrowFunction(fn) || ts.isFunctionExpression(fn))) {
        if (!ts.isBlock(fn.body)) return containerEntries(fn.body);
        const returned = fn.body.statements.find((s) => ts.isReturnStatement(s));
        return returned?.expression ? containerEntries(returned.expression) : new Map();
      }
    }
    return new Map();
  };

  /**
   * A FILIAL E A PROPRIA LINHA. No modelo `Branch` a coluna que identifica a
   * filial e `id`, nao `branchId` — `branch.findFirst({ where: { tenantId,
   * id: branchId } })` e a forma escopada, e exigir um `branchId` que a tabela
   * nao tem faria toda leitura legitima da filial reprovar. Mas `id` so conta
   * com valor ESCALAR: `id: { in: ids }` e uma LISTA de filiais — a leitura
   * que atravessa filiais por definicao, e que por isso mora na
   * TENANT_WIDE_ALLOWLIST (`public-branches.service.ts`, D24), nunca na regra 1.
   */
  const hasBranchKey = (model, entries) => {
    if (entries.has("branchId")) return true;
    if (model !== "Branch" || !entries.has("id")) return false;
    const value = entries.get("id");
    return value === null || !ts.isObjectLiteralExpression(value);
  };

  /**
   * A consulta autorizada lê SÓ as chaves de escopo? A allowlist nomeia a
   * consulta; esta função é o que impede que a entrada nomeada vire licença
   * para ler conteúdo depois.
   */
  const sweepReadsOnlyScopeKeys = (objectLiteral, op) => {
    if (!READ_OPS.has(op)) {
      return { ok: false, why: "varredura global so pode LER, nunca escrever" };
    }
    if (!objectLiteral) {
      return { ok: false, why: "chamada sem argumento: escopo indeterminado" };
    }

    if (op === "groupBy") {
      const by = propertyOf(objectLiteral, "by");
      if (!by || !ts.isArrayLiteralExpression(by.initializer)) {
        return { ok: false, why: "groupBy precisa de `by` literal" };
      }
      for (const element of by.initializer.elements) {
        const column = element.getText(source).replace(/['"]/g, "");
        if (!SCOPE_KEYS.has(column)) {
          return { ok: false, why: `agrupa por coluna de conteudo: ${column}` };
        }
      }
    }

    const select = propertyOf(objectLiteral, "select");
    if (select) {
      if (!ts.isObjectLiteralExpression(select.initializer)) {
        return {
          ok: false,
          why: "`select` precisa ser literal para auditoria",
        };
      }
      for (const property of select.initializer.properties) {
        const column = keyOf(property);
        if (!SCOPE_KEYS.has(column)) {
          return { ok: false, why: `le coluna de conteudo: ${column}` };
        }
      }
    } else if (ROW_OPS.has(op)) {
      return {
        ok: false,
        why: "sem `select`: a varredura devolveria a linha inteira",
      };
    }

    for (const property of objectLiteral.properties) {
      const key = keyOf(property);
      if (key.startsWith("_") && !CONTENT_FREE_AGGREGATES.has(key)) {
        return { ok: false, why: `agregacao que revela conteudo: ${key}` };
      }
    }

    return { ok: true };
  };

  const visit = (node) => {
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression)
    ) {
      const op = node.expression.name.text;
      const modelAccess = node.expression.expression;

      if (
        OPERATIONS.has(op) &&
        ts.isPropertyAccessExpression(modelAccess) &&
        scopedDelegates.has(modelAccess.name.text) &&
        RECEIVER_RE.test(modelAccess.expression.getText(source))
      ) {
        scannedCalls += 1;
        const model = scopedDelegates.get(modelAccess.name.text);
        const objectLiteral = node.arguments.find((argument) =>
          ts.isObjectLiteralExpression(argument),
        );

        if (base !== RESOLVER_FILE) {
          const authorized = allowlist.find(
            (entry) =>
              entry.file === rel &&
              entry.model === model &&
              entry.operation === op,
          );

          if (authorized) {
            authorized.used = (authorized.used ?? 0) + 1;
            const shape = sweepReadsOnlyScopeKeys(objectLiteral, op);
            if (!shape.ok) {
              report(
                node,
                "varredura-ampla",
                `${model}.${op} esta na allowlist de varredura global, mas ${shape.why}. ` +
                  "Varredura autorizada le APENAS tenantId/branchId.",
              );
            }
          } else if (!objectLiteral) {
            report(
              node,
              "sem-escopo",
              `${model}.${op} sem argumento: nao ha onde o escopo caber`,
            );
          } else {
            // Leitura de tenant inteiro autorizada (D24)? Ela relaxa SO o
            // `branchId`; o `tenantId` continua obrigatório e uma chave de
            // identidade declarada passa a ser exigida no mesmo container.
            const tenantWide = tenantWideAllowlist.find(
              (entry) =>
                entry.file === rel &&
                entry.model === model &&
                entry.operation === op,
            );
            if (tenantWide) tenantWide.used = (tenantWide.used ?? 0) + 1;
            const identityKeys = Array.isArray(tenantWide?.identityKeys)
              ? tenantWide.identityKeys.filter((key) => !SCOPE_KEYS.has(key))
              : [];

            for (const container of scopeContainersFor(op)) {
              const property = propertyOf(objectLiteral, container);
              if (!property) {
                report(
                  node,
                  "sem-escopo",
                  `${model}.${op} sem "${container}": o escopo precisa estar no ` +
                    "container que decide a linha, nao em qualquer lugar do argumento",
                );
                continue;
              }
              /*
               * AS CHAVES SAO LIDAS DA ARVORE, NAO DO TEXTO (revisao adversarial
               * da onda 0, 29/09/2026 — achado M2). A versao anterior fazia um
               * `includes("tenantId")` sobre o TEXTO do container e um RegExp
               * de palavra inteira para a chave de identidade, e as duas eram satisfeitas
               * por coisas que NAO prendem a consulta: a chave dentro de um
               * ramo `OR` (`OR: [{ tokenHash }, { revokedAt: null }]` le todas
               * as sessoes vivas do tenant), a chave negada (`NOT: { tokenHash }`),
               * a chave num comentario, ou a chave como VALOR de outro campo
               * (`kind: 'tokenHash'`). Agora a chave precisa ser uma
               * PROPRIEDADE do primeiro nivel do container — descendo so em
               * `AND`, que e a unica conjuncao que estreita o resultado.
               */
              const entries = containerEntries(property.initializer);
              const keys = new Set(entries.keys());
              const opaque =
                keys.size === 0 && !ts.isObjectLiteralExpression(property.initializer);
              const onde = opaque
                ? `em "${container}" (que o gate nao consegue ler: precisa ser um literal de objeto, uma lista de literais ou um .map com literal no corpo)`
                : `no primeiro nivel de "${container}"`;
              if (!keys.has("tenantId")) {
                report(node, "sem-tenant", `${model}.${op} sem tenantId ${onde}`);
              }
              if (tenantWide) {
                const identified = identityKeys.some((key) => keys.has(key));
                if (!identified) {
                  report(
                    node,
                    "sem-identidade",
                    `${model}.${op} esta em TENANT_WIDE_ALLOWLIST, mas ${onde} nao ha ` +
                      `nenhuma chave de identidade declarada (${identityKeys.join(", ") || "nenhuma"}) ` +
                      "— dentro de OR/NOT, em comentario ou como valor nao conta. " +
                      "Sem ela a consulta le o tenant inteiro.",
                  );
                }
              } else if (!hasBranchKey(model, entries)) {
                report(node, "sem-branch", `${model}.${op} sem branchId ${onde}`);
              }
            }
          }
        }

        // `include`/`select` de relação atravessam o ponto cego do guard de
        // runtime. Detectado por chave seguida de objeto, que é como o Prisma
        // expressa travessia; `select` de colunas escalares usa booleanos e
        // por isso não dispara.
        for (const argument of node.arguments) {
          if (!ts.isObjectLiteralExpression(argument)) continue;
          for (const property of argument.properties) {
            if (!ts.isPropertyAssignment(property)) continue;
            if (keyOf(property) !== "include") continue;
            report(
              node,
              "travessia",
              `${model}.${op} usa include: o guard nao inspeciona filhos`,
            );
          }
        }
      }
    }
    ts.forEachChild(node, visit);
  };

  visit(source);
  return { findings, scannedCalls };
}

let cachedDelegates = null;
function loadScopedDelegatesCached() {
  cachedDelegates ??= loadScopedDelegates();
  return cachedDelegates;
}

/* ------------------------------------------------------------------ *
 * AUTOTESTE — o gate prova que pega o vazamento antes de dizer OK
 * ------------------------------------------------------------------ */

const MODULE_PREFIX = "services/api/src/public-store";
const EXPIRY_FILE = `${MODULE_PREFIX}/public-order-expiry.service.ts`;

const SELF_TEST_CASES = [
  {
    name: "leitura cross-tenant com as chaves no select passa a ser PEGA",
    file: `${MODULE_PREFIX}/qualquer.service.ts`,
    allowlist: [],
    source: `
      class S {
        run() {
          return this.prisma.publicOrderTicket.findMany({
            where: { status: 'PENDING_REVIEW' },
            select: { tenantId: true, branchId: true, customerName: true, customerPhone: true },
          });
        }
      }`,
    expect: ["sem-tenant", "sem-branch"],
  },
  {
    name: "a mesma leitura DENTRO do arquivo autorizado tambem e pega",
    file: EXPIRY_FILE,
    allowlist: GLOBAL_SWEEP_ALLOWLIST,
    source: `
      class S {
        run() {
          return this.prisma.publicOrderTicket.findMany({
            where: { status: 'PENDING_REVIEW' },
            select: { tenantId: true, branchId: true, customerName: true },
          });
        }
      }`,
    expect: ["sem-tenant", "sem-branch"],
  },
  {
    name: "varredura autorizada que passa a ler conteudo perde a autorizacao",
    file: EXPIRY_FILE,
    allowlist: GLOBAL_SWEEP_ALLOWLIST,
    source: `
      class S {
        run() {
          return this.prisma.publicOrderTicket.groupBy({
            by: ['tenantId', 'branchId', 'customerPhone'],
            where: { status: 'PENDING_REVIEW' },
            _count: { _all: true },
          });
        }
      }`,
    expect: ["varredura-ampla"],
  },
  {
    name: "a descoberta real do job de expiracao continua permitida",
    file: EXPIRY_FILE,
    allowlist: GLOBAL_SWEEP_ALLOWLIST,
    source: `
      class S {
        run(now) {
          return this.prisma.publicOrderTicket.groupBy({
            by: ['tenantId', 'branchId'],
            where: { status: 'PENDING_REVIEW', expiresAt: { lte: now } },
            _count: { _all: true },
          });
        }
      }`,
    expect: [],
  },
  {
    name: "consulta escopada de verdade nao vira ruido",
    file: `${MODULE_PREFIX}/qualquer.service.ts`,
    allowlist: [],
    source: `
      class S {
        run(tenantId, branchId) {
          return this.prisma.publicOrderTicket.findMany({
            where: { tenantId, branchId, status: 'PENDING_REVIEW' },
            select: { id: true },
          });
        }
      }`,
    expect: [],
  },
  {
    name: "create sem escopo na linha criada e pego (o escopo nao mora em where)",
    file: `${MODULE_PREFIX}/qualquer.service.ts`,
    allowlist: [],
    source: `
      class S {
        run(tenantId, branchId) {
          return this.prisma.publicOrderTicket.create({
            data: { customerName: 'x' },
            select: { tenantId: true, branchId: true },
          });
        }
      }`,
    expect: ["sem-tenant", "sem-branch"],
  },
  {
    name: "create escopado na linha criada passa",
    file: `${MODULE_PREFIX}/qualquer.service.ts`,
    allowlist: [],
    source: `
      class S {
        run(tenantId, branchId) {
          return this.prisma.publicOrderTicket.create({
            data: { tenantId, branchId, customerName: 'x' },
            select: { id: true },
          });
        }
      }`,
    expect: [],
  },
  {
    name: "escrita nunca pode ser autorizada como varredura global",
    file: EXPIRY_FILE,
    allowlist: [
      {
        file: EXPIRY_FILE,
        model: "PublicOrderTicket",
        operation: "updateMany",
        reason: "entrada invalida de proposito, para o autoteste",
      },
    ],
    source: `
      class S {
        run(now) {
          return this.prisma.publicOrderTicket.updateMany({
            where: { status: 'PENDING_REVIEW', expiresAt: { lte: now } },
            data: { status: 'EXPIRED' },
          });
        }
      }`,
    expect: ["varredura-ampla"],
  },

  /* ------------------------------------------------------------------ *
   * TENANT_WIDE_ALLOWLIST (D24) — um caso positivo e um negativo por regra.
   *
   * As fixtures usam `Branch` (classe `tenant` do contrato) e
   * `PublicOrderTicket` (classe `branchRequired`), que já existem no
   * contrato de isolamento; os modelos da conta do cliente nascem na onda
   * 1a e entram aqui com as entradas reais na onda 1b.
   * ------------------------------------------------------------------ */
  {
    name: "tenant-wide: filiais irmas com tenantId + chave de identidade passam sem branchId",
    file: `${MODULE_PREFIX}/public-branches.service.ts`,
    allowlist: [],
    tenantWide: [
      {
        file: `${MODULE_PREFIX}/public-branches.service.ts`,
        model: "Branch",
        operation: "findMany",
        identityKeys: ["id", "publicOrderingEnabled"],
        reason: "fixture do autoteste: a lista de filiais irmas atravessa filiais por definicao",
      },
    ],
    source: `
      class S {
        run(tenantId, ids) {
          return this.prisma.branch.findMany({
            where: { tenantId, id: { in: ids }, publicOrderingEnabled: true },
            select: { id: true, name: true },
          });
        }
      }`,
    expect: [],
  },
  {
    name: "tenant-wide: a MESMA consulta sem autorizacao continua reprovando por sem-branch",
    file: `${MODULE_PREFIX}/public-branches.service.ts`,
    allowlist: [],
    tenantWide: [],
    source: `
      class S {
        run(tenantId, ids) {
          return this.prisma.branch.findMany({
            where: { tenantId, id: { in: ids }, publicOrderingEnabled: true },
            select: { id: true, name: true },
          });
        }
      }`,
    expect: ["sem-branch"],
  },
  {
    name: "tenant-wide: autorizada mas SO com tenantId no where e pega (le o tenant inteiro)",
    file: `${MODULE_PREFIX}/public-branches.service.ts`,
    allowlist: [],
    tenantWide: [
      {
        file: `${MODULE_PREFIX}/public-branches.service.ts`,
        model: "Branch",
        operation: "findMany",
        identityKeys: ["id", "publicOrderingEnabled"],
        reason: "fixture do autoteste: a lista de filiais irmas atravessa filiais por definicao",
      },
    ],
    source: `
      class S {
        run(tenantId) {
          return this.prisma.branch.findMany({
            where: { tenantId },
            select: { id: true },
          });
        }
      }`,
    expect: ["sem-identidade"],
  },
  {
    name: "tenant-wide: a autorizacao NAO relaxa o tenantId",
    file: `${MODULE_PREFIX}/public-branches.service.ts`,
    allowlist: [],
    tenantWide: [
      {
        file: `${MODULE_PREFIX}/public-branches.service.ts`,
        model: "Branch",
        operation: "findMany",
        identityKeys: ["id"],
        reason: "fixture do autoteste: a lista de filiais irmas atravessa filiais por definicao",
      },
    ],
    source: `
      class S {
        run(ids) {
          return this.prisma.branch.findMany({
            where: { id: { in: ids } },
            select: { id: true },
          });
        }
      }`,
    expect: ["sem-tenant"],
  },
  {
    name: "tenant-wide: chave de identidade como substring de outro nome nao conta",
    file: `${MODULE_PREFIX}/customer/me-orders.service.ts`,
    allowlist: [],
    tenantWide: [
      {
        file: `${MODULE_PREFIX}/customer/me-orders.service.ts`,
        model: "PublicOrderTicket",
        operation: "findMany",
        identityKeys: ["accountId"],
        reason: "fixture do autoteste: os pedidos da conta atravessam as filiais da rede",
      },
    ],
    source: `
      class S {
        run(tenantId, storeCustomerAccountId) {
          return this.prisma.publicOrderTicket.findMany({
            where: { tenantId, storeCustomerAccountId },
            select: { id: true },
          });
        }
      }`,
    expect: ["sem-identidade"],
  },
  {
    name: "tenant-wide: os pedidos da conta, presos pela coluna declarada, passam",
    file: `${MODULE_PREFIX}/customer/me-orders.service.ts`,
    allowlist: [],
    tenantWide: [
      {
        file: `${MODULE_PREFIX}/customer/me-orders.service.ts`,
        model: "PublicOrderTicket",
        operation: "findMany",
        identityKeys: ["storeCustomerAccountId"],
        reason: "fixture do autoteste: os pedidos da conta atravessam as filiais da rede",
      },
    ],
    source: `
      class S {
        run(tenantId, storeCustomerAccountId) {
          return this.prisma.publicOrderTicket.findMany({
            where: { tenantId, storeCustomerAccountId },
            select: { id: true, displayCode: true },
          });
        }
      }`,
    expect: [],
  },
  {
    name: "tenant-wide: create autorizado exige tenantId + identidade em `data`",
    file: `${MODULE_PREFIX}/customer/store-customer-account.service.ts`,
    allowlist: [],
    tenantWide: [
      {
        file: `${MODULE_PREFIX}/customer/store-customer-account.service.ts`,
        model: "PublicOrderTicket",
        operation: "create",
        identityKeys: ["storeCustomerAccountId"],
        reason: "fixture do autoteste: a escrita presa a conta e a forma das sessoes do cliente",
      },
    ],
    source: `
      class S {
        ok(tenantId, storeCustomerAccountId) {
          return this.prisma.publicOrderTicket.create({
            data: { tenantId, storeCustomerAccountId, customerName: 'x' },
            select: { id: true },
          });
        }
        semIdentidade(tenantId) {
          return this.prisma.publicOrderTicket.create({
            data: { tenantId, customerName: 'x' },
            select: { id: true },
          });
        }
      }`,
    expect: ["sem-identidade"],
  },
  {
    name: "tenant-wide: upsert autorizado precisa da identidade em `where` E em `create`",
    file: `${MODULE_PREFIX}/customer/store-customer-account.service.ts`,
    allowlist: [],
    tenantWide: [
      {
        file: `${MODULE_PREFIX}/customer/store-customer-account.service.ts`,
        model: "PublicOrderTicket",
        operation: "upsert",
        identityKeys: ["storeCustomerAccountId"],
        reason: "fixture do autoteste: a escrita presa a conta e a forma das sessoes do cliente",
      },
    ],
    source: `
      class S {
        run(tenantId, storeCustomerAccountId) {
          return this.prisma.publicOrderTicket.upsert({
            where: { tenantId, storeCustomerAccountId },
            create: { tenantId, customerName: 'x' },
            update: { customerName: 'y' },
          });
        }
      }`,
    expect: ["sem-identidade"],
  },
  {
    name: "tenant-wide: include continua proibido mesmo autorizado",
    file: `${MODULE_PREFIX}/public-branches.service.ts`,
    allowlist: [],
    tenantWide: [
      {
        file: `${MODULE_PREFIX}/public-branches.service.ts`,
        model: "Branch",
        operation: "findMany",
        identityKeys: ["id"],
        reason: "fixture do autoteste: a lista de filiais irmas atravessa filiais por definicao",
      },
    ],
    source: `
      class S {
        run(tenantId, ids) {
          return this.prisma.branch.findMany({
            where: { tenantId, id: { in: ids } },
            include: { storefrontSlugs: true },
          });
        }
      }`,
    expect: ["travessia"],
  },
  {
    name: "tenant-wide: a autorizacao vale por (arquivo, modelo, operacao) — outro arquivo nao herda",
    file: `${MODULE_PREFIX}/outro.service.ts`,
    allowlist: [],
    tenantWide: [
      {
        file: `${MODULE_PREFIX}/public-branches.service.ts`,
        model: "Branch",
        operation: "findMany",
        identityKeys: ["id"],
        reason: "fixture do autoteste: a lista de filiais irmas atravessa filiais por definicao",
      },
    ],
    source: `
      class S {
        run(tenantId, ids) {
          return this.prisma.branch.findMany({
            where: { tenantId, id: { in: ids } },
            select: { id: true },
          });
        }
      }`,
    expect: ["sem-branch"],
    // ...e a entrada, sem consulta que a use, e uma allowlist morta.
    expectDead: [`${MODULE_PREFIX}/public-branches.service.ts#Branch.findMany`],
  },
  {
    name: "tenant-wide: entrada usada nao e morta",
    file: `${MODULE_PREFIX}/public-branches.service.ts`,
    allowlist: [],
    tenantWide: [
      {
        file: `${MODULE_PREFIX}/public-branches.service.ts`,
        model: "Branch",
        operation: "findMany",
        identityKeys: ["id"],
        reason: "fixture do autoteste: a lista de filiais irmas atravessa filiais por definicao",
      },
    ],
    source: `
      class S {
        run(tenantId, ids) {
          return this.prisma.branch.findMany({
            where: { tenantId, id: { in: ids } },
            select: { id: true },
          });
        }
      }`,
    expect: [],
    expectDead: [],
  },
  {
    name: "tenant-wide: entrada sem identityKeys, sem reason ou com chave so de escopo e invalida",
    file: `${MODULE_PREFIX}/public-branches.service.ts`,
    allowlist: [],
    tenantWide: [
      {
        file: `${MODULE_PREFIX}/public-branches.service.ts`,
        model: "Branch",
        operation: "findMany",
        identityKeys: ["branchId"],
        reason: "curta",
      },
    ],
    source: `
      class S {
        run(tenantId, ids) {
          return this.prisma.branch.findMany({
            where: { tenantId, id: { in: ids } },
            select: { id: true },
          });
        }
      }`,
    // Sem chave de identidade valida, a consulta reprova por sem-identidade;
    // e a propria entrada reprova por allowlist-invalida.
    expect: ["sem-identidade"],
    expectInvalid: 1,
  },

  /* ------------------------------------------------------------------ *
   * A CHAVE PRECISA SER ESTRUTURAL (revisao adversarial da onda 0, M2).
   *
   * A chave de identidade e a UNICA coisa que a autorizacao de tenant
   * inteiro exige, entao ela nao pode ser satisfeita por texto. Cada caso
   * abaixo passava na versao anterior do gate (RegExp de palavra inteira
   * sobre o texto do container) e le o tenant inteiro.
   * ------------------------------------------------------------------ */
  {
    name: "estrutural: a chave de identidade dentro de um ramo OR nao prende a consulta",
    file: `${MODULE_PREFIX}/customer/store-customer-session.service.ts`,
    allowlist: [],
    tenantWide: [
      {
        file: `${MODULE_PREFIX}/customer/store-customer-session.service.ts`,
        model: "Branch",
        operation: "findFirst",
        identityKeys: ["id"],
        reason: "fixture do autoteste: a sessao do cliente e presa pelo hash do bearer",
      },
    ],
    source: `
      class S {
        run(tenantId, id) {
          return this.prisma.branch.findFirst({
            where: { tenantId, OR: [{ id }, { publicOrderingEnabled: true }] },
            select: { id: true },
          });
        }
      }`,
    expect: ["sem-identidade"],
  },
  {
    name: "estrutural: a chave de identidade NEGADA nao prende a consulta",
    file: `${MODULE_PREFIX}/customer/store-customer-session.service.ts`,
    allowlist: [],
    tenantWide: [
      {
        file: `${MODULE_PREFIX}/customer/store-customer-session.service.ts`,
        model: "Branch",
        operation: "findMany",
        identityKeys: ["id"],
        reason: "fixture do autoteste: a sessao do cliente e presa pelo hash do bearer",
      },
    ],
    source: `
      class S {
        run(tenantId, id) {
          return this.prisma.branch.findMany({
            where: { tenantId, NOT: { id } },
            select: { id: true },
          });
        }
      }`,
    expect: ["sem-identidade"],
  },
  {
    name: "estrutural: a chave de identidade num comentario nao prende a consulta",
    file: `${MODULE_PREFIX}/customer/store-customer-session.service.ts`,
    allowlist: [],
    tenantWide: [
      {
        file: `${MODULE_PREFIX}/customer/store-customer-session.service.ts`,
        model: "Branch",
        operation: "findFirst",
        identityKeys: ["id"],
        reason: "fixture do autoteste: a sessao do cliente e presa pelo hash do bearer",
      },
    ],
    source: `
      class S {
        run(tenantId) {
          return this.prisma.branch.findFirst({
            where: { tenantId, publicOrderingEnabled: true /* id conferido depois */ },
            select: { id: true },
          });
        }
      }`,
    expect: ["sem-identidade"],
  },
  {
    name: "estrutural: a chave de identidade como VALOR de outro campo nao prende a consulta",
    file: `${MODULE_PREFIX}/customer/store-customer-session.service.ts`,
    allowlist: [],
    tenantWide: [
      {
        file: `${MODULE_PREFIX}/customer/store-customer-session.service.ts`,
        model: "Branch",
        operation: "findFirst",
        identityKeys: ["id"],
        reason: "fixture do autoteste: a sessao do cliente e presa pelo hash do bearer",
      },
    ],
    source: `
      class S {
        run(tenantId) {
          return this.prisma.branch.findFirst({
            where: { tenantId, name: 'id' },
            select: { id: true },
          });
        }
      }`,
    expect: ["sem-identidade"],
  },
  {
    name: "estrutural: dentro de AND a chave conta (conjuncao estreita), inclusive o tenantId",
    file: `${MODULE_PREFIX}/customer/store-customer-session.service.ts`,
    allowlist: [],
    tenantWide: [
      {
        file: `${MODULE_PREFIX}/customer/store-customer-session.service.ts`,
        model: "Branch",
        operation: "findFirst",
        identityKeys: ["id"],
        reason: "fixture do autoteste: a sessao do cliente e presa pelo hash do bearer",
      },
    ],
    source: `
      class S {
        run(tenantId, id) {
          return this.prisma.branch.findFirst({
            where: { AND: [{ tenantId }, { id, publicOrderingEnabled: true }] },
            select: { id: true },
          });
        }
      }`,
    expect: [],
  },
  {
    name: "estrutural (regra 1): tenantId e branchId so em comentario nao escopam",
    file: `${MODULE_PREFIX}/qualquer.service.ts`,
    allowlist: [],
    source: `
      class S {
        run() {
          return this.prisma.publicOrderTicket.findMany({
            where: { status: 'PENDING_REVIEW' /* tenantId e branchId vem do guard */ },
            select: { id: true },
          });
        }
      }`,
    expect: ["sem-tenant", "sem-branch"],
  },
  {
    name: "estrutural (regra 1): tenantId e branchId como VALOR de string nao escopam",
    file: `${MODULE_PREFIX}/qualquer.service.ts`,
    allowlist: [],
    source: `
      class S {
        run() {
          return this.prisma.publicOrderTicket.findMany({
            where: { customerNote: 'tenantId branchId' },
            select: { id: true },
          });
        }
      }`,
    expect: ["sem-tenant", "sem-branch"],
  },
  {
    name: "estrutural (regra 1): tenantId e branchId dentro de um ramo OR nao escopam",
    file: `${MODULE_PREFIX}/qualquer.service.ts`,
    allowlist: [],
    source: `
      class S {
        run(tenantId, branchId) {
          return this.prisma.publicOrderTicket.findMany({
            where: { OR: [{ tenantId, branchId }, { status: 'PENDING_REVIEW' }] },
            select: { id: true },
          });
        }
      }`,
    expect: ["sem-tenant", "sem-branch"],
  },
  {
    name: "estrutural (regra 1): o seletor de unica composta e uma conjuncao e escopa",
    file: `${MODULE_PREFIX}/qualquer.service.ts`,
    allowlist: [],
    source: `
      class S {
        run(tenantId, branchId, date) {
          return this.prisma.publicOrderTicket.findUnique({
            where: { tenantId_branchId_clientRequestId: { tenantId, branchId, clientRequestId: date } },
            select: { id: true },
          });
        }
      }`,
    expect: [],
  },
  {
    name: "estrutural (regra 1): no modelo Branch a filial e o proprio id",
    file: `${MODULE_PREFIX}/qualquer.service.ts`,
    allowlist: [],
    source: `
      class S {
        run(tenantId, branchId) {
          return this.prisma.branch.findFirst({
            where: { tenantId, id: branchId },
            select: { timezone: true },
          });
        }
        semId(tenantId) {
          return this.prisma.branch.findFirst({
            where: { tenantId, publicOrderingEnabled: true },
            select: { timezone: true },
          });
        }
        lista(tenantId, ids) {
          // Uma LISTA de filiais atravessa filiais: e caso de TENANT_WIDE_ALLOWLIST.
          return this.prisma.branch.findMany({
            where: { tenantId, id: { in: ids } },
            select: { timezone: true },
          });
        }
      }`,
    expect: ["sem-branch", "sem-branch"],
  },
  {
    name: "estrutural (regra 1): createMany com .map le o literal do corpo, e toda linha precisa do escopo",
    file: `${MODULE_PREFIX}/qualquer.service.ts`,
    allowlist: [],
    source: `
      class S {
        ok(tenantId, branchId, rows) {
          return this.prisma.publicOrderTicket.createMany({
            data: rows.map((row) => ({ tenantId, branchId, customerName: row.name })),
          });
        }
        okLista(tenantId, branchId) {
          return this.prisma.publicOrderTicket.createMany({
            data: [{ tenantId, branchId, customerName: 'a' }, { tenantId, branchId, customerName: 'b' }],
          });
        }
        umaLinhaSemEscopo(tenantId, branchId) {
          return this.prisma.publicOrderTicket.createMany({
            data: [{ tenantId, branchId, customerName: 'a' }, { customerName: 'b' }],
          });
        }
        opaco(rows) {
          return this.prisma.publicOrderTicket.createMany({ data: rows });
        }
      }`,
    expect: ["sem-tenant", "sem-branch", "sem-tenant", "sem-branch"],
  },
  {
    name: "estrutural (regra 1): container que nao e literal de objeto e opaco e reprova",
    file: `${MODULE_PREFIX}/qualquer.service.ts`,
    allowlist: [],
    source: `
      class S {
        run(filtro) {
          return this.prisma.publicOrderTicket.findMany({
            where: filtro,
            select: { id: true },
          });
        }
      }`,
    expect: ["sem-tenant", "sem-branch"],
  },
];

function selfTest() {
  const failures = [];

  for (const testCase of SELF_TEST_CASES) {
    const allowlist = testCase.allowlist.map((entry) => ({ ...entry }));
    const tenantWide = (testCase.tenantWide ?? []).map((entry) => ({ ...entry }));
    const { findings } = analyzeSource(
      testCase.file,
      testCase.source,
      allowlist,
      tenantWide,
    );
    const rules = findings.map((finding) => finding.rule).sort();
    const expected = [...testCase.expect].sort();
    if (JSON.stringify(rules) !== JSON.stringify(expected)) {
      failures.push(
        `  ${testCase.name}\n    esperado: [${expected.join(", ")}]\n    obtido:   [${rules.join(", ")}]`,
      );
    }
    if (testCase.expectDead) {
      const dead = deadEntries(tenantWide, "TENANT_WIDE_ALLOWLIST")
        .map((finding) => {
          const entry = tenantWide.find((item) => item.file === finding.file && !item.used);
          return `${finding.file}#${entry.model}.${entry.operation}`;
        })
        .sort();
      if (JSON.stringify(dead) !== JSON.stringify([...testCase.expectDead].sort())) {
        failures.push(
          `  ${testCase.name} (mortas)\n    esperado: [${testCase.expectDead.join(", ")}]\n    obtido:   [${dead.join(", ")}]`,
        );
      }
    }
    if (testCase.expectInvalid !== undefined) {
      const invalid = invalidTenantWideEntries(tenantWide).length;
      if (invalid !== testCase.expectInvalid) {
        failures.push(
          `  ${testCase.name} (invalidas)\n    esperado: ${testCase.expectInvalid}\n    obtido:   ${invalid}`,
        );
      }
    }
  }

  if (failures.length > 0) {
    console.error("[public-store] AUTOTESTE DO GATE FALHOU:");
    for (const failure of failures) console.error(failure);
    console.error(
      "\n[public-store] O gate nao consegue provar que pega o vazamento que ele existe\n" +
        "               para pegar. Nenhum verde deste arquivo vale nada ate isto passar.",
    );
    return false;
  }

  console.log(
    `[public-store] autoteste do gate: ${SELF_TEST_CASES.length} casos OK ` +
      "(inclui a leitura cross-tenant que a versao anterior aprovava).",
  );
  return true;
}

function main() {
  const onlySelfTest = process.argv.includes("--selftest");

  if (!selfTest()) {
    process.exit(1);
  }
  if (onlySelfTest) return;

  if (!existsSync(MODULE_DIR)) {
    // O gate nasce antes do módulo de propósito: assim o PRIMEIRO arquivo
    // escrito já entra coberto, em vez de o gate ser adicionado depois sobre
    // código que já tomou decisões.
    console.log(
      "[public-store] modulo ainda nao existe; gate armado e aguardando.",
    );
    return;
  }

  const files = walk(MODULE_DIR);
  const allowlist = GLOBAL_SWEEP_ALLOWLIST.map((entry) => ({ ...entry }));
  const tenantWide = TENANT_WIDE_ALLOWLIST.map((entry) => ({ ...entry }));
  const findings = [];
  let scannedCalls = 0;

  // Entrada mal formada reprova ANTES de relaxar qualquer consulta.
  findings.push(...invalidTenantWideEntries(tenantWide));

  for (const file of files) {
    const rel = relative(ROOT, file).replace(/\\/g, "/");
    const analysis = analyzeSource(
      rel,
      readFileSync(file, "utf8"),
      allowlist,
      tenantWide,
    );
    findings.push(...analysis.findings);
    scannedCalls += analysis.scannedCalls;
  }

  // Allowlist morta é permissão órfã: alguém apaga a consulta autorizada e a
  // licença fica no arquivo esperando a próxima consulta do mesmo formato.
  // Vale para as duas listas.
  findings.push(...deadEntries(allowlist, "GLOBAL_SWEEP_ALLOWLIST"));
  findings.push(...deadEntries(tenantWide, "TENANT_WIDE_ALLOWLIST"));

  console.log(
    `\n[public-store] ${files.length} arquivos, ${scannedCalls} queries analisadas, ` +
      `${findings.length} violacoes, ${allowlist.length} varredura(s) global(is) autorizada(s), ` +
      `${tenantWide.length} leitura(s) de tenant inteiro autorizada(s).`,
  );

  if (findings.length === 0) {
    console.log("[public-store] OK — baseline zero mantido.");
    return;
  }

  for (const finding of findings) {
    console.error(
      `  ${finding.file}:${finding.line}  [${finding.rule}] ${finding.detail}`,
    );
  }
  console.error(
    "\n[public-store] Este modulo nao tem catraca. Toda query precisa de tenantId E branchId\n" +
      "               DENTRO do where (ou do data, ao criar), e nenhuma pode atravessar\n" +
      `               relacao por include. Unica excecao por arquivo: ${RESOLVER_FILE}.\n` +
      "               Varredura global exige entrada nomeada em GLOBAL_SWEEP_ALLOWLIST\n" +
      "               e so pode ler tenantId/branchId. Leitura de tenant inteiro (conta do\n" +
      "               cliente, clube, filiais irmas) exige entrada em TENANT_WIDE_ALLOWLIST\n" +
      "               com chave de identidade — e continua exigindo tenantId.",
  );
  process.exit(1);
}

main();
