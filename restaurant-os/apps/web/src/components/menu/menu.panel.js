/**
 * QUEM ABRIU O FORMULARIO DE PRODUTO — e o que o botao Salvar vai fazer.
 *
 * O painel do Cardapio tem tres aberturas (criar, editar, duplicar) e um unico
 * formulario. Enquanto a identidade do produto viajava DENTRO dos valores do
 * formulario, duplicar era um defeito garantido:
 *
 * - `duplicate()` montava um stub com `id: ""` para dizer "isto e novo";
 * - o render descartava o stub (`panel.product?.id ? ... : null`, e `""` e
 *   falsy), entao a copia prometida abria EM BRANCO;
 * - `saveProduct` decidia por truthiness do objeto — o stub e truthy — e
 *   chamava `PATCH /products/` com id vazio: 404 em toda tentativa, depois de o
 *   operador preencher o formulario inteiro.
 *
 * A separacao aqui e a correcao: `values` alimenta os campos, `productId` decide
 * entre criar e atualizar. Duplicar e exatamente "valores da origem + nenhuma
 * identidade", e isso deixa de ser expressavel por um id vazio.
 *
 * Modulo puro de proposito: a decisao criar/atualizar e a que custa 404 ou
 * sobrescrita do produto errado, e nao pode morar so dentro do JSX.
 */

/** Formulario em branco. */
export function newProductPanel() {
  return { mode: "product-form", values: null, productId: null };
}

/** Edicao: os valores E a identidade do mesmo produto. */
export function editProductPanel(product) {
  return { mode: "product-form", values: product, productId: product.id };
}

/**
 * Duplicacao: os valores da origem, SEM a identidade dela.
 *
 * `sku` cai fora porque e unico por filial — herdar o codigo da origem faria o
 * servidor recusar a copia por conflito, e o operador leria "ja existe" sem
 * nunca ter digitado nada.
 *
 * `copyName` chega pronto de quem tem o catalogo de traducao; este modulo nao
 * inventa texto de tela.
 */
export function duplicateProductPanel(product, copyName) {
  return {
    mode: "product-form",
    values: {
      ...product,
      ...(product.galleryImageUrls !== undefined
        ? { galleryImageUrls: [...product.galleryImageUrls] }
        : {}),
      name: copyName,
      sku: null,
    },
    productId: null,
  };
}

/**
 * O que Salvar faz. UNICA autoridade sobre criar vs atualizar.
 *
 * Le `productId` e nada mais: a presenca de valores no formulario nunca
 * significou "este produto ja existe".
 */
export function productSaveTarget(panel) {
  if (!panel || panel.mode !== "product-form" || !panel.productId) {
    return { action: "create" };
  }
  return { action: "update", productId: panel.productId };
}
