import type { KitchenStation, ModifierGroup, Product } from "../../../../lib/api";
import type { CasaBlocoId, CasaLargura, CasaLugar, CasaMarcaNoCelular, CasaObjeto, CasaTexto } from "../casa-contexto";
import type { ConexaoDaCasa } from "../casa-dados";
import type { EspelhoAlvo, JeitoDoProduto } from "../espelho/EspelhoLoja";
import { ehNenhuma, nomeDoGrupo } from "../espelho/espelho-etapas";
import { gruposNaLoja, type Vitrine } from "../espelho/espelho-vitrine";

/*
 * O OBJETO DA COLUNA, EM CONTA PURA (conceito 3.4 e 4.9; plano 2.5). Quem
 * decide QUAL objeto a coluna mostra e a casa (`useColunaDaCasa`, P0: a
 * escolha na faixa vence ate o lugar mudar; senao o bloco a vista; senao o
 * destino). Aqui mora o resto, sem React e sem tela, para o teste prender:
 *   - as marcas da faixa "Quem recebe" (Loja, Balcao e Cozinha sempre; iFood
 *     e 99Food so com conexao daquele canal) e qual delas esta apertada;
 *   - o canal que a ficha mostra primeiro (o da faixa, o da conexao aberta,
 *     ou o iFood);
 *   - o titulo e a dica de cada objeto (chaves escritas por extenso);
 *   - a medida do celular: inteiro (o PhoneFrame, escala pela altura) ou o
 *     recorte com a silhueta (a faixa da folha da loja, x 16 a 374, escalada
 *     pela largura), com as contas da conceito 4.9;
 *   - o produto que o balcao, a comanda e a ficha mostram;
 *   - onde os colchetes desenham (o seletor do alvo dentro do celular).
 * Comentario sem acento (catraca de i18n).
 */

export type MarcaDaFaixa = "loja" | "balcao" | "cozinha" | "ifood" | "99food";
export type ProvedorDoCanal = "ifood" | "99food";
export type FormaDoPonto = "cheio" | "vazado" | "tracejado" | "apagado";

/** A ordem da faixa: os tres de sempre e os canais conectados. */
export const MARCAS_DE_SEMPRE: readonly MarcaDaFaixa[] = ["loja", "balcao", "cozinha"];

/**
 * As marcas cujo ponto acende depois de uma gravacao (cena 4 da conceito 11):
 * todas as de quem ja recebeu (ponto cheio), na ordem da faixa. O vazado (vai
 * ao publicar, ou foi enviado sem confirmacao) e o tracejado (nao leva) nao
 * acendem: ficam como estao (conceito 2.1). Os pontos acendem em fila de 36
 * ms, e a fila conta como UMA animacao de grupo no teto de 3 da casa (a
 * conceito 11, cena 4); a frase que entra 4 px de baixo e a outra.
 */
export function marcasQueAcendem(marcas: readonly MarcaDaFaixa[], pontos: Readonly<Record<MarcaDaFaixa, FormaDoPonto>>): MarcaDaFaixa[] {
  return marcas.filter((marca) => pontos[marca] === "cheio");
}

type ConexaoDaFaixa = Pick<ConexaoDaCasa, "provedor" | "publicId">;

/** As marcas da faixa: de 3 a 5, sempre na mesma ordem. */
export function marcasDaFaixa(conexoes: readonly ConexaoDaFaixa[]): MarcaDaFaixa[] {
  const marcas = [...MARCAS_DE_SEMPRE];
  if (conexoes.some((conexao) => conexao.provedor === "ifood")) marcas.push("ifood");
  if (conexoes.some((conexao) => conexao.provedor === "99food")) marcas.push("99food");
  return marcas;
}

export function objetoDaMarca(marca: MarcaDaFaixa): CasaObjeto {
  if (marca === "ifood" || marca === "99food") return "canal";
  return marca;
}

export function provedorDaMarca(marca: MarcaDaFaixa): ProvedorDoCanal | null {
  return marca === "ifood" || marca === "99food" ? marca : null;
}

