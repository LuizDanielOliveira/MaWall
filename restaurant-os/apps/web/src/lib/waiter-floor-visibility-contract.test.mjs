import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

/**
 * O SALAO PRECISA APARECER NO APARELHO DO GARCOM.
 *
 * O DEFEITO QUE ESTE CONTRATO GUARDA. No celular a lista de mesas nascia
 * vazia; no navegador do escritorio ela vinha cheia. Nao era layout, nem rede,
 * nem permissao — eram duas CONTAS diferentes. Gerente cai em "Todas"; garcom
 * cai em "Minhas mesas", e `mine` exige sessao ABERTA no nome da pessoa. No
 * comeco de todo turno nao existe nenhuma, entao a tela abria em zero.
 *
 * O agravante estava no proprio conserto anterior: o botao "Limpar" — a unica
 * saida oferecida a quem estava preso — devolvia o filtro ao PADRAO, que para
 * o garcom era exatamente "Minhas mesas". A saida devolvia a pessoa para o
 * lugar de onde ela queria sair, e o comentario ao lado dele ja descrevia o
 * caso do garcom sem mesa atribuida.
 *
 * Contrato de TEXTO e nao de render porque esta tela nao tem renderizador de
 * DOM na suite (§8.4 do repositorio): o gate de navegador sobe a aplicacao
 * inteira e mede layout, nao decisao de filtro. O que da para fixar aqui e a
 * FORMA da decisao, e e ela que regride.
 */
const read = async (path) =>
  (await readFile(new URL(path, import.meta.url), "utf8")).replace(
    /\r\n/g,
    "\n",
  );

const tables = await read("../waiter/routes/WaiterTables.tsx");
const ptBr = await read("../i18n/locales/parts/pt-BR.waiter.ts");
const enUs = await read("../i18n/locales/parts/en-US.waiter.ts");

test('"Limpar" mostra TUDO, e nao devolve o garcom ao filtro vazio', () => {
  assert.match(
    tables,
    /onClick=\{\(\) => \{\s*chooseFilter\("all"\);\s*setSearch\(""\);/u,
    "o botao de limpar precisa cair em `all` — o padrao do garcom e justamente o filtro que o prendeu",
  );
  assert.doesNotMatch(
    tables,
    /setFilter\(ownOnly \? "mine" : "all"\);\s*setSearch\(""\)/u,
    "voltou o reset para o padrao por cargo dentro do botao de limpar",
  );
});

test("o padrao do garcom e corrigido depois que as mesas chegam", () => {
  assert.match(
    tables,
    /const temMesaMinha = tables\.some\(\(table\) =>\s*tableBelongsToWaiter\(table, user\?\.id\),\s*\);/u,
    "a correcao precisa perguntar aos DADOS se existe mesa no nome do garcom",
  );
  assert.match(
    tables,
    /if \(!temMesaMinha\) setFilter\("all"\);/u,
    "sem mesa no nome dele, a tela precisa abrir no salao inteiro",
  );
  // Sem resposta na mao, "nao sei" nao pode virar decisao: uma correcao que
  // rodasse com `tables` indefinido trocaria o filtro do garcom que TEM mesa,
  // no primeiro render, antes de qualquer dado.
  assert.match(
    tables,
    /if \(!tables\) return;/u,
    "a correcao nao pode decidir antes de as mesas chegarem",
  );
  // Uma vez por chave. Sem a trava, o refetch seguinte desfaria a escolha
  // explicita de quem tocou em "Minhas mesas".
  assert.match(
    tables,
    /if \(defaultSettledFor\.current === storageKey\) return;/u,
    "a correcao precisa rodar uma vez so por usuario/filial",
  );
});

test("a escolha e lembrada; o padrao nunca e", () => {
  assert.match(
    tables,
    /const chooseFilter = \(next: Filter\) => \{[\s\S]*?rememberFilter\(storageKey, next\);/u,
    "gravar a preferencia precisa acontecer na ESCOLHA",
  );
  assert.doesNotMatch(
    tables,
    /useEffect\(\(\) => \{\s*window\.sessionStorage\.setItem\(storageKey, filter\);/u,
    "voltou a gravar o filtro a cada render: isso persiste o PADRAO e apaga a diferenca entre escolher e abrir a tela",
  );
});

test("armazenamento de sessao bloqueado nao derruba a tela", () => {
  // `sessionStorage` LANCA (nao devolve nulo) em aba privada do Safari e em
  // WebView com dado de site bloqueado. A leitura roda no inicializador do
  // `useState`, entao a excecao nao vira lista vazia: vira tela branca — e so
  // no aparelho, que e exatamente o formato do relato.
  assert.match(
    tables,
    /try \{\s*value = window\.sessionStorage\.getItem\(storageKey\);\s*\} catch \{\s*return null;\s*\}/u,
    "a leitura da preferencia precisa sobreviver a armazenamento bloqueado",
  );
  assert.match(
    tables,
    /try \{\s*window\.sessionStorage\.setItem\(storageKey, filter\);\s*\} catch \{/u,
    "a escrita da preferencia precisa sobreviver a armazenamento bloqueado",
  );
});

test('"nenhuma mesa neste filtro" nao e o que o garcom precisa ler', () => {
  assert.match(
    tables,
    /filter === "mine" && !search\s*\?\s*t\("waiter\.tables\.emptyMine"\)/u,
    "o vazio de `mine` precisa de frase propria: o salao nao esta vazio, falta mesa no nome dele",
  );
  for (const [nome, fonte] of [
    ["pt-BR", ptBr],
    ["en-US", enUs],
  ]) {
    assert.match(
      fonte,
      /emptyMine:/u,
      `${nome} sem a chave emptyMine — um idioma cairia no identificador cru`,
    );
  }
});
