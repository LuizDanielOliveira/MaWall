import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

/*
 * A FILA DO SALAO — O QUE A TELA DE MESAS PROMETE (17/09/2026).
 *
 * A reconstrucao pedida pelo dono trocou o eixo da tela: de "onde fica a mesa"
 * (grade por area, ordem de cadastro) para "quem precisa de voce, e ha quanto
 * tempo". Tres coisas sustentam essa promessa e nenhuma delas falha em
 * compilacao se alguem as desfizer:
 *
 * 1. A ORDEM. Item pronto no passe vence conta pedida, que vence chamado do
 *    garcom. Trocar a ordem da lista `TABLE_REASONS` muda a tela inteira em
 *    silencio.
 * 2. O RELOGIO. A tela reclassifica por MINUTO e repinta por SEGUNDO. Ancorar
 *    o memo em `now` cru faria a lista reordenar sob o dedo do operador; nao
 *    assinar o relogio devolveria o numero congelado que existia antes.
 * 3. A PALETA. O salao tem paleta operacional propria (`--ros-table-*`). Um
 *    hex cru ou um `success/warning` generico na folha desfaz a identidade
 *    Aurora sem quebrar nada.
 *
 * O teste importa a LOGICA (que e pura, sem React) e le a FOLHA e o
 * COMPONENTE como texto para as afirmacoes estruturais.
 */
import {
  FORGOTTEN_SESSION_MINUTES,
  LATE_WAIT_MINUTES,
  TABLE_REASONS,
  buildTableQueue,
  classifyTable,
  describeWaited,
} from "../features/operations/table-urgency.ts";
import enUS from "../i18n/locales/en-US.ts";
import ptBR from "../i18n/locales/pt-BR.ts";

const lib = dirname(fileURLToPath(import.meta.url));
const operations = join(lib, "..", "features", "operations");
const folha = readFileSync(join(operations, "tables-v2.css"), "utf8");
const componente = readFileSync(join(operations, "TablesSection.tsx"), "utf8");