/**
 * O canal da ficha: o que a pessoa apertou na faixa; senao o da conexao
 * aberta em Canais; senao o iFood, ou a 99Food quando so ela esta conectada.
 */
export function canalDaFicha(entrada: {
  escolhido: ProvedorDoCanal | null;
  conexaoDaFicha: string | null;
  conexoes: readonly ConexaoDaFaixa[];
}): ProvedorDoCanal {
  if (entrada.escolhido) return entrada.escolhido;
  const aberta = entrada.conexaoDaFicha ? entrada.conexoes.find((conexao) => conexao.publicId === entrada.conexaoDaFicha) : undefined;
  if (aberta && (aberta.provedor === "ifood" || aberta.provedor === "99food")) return aberta.provedor;
  const temIfood = entrada.conexoes.some((conexao) => conexao.provedor === "ifood");
  const temNoventa = entrada.conexoes.some((conexao) => conexao.provedor === "99food");
  return !temIfood && temNoventa ? "99food" : "ifood";
}

/** A marca apertada na faixa: a do objeto a vista (no canal, a do canal da ficha). */
export function marcaApertada(objeto: CasaObjeto, canal: ProvedorDoCanal): MarcaDaFaixa {
  return objeto === "canal" ? canal : objeto;
}

/* ---------- textos (chaves por extenso: o contrato confere cada literal) ---------- */

/** O titulo da coluna por objeto; o canal tem um por provedor. */
export const TITULO_DO_OBJETO: Readonly<Record<MarcaDaFaixa, string>> = {
  loja: "cardapio.casa.coluna.titulo.loja",
  balcao: "cardapio.casa.coluna.titulo.balcao",
  cozinha: "cardapio.casa.coluna.titulo.cozinha",
  ifood: "cardapio.casa.coluna.titulo.ifood",
  "99food": "cardapio.casa.coluna.titulo.noventaENove",
};

export const DICA_DO_OBJETO: Readonly<Record<CasaObjeto, string>> = {
  loja: "cardapio.casa.coluna.dica.loja",
  balcao: "cardapio.casa.coluna.dica.balcao",
  cozinha: "cardapio.casa.coluna.dica.cozinha",
  canal: "cardapio.casa.coluna.dica.canal",
};

export const NOME_DA_MARCA: Readonly<Record<MarcaDaFaixa, string>> = {
  loja: "cardapio.casa.coluna.faixa.marca.loja",
  balcao: "cardapio.casa.coluna.faixa.marca.balcao",
  cozinha: "cardapio.casa.coluna.faixa.marca.cozinha",
  ifood: "cardapio.casa.coluna.faixa.marca.ifood",
  "99food": "cardapio.casa.coluna.faixa.marca.noventaENove",
};

/** O que a forma do ponto quer dizer, para o leitor de tela. */
export const SENTIDO_DA_FORMA: Readonly<Record<FormaDoPonto, string>> = {
  cheio: "cardapio.casa.coluna.faixa.forma.cheio",
  vazado: "cardapio.casa.coluna.faixa.forma.vazado",
  tracejado: "cardapio.casa.coluna.faixa.forma.tracejado",
  apagado: "cardapio.casa.coluna.faixa.forma.apagado",
};

/* ---------- a medida do celular ---------- */

/** A tela do celular de referencia (a da loja) e a moldura do PhoneFrame. */
export const TELA = { largura: 390, altura: 844 } as const;
export const MOLDURA = { largura: 410, altura: 864 } as const;
/** As margens laterais da folha da loja, sem texto: o recorte as deixa de fora. */
export const CORTE_LATERAL = 16;
/** A faixa da tela que o recorte mostra (x 16 a 374). */
export const LARGURA_DO_RECORTE = TELA.largura - 2 * CORTE_LATERAL;
/**
 * Abaixo disto o celular inteiro fica pequeno demais para editar (o nome do
 * produto cai de 13,6 px): a coluna mostra o recorte. A 1920 x 1000 a conta
 * da 0,828 (inteiro); a 1366 x 768, 0,559 (recorte a 0,871).
 */
