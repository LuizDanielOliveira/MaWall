import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import test from "node:test";
import vm from "node:vm";
import { minifyPublicScript } from "./public-scripts.mjs";

/**
 * O DESAFIO DO BANCO SO ABRE UM ENDERECO QUE ESTE NAVEGADOR REGISTROU.
 *
 * O DEFEITO, medido em 01/09/2026. `3ds.html` lia o destino do fragmento
 * (`#u=https://...`) e o unico teste era o esquema. Isso transformava uma
 * pagina do dominio da loja numa MOLDURA PARA QUALQUER SITE HTTPS: bastava
 * mandar a alguem
 *
 *     https://<a-loja-de-verdade>/3ds.html#u=https://site-do-atacante
 *
 * e a vitima via o dominio real da loja na barra de endereco, com cadeado, sob
 * o titulo "Confirmacao do seu banco" e a frase "Conclua a verificacao
 * abaixo" — com a pagina do atacante em tela cheia, recebendo um POST.
 *
 * A Same-Origin Policy nunca foi defesa contra isso: ela impede LER a loja por
 * dentro, e o ataque nao precisa ler nada. A vitima digita a senha do banco
 * voluntariamente, porque tudo o que ela tem para julgar diz que esta no lugar
 * certo.
 *
 * A allowlist de host — a resposta obvia — nao resolve: quem hospeda o desafio
 * e o ACS do banco EMISSOR, centenas de dominios que mudam sem aviso. Fechar a
 * CSP recusaria cartoes legitimos.
 *
 * O CONSERTO foi mudar a barreira de lugar: o destino tem de ter sido gravado
 * por ESTE navegador, na propria tentativa de pagamento, e o link carrega so
 * uma chave opaca. Ninguem escreve no `localStorage` do dominio da loja no
 * aparelho de outra pessoa.
 *
 * Os casos abaixo rodam o arquivo de verdade num DOM minimo. O primeiro e o
 * que falharia contra o codigo de ate 31/08/2026.
 */

const CAMINHO = fileURLToPath(new URL("./public/3ds.js", import.meta.url));
const FONTE = await readFile(CAMINHO, "utf8");
/** O que o build publica no `dist` (ver `public-scripts.mjs`). */
const MINIFICADO = minifyPublicScript("3ds.js", FONTE);

/**
 * O DOM MINIMO QUE `3ds.js` toca — e nada alem disso.
 *
 * Um jsdom inteiro esconderia o que o arquivo realmente usa. Aqui cada porta e
 * declarada, entao um `document.write` novo apareceria como erro em vez de
 * passar despercebido dentro de uma implementacao completa.
 */
function abrirPagina({
  hash,
  armazenamento = new Map(),
  storageQuebrado = false,
  script = FONTE,
}) {
  const enviados = [];
  const criados = [];

  function novoElemento(tag) {
    const elemento = {
      tagName: tag,
      hidden: false,
      textContent: "",
      filhos: [],
      appendChild(filho) {
        this.filhos.push(filho);
        return filho;
      },
      submit() {
        enviados.push({
          action: this.action,
          method: this.method,
          target: this.target,
          campos: this.filhos.map((campo) => [campo.name, campo.value]),
        });
      },
    };
    criados.push(elemento);
    return elemento;
  }

  const alvo = { id: "alvo", hidden: true };
  const aviso = { id: "aviso", hidden: true, textContent: "" };

  const localStorage = storageQuebrado
    ? {
        getItem() {
          throw new Error("armazenamento bloqueado");
        },
        removeItem() {
          throw new Error("armazenamento bloqueado");
        },
      }
    : {
        getItem: (chave) => armazenamento.get(chave) ?? null,
        removeItem: (chave) => armazenamento.delete(chave),
      };

  const historico = [];
  const janela = {
    location: { hash, pathname: "/3ds.html" },
    history: {
      replaceState(...argumentos) {
        historico.push(argumentos);
      },
    },
    localStorage,
  };

  const contexto = {
    window: janela,
    document: {
      getElementById: (id) => (id === "alvo" ? alvo : id === "aviso" ? aviso : null),
      createElement: novoElemento,
      body: { appendChild: () => undefined },
    },
    URL,
    URLSearchParams,
    Date,
    JSON,
  };
  contexto.globalThis = contexto;

  vm.runInNewContext(script, contexto, { filename: "3ds.js" });

  return { enviados, aviso, alvo, armazenamento, criados, historico };
}

/** Uma chave com o formato exato que `DoneScreen` gera. */
const CHAVE = "0123456789abcdef0123456789abcdef";
const DESTINO_LEGITIMO = "https://acs.banco-emissor.example/desafio/abc";

function registro(extra = {}) {
  return JSON.stringify({
    u: DESTINO_LEGITIMO,
    c: "creq-do-provedor",
    exp: Date.now() + 60_000,
    ...extra,
  });
}

