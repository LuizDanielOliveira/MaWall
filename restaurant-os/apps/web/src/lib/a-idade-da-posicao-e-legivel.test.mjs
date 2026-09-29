import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

/**
 * A IDADE DA ULTIMA POSICAO TROCA DE UNIDADE ANTES DE FICAR ILEGIVEL.
 *
 * FOTO DO DONO, 19/09/2026: as fichas do dock diziam "ultima posicao ha 244
 * min" e "ha 387 min". As duas frases eram VERDADE — e nenhuma das duas
 * informava. Passados uns sessenta minutos o numero vira conta de cabeca, e
 * quem precisa decidir se manda mensagem para alguem nao divide 387 por 60 no
 * meio do turno.
 *
 * O que este arquivo guarda nao e a formatacao: e que o degrau exista, que
 * ele caia para o lado conservador, e que ele nao apareca cedo demais (uma
 * ficha de 45 minutos dizendo "ha 0 h" seria o defeito oposto, e pior).
 */

/*
 * A funcao mora em arquivo proprio (`courier-position-text.ts`) e por isso e
 * importada direta: sem JSX, sem React e sem import de extensao implicita, o
 * type-stripping do Node da conta. O arquivo nasceu separado por exigencia do
 * `react-refresh/only-export-components` — exportar uma funcao de um arquivo
 * que exporta componentes mata o Fast Refresh dele inteiro.
 */
import { lastPositionText } from "../components/delivery/courier-position-text.ts";
/*
 * `courierPositionState` e quem PRODUZ o numero que a frase formata: ele mora
 * em `courier-report.js`, ja em JavaScript, e nao tem import nenhum — entra
 * direto. A idade so e legivel se as duas pontas forem: um `minutes` negativo
 * ou um ponto "ao vivo" sobre dado velho estragariam a ficha antes de a frase
 * ser escolhida.
 */
import { courierPositionState } from "../components/delivery/courier-report.js";

/** Dublê de tradutor: devolve a chave e a contagem, sem catálogo no caminho. */
const t = (chave, valores) => `${chave}:${valores.count}`;

test("abaixo de uma hora continua em minutos — o degrau nao chega cedo", () => {
  assert.equal(lastPositionText(0, t), "delivery.routes.courierLastPosition:0");
  assert.equal(lastPositionText(1, t), "delivery.routes.courierLastPosition:1");
  assert.equal(
    lastPositionText(59, t),
    "delivery.routes.courierLastPosition:59",
  );
});

test("a partir de uma hora a unidade vira hora", () => {
  assert.equal(
    lastPositionText(60, t),
    "delivery.routes.courierLastPositionHours:1",
  );
  // As duas fichas da foto do dono, agora legiveis.
  assert.equal(
    lastPositionText(244, t),
    "delivery.routes.courierLastPositionHours:4",
  );
  assert.equal(
    lastPositionText(387, t),
    "delivery.routes.courierLastPositionHours:6",
  );
});

test("a partir de um dia a unidade vira dia: 51 h tem o defeito de 387 min", () => {
  assert.equal(
    lastPositionText(60 * 24, t),
    "delivery.routes.courierLastPositionDays:1",
  );
  assert.equal(
    lastPositionText(60 * 51, t),
    "delivery.routes.courierLastPositionDays:2",
  );
});

/*
 * NADA ARREDONDA PARA CIMA. Uma informacao que envelhece deve ser lida pelo
 * lado conservador: dizer "ha 1 h" com 1h59 no relogio erra menos que dizer
 * "ha 2 h" com 1h01 — o segundo faz o operador desistir de alguem que acabou
 * de dar sinal.
 */
test("o degrau trunca, nunca arredonda para cima", () => {
  assert.equal(
    lastPositionText(119, t),
    "delivery.routes.courierLastPositionHours:1",
  );
  assert.equal(
    lastPositionText(60 * 47, t),
    "delivery.routes.courierLastPositionDays:1",
  );
});

/*
 * OS DOIS MINUTOS QUE DECIDEM O SEGUNDO DEGRAU. O primeiro degrau (minutos ->
 * horas) ja esta preso acima; este e o de cima, e ele tem a MESMA armadilha:
 * um `<=` no lugar do `<` faria 1439 minutos dizerem "ha 0 d", que e o defeito
 * de "ha 0 h" numa ficha de 45 minutos, um andar acima e pior.
 */
test("o degrau do dia cai entre 1439 e 1440 minutos, e nao antes", () => {
  assert.equal(
    lastPositionText(60 * 24 - 1, t),
    "delivery.routes.courierLastPositionHours:23",
  );
  assert.equal(
    lastPositionText(60 * 24, t),
    "delivery.routes.courierLastPositionDays:1",
  );
  assert.equal(
    lastPositionText(60 * 24 + 1, t),
    "delivery.routes.courierLastPositionDays:1",
  );
});