export const ESCALA_MINIMA_DO_INTEIRO = 0.8;
/**
 * O PhoneFrame tira 4 da largura e 6 da altura antes de escalar. A coluna lhe
 * da um palco 6 px mais alto que a caixa (3 acima e 3 abaixo, que caem nos
 * vaos): a moldura escalada ocupa a caixa inteira, como a conceito conta
 * (715 de 715 a 1920 x 1000, escala 0,828).
 */
export const FOLGA_DO_PHONEFRAME = { largura: 4, altura: 6 } as const;

export type CaixaDoCelular = { largura: number; altura: number };

export type MedidaDoCelular =
  | { forma: "inteiro"; escala: number }
  | {
      forma: "recorte";
      escala: number;
      /** Quantos pixels de tela ficam de fora de cada lado (16, ou 0 na folha do celular). */
      corte: number;
      /** A caixa do recorte, em pixels do painel. */
      largura: number;
      altura: number;
    };

/** A escala do celular inteiro na caixa (a mesma conta do PhoneFrame, com a altura que a coluna lhe da). */
export function escalaDoInteiro(caixa: CaixaDoCelular): number {
  const pelaLargura = (caixa.largura - FOLGA_DO_PHONEFRAME.largura) / MOLDURA.largura;
  /* O palco tem a caixa mais a folga: a folga que o PhoneFrame tira volta. */
  const pelaAltura = caixa.altura / MOLDURA.altura;
  return Math.max(0, Math.min(pelaLargura, pelaAltura, 1));
}

/**
 * Como o celular cabe na caixa:
 *   - janela de celular: a folha mostra a tela na largura cheia, sem corte,
 *     com escala (largura util) / 390, no maximo 1;
 *   - inteiro quando a escala do PhoneFrame chega a 0,8;
 *   - senao o recorte: a faixa da folha da loja (358 de largura) escalada
 *     pela largura da caixa, no maximo 1, cortada so embaixo.
 * Sem caixa medida ainda, inteiro (o PhoneFrame se mede sozinho).
 * `emprestado` e a altura que a linha de alcance tomou da caixa alem das
 * duas linhas guardadas (a frase longa de uma gravacao): a forma se decide
 * como se ela nao tivesse crescido, para o celular nao trocar de inteiro
 * para recorte na hora em que a frase aparece (nada pula).
 */
export function medidaDoCelular(caixa: CaixaDoCelular | null, faixa: CasaLargura, emprestado = 0): MedidaDoCelular {
  if (!caixa || caixa.largura <= 0 || caixa.altura <= 0) return { forma: "inteiro", escala: 1 };
  if (faixa === "celular") {
    const escala = Math.min(1, caixa.largura / TELA.largura);
    return { forma: "recorte", escala, corte: 0, largura: Math.round(TELA.largura * escala), altura: caixa.altura };
  }
  const inteira = escalaDoInteiro({ largura: caixa.largura, altura: caixa.altura + Math.max(0, emprestado) });
  if (inteira >= ESCALA_MINIMA_DO_INTEIRO) return { forma: "inteiro", escala: inteira };
  const escala = Math.min(1, caixa.largura / LARGURA_DO_RECORTE);
  return {
    forma: "recorte",
    escala,
    corte: CORTE_LATERAL,
    largura: Math.round(LARGURA_DO_RECORTE * escala),
    altura: caixa.altura,
  };
}

/* ---------- o celular (o pedaco sob demanda ObjetoLoja) ---------- */

/**
 * O que a coluna entrega ao celular. O tipo mora aqui, e nao no pedaco, para
 * a coluna nao importar nada dele de forma estatica.
 */
