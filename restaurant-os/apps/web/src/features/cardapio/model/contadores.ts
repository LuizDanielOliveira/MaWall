import type { CasaAreaId } from "../casa/casa-contexto";
import type { Pendencia, Prontidao } from "./completude";

/*
 * OS CONTADORES DO TRILHO (conceito 3.2, coluna "A direita do rotulo"), tirados
 * da prontidao e de nada mais:
 *   - Inicio: a fracao "58/61" (vende + foto + descricao); com tudo pronto o
 *     trilho troca a fracao pelo visto. Cardapio vazio nao tem contador.
 *   - Produtos: os produtos que nao vendem.
 *   - Sabores: os sabores sem preco numa lista em que estao (uma celula da
 *     grade por pendencia).
 *   - Complementos: os grupos obrigatorios sem opcao a venda e os grupos que
 *     pedem mais do que tem.
 *   - Categorias: os produtos sem categoria dentro de uma marca.
 *   - Producao: as pracas desligadas com produto, mais 1 quando nenhuma praca
 *     esta ligada para quem depende da padrao.
 *   - Canais: o que depende do iFood (bloqueios de publicacao, conexao com
 *     erro, alteracao sem confirmacao) chega pelo P7; ate la, vazio.
 * Contador so de problema: o normal nao tem numero, e nunca existe contador
 * de "mudancas a publicar".
 * Comentario sem acento (catraca de i18n).
 */

export type ContadorDoDestino = Prontidao["contadores"][CasaAreaId];

function aviso(n: number): ContadorDoDestino {
  return n > 0 ? { n, tom: "warn" } : null;
}

export function contadoresDe(
  base: { pronto: number; total: number; pendencias: readonly Pendencia[] },
  extra: { canais?: number | null } = {},
): Prontidao["contadores"] {
  const naoVendem = new Set<string>();
  const gruposComProblema = new Set<string>();
  const semCategoriaNaMarca = new Set<string>();
  let saboresSemPreco = 0;
  let pracasDesligadas = 0;
  let nenhumaPraca = false;

  for (const pendencia of base.pendencias) {
    if (pendencia.nivel === "naoVende") for (const id of pendencia.produtos) naoVendem.add(id);
    if (pendencia.regra === "flavor-no-price") saboresSemPreco += 1;
    if (pendencia.regra === "group-empty" || pendencia.regra === "group-short") gruposComProblema.add(pendencia.alvo.id);
    if (pendencia.regra === "no-category" && pendencia.nivel === "naoVende") {
      for (const id of pendencia.produtos) semCategoriaNaMarca.add(id);
    }
    if (pendencia.regra === "station-inactive") pracasDesligadas += 1;
    if (pendencia.regra === "no-station") nenhumaPraca = true;
  }

  return {
    inicio: base.total > 0 ? { fracao: [base.pronto, base.total] } : null,
    produtos: aviso(naoVendem.size),
    sabores: aviso(saboresSemPreco),
    complementos: aviso(gruposComProblema.size),
    categorias: aviso(semCategoriaNaMarca.size),
    producao: aviso(pracasDesligadas + (nenhumaPraca ? 1 : 0)),
    canais: aviso(Math.max(0, Math.trunc(extra.canais ?? 0))),
  };
}

/** O trilho mostra o visto no Inicio: tudo o que esta no cardapio pode ser vendido e tem foto e descricao. */
export function inicioCompleto(contadores: Prontidao["contadores"]): boolean {
  const inicio = contadores.inicio;
  return Boolean(inicio && "fracao" in inicio && inicio.fracao[0] === inicio.fracao[1]);
}
