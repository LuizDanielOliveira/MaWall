import assert from "node:assert/strict";
import { readFile as bytesDoArquivoAsync } from "node:fs/promises";
import test from "node:test";

/*
 * CRLF NORMALIZADO NA LEITURA (29/08/2026). A arvore no Windows vem em CRLF
 * e os recortes deste contrato (indexOf/slice/regex com \n) sao escritos em
 * LF: sem isto ele reprova nesta maquina e passa no CI — o falso vermelho que
 * ensina a ignorar o CI. Mesma cura de
 * `platform-provisioning-contract.test.mjs`; nenhuma assercao muda.
 */
const readFile = async (alvo, opcoes) => {
  const bruto = await bytesDoArquivoAsync(alvo, opcoes);
  return typeof bruto === "string" ? bruto.replace(/\r\n/g, "\n") : bruto;
};

/*
 * CONTRATO DO COMANDO DO TURNO (16/08/2026).
 *
 * O painel "IA operacional" foi substituido. O contrato anterior guardava a
 * arquitetura que saiu — as seis abas, a faixa de agentes no topo, o fluxo
 * tecnico como conteudo principal, "Aceitar recomendação" como rotulo de botao.
 * Guardar aquilo agora seria impedir justamente a correcao.
 *
 * O que este arquivo protege e o DIAGNOSTICO que motivou a troca, porque cada
 * item dele e uma regressao facil de reintroduzir sem perceber:
 *
 *   1. A tela mostra o restaurante, nao a IA.
 *   2. A decisao aparece antes da rolagem.
 *   3. O botao descreve a acao concreta, e a confirmacao diz o que muda.
 *   4. O impacto so e afirmado quando foi medido.
 *   5. O erro do provedor nao ocupa a operacao.
 *   6. Ler nao acontece dentro de modal.
 *   7. A Sinapse e a tela e o turno e uma aba dela (desde 11/10/2026).
 *   8. O texto operacional nao encolhe abaixo de 14px e o alvo nao abaixo de 44.
 */

const base = (file) => new URL(`../components/brain/${file}`, import.meta.url);

const [
  page,
  model,
  styles,
  center,
  autonomy,
  diagnostics,
  drawer,
  learnings,
  chat,
] = await Promise.all(
  [
    "ShiftCommand.tsx",
    "shift-command-model.ts",
    "shift-command.css",
    "BrainCenter.tsx",
    "ShiftAutonomy.tsx",
    "ShiftDiagnostics.tsx",
    "ShiftDrawer.tsx",
    "ShiftLearnings.tsx",
    "BrainChat.tsx",
  ].map((file) => readFile(base(file), "utf8")),
);

/*
 * O namespace `shift` vive em DOIS arquivos por idioma, de propósito: os
 * rótulos das ações (`shift.action.*`) ficam no núcleo porque o cartão do mapa
 * do salão também os usa, e aquela rota não carrega a parte lazy da IA. O resto
 * fica na parte. A paridade tem de olhar os dois, senão metade do namespace
 * deixa de ser conferida.
 */
const [ptBrain, enBrain, ptCore, enCore] = await Promise.all(
  [
    "parts/pt-BR.brain.ts",
    "parts/en-US.brain.ts",
    "pt-BR.ts",
    "en-US.ts",
  ].map((file) =>
    readFile(new URL(`../i18n/locales/${file}`, import.meta.url), "utf8"),
  ),
);

/**
 * 1. A TELA MOSTRA O RESTAURANTE.
 *
 * O defeito original: a hierarquia era Sinapse → provedor → agentes →
 * investigacoes → eventos processados, e so depois de tudo isso vinha alguma
 * decisao. As secoes abaixo sao as areas do restaurante, na ordem em que quem
 * opera pergunta por elas.
 */
test("a hierarquia da tela e o restaurante, e nao a inteligencia", () => {
  for (const section of [
    "cmd-state",
    "cmd-outlook",
    "cmd-live",
    "cmd-priority",
    "cmd-results",
    "cmd-queue",
  ]) {
    assert.match(page, new RegExp(`className="${section}`));
  }

  // Os dominios sao areas do restaurante, nao agentes.
  for (const domain of [
    "salon",
    "kitchen",
    "orders",
    "delivery",
    "stock",
    "team",
    "cash",
  ]) {
    assert.match(model, new RegExp(`id: "${domain}"`));
  }

  // A faixa de agentes saiu da hierarquia principal: os quatro nomes so
  // aparecem dentro da trilha ("Como chegamos a isso") e da auditoria.
  assert.doesNotMatch(page, /Agentes em atividade|syn-agent-track/);
  assert.match(model, /shift\.trail\.agent\.sentinela/);
  assert.match(page, /shift\.audit\.signals/);
});

