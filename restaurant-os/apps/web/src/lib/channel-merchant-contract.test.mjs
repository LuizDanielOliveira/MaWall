import assert from "node:assert/strict";
import { readFileSync as bytesDoArquivo } from "node:fs";
import test from "node:test";
import { readCatalogSource } from "./locale-catalog.mjs";
import { AUTO_PRINT_ENABLED_KEY } from "./channel-auto-print.js";

/*
 * CRLF NORMALIZADO NA LEITURA (29/08/2026). A arvore no Windows vem em CRLF
 * e os recortes deste contrato (indexOf/slice/regex com \n) sao escritos em
 * LF: sem isto ele reprova nesta maquina e passa no CI — o falso vermelho que
 * ensina a ignorar o CI. Mesma cura de
 * `platform-provisioning-contract.test.mjs`; nenhuma assercao muda.
 */
const readFileSync = (alvo, opcoes) => {
  const bruto = bytesDoArquivo(alvo, opcoes);
  return typeof bruto === "string" ? bruto.replace(/\r\n/g, "\n") : bruto;
};

/**
 * Contrato do painel "Loja no iFood" (modulo Merchant) e da impressao
 * automatica do pedido de canal.
 *
 * O que este arquivo prende — cada item ja e um jeito conhecido de quebrar a
 * loja de verdade, nao hipotese:
 *  1. as SETE rotas do backend, letra por letra: rota errada e 404 silencioso
 *     (o guard fail-closed responde igual para rota inexistente e proibida);
 *     a setima e o CADASTRO (checklist Merchant do iFood, item 1: lista e
 *     detalhe do merchant demonstrados pela UI);
 *  2. o PUT de horarios sai SEMPRE com a semana inteira — o parceiro
 *     SUBSTITUI o horario, entao dia omitido = loja FECHADA naquele dia. Um
 *     envio "so do dia que mudou" fecharia a loja nos outros seis;
 *  3. a pausa manda DURACAO + motivo, nunca datas montadas no navegador (o
 *     relogio do caixa erra e o parceiro recusa sobreposicao);
 *  4. o motivo da pausa e obrigatorio antes de habilitar o botao;
 *  5. toda string do painel existe nos DOIS catalogos;
 *  6. a impressao automatica da comanda do canal e DO APARELHO (localStorage),
 *     nunca do servidor: a impressora esta ligada no PC do caixa, e uma chave
 *     de filial faria o notebook do dono abrir dialogo de impressao a cada
 *     pedido do iFood;
 *  7. ela imprime UMA previa por vez e UMA vez por pedido. Duas previas
 *     abertas juntas deixam duas `.print-area` empilhadas em `position:
 *     absolute; left:0; top:0` (documents.print.css) — as duas comandas saem
 *     sobrepostas no mesmo papel. E sem o carimbo da primeira leitura, abrir a
 *     central no meio do turno cuspiria o turno inteiro em papel.
 */

const read = (relative) =>
  readFileSync(new URL(relative, import.meta.url), "utf8");

const apiSource = read("./api.ts");
const center = read("../components/integrations/IntegrationManagementCenter.tsx");
const ordersCenter = read("../components/orders/OrdersCenter.tsx");
const autoPrint = read("./channel-auto-print.js");
const productionCard = read(
  "../components/production/ProductionTicketCard.tsx",
);
const printButton = read("../components/documents/PrintButton.tsx");
const ptBR = readCatalogSource("pt-BR");
const enUS = readCatalogSource("en-US");