const semComentariosCss = folha.replace(/\/\*[\s\S]*?\*\//g, "");
const semComentariosTsx = componente
  .replace(/\/\*[\s\S]*?\*\//g, "")
  .split("\n")
  .filter((linha) => !linha.trimStart().startsWith("//"))
  .join("\n");

const HORA = 60 * 60_000;
const AGORA = Date.parse("2026-09-17T21:00:00.000Z");

/** Mesa minima; cada teste acrescenta so o que a sua regra precisa. */
const mesa = (over = {}) => ({
  id: over.id ?? "t1",
  code: over.code ?? "01",
  name: over.name ?? null,
  capacity: over.capacity ?? 4,
  status: over.status ?? "AVAILABLE",
  currentSessionId: over.sessions?.length ? "s1" : null,
  floorArea: over.floorArea ?? { name: "Salão Principal" },
  sessions: over.sessions ?? [],
});

/*
 * `status: "OPEN"` e o que a lista de mesas da API manda (`where: OPEN`). A
 * fila nao lia esse campo ate 24/09/2026; desde entao "pronto" vem de
 * `lib/ready-to-serve`, que procura a sessao ABERTA, como o mapa e o garcom.
 */
const sessao = ({ horasAberta = 1, pedidos = [], totalCents = 0 } = {}) => [
  {
    id: "s1",
    status: "OPEN",
    openedAt: new Date(AGORA - horasAberta * HORA).toISOString(),
    partySize: 4,
    bill: { totalCents },
    orders: pedidos,
  },
];

const pedido = (status, tickets = []) => ({
  status,
  kitchenTickets: tickets.map((ticketStatus) => ({ status: ticketStatus })),
});

test("a prioridade dos motivos e a ordem declarada, e ela comeca no passe", () => {
  /*
   * Esta lista E a regra. O teste a repete literalmente para que mudar a
   * ordem em `table-urgency.ts` reprove aqui e obrigue quem muda a explicar.
   */
  assert.deepEqual(TABLE_REASONS.slice(0, 6), [
    "ready",
    "payment",
    "service",
    "dirty",
    "forgotten",
    "blocked",
  ]);
});

test("item pronto no passe vence conta pedida na mesma mesa", () => {
  const comItemPronto = classifyTable(
    mesa({
      status: "WAITING_PAYMENT",
      sessions: sessao({ pedidos: [pedido("IN_PREPARATION", ["READY"])] }),
    }),
    AGORA,
  );
  assert.equal(comItemPronto.reason, "ready");
  assert.equal(comItemPronto.band, "now");

  const semItemPronto = classifyTable(
    mesa({ status: "WAITING_PAYMENT", sessions: sessao() }),
    AGORA,
  );
  assert.equal(semItemPronto.reason, "payment");
});

test("sessao esquecida so acusa depois de doze horas, nao de duas", () => {
  const jantarLongo = classifyTable(
    mesa({ status: "OCCUPIED", sessions: sessao({ horasAberta: 3 }) }),
    AGORA,
  );
  assert.notEqual(
    jantarLongo.reason,
    "forgotten",
    "um jantar de tres horas nao pode ser acusado de esquecimento",
  );
  assert.equal(jantarLongo.band, "service");

  const esquecida = classifyTable(
    mesa({ status: "OCCUPIED", sessions: sessao({ horasAberta: 62 * 24 }) }),
    AGORA,
  );
  assert.equal(esquecida.reason, "forgotten");
  assert.equal(esquecida.band, "now");
  assert.equal(esquecida.forgotten, true);
  assert.equal(FORGOTTEN_SESSION_MINUTES, 12 * 60);
});

test("atraso mede a espera do motivo, nunca a idade da sessao", () => {
  const emAtendimentoHaHoras = classifyTable(
    mesa({
      status: "OCCUPIED",
      sessions: sessao({ horasAberta: 4, pedidos: [pedido("IN_PREPARATION")] }),
    }),
    AGORA,
  );
  assert.equal(
    emAtendimentoHaHoras.late,
    false,
    "mesa em atendimento ha quatro horas nao esta atrasada: ninguem espera nada",
  );

  const chamouHaDezesseisMinutos = classifyTable(
    mesa({
      status: "WAITING_SERVICE",
      sessions: sessao({ horasAberta: (LATE_WAIT_MINUTES + 1) / 60 }),
    }),
    AGORA,
  );
  assert.equal(chamouHaDezesseisMinutos.late, true);
});

test("a fila ordena por motivo e, dentro dele, por quem espera ha mais tempo", () => {
  const fila = buildTableQueue(
    [
      mesa({
        id: "a",
        code: "05",
        status: "WAITING_SERVICE",
        sessions: sessao({ horasAberta: 0.1 }),
      }),
      mesa({
        id: "b",
        code: "02",
        status: "WAITING_PAYMENT",
        sessions: sessao({ horasAberta: 0.5 }),
      }),
      mesa({
        id: "c",
        code: "09",
        status: "WAITING_SERVICE",
        sessions: sessao({ horasAberta: 2 }),
      }),
      mesa({ id: "d", code: "11", status: "AVAILABLE" }),
    ],
    AGORA,
  );

  assert.deepEqual(
    fila.now.map((entry) => entry.table.id),
    ["b", "c", "a"],
    "conta pedida primeiro; entre os dois chamados, o que espera ha mais tempo",
  );
  assert.deepEqual(
    fila.free.map((entry) => entry.table.id),
    ["d"],
  );
});

test("mesa livre nao entra na fila de urgencia", () => {
  const livre = classifyTable(mesa({ status: "AVAILABLE" }), AGORA);
  assert.equal(livre.band, "free");
  assert.equal(livre.reason, "free");
  assert.equal(livre.hasSession, false);
  assert.equal(livre.waitedMinutes, 0);
});

test("o tempo vira dias acima de 24 h, e quem escolhe a palavra e o catalogo", () => {
  /*
   * Duas metades da mesma regra. A UNIDADE e calculo puro: 1491 h e verdade e
   * nao diz nada, 62 dias diz. A PALAVRA e do catalogo — quando ela morava
   * dentro do modulo, a linha dizia "62 dias" tambem em ingles.
   */
  assert.deepEqual(describeWaited(0), { unit: "now" });
  assert.deepEqual(describeWaited(14), { unit: "minutes", minutes: 14 });
  assert.deepEqual(describeWaited(90), {
    unit: "hoursMinutes",
    hours: 1,
    minutes: 30,
  });
  assert.deepEqual(describeWaited(120), { unit: "hours", hours: 2 });
  assert.deepEqual(describeWaited(62 * 24 * 60), { unit: "days", count: 62 });

  const esperado = {
    now: "agora",
    minutes: "{{minutes}} min",
    hours: "{{hours}}h",
    hoursMinutes: "{{hours}}h {{minutes}}min",
    days_one: "{{count}} dia",
    days_other: "{{count}} dias",
  };
  assert.deepEqual(
    ptBR.overview.tables.waited,
    esperado,
    "a frase em pt-BR e a que o operador ja aprendeu a ler",
  );
  for (const chave of Object.keys(esperado)) {
    assert.ok(
      chave in enUS.overview.tables.waited,
      `o catalogo en-US perdeu overview.tables.waited.${chave}`,
    );
  }
  assert.match(
    semComentariosTsx,
    /t\(`overview\.tables\.waited\.\$\{parts\.unit\}`, parts\)/,
    "a linha tem de pedir a frase ao catalogo, nunca montar texto",
  );
});

test("a tela assina o minuto vivo e reclassifica na mesma fronteira", () => {
  /*
   * A fila e waitedMinutes ja eram calculados com minuteKey * 60_000.
   * A assinatura conserva essa fronteira sem renderizar a secao por segundos
   * iguais. Continua viva: nao depende da proxima resposta de uma consulta.
   */
  assert.match(
    semComentariosTsx,
    /const getMinuteSnapshot = useCallback\(\s*\(\) => Math\.floor\(clock\.getSnapshot\(\) \/ 60_000\),\s*\[clock\],\s*\)/,
    "a fila precisa de uma ancora de MINUTO para nao reordenar a cada segundo",
  );
  assert.match(
    semComentariosTsx,
    /useMemo\(\s*\(\) => buildTableQueue\(tables, minuteKey \* 60_000\),\s*\[tables, minuteKey\],/,
    "o memo da fila tem de depender do minuto, nunca de `now` cru",
  );
  assert.match(
    semComentariosTsx,
    /const minuteKey = useSyncExternalStore\(\s*clock\.subscribe,\s*getMinuteSnapshot,\s*getMinuteSnapshot,\s*\)/,
    "sem assinar o relogio vivo o tempo volta a mudar so quando a consulta retorna",
  );
});

test("a folha usa a paleta operacional do salao e nenhum hex cru", () => {
  assert.equal(
    semComentariosCss.match(/#[0-9a-fA-F]{3,8}\b/g),
    null,
    "cor literal na folha desfaz o tema: tudo tem de sair de var(--ros-*)",
  );
  for (const token of [
    "--ros-table-service",
    "--ros-table-payment",
    "--ros-table-progress",
    "--ros-table-occupied",
    "--ros-table-available",
    "--ros-table-dirty",
    "--ros-table-blocked",
    "--ros-table-ready",
  ]) {
    assert.ok(
      semComentariosCss.includes(token),
      `a paleta operacional de mesa perdeu ${token}`,
    );
  }
});

test("a acao primaria continua sendo o gancho que o portao de navegador clica", () => {
  assert.match(
    semComentariosTsx,
    /className="tbl-act is-primary"/,
    "o portao procura `.tbl-row button.is-primary` para abrir a operacao de mesa",
  );
  assert.match(
    semComentariosTsx,
    /className="page-stack table-directory-page"/,
    "o no raiz e o seletor de prontidao do portao e o alvo da regra de rolagem",
  );
});

test("a linha do salao respeita o piso de toque e o contraste da casa", () => {
  /*
   * DUAS FALHAS MINHAS, ACHADAS POR AUDITORIA DEPOIS DE A TELA JA ESTAR NA
   * MAIN. Ficam travadas aqui porque as duas passam despercebidas: nenhuma
   * quebra em compilacao e nenhuma aparece numa captura de tela.
   *
   * 1. ALVO DE TOQUE. O piso do repositorio e 44px (WCAG 2.5.8), escrito em
   *    `touch-targets-contract.test.mjs` com a historia do bump de 28px do
   *    KDS. Eu escrevi o chip e a acao com 2.25rem (36px) numa tela de salao,
   *    para usar em pe e com a mao molhada.
   * 2. CONTRASTE DO PRONTO. O botao cheio da faixa "agora" usa texto
   *    invertido sobre `--tbl-fill`. Com o tom cru, o motivo mais importante
   *    da tela — o item esfriando no passe — reprovava AA: primeiro o ouro
   *    (#c8890c com branco, 2,84:1), agora o Lima que o dono escolheu em
   *    24/09/2026 (`--ros-table-ready`, #62891a com branco, 4,11:1). O
   *    preenchimento e o texto no tom saem da tinta da casa, 80 % de tom +
   *    20 % de `--ros-text`: 5,44:1 com branco no claro, 11,10:1 com o texto
   *    invertido do escuro. Os outros motivos passam com o tom cru (servico
   *    6,45:1), e para eles a tinta E o tom.
   */
  const bloco = (seletor) => {
    const inicio = semComentariosCss.indexOf(`${seletor} {`);
    assert.notEqual(inicio, -1, `seletor sumiu: ${seletor}`);
    const abre = semComentariosCss.indexOf("{", inicio);
    return semComentariosCss.slice(
      abre + 1,
      semComentariosCss.indexOf("}", abre),
    );
  };

  for (const seletor of [".tbl-chip", ".tbl-act"]) {
    assert.match(
      bloco(seletor),
      /min-block-size: 2\.75rem;/,
      `${seletor} precisa dos 44px do piso de toque da casa`,
    );
  }

  assert.match(
    semComentariosCss,
    /\.tbl-row\[data-reason="ready"\] \{[^}]*--tbl-ink: color-mix\(in srgb, var\(--ros-table-ready\) 80%, var\(--ros-text\)\);/,
    "o Lima cru como texto ou preenchimento reprova AA no claro; a tinta da casa existe para isso",
  );
  assert.match(
    bloco(".tbl-row"),
    /--tbl-ink: var\(--tbl-tone\);\s*--tbl-fill: var\(--tbl-ink\);/,
    "o preenchimento herda a tinta legivel do motivo; para os motivos sem tinta propria, tinta e o tom",
  );
  assert.match(
    bloco('.tbl-wait[data-late="true"]'),
    /color: var\(--tbl-ink\);/,
    "a espera atrasada e texto: pinta pela tinta, nao pelo tom da borda",
  );
  assert.match(
    semComentariosCss,
    /\.tbl-row\[data-band="now"\] \.tbl-act\.is-primary \{\s*background: var\(--tbl-fill\);/,
    "o botao cheio tem de pintar pelo preenchimento legivel, nao pelo tom da borda",
  );
});

test("movimento: cascata na entrada, transicao de vista na troca, e as duas trancas de movimento reduzido", () => {
  assert.match(
    semComentariosTsx,
    /className="tbl-rows ros-cascade"/,
    "a chegada em fila e a linguagem Brasa ja existente, nao uma animacao nova",
  );
  assert.match(
    semComentariosTsx,
    /startViewTransition/,
    "a troca de filtro anima entrada E saida sem manter linha fantasma no DOM",
  );
  assert.match(
    semComentariosTsx,
    /prefers-reduced-motion: reduce/,
    "o componente checa a preferencia antes de abrir a transicao",
  );
  assert.match(
    semComentariosCss,
    /@media \(prefers-reduced-motion: reduce\)/,
    "a folha precisa da guarda de movimento reduzido (contrato da linguagem Brasa)",
  );
  assert.match(
    semComentariosCss,
    // `html::` (rodada 3, 04/10/2026): o pseudo-elemento nasce do <html>, e sem
    // o `html` o Blink tentava a regra em TODO elemento a cada recalculo.
    /html::view-transition-group\(\.tbl-queue-row\),\s*html::view-transition-old\(\.tbl-queue-row\),\s*html::view-transition-new\(\.tbl-queue-row\)\s*\{\s*animation: none;/,
    "movimento reduzido tem de zerar tambem a transicao de vista",
  );
  /*
   * A FILA NAO PODE SEQUESTRAR A TRANSICAO DE TEMA.
   *
   * `::view-transition-*(*)` alcanca o grupo `root`, que e da troca de tema
   * (`design-system/v2/theme-transition.css`, 520 ms). E o nome de transicao
   * so pode existir DURANTE a troca: deixado na linha, ele faz a troca de
   * tema capturar cada linha como um grupo proprio.
   */
  assert.doesNotMatch(
    semComentariosCss,
    /::view-transition-(?:group|old|new)\(\*\)/,
    "o seletor universal alcanca o grupo `root` da transicao de tema",
  );
  assert.match(
    semComentariosCss,
    /\.tbl-stream\[data-vt="on"\] \.tbl-row \{\s*view-transition-name:/,
    "o nome de transicao so pode valer enquanto a marca do fluxo estiver posta",
  );
  assert.match(
    semComentariosTsx,
    /stream\.removeAttribute\(QUEUE_TRANSITION_ATTR\)/,
    "a marca tem de sair quando a transicao termina, inclusive se ela abortar",
  );
  assert.match(
    semComentariosTsx,
    /startViewTransition\(\(\) => flushSync\(update\)\)/,
    "sem flushSync a segunda foto sai antes do repinte e a troca anima para nada",
  );
});
