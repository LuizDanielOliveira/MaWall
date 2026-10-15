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

/**
 * TODA CLASSE ESCRITA NO JSX TEM DE TER REGRA.
 *
 * Este contrato nasceu de um defeito relatado por captura de tela: os botões
 * "Copiar / Útil / Não útil" abaixo de cada resposta da Sinapse apareciam como
 * blocos cinza de sistema, com o ícone quebrando por cima do rótulo. A causa
 * não era uma regra errada — era a AUSÊNCIA de qualquer regra:
 * `.bchat-answer-actions` existia no JSX e em nenhuma folha de estilo.
 *
 * É um defeito silencioso por natureza. O TypeScript não vê classe CSS, o lint
 * não vê, o teste de contrato olha o que está escrito e não o que falta, e o
 * navegador renderiza feliz com o estilo padrão do agente. Só aparece para
 * quem OLHA a tela — e nesse caso apareceu depois de ir para produção.
 *
 * A varredura abaixo achou mais três no mesmo dia (`cmd-priority-body`, no
 * bloco mais importante da tela, e as duas da gaveta de previsão).
 */

const BASE = new URL("../", import.meta.url);

const [
  shiftCommand,
  shiftAutonomy,
  shiftDiagnostics,
  shiftDrawer,
  shiftLearnings,
  brainChat,
  brainCenter,
  sinapseHome,
  sinapseSteps,
  sinapseOrb,
  chatActionCards,
  sinapseChart,
  shiftCss,
  chatCss,
  brainCss,
  globalCss,
  dsCss,
] = await Promise.all(
  [
    "components/brain/ShiftCommand.tsx",
    "components/brain/ShiftAutonomy.tsx",
    "components/brain/ShiftDiagnostics.tsx",
    "components/brain/ShiftDrawer.tsx",
    "components/brain/ShiftLearnings.tsx",
    "components/brain/BrainChat.tsx",
    // A Sinapse nova (11/10/2026): cada componente dela entra na varredura.
    "components/brain/BrainCenter.tsx",
    "components/brain/SinapseHome.tsx",
    "components/brain/SinapseSteps.tsx",
    "components/brain/SinapseOrb.tsx",
    "components/brain/ChatActionCards.tsx",
    // O grafico da resposta (11/10/2026): nasce dentro da varredura.
    "components/brain/SinapseChart.tsx",
    "components/brain/shift-command.css",
    // A folha do chat (02/09/2026): importada pelo proprio BrainChat.
    "components/brain/brain-chat.css",
    "components/brain/brain-legacy.css",
    "styles.css",
    "ui/components.css",
  ].map((file) => readFile(new URL(file, BASE), "utf8")),
);

const [chartDataCss, feedback, mascotCss] = await Promise.all([
  "components/brain/sinapse-chart-data.css",
  "components/brain/SinapseFeedback.tsx",
  "components/brain/sinapse-mascot.css",
].map(file => readFile(new URL(file, BASE), "utf8")));
assert.match(sinapseChart, /import "\.\/sinapse-chart-data\.css"/);
const FOLHAS = [shiftCss, chatCss, brainCss, globalCss, dsCss, chartDataCss, mascotCss].join("\n");

/** Classes literais escritas no JSX (estáticas e dentro de template). */
function classesDe(source) {
  const encontradas = new Set();
  for (const match of source.matchAll(/className="([^"{]+)"/g)) {
    for (const nome of match[1].split(/\s+/)) if (nome) encontradas.add(nome);
  }
  for (const match of source.matchAll(/className=\{`([^`]+)`\}/g)) {
    // `${...}` é parte dinâmica: vira separador, não vira nome de classe.
    const estatico = match[1].replace(/\$\{[^}]*\}/g, " ");
    for (const nome of estatico.split(/\s+/)) if (nome) encontradas.add(nome);
  }
  return encontradas;
}

for (const [arquivo, fonte] of [
  ["ShiftCommand.tsx", shiftCommand],
  ["ShiftAutonomy.tsx", shiftAutonomy],
  ["ShiftDiagnostics.tsx", shiftDiagnostics],
  ["ShiftDrawer.tsx", shiftDrawer],
  ["ShiftLearnings.tsx", shiftLearnings],
  ["BrainChat.tsx", brainChat],
  ["BrainCenter.tsx", brainCenter],
  ["SinapseHome.tsx", sinapseHome],
  ["SinapseSteps.tsx", sinapseSteps],
  ["SinapseOrb.tsx", sinapseOrb],
  ["ChatActionCards.tsx", chatActionCards],
  ["SinapseChart.tsx", sinapseChart],
]) {
  test(`${arquivo}: nenhuma classe fica sem regra de estilo`, () => {
    const orfas = [...classesDe(fonte)]
      // Só as classes desta frente. As de bibliotecas e do Design System têm
      // dono próprio e são verificadas onde moram.
      .filter((nome) => /^(cmd|bchat|brain)-/.test(nome))
      .filter((nome) => !FOLHAS.includes(`.${nome}`))
      .sort();

    assert.deepEqual(
      orfas,
      [],
      `classes sem nenhuma regra CSS — o navegador vai desenhar com o estilo padrão dele: ${orfas.join(", ")}`,
    );
  });
}

/**
 * O caso concreto, preso pelo nome.
 *
 * A varredura acima já cobre, mas ela é genérica: se alguém trocar o prefixo
 * das classes, ela para de olhar para cá sem falhar. Esta asserção nomeia o
 * defeito que foi visto na tela.
 */
test("os botões abaixo de cada resposta continuam com estilo próprio", () => {
  assert.match(brainChat, /className="bchat-answer-actions"/);
  // A regra mora na folha DO CHAT desde 02/09/2026 — nao na do painel: o chat
  // e chunk lazy e nao pode depender de uma folha que outro componente traz.
  assert.match(chatCss, /\.bchat-answer-actions \{/);
  assert.match(chatCss, /\.bchat-answer-actions button \{/);
  // Ícone e rótulo na MESMA linha: o empilhamento era o sintoma visível.
  assert.match(
    chatCss,
    /\.bchat-answer-actions button \{[^}]*display: inline-flex/s,
  );
  // O estado escolhido não pode depender só da cor: a avaliação dada viaja
  // até a resposta e vira `aria-pressed` em cada um dos dois botões.
  assert.match(brainChat, /verdict=\{feedbackByTurn\[turn\.id\]\}/);
  assert.match(brainChat, /<SinapseFeedback/);
  assert.match(feedback, /aria-pressed=\{verdict === "ACCEPTED"\}/);
  assert.match(feedback, /aria-pressed=\{verdict === "REJECTED"\}/);
});