/*
 * O degrau do dia e o ULTIMO. Nao ha semana nem mes, e nao deve haver: "ha 400
 * d" continua sendo uma ficha que ninguem vai esperar. O que este caso guarda
 * e que a unidade nao volta atras — uma idade enorme nao pode reaparecer em
 * horas por um `%` ou um segundo `floor` mal posto.
 */
test("acima de um ano a ficha continua em dias, sem voltar para horas", () => {
  assert.equal(
    lastPositionText(60 * 24 * 400, t),
    "delivery.routes.courierLastPositionDays:400",
  );
});

/**
 * UMA CHAVE SO, UM VALOR SO, UMA CHAMADA SO.
 *
 * A frase inteira mora no catalogo: a funcao escolhe a chave e entrega
 * `count`. Se ela passasse a montar texto por fora — concatenar unidade,
 * formatar numero, chamar o tradutor duas vezes para emendar duas metades —,
 * a traducao para o ingles deixaria de poder mudar a ordem das palavras, e o
 * plural do i18next perderia o numero de que depende.
 */
test("a funcao so escolhe a chave: uma chamada, e `count` como unico valor", () => {
  for (const minutos of [0, 30, 59, 60, 1439, 1440, 60 * 24 * 400]) {
    const chamadas = [];
    const espiao = (chave, valores) => {
      chamadas.push([chave, valores]);
      return "";
    };
    lastPositionText(minutos, espiao);
    assert.equal(
      chamadas.length,
      1,
      `${minutos} min chamou o tradutor ${chamadas.length}x`,
    );
    const [chave, valores] = chamadas[0];
    assert.match(chave, /^delivery\.routes\.courierLastPosition/);
    assert.deepEqual(
      Object.keys(valores),
      ["count"],
      `${minutos} min mandou mais que count`,
    );
    assert.equal(
      Number.isInteger(valores.count),
      true,
      `${minutos} min mandou count quebrado`,
    );
    assert.ok(valores.count >= 0, `${minutos} min mandou count negativo`);
  }
});

/*
 * ====================================================================
 * A OUTRA PONTA: DE ONDE VEM O NUMERO.
 *
 * `lastPositionText` so e honesta se `minutes` for honesto. Os casos abaixo
 * andam o caminho inteiro da ficha — carimbo do servidor + relogio da tela ->
 * frase —, que e o que o operador de fato le.
 * ====================================================================
 */

const T0 = Date.parse("2026-09-19T18:00:00.000Z");
const MIN = 60_000;
/** A ficha inteira: o que o dock escreveria para este entregador agora. */
const frase = (courier, nowMs) => {
  const estado = courierPositionState(courier, nowMs);
  return estado && !estado.live && estado.minutes != null
    ? lastPositionText(estado.minutes, t)
    : null;
};

/**
 * O RELOGIO DA TELA PODE ESTAR ADIANTADO — A FICHA NAO PODE DIZER ISSO.
 *
 * `nowMs` ja vem corrigido pelo `clockOffsetMs` do snapshot, mas a correcao e
 * uma medida, nao uma garantia: um carimbo alguns segundos no futuro e um
 * estado possivel. Sem o `Math.max(0, ...)` a ficha escreveria "ultima posicao
 * ha -2 min", e o plural do i18next escolheria a forma pelo sinal.
 */
test("carimbo no futuro vira zero minuto, nunca um numero negativo", () => {
  const adiantado = {
    position: null,
    lastPositionAt: new Date(T0 + 5 * MIN).toISOString(),
  };
  assert.equal(courierPositionState(adiantado, T0).minutes, 0);
  assert.equal(frase(adiantado, T0), "delivery.routes.courierLastPosition:0");
});

/*
 * A IDADE TRUNCA NA ORIGEM TAMBEM: um segundo antes da hora cheia ainda e
 * "ha 59 min". Arredondar aqui poria "ha 1 h" numa posicao de 59min01s, e a
 * mesma direcao conservadora do degrau vale para a conta que o alimenta.
 */
test("a idade em minutos trunca o segundo, e a hora cheia troca a unidade", () => {
  const em = (ms) => ({
    position: null,
    lastPositionAt: new Date(T0 - ms).toISOString(),
  });
  assert.equal(
    frase(em(60 * MIN - 1000), T0),
    "delivery.routes.courierLastPosition:59",
  );
  assert.equal(
    frase(em(60 * MIN), T0),
    "delivery.routes.courierLastPositionHours:1",
  );
  assert.equal(
    frase(em(387 * MIN), T0),
    "delivery.routes.courierLastPositionHours:6",
  );
});