/**
 * 2. A DECISAO APARECE ANTES DA ROLAGEM.
 *
 * O que empurrava a prioridade para baixo da dobra eram blocos que nao levavam
 * a decisao nenhuma: card gigante da Sinapse, contadores de eventos, a faixa de
 * agentes, o card vazio de "Atenção humana" ocupando um terco da tela.
 */
test("nada volta a empurrar a prioridade para baixo da dobra", () => {
  const order = [
    "cmd-top",
    "cmd-ask",
    "cmd-headline",
    "cmd-live",
    "cmd-focus",
    "cmd-queue",
  ].map((section) => page.indexOf(`className="${section}`));

  assert.ok(
    order.every((position) => position > 0),
    "uma das seis seções da tela sumiu do JSX",
  );
  assert.deepEqual(
    [...order].sort((a, b) => a - b),
    order,
    "a ordem das seções mudou: a prioridade precisa vir antes da fila",
  );

  // O bloco de prioridade some quando nao ha nada — vira uma linha, nao um
  // card vazio de um terco de tela.
  assert.match(page, /cmd-priority-clear/);
  assert.doesNotMatch(page, /Eventos processados|Investigações em andamento/);
});

/**
 * 3. O BOTAO DIZ O QUE VAI ACONTECER.
 *
 * "Aceitar recomendação" nao dizia o que seria feito, em que area, por quanto
 * tempo, nem se dava para voltar. Cada acao do catalogo fechado tem agora um
 * rotulo proprio e uma frase de consequencia lida do executor no servidor.
 */