export type PropsDoObjetoLoja = {
  medida: MedidaDoCelular;
  /** A loja que o celular mostra (`MAIN_STORE_ID` e a principal). */
  loja: string;
  nomeDaLoja: string;
  cor: { cor: string; tinta: string } | null;
  logo: string | null;
  capa: string | null;
  slogan: string | null;
  escuro: boolean;
  jeito: JeitoDoProduto;
  /** A janela do selo "Novo" da loja (`newBadgeDays`). */
  diasDeNovo: number;
  /** A promessa de preparo da loja ("40-60 min"), quando a configuracao chega. */
  tempo: { de: number; ate: number } | null;
  /** A camada "Ver maior" aberta, com o titulo e a dica da coluna. */
  verMaior: boolean;
  aoFecharMaior: () => void;
  titulo: string;
  dica: string;
  aoTocar: (alvo: EspelhoAlvo) => void;
};

/* ---------- o produto do balcao, da comanda e da ficha ---------- */

/**
 * O produto que os objetos de produto mostram: o aberto no palco; senao o que
 * a area marcou no celular; senao o primeiro da categoria marcada; senao o
 * primeiro que o cliente ve na loja. Nulo so com o cardapio vazio.
 */
export function produtoDaColuna(
  lugar: Pick<CasaLugar, "pagina" | "produto">,
  marca: CasaMarcaNoCelular | null,
  vitrine: Pick<Vitrine, "produtos">,
): string | null {
  if (lugar.pagina === "produto" && lugar.produto) return lugar.produto;
  if (marca && marca.tipo !== "categoria") return marca.produto;
  if (marca && marca.tipo === "categoria") {
    const daCategoria = vitrine.produtos.find((produto) => produto.categoriaId === marca.categoria);
    if (daCategoria) return daCategoria.id;
  }
  return vitrine.produtos[0]?.id ?? null;
}

/* ---------- a comanda ---------- */

const TEXTO_DA_COMANDA = {
  metades: "cardapio.casa.coluna.comanda.metades",
  escolha: "cardapio.casa.coluna.comanda.escolha",
  tempo: "cardapio.casa.coluna.comanda.tempo",
} as const;

/**
 * As primeiras escolhas obrigatorias do pedido, como a comanda imprime: as
 * duas metades da pizza e, de cada outro grupo obrigatorio, a primeira opcao
 * a venda que nao e "sem" (o "sem" a loja ja escolhe sozinha); depois o
 * tempo de preparo, quando o produto tem.
 */
export function linhasDaComanda(
  produto: Pick<Product, "modifierGroups" | "preparationTimeMinutes">,
  gruposPorId: ReadonlyMap<string, ModifierGroup>,
): CasaTexto[] {
  const linhas: CasaTexto[] = [];
  for (const grupo of gruposNaLoja(produto, gruposPorId)) {
    if (!grupo.obrigatorio) continue;
    const aVenda = grupo.opcoes.filter((opcao) => opcao.ativa && !ehNenhuma(opcao));
    if (!aVenda.length) continue;
    if (grupo.papel === "HALVES" && grupo.max >= 2 && aVenda.length >= 2) {
      linhas.push({ key: TEXTO_DA_COMANDA.metades, params: { a: aVenda[0].nome, b: aVenda[1].nome } });
    } else {
      linhas.push({ key: TEXTO_DA_COMANDA.escolha, params: { grupo: nomeDoGrupo(grupo.nome), opcao: aVenda[0].nome } });
    }
  }
  if (typeof produto.preparationTimeMinutes === "number" && produto.preparationTimeMinutes > 0) {
    linhas.push({ key: TEXTO_DA_COMANDA.tempo, params: { min: produto.preparationTimeMinutes } });
  }
  return linhas;
}

/** A praca que imprime: a do produto; senao a padrao da filial (ou a primeira ligada). */
export function pracaDaComanda(produto: Pick<Product, "kitchenStationId">, pracas: readonly KitchenStation[]): KitchenStation | null {
  const propria = produto.kitchenStationId ? pracas.find((praca) => praca.id === produto.kitchenStationId) : undefined;
  if (propria) return propria;
  const ligadas = pracas.filter((praca) => praca.isActive);
  return ligadas.find((praca) => praca.isDefault) ?? ligadas[0] ?? null;
}

