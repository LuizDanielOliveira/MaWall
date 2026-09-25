/**
 * Regras puras da tela "Preparar os pedidos reais" (piloto de pedidos do
 * iFood, 25/09/2026). Ficam fora do componente para os testes as chamarem
 * direto e para o arquivo do componente so exportar componente.
 */

/**
 * A mesma normalizacao de `productNameKey` no servidor
 * (`channel-order-materializer.ts`), sem o prefixo "nome:". Serve SO para a
 * tela nao propor um lote que o servidor recusaria (nome repetido); quem
 * decide continua sendo ele.
 */
export function partnerNameKey(name) {
  return String(name ?? "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

/**
 * Candidatos do "vincular pelo mesmo nome": produtos ATIVOS sem vinculo cujo
 * nome nao se repete entre eles e nao e o nome de um vinculo que ja existe.
 * Os que ficam de fora contam em `skipped`, para a tela dizer quantos.
 */
export function sameNameCandidates(data) {
  const taken = new Set(
    [...data.products.map((product) => product.link), ...data.otherLinks]
      .filter(Boolean)
      .map((link) => partnerNameKey(link.partnerName ?? ""))
      .filter(Boolean),
  );
  const open = data.products.filter(
    (product) => product.isActive && !product.link,
  );
  const count = new Map();
  for (const product of open) {
    const key = partnerNameKey(product.name);
    count.set(key, (count.get(key) ?? 0) + 1);
  }
  const ready = [];
  let skipped = 0;
  for (const product of open) {
    const key = partnerNameKey(product.name);
    if (!key || taken.has(key) || (count.get(key) ?? 0) > 1) skipped += 1;
    else ready.push(product);
  }
  return { ready, skipped };
}