test("cada ação tem rótulo próprio, consequência e reversibilidade", () => {
  assert.doesNotMatch(page, /Aceitar recomendação/);
  assert.doesNotMatch(model, /Aceitar recomendação/);

  for (const action of [
    "table.request_bill",
    "table.mark_clean",
    "kitchen.prioritize_ticket",
    "menu.pause_item",
    "inventory.create_purchase_draft",
  ]) {
    assert.match(model, new RegExp(`"${action.replace(/\./g, "\\.")}"`));
  }
  assert.match(model, /consequenceKey: "shift\.consequence\./);
  assert.match(model, /reversibility: "(reversible|irreversible|unknown)"/);

  // A confirmacao mostra a consequencia ANTES de executar.
  assert.match(page, /<ConfirmDialog/);
  assert.match(page, /confirming\.consequence/);
  assert.match(page, /confirming\.reversibility === "reversible"/);
  assert.match(page, /confirming\.reversibility === "irreversible"/);
  assert.match(page, /confirmLabel=\{confirming\.actionLabel\}/);
});

/**
 * 4. IMPACTO SO QUANDO MEDIDO.
 *
 * A tentacao aqui e escrever "evita de 3 a 5 atrasos" porque a frase e boa. O
 * modelo so afirma resultado quando ele foi OBSERVADO (camada economica ou taxa
 * de resolucao); sem isso, ele diz que ninguem mediu — e a tela trata os dois
 * casos com peso visual diferente, senao a distincao nao chega a ninguem.
 */
test("o impacto separa o que foi medido do que ainda não foi", () => {
  assert.match(model, /measured: true/);
  assert.match(model, /measured: false/);
  assert.match(model, /shift\.impact\.notMeasured/);
  assert.match(model, /economics\?\.byKind\?\.find/);
  assert.match(model, /observed\.observed >= 3 && observed\.rate != null/);
  assert.match(page, /data-measured=\{priority\.impact\.measured\}/);
  assert.match(styles, /\.cmd-priority-impact\[data-measured="true"\]/);
  assert.match(styles, /\.cmd-priority-impact\[data-measured="false"\]/);

  // Comparacao "vs o normal" tambem exige base real: sem amostra, vem nula.
  assert.match(model, /curve && curve\.sample >= 3 \? curve\.avgActive : null/);
});

/**
 * 5. O ESTADO TECNICO NAO OCUPA A OPERACAO.
 *
 * O erro cru do provedor (HTTP 429, saldo, caminho de billing) ocupava uma
 * faixa inteira acima da primeira recomendacao. Ele mudou para a gaveta de
 * diagnostico; na operacao sobrou uma frase e o que continua funcionando.
 */
test("o erro do provedor mora no diagnóstico, não na operação", () => {
  assert.match(diagnostics, /shift\.diag\.reasonCode/);
  assert.match(diagnostics, /engine\.fix\.href/);
  assert.match(diagnostics, /shift\.diag\.cost/);

  // Nada disso na tela principal.
  assert.doesNotMatch(page, /reasonCode|costCents|insufficient_quota/);
  // "Modo limitado" e um dos cinco estados do turno, com frase operacional.
  assert.match(model, /health: "limited"/);
  assert.match(model, /shift\.state\.limitedSentence/);
  // Dado atrasado nao pode parecer operacao calma.
  assert.match(model, /staleReadingMin >= 5/);
});

/**
 * 6. LER NAO ACONTECE EM MODAL.
 *
 * Resumo do dia, conselho e autonomia eram caixas modais no meio da tela.
 * Modal ficou para o que ele resolve — confirmar uma acao. Todo o resto abre em
 * gaveta, com o mesmo ciclo de acessibilidade dos dialogos do Design System.
 */
test("conteúdo longo abre em gaveta; modal só confirma ação", () => {
  assert.match(drawer, /useDialogLifecycle\(panelRef, onClose\)/);
  assert.match(drawer, /role="dialog"/);
  assert.match(drawer, /aria-modal="true"/);

  for (const key of [
    "summary",
    "outlook",
    "learnings",
    "autonomy",
    "diagnostics",
    "audit",
    "trail",
    "domain",
  ]) {
    assert.match(page, new RegExp(`drawer === "${key}"`));
  }

  // O unico `Modal` da tela e a confirmacao (via ConfirmDialog).
  assert.doesNotMatch(page, /<Modal\b/);
  assert.match(page, /import \{[^}]*ConfirmDialog/s);
});

/**
 * 7. A SINAPSE E A TELA, E O TURNO E UMA ABA DELA.
 *
 * Ate 11/10/2026 a conversa abria numa coluna ao lado do painel (60/40). No
 * redesenho aprovado pelo dono a Sinapse abre primeiro, com o turno resumido
 * no inicio dela, e o Comando do turno inteiro mora na aba "Turno". O que este
 * bloco guarda e o que continua valendo dos dois desenhos:
 *
 * - nenhuma coluna de largura fixa (a de 400px espremia tudo);
 * - cada parte rola dentro de si, sem `sticky` (que nao segura nada quando o
 *   elemento tem quase a altura da janela);
 * - a pergunta digitada na barra do turno chega na conversa, e perguntar a
 *   MESMA coisa duas vezes manda duas vezes (o contador);
 * - trocar de aba nao apaga a conversa: ela fica montada e escondida.
 */
test("a Sinapse é a tela, o turno é uma aba, e a pergunta da barra chega na conversa", () => {
  assert.match(center, /className=\{`cmd-workspace\$\{chatOpen/);
  assert.match(center, /const chatOpen = view === "sinapse";/);
  assert.match(center, /useState<SinapseView>\("sinapse"\)/);
  // O turno so e montado na aba dele; a conversa fica montada e escondida.
  assert.match(center, /\{!chatOpen && \(\s*<ShiftCommand/);
  assert.match(center, /className="cmd-chat-pane"\s+hidden=\{!chatOpen\}/);
  assert.match(styles, /\.cmd-chat-pane\[hidden\] \{\s*display: none;/);

  // A Sinapse ocupa o workspace: uma coluna, a altura da janela, sem rolar
  // por fora. Nenhuma coluna de largura fixa volta.
  assert.match(styles, /\.cmd-workspace\.is-chat-open \{[^}]*overflow: hidden/s);
  assert.match(
    styles,
    /\.cmd-workspace\.is-chat-open \{[^}]*grid-template-columns: minmax\(0, 1fr\)/s,
  );
  assert.doesNotMatch(
    styles,
    /grid-template-columns: minmax\(0, 1fr\) \d+px/,
    "a coluna de largura fixa voltou",
  );
  assert.doesNotMatch(
    styles,
    /\.cmd-chat-pane \{[^}]*position: sticky/s,
    "a conversa voltou a depender de sticky em vez de rolar sozinha",
  );

  // Voltar para a Sinapse fecha a gaveta do turno: a consulta que so a gaveta
  // usa nao pode continuar rodando atras de uma tela escondida.
  assert.match(
    center,
    /function showView\(\s*next: SinapseView,[^)]*\) \{[^}]*setView\(next\);\s*if \(next === "sinapse"\) setOpenDrawer\(null\);/s,
  );

  // A barra abre a conversa levando o texto; o contador evita que perguntar a
  // MESMA coisa duas vezes nao mande nada na segunda.
  assert.match(page, /props\.onAsk\(question\.length > 0 \? question : undefined\)/);
  assert.match(center, /nonce: current\.nonce \+ 1/);
  assert.match(center, /askNonce=\{ask\.nonce\}/);
  assert.match(center, /showView\("sinapse", true\);\s*\}\}\s*chatOpen=\{false\}/);
  // Com uma resposta ainda chegando, a pergunta da barra nao se perde: vai
  // para o campo, depois do que ja estava escrito.
  assert.match(
    chat,
    /if \(activeRequestIdRef\.current\) \{\s*setDraft\(\(current\) =>/,
  );

  // A troca nao derruba o foco do teclado: o que a pessoa usou some com a
  // vista antiga, entao o foco vai para o botao apertado da vista nova (nunca
  // para o campo, que fica desabilitado enquanto a resposta chega).
  assert.match(center, /onClick=\{\(\) => showView\("turno", true\)\}/);
  assert.match(center, /onClick=\{\(\) => showView\("sinapse", true\)\}/);
  assert.match(center, /\.cmd-view\[aria-pressed="true"\]/);
  assert.match(center, /\?\.focus\(\{ preventScroll: true \}\)/);
});

/**
 * 8. ACESSIBILIDADE MEDIDA, NAO PROMETIDA.
 *
 * O ponto de partida do redesenho foi uma medicao: 2,44:1 no botao principal.
 * Os limites abaixo sao os que a revisao pediu — 4,5:1 no accent (garantido no
 * runtime), 14px de piso no texto operacional, 44px de alvo, e estado que nunca
 * depende so da cor.
 */
test("a tela mantém alvo de 44px, piso de 14px e estado que não é só cor", () => {
  assert.match(styles, /\.cmd \.ds-btn \{[^}]*min-block-size: 2\.75rem/s);
  assert.match(styles, /\.cmd \{[^}]*font-size: 0\.875rem/s);
  assert.match(styles, /\.cmd-drawer-close \{[^}]*inline-size: 2\.75rem/s);
  assert.match(styles, /\.cmd-ask-field input \{[^}]*min-block-size: 2\.75rem/s);

  // Estado do turno: icone + palavra + frase, nunca a cor sozinha.
  assert.match(page, /cmd-state-mark/);
  assert.match(page, /<strong>\{status\.label\}<\/strong>/);
  assert.match(page, /<p>\{status\.sentence\}<\/p>/);

  // O grafico tem leitura em texto e tabela alternativa.
  assert.match(page, /aria-label=\{outlook\.reading\}/);
  assert.match(page, /shift\.outlook\.tableCaption/);

  // Sem fundo branco fixo (a folha inteira anda pelos tokens dos dois temas).
  assert.doesNotMatch(
    styles,
    /background(?:-color)?:\s*(?:white|#fff(?:fff)?)(?:;|\s)/i,
  );
  assert.match(styles, /@media \(prefers-reduced-motion: reduce\)/);
});

/**
 * 9. A ESCADA DE AUTONOMIA E LEGIVEL E TEM FREIO.
 *
 * O modal antigo misturava alerta, horario, importancia e categorias. Agora sao
 * quatro degraus por area, com a frase que explica o que cada um permite, o que
 * esta segurando aquela area, e uma parada geral.
 */
test("a autonomia tem quatro níveis por área, explicação e parada geral", () => {
  for (const level of ["observe", "suggest", "prepare", "execute"]) {
    assert.match(autonomy, new RegExp(`shift\\.autonomy\\.level\\.${level}`));
    assert.match(autonomy, new RegExp(`shift\\.autonomy\\.meaning\\.${level}`));
  }
  assert.match(autonomy, /shift\.autonomy\.stop/);
  assert.match(autonomy, /shift\.autonomy\.resume/);
  assert.match(autonomy, /heldBySwitch/);
  assert.match(autonomy, /needsHistory/);

  // A governanca de alerta continua EDITAVEL: ela nao virou leitura.
  assert.match(autonomy, /<Initiative/);
  assert.match(autonomy, /onConfig=\{onInitiativeConfig\}/);
});

/**
 * 10. APRENDIZADO COM BASE, E SEM BOTAO QUE NAO EXISTE.
 *
 * A memoria virou "aprendizados": cada padrao vem com amostra, janela e a
 * ressalva de que recorrencia nao prova causa. Nao ha botao de "confirmar" ou
 * "excluir" aprendizado porque nao existe endpoint — botao que so pisca e pior
 * do que botao nenhum.
 */
test("os aprendizados mostram base e não prometem controle que não existe", () => {
  assert.match(learnings, /shift\.learn\.basis/);
  assert.match(learnings, /shift\.learn\.caveat/);
  assert.match(learnings, /pattern\.sample/);
  assert.match(learnings, /pattern\.seenCount/);
  assert.doesNotMatch(learnings, /Confirmar aprendizado|Excluir aprendizado/);
});

/**
 * 11. O TEXTO MORA NOS DOIS CATALOGOS, E SO NELES.
 *
 * Duas regressoes diferentes moram aqui, e nenhuma das duas quebra a tela de
 * um jeito visivel para quem trabalha em portugues:
 *
 *  - chave so em pt-BR: o i18next cai no fallback e mostra PORTUGUES no meio do
 *    ingles. So aparece quando alguem troca o idioma da filial;
 *  - texto de reserva no codigo (`t("chave", "Texto")`): cria uma segunda
 *    versao da frase, num arquivo que nao e traduzido, que passa a divergir do
 *    catalogo sem ninguem notar. A catraca `check-i18n-adoption.mjs` reprova
 *    isso, mas so DEPOIS que o arquivo cresce; aqui a regra e explicita.
 */
test("as 273 chaves da tela existem nos dois idiomas, e o texto não vive no código", () => {
  const ptKeys = new Set([
    ...shiftNamespaceKeys(ptBrain),
    ...shiftNamespaceKeys(ptCore),
  ]);
  const enKeys = new Set([
    ...shiftNamespaceKeys(enBrain),
    ...shiftNamespaceKeys(enCore),
  ]);

  // Os rótulos das ações têm de estar no NÚCLEO: na parte lazy, o mapa do
  // salão renderiza a chave crua, porque aquela rota não carrega a parte.
  for (const action of [
    "requestBill",
    "markClean",
    "prioritize",
    "pauseItem",
    "purchaseDraft",
  ]) {
    assert.ok(
      shiftNamespaceKeys(ptCore).has(`action.${action}`),
      `shift.action.${action} saiu do núcleo — o mapa do salão volta a mostrar a chave crua`,
    );
  }

  assert.ok(ptKeys.size > 200, `catálogo pt-BR encolheu para ${ptKeys.size} chaves`);
  assert.deepEqual(
    [...ptKeys].filter((key) => !enKeys.has(key)),
    [],
    "chaves sem tradução em en-US",
  );
  assert.deepEqual(
    [...enKeys].filter((key) => !ptKeys.has(key)),
    [],
    "chaves órfãs em en-US",
  );

  // Nenhuma chamada `t("shift.…", "texto")` — o segundo argumento só pode ser
  // objeto de interpolação.
  for (const source of [page, model, autonomy, diagnostics, drawer, learnings]) {
    assert.doesNotMatch(
      source,
      /t\(\s*"shift\.[A-Za-z0-9_.]+"\s*,\s*["'`]/,
      "texto de reserva voltou para dentro do código",
    );
  }
});

