import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

/**
 * A BARRA "/" TEM UM DONO SO, E ELA NAO SE DIGITA SOZINHA.
 *
 * FOTO DO DONO, 18/09/2026, em Rotas & Entregas: a busca da doca com uma
 * BARRA dentro dela, "ENTREGUES · 0 DE 7" e o aviso "Nenhuma entrega com esse
 * filtro". Sete entregas do dia sumiram atras de um filtro que ninguem quis
 * digitar. Ele resumiu assim: "os bugs e mal feitos de nao funcionar direito
 * esse lado esquerdo".
 *
 * DUAS CAUSAS SOMADAS, e as duas precisam de conserto:
 *
 * 1. DOIS DONOS PARA A MESMA TECLA. `AppShell` abre a paleta de comandos no
 *    "/" e `RoutesDeliveries` foca a busca da doca no "/". Os dois ouvintes
 *    moram em `window`, os dois em bolha, os dois so chamam
 *    `preventDefault()` — que impede o NAVEGADOR de agir, e nao o outro
 *    ouvinte de rodar. Os dois rodavam, sempre.
 *
 * 2. O FOCO SE MOVIA DENTRO DO EVENTO. Focar um campo durante o `keydown`
 *    faz a insercao do caractere ser avaliada contra o elemento RECEM
 *    focado; o `preventDefault()`, registrado quando o alvo ainda era outro,
 *    nao a impede em todos os motores. E assim que a barra vira texto.
 *
 * O dono ja tinha decidido o dono da tecla ("a busca da tela — a paleta perde
 * o atalho aqui"). Este contrato prende a decisao E a mecanica, porque
 * consertar so uma das duas deixa a foto voltar pela outra.
 */

const shell = await readFile(
  new URL("../components/layout/AppShell.tsx", import.meta.url),
  "utf8",
);
const tela = await readFile(
  new URL("../components/delivery/RoutesDeliveries.tsx", import.meta.url),
  "utf8",
);

/** O corpo do `if (!isTyping && event.key === "/")` da casca. */
function ramoDaBarra(texto) {
  const alvo = 'if (!isTyping && event.key === "/") {';
  const de = texto.indexOf(alvo);
  assert.notEqual(de, -1, "o ramo da barra sumiu da casca");
  return texto.slice(de, texto.indexOf("\n      }", de));
}

test("a casca cede a barra em Rotas & Entregas", () => {
  assert.match(
    ramoDaBarra(shell),
    /if \(activeSection === "delivery"\) return;/,
    "sem a cessao, a paleta abre por cima do mapa e disputa o foco",
  );
});

test("a cessao e SO da barra: Ctrl/Cmd+K continua valendo ali", () => {
  // O Salao cede os dois atalhos com um `return` no topo do handler; aqui a
  // decisao do dono foi outra, e o teste guarda a diferenca.
  const topo = shell.slice(
    shell.indexOf("const openCommand = (event: KeyboardEvent) => {"),
    shell.indexOf('if (!isTyping && event.key === "/") {'),
  );
  assert.doesNotMatch(
    topo,
    /activeSection === "delivery"/,
    'ceder no topo tiraria tambem o Ctrl/Cmd+K, que o dono nao pediu',
  );
  assert.match(
    topo,
    /activeSection === "floor"/,
    "a cessao do Salao e o precedente desta; se ela sumiu, algo mudou",
  );
});

test("a tela foca a busca FORA do evento de tecla", () => {
  const de = tela.indexOf('if (event.key !== "/"');
  assert.notEqual(de, -1, "o atalho da tela sumiu");
  const efeito = tela.slice(de, tela.indexOf('window.addEventListener("keydown"', de));
  assert.match(efeito, /event\.preventDefault\(\);/);
  assert.match(
    efeito,
    /requestAnimationFrame\(\(\) => \{\s*searchRef\.current\?\.focus\(\);/,
    "focar dentro do keydown deixa a barra pousar no campo",
  );
  // A forma antiga, que era a causa: foco sincrono no meio do evento.
  assert.doesNotMatch(
    efeito,
    /preventDefault\(\);\s*searchRef\.current\?\.focus\(\);/,
    "foco sincrono depois do preventDefault e exatamente o defeito da foto",
  );
});

test("o quadro pendente e cancelado ao desmontar", () => {
  const de = tela.indexOf('if (event.key !== "/"');
  const limpeza = tela.slice(de, tela.indexOf("}, []);", de));
  assert.match(
    limpeza,
    /cancelAnimationFrame/,
    "desmontar com quadro pendente rouba o foco de quem herdou a tela",
  );
});
