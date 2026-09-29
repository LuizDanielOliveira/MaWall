import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

/**
 * O alarme de pedido novo tem UM modo de falha que importa: ficar mudo sem
 * ninguem saber. Navegadores rejeitam `play()` sem interacao previa do usuario,
 * e o tablet do balcao passa o dia numa aba que ninguem tocou — exatamente o
 * cenario em que o alerta mais importa.
 *
 * Estes testes leem o fonte porque o comportamento e sobre ESTRUTURA: qual API
 * e usada, o que e reportado, e o que a interface faz quando o som cai.
 */

const alarm = readFileSync(
  new URL("../features/commerce/order-alarm.ts", import.meta.url),
  "utf8",
);
const banner = readFileSync(
  new URL("../features/commerce/StorefrontAlert.tsx", import.meta.url),
  "utf8",
);
const styles = readFileSync(
  new URL("../features/commerce/storefront-alert.css", import.meta.url),
  "utf8",
);
// A frase mora no catalogo desde 03/09/2026 (familia 8): a tela fala por t().
const ptBR = readFileSync(
  new URL("../i18n/locales/pt-BR.ts", import.meta.url),
  "utf8",
);

test("o som bloqueado e REPORTADO, nao engolido", () => {
  // Sem isto o alarme falha em silencio, que e pior que nao existir.
  assert.match(alarm, /blocked\s*=\s*true/, "precisa marcar bloqueio");
  assert.match(alarm, /blocked:\s*boolean/, "o estado precisa expor `blocked`");
  assert.match(
    banner,
    /sound\.blocked/,
    "a interface precisa reagir ao bloqueio",
  );
});

test("a interface compensa visualmente quando o som cai", () => {
  assert.match(
    banner,
    /orders\.storefrontAlert\.soundBlocked/,
    "precisa DIZER que o som foi bloqueado (pela chave do catalogo)",
  );
  assert.match(
    ptBR,
    /soundBlocked:\s*"[^"]*bloqueou o som/i,
    "a frase do catalogo precisa dizer que o som foi bloqueado",
  );
  assert.match(styles, /\.sfr--muted/, "precisa de estado visual proprio");
  assert.match(
    styles,
    /sfr-ping/,
    "sem som, o aviso precisa se mover para ser notado",
  );
});

test("tenta destravar o audio em QUALQUER gesto, repetidamente", () => {
  // A permissao de audio nao e vitalicia e o navegador nao avisa quando cai.
  assert.match(banner, /pointerdown/, "gesto de toque destrava");
  assert.match(banner, /keydown/, "gesto de teclado destrava");
  assert.match(alarm, /ctx\.resume\(\)/, "precisa retomar o AudioContext");
});

test("o gesto destrava DENTRO dele; so a criacao do contexto sai do toque", () => {
  // Safari so aceita `resume()` dentro do gesto: adiar o destravar faria o
  // primeiro toque do balcao nao destravar. O que sai do toque e so criar
  // (`prepareAudio`, na tela ociosa). Prova de comportamento:
  // o-alarme-destrava-no-primeiro-gesto.behavior.test.mjs.
  assert.match(
    banner,
    /const unlock = \(\) => void unlockAudio\(\);/,
    "o ouvinte de gesto chama unlockAudio direto, sem adiar",
  );
  assert.match(banner, /prepareAudio\(\)/, "a montagem prepara o contexto");
  assert.match(
    alarm,
    /requestIdleCallback/,
    "a criacao vai para a tela ociosa",
  );
});

test("elege um tocador entre abas com um lock que morre junto com a aba", () => {
  // `localStorage` sobreviveria a aba morta e deixaria todo mundo mudo.
  assert.match(alarm, /navigator\.locks/, "usa Web Locks para eleicao");
  // Olha USO, nao a palavra: o proprio comentario do modulo cita localStorage
  // para explicar por que ele NAO serve aqui.
  assert.doesNotMatch(
    alarm,
    /localStorage\s*\.\s*(get|set)Item/,
    "lideranca em localStorage sobrevive a aba que travou e deixa todos mudos",
  );
});

test("silenciar em uma tela silencia em todas", () => {
  assert.match(alarm, /BroadcastChannel/);
  assert.match(alarm, /'stop'/, "precisa propagar o silencio");
});