/** Caminhos completos das folhas do namespace `shift` de um catálogo. */
function shiftNamespaceKeys(source) {
  const start = source.indexOf("\n  shift: {");
  assert.notEqual(start, -1, "namespace shift ausente no catálogo");

  let index = source.indexOf("{", start);
  let depth = 0;
  const path = [];
  const keys = new Set();
  let pendingKey = null;

  while (index < source.length) {
    const character = source[index];
    if (character === "/" && source[index + 1] === "*") {
      index = source.indexOf("*/", index) + 2;
      continue;
    }
    if (character === "/" && source[index + 1] === "/") {
      index = source.indexOf("\n", index) + 1;
      continue;
    }
    if (character === '"' || character === "'" || character === "`") {
      let cursor = index + 1;
      while (cursor < source.length) {
        if (source[cursor] === "\\") {
          cursor += 2;
          continue;
        }
        if (source[cursor] === character) break;
        cursor += 1;
      }
      if (pendingKey) {
        keys.add([...path, pendingKey].join("."));
        pendingKey = null;
      }
      index = cursor + 1;
      continue;
    }
    if (character === "{") {
      depth += 1;
      if (pendingKey) {
        path.push(pendingKey);
        pendingKey = null;
      }
      index += 1;
      continue;
    }
    if (character === "}") {
      depth -= 1;
      if (depth === 0) break;
      path.pop();
      index += 1;
      continue;
    }
    const identifier = /^[A-Za-z_$][A-Za-z0-9_$]*/.exec(source.slice(index));
    if (identifier) {
      const colon = source
        .slice(index + identifier[0].length)
        .match(/^\s*:/);
      if (colon) {
        pendingKey = identifier[0];
        index += identifier[0].length + colon[0].length;
        continue;
      }
      index += identifier[0].length;
      continue;
    }
    index += 1;
  }
  return keys;
}
