/**
 * AS DICAS DO `<head>` DA LOJA — o que o navegador pode comecar a buscar
 * ANTES de entender a pagina.
 *
 * O achado (PERF-004/PERF-010, auditoria de 02/09/2026): o `<head>` do
 * storefront nao tinha `preload` de fonte nem `preconnect` para a origem da
 * API. As duas coisas caem no mesmo defeito de forma — DESCOBERTA TARDIA:
 *
 *   • FONTE. Os woff2 sao referenciados por `url()` dentro do CSS. O navegador
 *     so os descobre depois de baixar E parsear a folha inteira; ate la o
 *     primeiro texto ou nao existe ou existe na fonte errada. Pior nesta loja
 *     que no admin, porque `fontsSettled()` (App.tsx) segura a troca
 *     esqueleto->conteudo esperando as fontes: a descoberta tardia vira LCP
 *     tardio, nao so um reflow de tipografia.
 *   • API. O cardapio e o cabecalho da loja saem da API assim que o JS roda.
 *     Se a API mora em outra origem (o caso publicado: a loja em um dominio, a
 *     API em outro), a PRIMEIRA chamada paga DNS + TCP + TLS antes do primeiro
 *     byte. `preconnect` paga isso em paralelo com o download do bundle.
 *
 * O admin (`apps/web/vite.config.ts`) ja tinha o plugin de preload de fonte; a
 * loja publica, que e a superficie sensivel a LCP, nao recebeu. Aqui o codigo
 * vive num modulo proprio — e nao dentro do `vite.config.ts` — porque as tres
 * regras (quais fontes, qual origem, onde injetar) tem casos de borda que
 * merecem teste, e config de build nao e testavel por si.
 */

/**
 * AS DUAS FAMILIAS, subset `latin` apenas.
 *
 * `latin-ext` e `vietnamese` continuam sob demanda pelo `unicode-range`: um
 * cardapio em portugues nao toca neles, e pre-carrega-los seria gastar banda do
 * caminho critico com bytes que a pagina nao vai usar.
 *
 * Sao DUAS (e no admin e so uma) porque aqui a Space Grotesk nao e enfeite: ela
 * e a fonte de display do nome da loja e dos precos — o candidato a LCP da
 * primeira tela. No admin ela cai fora por causa do orcamento de bytes de
 * stylesheet por rota, que este gate nao tem.
 */
const FONT_FAMILIES = Object.freeze([
  /^assets\/hanken-grotesk-latin-wght-normal-[^/]+\.woff2$/,
  /^assets\/space-grotesk-latin-wght-normal-[^/]+\.woff2$/,
]);

/**
 * A FAMILIA DO PORTAL DO ENTREGADOR (Portal v2, Claude Design 30/09/2026):
 * uma so, a Figtree, subset `latin`. O portal e outro documento
 * (`courier.html`) e outro build; a loja continua com as duas dela.
 */
export const COURIER_FONT_FAMILIES = Object.freeze([
  /^assets\/figtree-latin-wght-normal-[^/]+\.woff2$/,
]);

/**
 * As tags de preload das fontes do caminho critico.
 *
 * Falha ALTO quando um dos padroes nao casa EXATAMENTE uma vez: renomear o
 * asset (uma troca de versao do `@fontsource` basta) nao pode apagar o preload
 * em silencio, porque nenhum gate mede "fonte descoberta tarde" — o gate de
 * navegador roda numa maquina rapida, onde 300 ms de atraso de descoberta nao
 * viram reprovacao. O build morrendo e a unica forma de alguem ficar sabendo.
 *
 * `crossorigin` mesmo sendo mesma origem e regra de preload de fonte: fontes
 * sao sempre buscadas em modo CORS anonimo, e sem o atributo o preload nao casa
 * com a busca real — o navegador ignora o preload e baixa o arquivo DUAS vezes.
 */
export function fontPreloadTags(bundleFileNames, families = FONT_FAMILIES) {
  const names = [...(bundleFileNames ?? [])];
  return families.map((pattern) => {
    const matches = names.filter((fileName) => pattern.test(fileName)).sort();
    if (matches.length !== 1) {
      throw new Error(
        `FONT_PRELOAD_ASSETS_NOT_FOUND:${pattern.source}:${matches.join(',')}`,
      );
    }
    return `<link rel="preload" as="font" type="font/woff2" crossorigin href="/${matches[0]}" />`;
  });
}

/**
 * A tag de `preconnect` da API — vazia quando nao ha o que pre-conectar.
 *
 * `VITE_API_URL` relativa (`/api`, o caso do dev e do preview atras do mesmo
 * host) significa MESMA ORIGEM: a conexao ja existe, e um preconnect para si
 * mesmo so gastaria uma linha de HTML. Endereco absoluto vira ORIGEM — o
 * caminho some, porque preconnect e por origem e nao por recurso.
 *
 * `crossorigin` porque as chamadas da loja para a API sao requisicoes CORS: sem
 * o atributo, o navegador abriria uma conexao que a busca real nao reaproveita.
 */
export function preconnectTag(apiUrl) {
  if (typeof apiUrl !== 'string' || apiUrl.trim() === '') return '';
  let origin;
  try {
    origin = new URL(apiUrl).origin;
  } catch {
    // Relativa ou malformada: nao ha origem para pre-conectar.
    return '';
  }
  if (!origin || origin === 'null') return '';
  return `<link rel="preconnect" href="${origin}" crossorigin />`;
}

/**
 * Injeta as dicas logo DEPOIS do `</title>`, na ordem em que importam.
 *
 * Depois do title (e nao no topo do `<head>`) para o titulo continuar sendo a
 * primeira coisa que um robo de previa le, e porque e onde os outros plugins
 * deste repositorio ja injetam — um so ponto de costura no HTML.
 *
 * `preconnect` ANTES dos `preload`: abrir a conexao com a API e o item de maior
 * latencia e menor custo de banda; as fontes competem por banda com o bundle e
 * podem comecar um passo depois sem prejuizo.
 */
export function injectHeadHints(html, { bundleFileNames, apiUrl, families } = {}) {
  const tags = [preconnectTag(apiUrl), ...fontPreloadTags(bundleFileNames, families)]
    .filter((tag) => tag !== '')
    .map((tag) => `\n    ${tag}`)
    .join('');
  return html.replace('</title>', `</title>${tags}`);
}