test("link montado por terceiro nao emoldura o site dele", () => {
  // Exatamente o ataque: o endereco do atacante no fragmento, no formato que a
  // versao antiga aceitava. Nenhum registro no armazenamento da vitima.
  const { enviados, aviso } = abrirPagina({
    hash: "#u=https://site-do-atacante.example/banco-falso",
  });

  assert.equal(enviados.length, 0, "nada pode ser enviado para um destino do link");
  assert.equal(aviso.hidden, false);
  assert.match(aviso.textContent, /Volte para a pagina do pedido/);
});

test("o desafio de verdade abre, e o destino vem do registro", () => {
  const armazenamento = new Map([[`mawall.3ds.${CHAVE}`, registro()]]);
  const { enviados, alvo } = abrirPagina({ hash: `#k=${CHAVE}`, armazenamento });

  assert.equal(enviados.length, 1);
  assert.equal(enviados[0].action, DESTINO_LEGITIMO);
  assert.equal(enviados[0].method, "POST");
  assert.equal(enviados[0].target, "desafio");
  // O `creq` volta com o nome que o EMISSOR espera. Renomear aqui produz um
  // desafio que abre em branco.
  assert.deepEqual(enviados[0].campos, [["creq", "creq-do-provedor"]]);
  assert.equal(alvo.hidden, false);
});

test("chave valida com destino do atacante injetado no link e ignorada", () => {
  // O `u` no fragmento nao pode sobrepor o registro: se ele pudesse, a defesa
  // seria decorativa.
  const armazenamento = new Map([[`mawall.3ds.${CHAVE}`, registro()]]);
  const { enviados } = abrirPagina({
    hash: `#k=${CHAVE}&u=https://site-do-atacante.example/`,
    armazenamento,
  });

  assert.equal(enviados.length, 1);
  assert.equal(enviados[0].action, DESTINO_LEGITIMO);
});

test("o registro e de USO UNICO: reabrir o mesmo link nao ressuscita o desafio", () => {
  const armazenamento = new Map([[`mawall.3ds.${CHAVE}`, registro()]]);

  const primeira = abrirPagina({ hash: `#k=${CHAVE}`, armazenamento });
  assert.equal(primeira.enviados.length, 1);
  assert.equal(armazenamento.size, 0, "o registro sai do armazenamento ao ser lido");

  // O `creq` e de uso unico no emissor: reabrir mandaria a pessoa para um
  // desafio que o banco ja consumiu.
  const segunda = abrirPagina({ hash: `#k=${CHAVE}`, armazenamento });
  assert.equal(segunda.enviados.length, 0);
  assert.equal(segunda.aviso.hidden, false);
});

test("registro vencido nao abre", () => {
  const armazenamento = new Map([
    [`mawall.3ds.${CHAVE}`, registro({ exp: Date.now() - 1 })],
  ]);
  const { enviados, aviso } = abrirPagina({ hash: `#k=${CHAVE}`, armazenamento });

  assert.equal(enviados.length, 0);
  assert.equal(aviso.hidden, false);
});

test("destino http: e recusado mesmo vindo do registro", () => {
  // O esquema deixou de ser a unica tranca, mas continua sendo a primeira: um
  // `http:` mandaria o envelope de autenticacao em texto claro.
  const armazenamento = new Map([
    [`mawall.3ds.${CHAVE}`, registro({ u: "http://acs.banco.example/x" })],
  ]);
  const { enviados, aviso } = abrirPagina({ hash: `#k=${CHAVE}`, armazenamento });

  assert.equal(enviados.length, 0);
  assert.match(aviso.textContent, /pagina segura/);
});

test("destino javascript: e recusado", () => {
  const armazenamento = new Map([
    [`mawall.3ds.${CHAVE}`, registro({ u: "javascript:alert(1)" })],
  ]);
  const { enviados } = abrirPagina({ hash: `#k=${CHAVE}`, armazenamento });

  assert.equal(enviados.length, 0);
});

test("chave fora do formato nao vira sonda do armazenamento da loja", () => {
  // A chave monta um `getItem`, entao o formato e fechado. Sem isso um `k` de
  // fantasia poderia ler outros registros da loja — o carrinho, o pedido
  // congelado — e transformar esta pagina num leitor do armazenamento dela.
  const armazenamento = new Map([["mawall.cart.loja", JSON.stringify({ itens: [] })]]);
  for (const chave of ["../cart.loja", "cart.loja", "ABC", "0123", ""]) {
    const { enviados, aviso } = abrirPagina({
      hash: `#k=${encodeURIComponent(chave)}`,
      armazenamento,
    });
    assert.equal(enviados.length, 0, `chave ${chave} nao pode abrir nada`);
    assert.equal(aviso.hidden, false);
  }
});

test("armazenamento bloqueado recusa com a frase certa, e nao com um botao morto", () => {
  const { enviados, aviso } = abrirPagina({
    hash: `#k=${CHAVE}`,
    storageQuebrado: true,
  });

  assert.equal(enviados.length, 0);
  assert.equal(aviso.hidden, false);
  assert.match(aviso.textContent, /Volte para a pagina do pedido/);
});