test("api.ts declares the seven merchant routes exactly as the backend serves them", () => {
  const base = String.raw`\/integrations\/connections\/\$\{encodeURIComponent\(publicId\)\}\/merchant`;

  assert.match(
    apiSource,
    /fetchMerchantStatus\(\s*token: string,\s*publicId: string,/,
  );
  assert.match(apiSource, new RegExp(base + "\\/status`"));
  // A releitura FORCADA e uma QUERY na mesma rota: o cache do status e por
  // PROCESSO, e sem ela o painel podia responder do cache de uma replica que
  // nunca soube da pausa (ou do cache negativo de um blip ja resolvido).
  assert.match(apiSource, /options\.refresh \? `\$\{path\}\?refresh=1` : path/);

  // Cadastro (checklist Merchant item 1): mesma rota-base, mesmo `?refresh=1`
  // do status — o botao "Atualizar" atravessa os 60s de cache do servidor.
  assert.match(
    apiSource,
    /fetchMerchantProfile\(\s*token: string,\s*publicId: string,\s*options: \{ refresh\?: boolean; page\?: number; size\?: number \} = \{\},/,
  );
  assert.match(apiSource, new RegExp(base + "\\/profile`"));
  // A query e MONTADA (refresh + page + size do checklist Merchant), mas a
  // rota-base continua a mesma e sem query nenhuma quando nada foi pedido.
  assert.match(
    apiSource,
    /return apiFetch<MerchantProfile \| MerchantUnavailable>\(\s*search \? `\$\{path\}\?\$\{search\}` : path,/,
  );

  assert.match(
    apiSource,
    /listMerchantInterruptions\(token: string, publicId: string\)/,
  );
  assert.match(apiSource, new RegExp(base + "\\/interruptions`"));

  assert.match(apiSource, /createMerchantInterruption\(/);
  assert.match(apiSource, /deleteMerchantInterruption\(/);
  // O id da pausa tambem viaja escapado: vem do parceiro, nao e nosso.
  assert.match(
    apiSource,
    new RegExp(
      base +
        "\\/interruptions\\/\\$\\{encodeURIComponent\\(interruptionId\\)\\}`",
    ),
  );

  assert.match(
    apiSource,
    /fetchMerchantOpeningHours\(token: string, publicId: string\)/,
  );
  assert.match(apiSource, /saveMerchantOpeningHours\(/);
  assert.match(apiSource, new RegExp(base + "\\/opening-hours`"));
});

test("the opening-hours PUT always carries the whole week, never a single day", () => {
  // O construtor do corpo percorre os 7 dias; se alguem trocar por "so o dia
  // editado", este teste cai antes de a loja fechar sozinha.
  assert.match(
    center,
    /function buildWeekOpeningHours\([\s\S]*?for \(const day of WEEK_DAYS\)/,
  );
  assert.match(center, /WEEK_DAYS: OpeningHoursDayOfWeek\[\] = \[/);
  // O rascunho nasce com os 7 dias, mesmo vazios.
  assert.match(center, /for \(const day of WEEK_DAYS\) draft\[day\] = \[\];/);
  // E a tela avisa a consequencia de deixar um dia sem turno.
  assert.match(center, /merchant\.hours\.closedWarning/);
  // Teto de turno igual ao do DTO e ao do parceiro (24h). Com 1439 aqui, uma
  // loja 24h carregava o editor com um valor que a propria tela recusava — e
  // nao conseguia mais gravar horario NENHUM.
  assert.match(center, /row\.duration > 1440/);
  assert.doesNotMatch(center, /row\.duration > 1439/);
});

test("the whole-week PUT carries the baseline it edited (or it closes days silently)", () => {
  // O rascunho e reconciliado com re-leituras: semear uma vez so deixava a aba
  // aberta desde de manha gravar uma semana sem o dia criado no Portal do
  // Parceiro a tarde — e dia ausente do PUT = loja FECHADA la.
  assert.match(apiSource, /baseline\?: OpeningHoursShift\[\]/);
  assert.match(center, /\{ baseline: weekBaseline \}/);
  assert.match(center, /setHoursStale\(true\)/);
  assert.match(
    center,
    /disabled=\{saveHours\.isPending \|\| !weekTouched \|\| hoursStale\}/,
    "com o horario mudado por fora, salvar o rascunho velho fecha dias",
  );
  // E a re-leitura precisa ser GARANTIDA por intervalo: o focus refetch
  // global (ligado em 14/08/2026) so dispara quando a aba e refocada — a
  // aba deixada focada o dia todo nunca o veria.
  assert.match(center, /refetchInterval: 5 \* 60_000/);
});

test("the pause list is filtered by `end > now` and the panel derives 'paused now'", () => {
  // A lista do parceiro NAO e "pausas ativas" (pausa encerrada fica nela por
  // horas). Sem o filtro, o painel anunciava loja pausada, com botao "Reabrir
  // agora", enquanto a loja vendia.
  assert.match(center, /function isPauseOver\(/);
  assert.match(center, /\.filter\(\(pause\) => !isPauseOver\(pause, now\)\)/);
  // "Pausada agora" vem da LISTA (start <= agora < end), nunca do status: com
  // pausa ativa, o status do parceiro ficou 102s dizendo "Loja aberta".
  assert.match(center, /function isPauseActiveNow\(/);
  assert.match(center, /merchant\.pause\.activeNow/);
  // Data do parceiro pode faltar: o painel delega ao formatador canonico, que
  // valida o instante e devolve travessao sem derrubar a aba.
  assert.match(
    center,
    /function formatDateTime\(value: string \| null \| undefined\)/,
  );
  assert.match(
    center,
    /return formatBranchDateTime\(value\);/,
  );
});

test("the penalty warning reads `reopenable` where the partner actually emits it", () => {
  // `reopenable` so existe no STATUS, por operacao — a lista de pausas nunca
  // o traz. Enquanto o aviso lia `pause.reopenable`, ele era codigo morto: o
  // botao "Reabrir agora" continuava na tela para uma loja fechada por
  // penalidade, e cada clique voltava com erro generico.
  assert.match(
    apiSource,
    /export type MerchantStatus = \{[\s\S]*?reopenable\?: boolean \| null;[\s\S]*?\r?\n\};/,
    "o sinal de penalidade tem que existir no tipo do STATUS, nao so na pausa",
  );
  assert.match(center, /operation\.reopenable === false/);
  assert.match(
    center,
    /operation\.state === "CLOSED" \|\| operation\.state === "ERROR"/,
  );
  assert.match(center, /!partnerLocked && \(/);
});

test("the store's `available` flag crosses service -> type -> screen, per operation", () => {
  // Criterio LITERAL do checklist Merchant (lido em 29/08/2026):
  // "GET /merchants/{merchantId}/status com loja ABERTA -> state OK ou
  // WARNING com available:true" / "com loja FECHADA -> state CLOSED com
  // available:false". O adapter ja lia o campo, mas o servico o descartava e
  // ele nao existia no tipo: a tela nao tinha como responder a unica pergunta
  // que o analista faz olhando por cima do ombro — "a loja esta aceitando
  // pedido AGORA?".
  assert.match(
    apiSource,
    /export type MerchantStatus = \{[\s\S]*?available\?: boolean \| null;[\s\S]*?\r?\n\};/,
    "sem o campo no tipo do STATUS, a tela nao ve o que o iFood mandou",
  );

  // Os TRES estados sao distinguidos: sim, nao e "o parceiro nao informou".
  // Colapsar ausencia em `false` anunciaria loja fechada por omissao.
  assert.match(
    center,
    /function merchantAvailableTone\(available: boolean \| null \| undefined\)/,
  );
  assert.match(center, /if \(available === true\) return "is-ok";/);
  assert.match(center, /if \(available === false\) return "is-closed";/);
  // E o valor lido e o da OPERACAO, nao um resumo da loja inteira.
  assert.match(center, /merchantAvailableLabel\(t, operation\.available\)/);
  assert.match(center, /merchantAvailableTone\(operation\.available\)/);
  assert.match(center, /merchant\.available\.yes/);
  assert.match(center, /merchant\.available\.no/);
  assert.match(center, /merchant\.available\.unknown/);
  assert.doesNotMatch(
    center,
    /operation\.available \?\?\s*false/,
    "ausencia nunca vira false: a lei do projeto e preservar a diferenca",
  );

  for (const [name, catalog] of [
    ["pt-BR", ptBR],
    ["en-US", enUS],
  ]) {
    for (const key of ["yes", "no", "unknown"]) {
      assert.match(
        catalog,
        new RegExp(`^\\s+${key}:`, "m"),
        `${name}: falta merchant.available.${key}`,
      );
    }
  }
});

test("the merchant listing page size is a real parameter, demonstrable on screen", () => {
  // Criterio do checklist Merchant: "GET /merchants?page=1&size=10 -> maximo
  // 10". O adapter aceitava page/size, mas o servico fixava 1/50 e a rota nao
  // expunha nada: nao havia como demonstrar o criterio ao analista.
  assert.match(
    apiSource,
    /fetchMerchantProfile\(\s*token: string,\s*publicId: string,\s*options: \{ refresh\?: boolean; page\?: number; size\?: number \} = \{\},/,
  );
  assert.match(apiSource, /query\.set\("size", String\(options\.size\)\)/);
  assert.match(apiSource, /query\.set\("page", String\(options\.page\)\)/);
  // O `?refresh=1` continua sendo o mesmo da releitura forcada.
  assert.match(apiSource, /query\.set\("refresh", "1"\)/);

  // A tela ESCOLHE o tamanho (senao o parametro so existe no servidor) e o
  // tamanho entra na chave da query — sem isso o React Query devolveria a
  // pagina anterior e a tela afirmaria um teto que ninguem aplicou.
  assert.match(center, /MERCHANT_LIST_SIZES = \[10, 25, 50\]/);
  assert.match(
    center,
    /api\.fetchMerchantProfile\(token, connection\.publicId, \{\s*refresh,\s*size: listSize,/,
  );
  assert.match(center, /profileKey = \[[\s\S]*?String\(listSize\),/);
  assert.match(center, /merchant\.profile\.pageSizeLabel/);
  // O TETO e do servidor (spec channel-merchant.service.spec.ts): o numero
  // escolhido na tela e um pedido, nunca a lei.
});

test("writes reconcile LATER: the partner list is eventually consistent", () => {
  // Medido: ~5-6s para a pausa nova aparecer, ~5-15s para a removida sumir.
  // Re-listar na hora mostrava o CONTRARIO do que acabou de acontecer — o
  // dono pausava, lia "Nenhuma pausa ativa" e pausava de novo (409).
  assert.match(center, /MERCHANT_RECONCILE_DELAY_MS = 12_000/);
  assert.match(
    center,
    /window\.setTimeout\([\s\S]*?MERCHANT_RECONCILE_DELAY_MS/,
  );
  assert.match(center, /function patchInterruptions\(/);
  assert.doesNotMatch(
    center,
    /function invalidateMerchant\(/,
    "invalidar na hora e exatamente o que fazia a tela desmentir a acao",
  );
  // E a lista volta a se reler sozinha depois disso.
  assert.match(
    center,
    /queryFn: \(\) => api\.listMerchantInterruptions[\s\S]*?refetchInterval: 60_000/,
  );
});

test("a reopen that removed nothing does not claim the store reopened", () => {
  // O 404 do parceiro e tratado como sucesso pelo adapter; sem distinguir,
  // a tela dizia "Loja reaberta" para um clique sem efeito nenhum.
  assert.match(apiSource, /apiFetch<\{ removed: boolean \}>/);
  assert.match(center, /result\?\.removed === false/);
  assert.match(center, /merchant\.pause\.alreadyGone/);
});

test("the two 409s of pausing are told apart, not collapsed into 'overlap'", () => {
  // A API responde 409 em DOIS casos diferentes: pausa sobreposta (o parceiro
  // recusou, nada foi criado) e pausa NAO CONFIRMADA (timeout, ou 2xx sem id —
  // a pausa pode existir). Enquanto a tela lia so o status, os dois viravam
  // "ja existe uma pausa": no segundo caso isso e falso e, pior, afirma que
  // nada foi criado — que e exatamente o que ninguem sabe. O codigo do corpo
  // e o unico jeito de separar.
  assert.match(center, /"CHANNEL_MERCHANT_PAUSE_UNCONFIRMED"/);
  assert.match(center, /merchant\.pause\.unconfirmed/);
  assert.match(center, /merchant\.pause\.overlap/);
  // O texto do caso indeterminado nao pode mandar repetir: repetir manda uma
  // janela deslocada, que o iFood registra como uma SEGUNDA pausa.
  for (const [name, catalog] of [
    ["pt-BR", ptBR],
    ["en-US", enUS],
  ]) {
    const unconfirmed = catalog.match(/unconfirmed:\s*\n?\s*"([^"]+)"/);
    assert.ok(unconfirmed, `${name}: falta merchant.pause.unconfirmed`);
    assert.doesNotMatch(
      unconfirmed[1],
      /tente novamente|try again/i,
      `${name}: o texto de pausa nao confirmada nao pode convidar a repetir`,
    );
  }
});

test("pausing sends duration and reason; the server builds the window", () => {
  // Minutos + motivo saem daqui; start/end sao decisao do servidor.
  assert.match(apiSource, /minutes: number/);
  assert.match(apiSource, /description: string/);
  assert.doesNotMatch(
    center,
    /createMerchantInterruption\([^)]*start:/,
    "a tela nao pode montar start/end da pausa — quem monta e o servidor",
  );
  assert.match(center, /MERCHANT_PAUSE_PRESETS = \[30, 60, 120, 240\]/);
});

test("the pause button stays locked until a reason is typed", () => {
  assert.match(center, /pause\.reasonLabel/);
  assert.match(center, /pauseDraft\.reason\.trim\(\)/);
});

test("every merchant string exists in BOTH catalogs", () => {
  // A chave e procurada pelo TEXTO dela, nao pelo `t(` colado: com o padrao
  // antigo, `t(\n  condicao ? "…overlapError" : "…invalidError",\n …)` passava
  // batido, e as duas chaves ficaram AUSENTES nos dois catalogos — o operador
  // com um turno invalido lia o identificador cru na tela e nao tinha como
  // saber qual dia estava errado.
  const used = new Set();
  for (const match of center.matchAll(
    /"integrations\.center\.merchant\.([a-zA-Z0-9_.]+)"/g,
  )) {
    used.add(match[1]);
  }
  assert.ok(used.size > 20, "o painel deveria usar dezenas de strings");
  for (const key of ["hours.invalidError", "hours.overlapError"]) {
    assert.ok(used.has(key), `a tela precisa usar merchant.${key}`);
  }

  for (const [name, source] of [
    ["pt-BR", ptBR],
    ["en-US", enUS],
  ]) {
    const block = source.split(/\r?\n/);
    const start = block.findIndex((line) => /^ {6}merchant: \{$/.test(line));
    assert.ok(
      start >= 0,
      `${name}: bloco merchant ausente em integrations.center`,
    );

    const leaves = new Set();
    const stack = [];
    for (let i = start + 1; i < block.length; i += 1) {
      const line = block[i];
      if (/^ {6}\},?$/.test(line)) break;
      const open = line.match(/^\s+([a-zA-Z0-9_]+): \{$/);
      if (open) {
        stack.push(open[1]);
        continue;
      }
      if (/^\s+\},?$/.test(line)) {
        stack.pop();
        continue;
      }
      const leaf = line.match(/^\s+([a-zA-Z0-9_]+):/);
      if (leaf) leaves.add([...stack, leaf[1]].join("."));
    }

    for (const key of used) {
      assert.ok(
        leaves.has(key),
        `${name}: falta integrations.center.merchant.${key}`,
      );
    }
    // As chaves montadas por template literal tambem precisam existir.
    for (const dynamic of [
      "state.ok",
      "state.closed",
      "operation.delivery",
      "validation.isConnected",
      "days.monday",
      "days.sunday",
      "pause.preset30",
    ]) {
      assert.ok(leaves.has(dynamic), `${name}: falta merchant.${dynamic}`);
    }
  }
});

test("the channel auto-print switch lives on the DEVICE, never on the server", () => {
  // localStorage, e nada de mandar a preferencia para a API.
  // The shared device-state module owns the value; the legacy planner keeps
  // exporting the same key so existing preferences survive the lazy split.
  assert.equal(AUTO_PRINT_ENABLED_KEY, "mawall.orders.channel-auto-print");
  assert.match(
    ordersCenter,
    /window\.localStorage\.getItem\(AUTO_PRINT_ENABLED_KEY\)/,
  );
  assert.match(
    ordersCenter,
    /window\.localStorage\.setItem\(AUTO_PRINT_ENABLED_KEY/,
  );
  // A chave de FILIAL (`settings.autoPrint*OnOrderSent`) manda nas telas de
  // producao/KDS; a da central e do aparelho e nao pode ser lida de la.
  assert.doesNotMatch(
    ordersCenter,
    /settings\??\.autoPrint/,
    "ler a chave da filial aqui faria o notebook do dono imprimir tambem",
  );
  assert.doesNotMatch(
    ordersCenter,
    /useBranchSettingsContext|updateBranchSettings/,
    "salvar a preferencia no servidor a espalharia para todos os aparelhos",
  );

  // O dono do auto-print das telas de producao/KDS continua sendo a filial.
  assert.match(productionCard, /autoPrintKitchenOnOrderSent/);
  assert.match(productionCard, /autoOpen=\{autoPrint\}/);
});

test("auto-print reuses the existing document pipeline instead of a raw window.print()", () => {
  assert.match(
    ordersCenter,
    /import \{ PrintButton \} from "\.\.\/documents\/PrintButton"/,
  );
  assert.match(ordersCenter, /api\.documents\.(barTicket|kitchenTicket)\(/);
  assert.doesNotMatch(
    ordersCenter,
    /window\.print\(\)/,
    "a isolacao de impressao vive no PrintButton (body.printing-document)",
  );
  // E o gate de permissao do documento continua valendo.
  assert.match(ordersCenter, /can\("document\.print_kitchen"\)/);
  assert.match(ordersCenter, /can\("document\.print_bar"\)/);
});

test("only ONE preview at a time, and the stamp comes AFTER the preview", () => {
  // Fila: a cabeca e a unica montada, e ela so anda quando a previa fecha.
  assert.match(ordersCenter, /const printJob = printQueue\[0\] \?\? null;/);
  assert.match(
    ordersCenter,
    /onClosed=\{\(\{ impresso \}\) => \{[\s\S]*?setPrintQueue\(remaining\);/,
    "sem avancar no fechamento, duas .print-area sairiam sobrepostas no papel",
  );
  // O DESFECHO VIAJA NO FECHAMENTO. Ate 09/08/2026 `onClosed` nao recebia
  // argumento nenhum, e o consumidor gravava o carimbo permanente em QUALQUER
  // fechamento — Esc, X ou clique no fundo. Este contrato agora exige que a
  // previa DIGA se imprimiu.
  assert.match(
    printButton,
    /onClosed\?: \(resultado: \{ impresso: boolean \}\)/,
  );
  // Desde 07/11/2026 o fechamento passa por `closePreview`: o Fechar leva
  // `printedOnce` (fechar sem imprimir deixa o pedido na fila) e o fim da
  // impressao leva `true`, sempre pela versao mais nova de `onClosed`.
  assert.match(printButton, /closePreview\(printedOnce\);/);
  assert.match(printButton, /onClosedRef\.current\?\.\(\{ impresso \}\)/);

  // Dedupe por id de PEDIDO, persistido no proprio aparelho — e carimbado
  // DEPOIS de a previa fechar. O carimbo no enfileiramento era gravado no
  // mesmo tick em que o trabalho so entrava na fila: um F5 no meio da fila
  // descartava em silencio comandas que nunca sairam.
  assert.match(
    autoPrint,
    /AUTO_PRINT_DONE_KEY = "mawall\.orders\.channel-auto-print\.done"/,
  );
  // E O CARIMBO SO COM PAPEL. A gravacao passa pela regra pura
  // `podeCarimbarImpressao`, que exige `impresso` — e que tem teste proprio em
  // `channel-auto-print.test.mjs`. Antes de 09/08/2026 este bloco rodava em
  // qualquer fechamento: fechar a previa com Esc marcava a comanda de um
  // pedido de delivery como impressa PARA SEMPRE naquele aparelho.
  assert.match(
    ordersCenter,
    /podeCarimbarImpressao\(\{[\s\S]*?impresso,[\s\S]*?aindaNaFila:[\s\S]*?next\.ticketId === printJob\.ticketId[\s\S]*?printedRef\.current\.tickets\.set\(printJob\.ticketId, Date\.now\(\)\);[\s\S]*?writeAutoPrintDone\(printedRef\.current\);/,
  );
});

test("the device remembers SINCE WHEN it prints, instead of stamping on mount", () => {
  // A central e desmontada a cada troca de aba do painel. Carimbar como
  // impresso, para sempre, tudo o que estava na tela em cada montagem fazia
  // 30s no mapa do salao apagarem as comandas que entraram no intervalo.
  assert.match(
    autoPrint,
    /AUTO_PRINT_SINCE_KEY = "mawall\.orders\.channel-auto-print\.since"/,
  );
  assert.match(ordersCenter, /const stored = readAutoPrintSince\(\);/);
  // `\r?\n` porque o fonte e CRLF no Windows (git normaliza na saida): amarrar
  // a intencao — `watchingSince` chega ao planejador como argumento proprio —
  // ao fim de linha de UM sistema operacional so torna o contrato instavel.
  assert.match(ordersCenter, /watchingSince,\r?\n/);
  assert.match(autoPrint, /if \(moment <= watchingSince\) continue;/);
  assert.doesNotMatch(
    ordersCenter,
    /seededRef/,
    "o carimbo de montagem e o defeito, nao a protecao",
  );
  // Ligar o interruptor recomeca a contagem: o backlog do turno nao vira papel.
  assert.match(ordersCenter, /writeAutoPrintSince\(from\);/);
  // Segundo cinto: comanda velha demais nunca imprime.
  assert.match(autoPrint, /AUTO_PRINT_MAX_AGE_MS = 15 \* 60 \* 1000/);
  // Pedido esperando decisao (DRAFT) nao imprime: pode ser recusado.
  assert.match(
    autoPrint,
    /if \(order\.status === "DRAFT" \|\| order\.status === "CANCELLED"\) return null;/,
  );
});

test("the print moment follows the TICKET, so scheduled orders still print", () => {
  // O agendado e aceito de manha e so ganha comanda quando o tick dos
  // agendados abre a producao, horas depois: medindo pelo `sentAt`, o pedido
  // que ninguem tem na cabeca era o unico que nunca imprimia.
  assert.match(
    autoPrint,
    /const created = Date\.parse\(ticket\?\.createdAt \?\? ""\);/,
  );
  assert.match(
    autoPrint,
    /moment = moment === null \? created : Math\.max\(moment, created\);/,
  );
});

test("two tabs of the same browser never print the same ticket twice", () => {
  // O interruptor e por ORIGEM: as duas abas estao ligadas juntas e enxergam
  // o mesmo localStorage. Um Set congelado na montagem so descobriria a
  // impressao da outra aba no proximo F5 — duas comandas identicas no papel.
  assert.match(
    autoPrint,
    /AUTO_PRINT_CLAIM_KEY = "mawall\.orders\.channel-auto-print\.claim"/,
  );
  assert.match(
    ordersCenter,
    /const persistedDone = readAutoPrintDone\(nowTs\);[\s\S]*?new Map\(\[\.\.\.inMemoryDone\.tickets, \.\.\.persistedDone\.tickets\]\)/,
    "o rastro do aparelho precisa ser RELIDO a cada passada",
  );
  assert.match(
    ordersCenter,
    /new Map\(\[\.\.\.claimsRef\.current, \.\.\.readAutoPrintClaims\(\)\]\)/,
  );
  // A reserva VENCE: comanda perdida (aba fechada, F5) volta para a fila.
  assert.match(autoPrint, /AUTO_PRINT_CLAIM_TTL_MS = 2 \* 60 \* 1000/);
  assert.match(ordersCenter, /pruneAutoPrintClaims\(/);
});

test("the auto-print strings exist in BOTH catalogs", () => {
  for (const [name, source] of [
    ["pt-BR", ptBR],
    ["en-US", enUS],
  ]) {
    const block = source.split(/\r?\n/);
    const start = block.findIndex((line) => /^ {6}autoPrint: \{$/.test(line));
    assert.ok(start >= 0, `${name}: bloco orders.center.autoPrint ausente`);
    const chunk = block.slice(start, start + 12).join("\n");
    /*
     * `enabled` e `disabled` sairam: eram o texto do cartao flutuante que
     * anunciava o proprio interruptor que o operador acabara de mexer. O dono
     * reprovou a pilha de cartoes, e aqui a caixa marcada JA e o estado — o
     * aviso so repetia o que estava na tela.
     */
    for (const key of [
      "label",
      "hint",
      "printing_one",
      "printing_other",
      "open",
    ]) {
      assert.match(
        chunk,
        new RegExp(`^\\s+${key}:`, "m"),
        `${name}: falta orders.center.autoPrint.${key}`,
      );
    }
    // O aviso de "so neste aparelho" e o que evita o suporte de segunda-feira.
    assert.match(
      chunk,
      /(aparelho|device)/i,
      `${name}: o aviso "por aparelho" sumiu`,
    );
  }
});

test("auto-accept is a connection setting and warns about the 8-minute penalty", () => {
  assert.match(apiSource, /autoAcceptOrders\?: boolean \| null/);
  assert.match(center, /merchant\.autoAccept\.title/);
  // O aviso honesto do risco vive no catalogo, nao no componente.
  for (const [name, source] of [
    ["pt-BR", ptBR],
    ["en-US", enUS],
  ]) {
    assert.match(
      source,
      /8 (minutos|minutes)/,
      `${name}: o aviso do SLA de 8 minutos do aceite automatico sumiu`,
    );
  }
});