test("o som ESCALA, mas nao comeca como sirene", () => {
  // Comecar no maximo faz o operador desligar o som para sempre — e ai o
  // alarme deixa de existir de vez.
  assert.match(alarm, /Math\.min\(round/, "escalada limitada");
  assert.match(alarm, /gainPeak/, "volume cresce com a espera");
});

// DECISAO REVERTIDA em 2026-07-27, a pedido do dono: o aviso era uma faixa
// justamente para nao roubar foco durante um pagamento. O pedido novo passou a
// ser uma CHAMADA — modal, com toque de telefone — porque um aviso que se pode
// ignorar estava sendo ignorado. O teste antigo afirmava o contrario; ele foi
// reescrito, e nao apagado, para que a inversao fique registrada.
test("a chamada alcanca QUALQUER tela e nao se dispensa sem querer", () => {
  assert.match(
    banner,
    /showModal\(\)/,
    "top layer do navegador vence qualquer z-index",
  );
  assert.match(
    banner,
    /onCancel=\{\(event\) => event\.preventDefault\(\)\}/,
    "Esc nao pode dispensar um pedido esperando",
  );
  // Sem `z-index` no CSS de proposito: dentro da top layer ele nao tem efeito, e
  // escrever um sugeriria que o empilhamento aqui e uma corrida que se perde.
  assert.doesNotMatch(
    styles,
    /^\s*z-index/m,
    "top layer nao se disputa com z-index",
  );
});

test("a chamada nao expoe dado de contato do cliente", () => {
  // Ela ocupa a tela inteira do balcao — e MAIS visivel para a sala do que a
  // faixa era. Telefone e endereco continuam so na caixa de entrada, atras de
  // permissao.
  // `customerPhoneLocalizer` NAO e contato: e o codigo intermediado que o
  // ENTREGADOR digita no 0800 do iFood (exibicao obrigatoria da homologacao)
  // — o telefone real continua fora da chamada.
  for (const campo of ["customerPhone(?!Localizer)", "addressLabel"]) {
    assert.doesNotMatch(
      banner,
      new RegExp(campo),
      `a chamada nao pode mostrar ${campo}`,
    );
  }
  // O nome aparece, mas SO o primeiro: o suficiente para chamar o cliente na
  // retirada, insuficiente para identificar alguem de longe.
  assert.match(
    banner,
    /function callerName/,
    "o nome precisa passar pelo corte de primeiro nome",
  );
  assert.doesNotMatch(
    banner,
    /\{current\.customerName\}/,
    "o nome completo nao pode ir direto para a tela",
  );
});

test("mantem a tela do balcao acesa enquanto houver pedido", () => {
  assert.match(alarm, /wakeLock/, "sem isso o tablet apaga e some o aviso");
});

/**
 * A campainha atende DUAS origens.
 *
 * Pedido do link e pedido do iFood chegam por endpoints diferentes e se aceitam
 * por rotas diferentes, mas disputam a mesma camada de topo do navegador. Duas
 * telas concorrendo dariam duas chamadas simultaneas para o mesmo operador, e a
 * segunda cobriria a primeira.
 */
test("a chamada toca para pedido do link E do iFood, numa fila so", () => {
  assert.match(
    banner,
    /channelOrdersAwaiting/,
    "precisa buscar os pedidos de canal aguardando aceite",
  );
  assert.match(
    banner,
    /storefront\.inbox/,
    "precisa continuar buscando os do link publico",
  );
  // Uma lista unica, ordenada: sem isso um pedido do iFood poderia esperar
  // atras de um do link que chegou depois — e o marketplace cancela por prazo.
  assert.match(
    banner,
    /\.sort\(\(a, b\) => Date\.parse\(a\.createdAt\) - Date\.parse\(b\.createdAt\)\)/,
    "a fila precisa ser unica e ordenada pelo mais antigo",
  );
});

test("aceitar usa a rota da ORIGEM do pedido", () => {
  // Aceitar um pedido de canal pela rota do link falharia — e falharia em
  // silencio, com o operador achando que aceitou.
  assert.match(
    banner,
    /acceptChannelOrder\(token, realId\)/,
    "pedido de canal aceita pela rota de canal",
  );
  assert.match(
    banner,
    /storefront\.accept\(token, realId\)/,
    "pedido do link aceita pela rota do link",
  );
  assert.match(
    banner,
    /splitCallId/,
    "o id normalizado precisa carregar a origem",
  );
});

test("a origem e distinguivel ANTES de ler texto", () => {
  // Consequencias diferentes: o do iFood ja foi pago e cancela sozinho por
  // prazo. Cor e forma chegam antes de palavra.
  assert.match(
    banner,
    /sfr--ifood/,
    "a chamada do iFood precisa de classe propria",
  );
  assert.match(banner, /IfoodMark/, "precisa marcar visualmente o parceiro");
  assert.match(
    styles,
    /\.sfr--ifood \.sfr__avatar\s*\{[^}]*#ea1d2c/,
    "a marca do parceiro precisa chegar ao avatar",
  );
});

test("som bloqueado ganha da marca do parceiro", () => {
  // A regra combinada precisa existir E vir depois: um alarme mudo que ninguem
  // sabe que esta mudo e pior que nenhum alarme, inclusive num pedido do iFood.
  const marca = styles.indexOf(".sfr--ifood .sfr__avatar");
  const mudo = styles.indexOf(".sfr--ifood.sfr--muted .sfr__avatar");
  assert.ok(mudo > -1, "precisa reafirmar o aviso de mudo sobre a marca");
  assert.ok(
    mudo > marca,
    "a regra de mudo precisa vir DEPOIS da marca para vencer no empate",
  );
});

test("a chamada do iFood tambem nao expoe contato do cliente", () => {
  // Mesma regra do link: este modal fica de frente para o salao.
  assert.doesNotMatch(
    banner,
    /current\.customerPhone/,
    "telefone nao pode aparecer na chamada",
  );
});