/* ---------- a tela do celular ---------- */

export type TelaDoCelular = { produto: string | null; grupoAtivo: string | null };

/**
 * O que o celular abre: o produto aberto no palco (na etapa do grupo aberto no
 * bloco Complementos), ou o produto que a area marcou com um grupo ou uma
 * opcao (Complementos sem produto aberto: "o celular abre o produto que usa o
 * grupo, na etapa dele"). O "voltar" do celular volta so o celular: o produto
 * em `voltou` fica no cardapio ate o lugar mudar. Produto fora da loja
 * mostrada fica no cardapio.
 */
export function telaDoCelular(entrada: {
  lugar: Pick<CasaLugar, "pagina" | "produto" | "bloco" | "grupo">;
  marca: CasaMarcaNoCelular | null;
  voltou: string | null;
  naLoja: (produto: string) => boolean;
}): TelaDoCelular {
  const { lugar, marca, voltou } = entrada;
  const aberto = lugar.pagina === "produto" ? lugar.produto : null;
  const comGrupo = marca && (marca.tipo === "grupo" || marca.tipo === "opcao") ? marca : null;
  const alvo = aberto ?? comGrupo?.produto ?? null;
  if (!alvo || alvo === voltou || !entrada.naLoja(alvo)) return { produto: null, grupoAtivo: null };
  const doLugar = aberto === alvo && lugar.bloco === "complementos" ? lugar.grupo : null;
  const daMarca = comGrupo && comGrupo.produto === alvo ? comGrupo.grupo : null;
  return { produto: alvo, grupoAtivo: doLugar ?? daMarca };
}

/* ---------- os colchetes ---------- */

/** O valor de atributo dentro de aspas, sem quebrar o seletor. */
function aspas(valor: string): string {
  return `"${valor.replace(/["\\]/g, "\\$&")}"`;
}

/**
 * Onde os colchetes desenham, como seletor dentro da tela do celular (os
 * atributos `data-cdm-*` que o espelho escreve). Um conjunto por vez:
 *   - no produto aberto: a opcao marcada; senao o grupo da etapa; senao o
 *     nome e o preco quando a parte a vista e "Nome e preco";
 *   - no cardapio: a pizza meio a meio pelo trilho de sabores (e o "Monte sua
 *     pizza" dela); o produto pelo cartao; a categoria pelo titulo da secao.
 * Nulo quando nada esta aberto.
 */
export function seletorDosColchetes(entrada: {
  tela: TelaDoCelular;
  marca: CasaMarcaNoCelular | null;
  bloco: CasaBlocoId | null;
  /** O produto que o palco tem aberto, quando o celular voltou ao cardapio. */
  selecionado: string | null;
  /** O produto vira trilho de sabores na loja (pizza meio a meio). */
  ehTrilho: (produto: string) => boolean;
}): string | null {
  const { tela, marca } = entrada;
  if (tela.produto) {
    if (marca && marca.tipo === "opcao" && marca.produto === tela.produto) return `[data-cdm-opcao=${aspas(marca.opcao)}]`;
    if (tela.grupoAtivo) return `[data-cdm-grupo=${aspas(tela.grupoAtivo)}]`;
    if (entrada.bloco === "nome") return `[data-cdm-topo=${aspas(tela.produto)}]`;
    return null;
  }
  if (marca && marca.tipo === "trilho") return `[data-cdm-trilho~=${aspas(marca.produto)}]`;
  if (marca && marca.tipo === "categoria") return `[data-cdm-categoria=${aspas(marca.categoria)}]`;
  const produto = marca && marca.tipo === "produto" ? marca.produto : entrada.selecionado;
  if (!produto) return null;
  return entrada.ehTrilho(produto) ? `[data-cdm-trilho~=${aspas(produto)}]` : `[data-cdm-produto=${aspas(produto)}]`;
}
