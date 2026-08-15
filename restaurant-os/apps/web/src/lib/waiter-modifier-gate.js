/**
 * Quando um produto com complementos PODE ser vendido, e quando a escolha ja
 * satisfaz o servidor.
 *
 * POR QUE ISTO EXISTE. A folha de complementos do garcom decidia sozinha, com
 * `chosen.length < g.minSelected`, e errava nos DOIS sentidos:
 *
 * 1. Grupo obrigatorio SEM opcao ativa (conta nova cadastrando o cardapio, ou
 *    todas as opcoes desativadas) abria a folha com zero botoes e o "Adicionar"
 *    desabilitado para sempre, sem uma palavra. O produto simplesmente nao
 *    podia ser vendido pelo app, e nada dizia por que.
 * 2. Grupo com `isRequired: true` e `minSelected: 0` deixava "Adicionar"
 *    HABILITADO com zero escolhas, porque o minimo cru e zero — e o servidor
 *    recusava com 400, ja que ele le `Math.max(1, minSelected)` quando o grupo
 *    e obrigatorio (mesma formula de modifier-selection.ts). Erro depois do
 *    toque, com o cliente na frente.
 *
 * A regra que governa este arquivo e a mesma de menu-product-state.js: so
 * bloqueia aqui o que o servidor bloqueia de verdade. A formula do minimo e
 * copia fiel da validacao canonica; grupo inativo nao entra em nada, porque o
 * servidor tambem o ignora.
 */

/**
 * Minimo de escolhas que o servidor vai exigir deste grupo.
 * Espelha `modifier-selection.ts`: obrigatorio implica pelo menos uma.
 */
export function requiredMinimumOf(group) {
  const declared = Number.isInteger(group?.minSelected) ? group.minSelected : 0;
  return group?.isRequired ? Math.max(1, declared) : Math.max(0, declared);
}

/** Opcoes que o garcom pode realmente tocar. */
export function activeOptionsOf(group) {
  return (group?.modifiers ?? []).filter((modifier) => modifier.isActive);
}

/** O grupo esta ativo e exige escolha? Grupo inativo nao valida nada. */
export function demandsChoice(group) {
  return Boolean(group?.isActive) && requiredMinimumOf(group) > 0;
}

/**
 * Nomes dos grupos que tornam o produto IMPOSSIVEL de lancar: exigem escolha e
 * nao tem nenhuma opcao ativa para escolher. Lista vazia significa que a folha
 * pode abrir.
 *
 * Recebe os vinculos `ProductModifierGroup` como o app ja os carrega no toque
 * (`/products/:id/modifier-groups` devolve `modifierGroup.modifiers`), entao a
 * decisao sai sem nenhuma requisicao nova.
 */
export function blockingModifierGroups(productGroups) {
  const blocked = [];
  for (const link of productGroups ?? []) {
    const group = link?.modifierGroup;
    if (!demandsChoice(group)) continue;
    if (activeOptionsOf(group).length === 0) {
      blocked.push(group.name ?? "");
    }
  }
  return blocked;
}

/**
 * A selecao atual satisfaz TODOS os grupos exigentes?
 *
 * `selectedByGroup` e o mapa `groupId -> modifierIds[]` que a folha mantem.
 */
export function selectionSatisfiesGroups(productGroups, selectedByGroup) {
  for (const link of productGroups ?? []) {
    const group = link?.modifierGroup;
    if (!group?.isActive) continue;
    const chosen = selectedByGroup?.[group.id] ?? [];
    if (chosen.length < requiredMinimumOf(group)) return false;
  }
  return true;
}
