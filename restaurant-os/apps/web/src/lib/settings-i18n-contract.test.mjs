import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ptBR from "../i18n/locales/pt-BR.ts";
import enUS from "../i18n/locales/en-US.ts";
import { settingGroups } from "../components/settings/settings.config.ts";

/**
 * O ROTULO DA ABA DE CONFIGURACOES, NOS DOIS CATALOGOS.
 *
 * O grupo "orders" existia em `settings.config.ts` desde que a aba nasceu e
 * NUNCA teve `settings.tabs.orders` em catalogo nenhum. Como o i18next roda com
 * `returnNull: false` e sem fallback textual (`i18n/index.ts`), chave ausente
 * NAO cai para o ingles nem para vazio: ela imprime a propria chave. O dono via
 * literalmente `settings.tabs.orders` no menu e no titulo do painel — duas
 * vezes, porque `SettingsCenter` chama `t()` nos dois lugares.
 *
 * Por que passou: `check:web:i18n` conta acento em `.tsx` e so reprova quando
 * texto cru CRESCE — ele nao enxerga chave que falta. E `check:web:journey` so
 * pegaria se algum passo navegasse ate Configuracoes > Pedidos, o que nenhum
 * passo faz.
 *
 * Por que a defesa e esta e nao "adicionar a chave": a lista de grupos e
 * derivada de `settingGroups`, entao o proximo grupo novo nasce com o mesmo
 * defeito. Aqui a fonte da verdade e o codigo que RENDERIZA, e o teste falha no
 * dia em que alguem adiciona um grupo sem o rotulo.
 *
 * O terceiro caso e o oposto: rotulo escrito num catalogo e esquecido no outro.
 * Trocar de idioma passaria a mostrar a chave crua, e ninguem testa em en-US.
 */

const catalogs = [
  ["pt-BR", ptBR],
  ["en-US", enUS],
];

const lookup = (catalog, path) =>
  path.split(".").reduce((node, part) => node?.[part], catalog);

test("every declared settings group has a tab label in BOTH catalogs", () => {
  const ids = settingGroups.map((group) => group.id);
  assert.ok(ids.length > 0, "settings.config.ts must declare groups");

  for (const [name, catalog] of catalogs) {
    for (const id of ids) {
      const key = `settings.tabs.${id}`;
      assert.equal(
        typeof lookup(catalog, key),
        "string",
        `${name} nao tem "${key}" — o i18next imprimiria a chave crua na aba e no titulo do painel`,
      );
    }
  }
});

test("neither catalog carries a settings.tabs label for a group that no longer exists", () => {
  // Rotulo orfao e o sintoma de grupo removido pela metade: ele nao aparece na
  // tela, entao ninguem percebe, e o proximo leitor acha que o grupo existe.
  const declared = new Set(settingGroups.map((group) => group.id));
  // `storefront` nao e um grupo de `settingGroups`: e a aba do link publico,
  // montada a parte e gated em `branch.manage`. Idem as duas abaixo.
  const asideGroups = new Set(["storefront", "personalization", "alertDelivery"]);

  for (const [name, catalog] of catalogs) {
    const labels = lookup(catalog, "settings.tabs") ?? {};
    for (const id of Object.keys(labels)) {
      assert.ok(
        declared.has(id) || asideGroups.has(id),
        `${name} tem "settings.tabs.${id}" e nenhum grupo com esse id — rotulo orfao`,
      );
    }
  }
});

test("the two catalogs declare the SAME set of settings tab labels", () => {
  // Sem isto, um rotulo novo entra so no pt-BR e o en-US mostra a chave crua —
  // que e exatamente o defeito acima, so que visivel apenas a quem troca de
  // idioma.
  const keysOf = (catalog) =>
    Object.keys(lookup(catalog, "settings.tabs") ?? {}).sort();

  assert.deepEqual(
    keysOf(ptBR),
    keysOf(enUS),
    "pt-BR e en-US precisam declarar exatamente os mesmos rotulos de aba",
  );
});

test("SettingsCenter renders the tab label through t() for every group", () => {
  // A chave e montada por template (`settings.tabs.${group.id}`), entao nenhuma
  // varredura textual encontra as chaves uma a uma. Este teste fixa o formato:
  // se alguem trocar o prefixo, os testes acima passariam a guardar o lugar
  // errado.
  const source = readFileSync(
    new URL("../components/settings/SettingsCenter.tsx", import.meta.url),
    "utf8",
  );
  const uses = [...source.matchAll(/t\(`settings\.tabs\.\$\{group\.id\}`\)/g)];
  assert.ok(
    uses.length >= 2,
    "SettingsCenter deve traduzir o rotulo na aba E no titulo do painel",
  );
});