test("a tela do pedido grava o registro e manda so a chave no link", async () => {
  // O outro lado do contrato. Sem esta amarra, uma edicao no `DoneScreen` que
  // voltasse a mandar `u=` no fragmento passaria por todos os casos acima —
  // eles exercitam `3ds.js`, nao quem o chama.
  const tela = await readFile(
    fileURLToPath(new URL("./src/screens/DoneScreen.tsx", import.meta.url)),
    "utf8",
  );

  assert.match(tela, /localStorage\.setItem\(\s*`mawall\.3ds\.\$\{chave\}`/);
  assert.match(tela, /window\.open\(`\/3ds\.html#k=\$\{chave\}`/);
  assert.doesNotMatch(
    tela,
    /3ds\.html#\$\{dados/,
    "o endereco do emissor nao pode voltar a viajar no link",
  );
});

/*
 * O ARQUIVO PUBLICADO NAO E O FONTE: o build troca a copia do `dist` pela saida
 * minificada (ver `public-scripts.mjs`). Os casos acima provam o fonte; os dois
 * abaixo provam que o publicado faz exatamente a mesma coisa, e que o publicado
 * e mesmo esta saida.
 */

/** Tudo o que a pagina deixa observavel depois de rodar. */
function desfecho(pagina) {
  return {
    enviados: pagina.enviados,
    aviso: { hidden: pagina.aviso.hidden, textContent: pagina.aviso.textContent },
    alvo: { hidden: pagina.alvo.hidden },
    armazenamento: [...pagina.armazenamento.entries()],
    criados: pagina.criados.map(({ tagName, method, action, target, type, name, value }) => ({
      tagName,
      method,
      action,
      target,
      type,
      name,
      value,
    })),
    historico: pagina.historico,
  };
}

test("o 3ds.js minificado tem o mesmo desfecho do fonte em todo cenario", () => {
  const cenarios = [
    { hash: "#u=https://site-do-atacante.example/banco-falso" },
    { hash: "" },
    { hash: `#k=${CHAVE}`, registro: registro() },
    { hash: `#k=${CHAVE}`, registro: registro({ c: undefined }) },
    { hash: `#k=${CHAVE}`, registro: registro({ c: "" }) },
    { hash: `#k=${CHAVE}&u=https://site-do-atacante.example/`, registro: registro() },
    { hash: `#k=${CHAVE}`, registro: registro({ exp: Date.now() - 1 }) },
    { hash: `#k=${CHAVE}`, registro: registro({ exp: "amanha" }) },
    { hash: `#k=${CHAVE}`, registro: registro({ u: "http://acs.banco.example/x" }) },
    { hash: `#k=${CHAVE}`, registro: registro({ u: "javascript:alert(1)" }) },
    { hash: `#k=${CHAVE}`, registro: registro({ u: "nao e url" }) },
    { hash: `#k=${CHAVE}`, registro: registro({ u: 42 }) },
    { hash: `#k=${CHAVE}`, registro: "{nao e json" },
    { hash: `#k=${CHAVE}`, registro: "null" },
    { hash: `#k=${CHAVE}` },
    { hash: `#k=${CHAVE}`, storageQuebrado: true },
    ...["../cart.loja", "cart.loja", "ABC", "0123", ""].map((chave) => ({
      hash: `#k=${encodeURIComponent(chave)}`,
      extra: [["mawall.cart.loja", "{}"]],
    })),
  ];

  for (const [indice, cenario] of cenarios.entries()) {
    const abrir = (script) =>
      desfecho(
        abrirPagina({
          hash: cenario.hash,
          storageQuebrado: cenario.storageQuebrado === true,
          armazenamento: new Map([
            ...(cenario.registro === undefined
              ? []
              : [[`mawall.3ds.${CHAVE}`, cenario.registro]]),
            ...(cenario.extra ?? []),
          ]),
          script,
        }),
      );
    assert.deepEqual(
      abrir(MINIFICADO),
      abrir(FONTE),
      `cenario ${indice} (${cenario.hash}) divergiu entre fonte e minificado`,
    );
  }
  assert.ok(
    MINIFICADO.length < FONTE.length / 4,
    "a saida deveria ser o script minificado, nao uma copia",
  );
});

test("o dist publica exatamente o 3ds.js minificado", async (context) => {
  const publicado = fileURLToPath(new URL("./dist/3ds.js", import.meta.url));
  if (!existsSync(publicado)) {
    if (process.env.MENU_ARTIFACT_REQUIRED === "1") {
      assert.fail("dist/3ds.js ausente depois da fase build-storefront");
    }
    context.skip("dist ausente; o gate de build mede o artefato gerado");
    return;
  }
  assert.equal(await readFile(publicado, "utf8"), MINIFICADO);
});
