import type { ComponentProps } from "react";
import { retryableLazyComponent } from "../../lib/retryable-lazy";
import type * as TudoScreenModule from "./TudoScreen";

/*
 * A SECAO "tudo" E UMA CASCA (07/11/2026), no molde de Configuracoes (que abre
 * a aba Geral por `import()` sem clique).
 *
 * O carregador da secao (`section-loaders.js`) viaja em TODA rota do painel, e
 * cada pedaco que a secao importa de saida vira um item a mais na lista de
 * pre-carga dele. Com a tela inteira aqui, a lista crescia ~75 itens e a rota
 * de Entregas (a 0,2 KiB do teto) estourava. A casca importa so a si mesma; a
 * tela chega logo em seguida, sem clique, e por isso o gate de bytes a cobra
 * na rota da Tela de Tudo (`AUTOMATIC_SECTION_MODULES` em
 * `scripts/check-web-bundle-budget.mjs`): a medida nao fica menor do que o que
 * o navegador baixa. Enquanto a tela chega, vale o carregamento do painel (o
 * `Suspense` da secao).
 */
const TudoScreen = retryableLazyComponent(() =>
  import("./TudoScreen").then((module) => ({ default: module.TudoScreen })),
);

export default function TudoSection(
  props: ComponentProps<typeof TudoScreenModule.TudoScreen>,
) {
  return <TudoScreen {...props} />;
}
