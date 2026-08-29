import assert from "node:assert/strict";
import { readFile as bytesDoArquivoAsync, readdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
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
 * TODA CHAMADA DO CLIENTE PRECISA DE UMA ROTA QUE EXISTA.
 *
 * Em 17/08/2026 remover um item do rascunho respondia
 * "Cannot DELETE /api/orders/<id>/items/<id>" e o item ficava na comanda. A
 * causa nao era regra de negocio: `api.removeOrderItem` chamava
 * `DELETE /orders/:id/items/:itemId`, e o `orders.controller` nunca teve esse
 * verbo — so `PATCH :id/items/:itemId` e `PATCH :id/items/:itemId/cancel`.
 *
 * POR QUE NADA VIA. O cliente declara o metodo como STRING (`method: "DELETE"`)
 * e o servidor declara a rota por DECORATOR (`@Delete(...)`). Os dois lados
 * descrevem a mesma coisa em linguagens diferentes e nunca se encontram: o
 * TypeScript nao confere um contra o outro, e nenhum teste exercitava a
 * chamada. So quem clicasse no botao descobria — e foi assim que o dono
 * descobriu, em producao.
 *
 * Este contrato le os dois lados como TEXTO e cruza. Ele nao entende REST: so
 * afirma que, para cada caminho que o cliente escreve, existe um decorator
 * daquele verbo com caminho compativel.
 */

const raizServidor = fileURLToPath(
  new URL("../../../../services/api/src", import.meta.url),
);
const clienteUrl = new URL("./api.ts", import.meta.url);

/** Todos os `@Get/@Post/@Patch/@Put/@Delete` de todos os controllers. */
async function rotasDoServidor(dir) {
  const rotas = [];
  for (const entrada of await readdir(dir, { withFileTypes: true })) {
    const alvo = join(dir, entrada.name);
    if (entrada.isDirectory()) {
      rotas.push(...(await rotasDoServidor(alvo)));
      continue;
    }
    if (!entrada.name.endsWith(".controller.ts")) continue;
    const fonte = await readFile(alvo, "utf8");

    /*
     * Um arquivo pode declarar VARIOS controllers — `procurement.controller.ts`
     * tem `suppliers` e `purchase-orders`. Cada rota pertence ao `@Controller`
     * mais proximo ACIMA dela; pegar o primeiro do arquivo inventava caminhos
     * que ninguem escreveu, e o contrato acusava rota boa.
     */
    const bases = [...fonte.matchAll(/@Controller\(\s*['"`]([^'"`]*)['"`]/g)].map(
      (achado) => ({ indice: achado.index ?? 0, base: achado[1] }),
    );
    const baseDe = (indice) => {
      let atual = "";
      for (const candidata of bases) {
        if (candidata.indice > indice) break;
        atual = candidata.base;
      }
      return atual;
    };

    for (const achado of fonte.matchAll(
      /@(Get|Post|Patch|Put|Delete)\(\s*(?:['"`]([^'"`]*)['"`])?\s*\)/g,
    )) {
      const verbo = achado[1].toUpperCase();
      const caminho = [baseDe(achado.index ?? 0), achado[2] ?? ""]
        .filter(Boolean)
        .join("/");
      rotas.push({ verbo, caminho });
    }
  }
  return rotas;
}

/**
 * Reduz um caminho ao ESQUELETO: todo segmento dinamico — `${x}` no cliente,
 * `:x` no servidor — vira `*`. E o unico jeito de comparar
 * `/orders/${orderId}/items/${itemId}` com `orders/:id/items/:itemId`.
 *
 * A substituicao e por SEGMENTO, e nao por texto: uma interpolacao pode conter
 * ternario com aspas e barras (`${ativo ? "a/b" : "c"}`), e trocar so o
 * `${...}` deixaria o resto do segmento para tras.
 */
function esqueleto(caminho) {
  return caminho
    .replace(/^\/+|\/+$/g, "")
    .split("/")
    .map((segmento) =>
      /\$\{|^:/.test(segmento) ? "*" : segmento,
    )
    .join("/");
}

/** Extrai o caminho e o verbo de cada `apiFetch`, respeitando aninhamento. */
function chamadasDoCliente(fonte) {
  const chamadas = [];
  const abertura = /apiFetch<[^>]*>\(\s*`/g;
  let achado;
  while ((achado = abertura.exec(fonte)) !== null) {
    // 1) O caminho: do backtick de abertura ate o de fechamento, pulando
    //    interpolacoes (que podem conter backticks aninhados nao, mas podem
    //    conter chaves).
    let i = achado.index + achado[0].length;
    let caminho = "";
    let profundidade = 0;
    while (i < fonte.length) {
      const c = fonte[i];
      if (c === "$" && fonte[i + 1] === "{") profundidade += 1;
      else if (c === "}" && profundidade > 0) profundidade -= 1;
      else if (c === "`" && profundidade === 0) break;
      caminho += c;
      i += 1;
    }

    /*
     * 2) O verbo, procurado SO dentro do objeto de opcoes desta chamada.
     *
     * Uma janela de tamanho fixo nao serve: `/cash-registers/${id}` e um GET
     * (so passa `{ token }`), e uma janela de 400 caracteres alcancava o
     * `method: "POST"` da FUNCAO SEGUINTE — o contrato acusava rota boa e
     * perdia a confianca. O objeto termina onde as chaves fecham, e e ate la
     * que vale procurar.
     */
    const inicioOpcoes = fonte.indexOf("{", i);
    let janela = "";
    if (inicioOpcoes !== -1 && inicioOpcoes - i < 20) {
      let j = inicioOpcoes + 1;
      let chaves = 1;
      while (j < fonte.length && chaves > 0) {
        if (fonte[j] === "{") chaves += 1;
        else if (fonte[j] === "}") chaves -= 1;
        if (chaves > 0) janela += fonte[j];
        j += 1;
      }
    }
    const verbo =
      /method:\s*"(GET|POST|PATCH|PUT|DELETE)"/.exec(janela)?.[1] ?? "GET";
    chamadas.push({ caminho, verbo });
  }
  return chamadas;
}

test("every apiFetch call targets a route the server actually declares", async () => {
  const cliente = await readFile(clienteUrl, "utf8");
  const rotas = new Set(
    (await rotasDoServidor(raizServidor)).map(
      (rota) => `${rota.verbo} ${esqueleto(rota.caminho)}`,
    ),
  );

  // Guardas anti-teste-vazio: se uma das varreduras quebrar, ela devolve
  // pouco e o contrato passaria por nao ter o que comparar.
  assert.ok(
    rotas.size > 150,
    `a varredura do servidor achou so ${rotas.size} rotas — provavelmente quebrou`,
  );

  const chamadas = chamadasDoCliente(cliente);
  assert.ok(
    chamadas.length > 150,
    `a varredura do cliente achou so ${chamadas.length} chamadas — provavelmente quebrou`,
  );

  /*
   * DUAS CHAMADAS NAO SAO ANALISAVEIS ESTATICAMENTE, E ESTAO AQUI COM O MOTIVO.
   *
   * Nao sao excecoes de conveniencia: em nenhuma delas o texto do cliente
   * chega a descrever um caminho completo, entao nao ha o que cruzar.
   *
   * - `GET /documents/${path}/escpos`: `path` e montado em runtime e CONTEM
   *   barras (`kitchen-ticket/<id>`, `bills/<id>/pre-bill`). Um segmento que
   *   vira varios so se resolve executando.
   * - `PATCH /users/${id}/${active ? "activate" : "deactivate"}`: o ultimo
   *   segmento e um ternario. As DUAS rotas existem no servidor
   *   (`@Patch(':id/activate')` e `@Patch(':id/deactivate')`) — conferido a
   *   mao em 17/08/2026.
   *
   * Tudo o mais que aparecer aqui e defeito. Foi assim que
   * `DELETE /orders/:id/items/:itemId` apareceu, e mais tres rotas mortas
   * (`tables/:id/status-history`, `floor-maps/:id/activate`,
   * `floor-objects/:id`) que sairam do cliente por nao existirem no servidor.
   */
  const inanalisaveis = new Set(["GET documents/*/escpos", "PATCH users/*/*"]);

  const orfas = new Set();
  for (const chamada of chamadas) {
    const semQuery = chamada.caminho.split("?")[0];
    const chave = `${chamada.verbo} ${esqueleto(semQuery)}`;
    if (inanalisaveis.has(chave)) continue;
    if (!rotas.has(chave)) orfas.add(chave);
  }

  assert.deepEqual(
    [...orfas].sort(),
    [],
    `o cliente chama rotas que o servidor nao declara:\n  ${[...orfas].sort().join("\n  ")}`,
  );
});