/*
 * POSICAO FRESCA NAO TEM IDADE. Com `position` do servidor a ficha acende o
 * anel "ao vivo" e nao escreve frase nenhuma: "esta aqui" e "esteve aqui ha N
 * min" sao duas historias, e imprimir as duas juntas faria o operador ler a
 * segunda como a idade do ponto que esta vendo.
 */
test("posicao fresca nao produz frase de idade", () => {
  const vivo = {
    position: { lat: -23.56, lng: -46.64 },
    lastPositionAt: new Date(T0 - 300 * MIN).toISOString(),
  };
  const estado = courierPositionState(vivo, T0);
  assert.equal(estado.live, true);
  assert.equal(estado.minutes, null);
  assert.equal(frase(vivo, T0), null);
});

/**
 * UMA COORDENADA QUEBRADA NAO E UM PONTO — E A FICHA CAI NA IDADE.
 *
 * `NaN`, `Infinity` e a metade que falta chegam de conversao malfeita, e um
 * deles no `position` desenharia a moto no meio do oceano com o anel de "ao
 * vivo" aceso. A resposta honesta e a mesma de quem nao mandou posicao: a
 * idade do ultimo carimbo.
 */
test("coordenada quebrada nao acende o anel: a ficha volta a contar idade", () => {
  const carimbo = new Date(T0 - 90 * MIN).toISOString();
  const quebradas = [
    { lat: Number.NaN, lng: -46.64 },
    { lat: -23.56, lng: Number.NaN },
    { lat: Number.POSITIVE_INFINITY, lng: -46.64 },
    { lat: -23.56 },
    { lat: "-23.56", lng: "-46.64" },
  ];
  for (const position of quebradas) {
    const courier = { position, lastPositionAt: carimbo };
    assert.equal(
      courierPositionState(courier, T0).live,
      false,
      `${JSON.stringify(position)} acendeu o anel`,
    );
    assert.equal(
      frase(courier, T0),
      "delivery.routes.courierLastPositionHours:1",
    );
  }
});

/*
 * SEM CARIMBO LEGIVEL, SILENCIO. A ficha volta a ser o chip de 44px: nem anel,
 * nem frase. Um `Date.parse` que devolve `NaN` nao pode virar "ha NaN min", e
 * o vazio nao pode virar "ha 0 min" (que seria "acabou de dar sinal" sobre um
 * entregador que nunca deu).
 */
test("carimbo ausente ou ilegivel nao vira frase", () => {
  for (const lastPositionAt of [
    null,
    undefined,
    "",
    "ontem de tarde",
    "2026-13-45",
  ]) {
    const courier = { position: null, lastPositionAt };
    assert.equal(
      courierPositionState(courier, T0),
      null,
      `${JSON.stringify(lastPositionAt)} virou estado`,
    );
    assert.equal(frase(courier, T0), null);
  }
  assert.equal(courierPositionState(null, T0), null);
});

test("as tres chaves existem nos DOIS catalogos, com plural", async () => {
  for (const idioma of ["pt-BR", "en-US"]) {
    // Nucleo + parte `delivery`: `delivery.routes` mora na parte lazy da
    // Central desde 27/09/2026 (o mesmo texto de antes, em dois arquivos).
    const catalogo = (
      await Promise.all(
        [`${idioma}.ts`, `parts/${idioma}.delivery.ts`].map((arquivo) =>
          readFile(
            new URL(`../i18n/locales/${arquivo}`, import.meta.url),
            "utf8",
          ),
        ),
      )
    ).join("\n");
    const frases = new Map();
    for (const chave of [
      "courierLastPosition",
      "courierLastPositionHours",
      "courierLastPositionDays",
    ]) {
      for (const forma of ["_one", "_other"]) {
        const achado = new RegExp(`${chave}${forma}: "([^"]*)"`).exec(catalogo);
        assert.ok(achado, `${idioma} sem ${chave}${forma}`);
        /*
         * O NUMERO E O RECADO. Sem `{{count}}` a ficha vira "ultima posicao
         * ha min" — uma frase que passa em todo teste de chave e nao informa
         * nada, que e exatamente o defeito de 19/09 com outra causa.
         */
        assert.ok(
          achado[1].includes("{{count}}"),
          `${idioma} perdeu o numero em ${chave}${forma}`,
        );
        frases.set(`${chave}${forma}`, achado[1]);
      }
    }
    /*
     * AS TRES UNIDADES PRECISAM SER TRES. Um copiar-e-colar que deixasse
     * "min" na chave de horas reporia "ha 387 min" com o degrau funcionando,
     * e nenhuma asserção acima veria.
     */
    for (const forma of ["_one", "_other"]) {
      const unidades = new Set([
        frases.get(`courierLastPosition${forma}`),
        frases.get(`courierLastPositionHours${forma}`),
        frases.get(`courierLastPositionDays${forma}`),
      ]);
      assert.equal(unidades.size, 3, `${idioma} repete unidade em ${forma}`);
    }
  }
});
