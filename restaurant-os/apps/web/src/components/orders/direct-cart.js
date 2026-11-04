/**
 * A SACOLA DA VENDA DIRETA (balcao e retirada), sem React.
 *
 * Por que ela virou modulo puro: assim que o item passou a carregar
 * complemento, "somar mais um" deixou de ser uma chave por produto. Dois
 * hamburgueres com pontos diferentes sao DUAS linhas com precos diferentes, e o
 * mesmo hamburguer escolhido duas vezes com as mesmas opcoes e UMA linha de
 * quantidade 2. Essa algebra decide dinheiro e nao pode morar dentro de JSX,
 * onde nenhum teste alcanca.
 *
 * O preco unitario daqui e ESTIMATIVA de tela. A autoridade continua sendo o
 * servidor (`resolveModifiers` le a linha do banco): se a opcao mudou de preco
 * entre o toque e o registro, quem vale e o total que o servidor devolve.
 */

import { stationBlocksSale } from "../../lib/product-station-sale.js";

/**
 * Assinatura de uma escolha. Ordena por id para que "bacon depois cheddar" e
 * "cheddar depois bacon" sejam a MESMA linha — senao a mesma escolha viraria
 * duas linhas so por causa da ordem dos toques.
 */
export function selectionSignature(productId, modifiers) {
  const parts = (modifiers ?? [])
    .filter((choice) => choice && choice.quantity > 0)
    .map((choice) => `${choice.modifierId}x${choice.quantity}`)
    .sort();
  return parts.length > 0 ? `${productId}::${parts.join("|")}` : productId;
}

/**
 * Soma um item a sacola.
 *
 * Devolve uma lista NOVA (nada de mutacao no estado do React) e mescla com a
 * linha de mesma assinatura quando ela existe.
 */
export function addCartLine(lines, entry) {
  const quantity = Math.max(1, Math.trunc(entry.quantity ?? 1));
  const modifiers = (entry.modifiers ?? []).filter(
    (choice) => choice && choice.quantity > 0,
  );
  const id = selectionSignature(entry.productId, modifiers);
  const existing = lines.find((line) => line.id === id);
  if (existing) {
    return lines.map((line) =>
      line.id === id ? { ...line, quantity: line.quantity + quantity } : line,
    );
  }
  return [
    ...lines,
    {
      id,
      productId: entry.productId,
      name: entry.name,
      unitPriceCents: entry.unitPriceCents,
      quantity,
      modifiers,
      /** Frase curta das escolhas ("Mal passado · 2x Bacon"), ja pronta. */
      modifierSummary: entry.modifierSummary ?? "",
    },
  ];
}

/** Passo de quantidade. Chegar a zero REMOVE a linha, sem deixar fantasma. */
export function changeCartQuantity(lines, lineId, delta) {
  return lines
    .map((line) =>
      line.id === lineId
        ? { ...line, quantity: line.quantity + delta }
        : line,
    )
    .filter((line) => line.quantity > 0);
}

export function removeCartLine(lines, lineId) {
  return lines.filter((line) => line.id !== lineId);
}

export function cartTotalCents(lines) {
  return lines.reduce(
    (total, line) => total + line.unitPriceCents * line.quantity,
    0,
  );
}

export function cartItemCount(lines) {
  return lines.reduce((total, line) => total + line.quantity, 0);
}

/** Quantas unidades deste produto ja estao na sacola, somando as variacoes. */
export function cartQuantityOfProduct(lines, productId) {
  return lines.reduce(
    (total, line) => (line.productId === productId ? total + line.quantity : total),
    0,
  );
}

/**
 * O corpo que `POST /orders/direct` espera.
 *
 * `modifiers` sai OMITIDO quando a linha nao tem escolha: lista vazia e
 * ausencia dizem a mesma coisa para o servidor, e omitir mantem o fingerprint
 * de idempotencia igual ao de antes desta tela existir.
 */
export function cartToDirectItems(lines) {
  return lines.map((line) =>
    line.modifiers.length > 0
      ? {
          productId: line.productId,
          quantity: line.quantity,
          modifiers: line.modifiers.map((choice) => ({
            modifierId: choice.modifierId,
            quantity: choice.quantity,
          })),
        }
      : { productId: line.productId, quantity: line.quantity },
  );
}

/**
 * O produto PRECISA de uma escolha antes de entrar na sacola?
 *
 * Le a lista de grupos que o endpoint de produtos devolve — id, nome, min/max e
 * obrigatoriedade. Espelha `resolveModifiers`: `isRequired` e `minSelected > 0`
 * dizem a mesma coisa por caminhos diferentes do cadastro, e tratar so um
 * deixava passar exatamente o produto que o servidor recusa.
 *
 * O grupo INATIVO nao aparece nesta lista resumida (o endpoint de detalhe e que
 * traz `isActive`), entao esta funcao responde "talvez precise": quem abre o
 * seletor confere no detalhe e adiciona direto se nao sobrou grupo ativo.
 */
export function productNeedsChoice(product) {
  return (product?.modifierGroups ?? []).length > 0;
}

/**
 * Mesma disponibilidade autoritativa para as duas entradas de venda direta.
 * `streetSale`: a visao Rua nao passa pela cozinha, entao nao precisa de praca.
 */
export function productIsSellable(product, options) {
  return Boolean(
    product?.isActive &&
      product.isAvailable &&
      !stationBlocksSale(product, options),
  );
}

/**
 * Grupos que EXIGEM escolha e nao tem nenhuma opcao ativa.
 *
 * O servidor recusa esse produto sempre ("Ponto da carne: escolha 1 opcao."
 * sem que exista opcao para escolher), e o Cardapio ja marca o produto como
 * BLOQUEADO pela mesma regra. Sem esta leitura, o seletor abriria um grupo
 * obrigatorio VAZIO: o operador leria "escolha 1" sem ter o que tocar, e o
 * beco sem saida so mudaria de lugar.
 */
export function groupsWithoutOption(groups) {
  return (groups ?? []).filter(
    (group) =>
      (group.isRequired || group.minSelected > 0) &&
      (group.modifiers ?? []).filter((option) => option.isActive).length === 0,
  );
}

/**
 * A frase da linha: "Mal passado · 2x Bacon".
 *
 * Sem ela, duas linhas do mesmo hamburguer ficam identicas na sacola e o
 * operador nao tem como saber qual e qual antes de registrar a venda. Opcao que
 * nao pertence aos grupos do produto e ignorada de proposito: o que a tela
 * mostra tem que ser o que o servidor vai cobrar.
 */
export function describeSelections(groups, selections) {
  const names = new Map();
  for (const group of groups ?? []) {
    for (const option of group?.modifiers ?? []) {
      names.set(option.id, option.name);
    }
  }
  return (selections ?? [])
    .filter((choice) => choice.quantity > 0 && names.has(choice.modifierId))
    .map((choice) => {
      const name = names.get(choice.modifierId);
      return choice.quantity > 1 ? `${choice.quantity}x ${name}` : name;
    })
    .join(" · ");
}

/**
 * Grupos ativos com opcao, na ordem em que a tela deve pedir: obrigatorio
 * primeiro. Quem esta com o cliente na frente responde de cima para baixo.
 */
export function choosableGroups(product) {
  return (product?.modifierGroups ?? [])
    .map((link) => link.modifierGroup)
    .filter((group) => group && group.isActive)
    .sort(
      (left, right) =>
        Number(right.isRequired || right.minSelected > 0) -
        Number(left.isRequired || left.minSelected > 0),
    );
}
