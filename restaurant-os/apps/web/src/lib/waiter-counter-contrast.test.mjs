import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

/**
 * O CONTADOR DE PRIORIDADES TEM DE SER LEGÍVEL.
 *
 * Ele é a bolinha vermelha da aba "Prioridades": o número de mesas que exigem
 * ação agora. É lido de relance, no salão em movimento, e é o gatilho para o
 * garçom mudar de rota.
 *
 * REESCRITO em 2026-08. A versão anterior lia `waiter/waiter.css` — arquivo
 * morto, não importado por ninguém — e afirmava coisas que não existem no app
 * vivo: um token `--wt-danger-counter` (0 ocorrências em `waiter-v3.css`) e um
 * seletor `.wt-side-link b` (0 ocorrências no CSS vivo E em qualquer TSX). Era
 * verde sobre um universo paralelo. O CSS que o telefone carrega é
 * `waiter-v3.css` (ver `WaiterApp.tsx`), e lá o contador é `.wt-tab b`, pintado
 * com os tokens compartilhados `--wt-danger` / `--wt-on-brand`.
 *
 * Como a cor agora vem de token, o contraste é medido nos DOIS temas: trocar o
 * valor claro e esquecer o escuro é o modo mais comum de este número virar
 * ilegível sem ninguém escrever nada de errado no arquivo do garçom.
 */

const css = await readFile(
  new URL("../waiter/waiter-v3.css", import.meta.url),
  "utf8",
);
const tokens = await readFile(
  new URL("../design-system/v2/tokens.css", import.meta.url),
  "utf8",
);

function luminance(hex) {
  const channels = hex
    .slice(1)
    .match(/.{2}/g)
    .map((channel) => Number.parseInt(channel, 16) / 255)
    .map((channel) =>
      channel <= 0.04045
        ? channel / 12.92
        : ((channel + 0.055) / 1.055) ** 2.4,
    );
  return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
}

function contrast(first, second) {
  const light = Math.max(luminance(first), luminance(second));
  const dark = Math.min(luminance(first), luminance(second));
  return (light + 0.05) / (dark + 0.05);
}

/**
 * Valor de um token no bloco claro (primeira ocorrência) e no escuro (última).
 *
 * `tokens.css` declara o tema claro no topo e o escuro mais abaixo, então a
 * primeira e a última ocorrência do mesmo nome são exatamente os dois temas.
 * Um token que só apareça uma vez vale para os dois.
 */
function resolveTema(nome) {
  const ocorrencias = [
    ...tokens.matchAll(
      new RegExp(`--${nome}:\\s*([^;]+);`, "g"),
    ),
  ].map((achado) => achado[1].trim());
  assert.ok(
    ocorrencias.length > 0,
    `o token --${nome} sumiu de tokens.css; atualize este contrato em vez de apagá-lo`,
  );
  const resolver = (valor) => {
    const referencia = /^var\(\s*--([a-z0-9-]+)/i.exec(valor);
    if (referencia) {
      const alvo = resolveTema(referencia[1]);
      return valor === ocorrencias[0] ? alvo.claro : alvo.escuro;
    }
    return valor;
  };
  return {
    claro: resolver(ocorrencias[0]),
    escuro: resolver(ocorrencias.at(-1)),
  };
}

test("o contador de prioridades do garcom existe e usa tokens, nao hex solto", () => {
  // Guarda contra teste vazio: se o contador mudar de seletor, as asserções de
  // contraste abaixo não teriam o que proteger e passariam em silêncio.
  const bloco = /\.wt-tab b\s*\{([^}]*)\}/.exec(css);
  assert.ok(
    bloco,
    "`.wt-tab b` sumiu de waiter-v3.css: o contador de prioridades mudou de forma. Reescreva este contrato apontando para o novo seletor em vez de apagá-lo.",
  );
  assert.match(
    bloco[1],
    /background:\s*var\(--wt-danger\)/,
    "o fundo do contador deixou de sair do token --wt-danger; hex solto aqui some do controle do tema",
  );
  assert.match(
    bloco[1],
    /color:\s*var\(--wt-on-accent\)/,
    "a tinta do contador deixou de sair do token --wt-on-accent",
  );
  assert.match(
    css,
    /--wt-danger:\s*var\(--ros-danger/,
    "--wt-danger deixou de espelhar --ros-danger: o garcom sairia da paleta compartilhada",
  );
  assert.match(
    css,
    /--wt-on-accent:\s*var\(--ros-on-brand\)/,
    "--wt-on-accent deixou de espelhar --ros-on-brand",
  );
});

test("o contador de prioridades alcanca AA nos dois temas", () => {
  const tinta = resolveTema("ros-on-brand");
  const fundo = resolveTema("ros-danger");

  for (const [tema, frente, tras] of [
    ["claro", tinta.claro, fundo.claro],
    ["escuro", tinta.escuro, fundo.escuro],
  ]) {
    assert.match(
      frente,
      /^#[0-9a-f]{6}$/i,
      `tema ${tema}: --ros-on-brand nao resolveu para hex (${frente})`,
    );
    assert.match(
      tras,
      /^#[0-9a-f]{6}$/i,
      `tema ${tema}: --ros-danger nao resolveu para hex (${tras})`,
    );
    const medido = contrast(frente, tras);
    assert.ok(
      medido >= 4.5,
      `tema ${tema}: o contador mede ${medido.toFixed(2)}:1 (${frente} sobre ${tras}). Abaixo de 4,5:1 o numero de mesas que exigem acao agora fica ilegivel de relance.`,
    );
  }
});
