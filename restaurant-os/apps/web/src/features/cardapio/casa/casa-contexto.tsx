import { createContext, useContext, type ReactNode } from "react";
import type { BulkActions } from "../hooks/use-bulk-actions";
import type { CardapioActions } from "../hooks/use-cardapio-actions";
import type { CardapioData } from "../hooks/use-cardapio-data";
import type { CatalogActions } from "../hooks/use-catalog-actions";
import type { ResultadoDeDesfazerVarios } from "../hooks/use-history";
import type { Prontidao } from "../model/completude";
import type { HistoryEntry } from "../model/historico";
import type { PaginaActions } from "../pagina/use-pagina-actions";
import type { ConexaoDaCasa } from "./casa-dados";
import type { EspelhoAlvo } from "./espelho/EspelhoLoja";
import type { Vitrine } from "./espelho/espelho-vitrine";

/*
 * O CONTRATO DA CASA DO CARDAPIO "PRATO" (plano de construcao, secoes 2.2 e
 * 2.3). Tudo o que uma area, uma pagina, um bloco do produto, o trilho e a
 * coluna precisam chega por aqui: dado, acoes, lugar, permissoes, prontidao,
 * coluna, gravacao e rascunhos. Nenhuma area importa outra area (so pelo
 * `publico.ts` declarado dela). Os tipos sao os do plano; o que foi somado
 * esta marcado.
 * Comentario sem acento (catraca de i18n).
 */

export type CasaAreaId = "inicio" | "produtos" | "sabores" | "complementos" | "categorias" | "producao" | "canais";
export type CasaPaginaId = "produto" | "ordem" | "conexao" | "trazer";
export type CasaBlocoId = "nome" | "complementos" | "preparo" | "canais" | "custo";
export type CasaObjeto = "loja" | "balcao" | "cozinha" | "canal";
export type CasaFiltro = "pausados" | "falta" | "fora" | "nome-longo" | "sem-ficha" | "sem-custo";
export type CasaOrdem = "loja" | "falta" | "nome" | "maior-preco" | "menor-preco" | "maior-margem" | "menor-margem" | "novos";
/** Faixa da tela: conteiner acima de 1239, de 1120 a 1239, abaixo de 1120 com janela de computador, janela de celular. */
export type CasaLargura = "larga" | "media" | "tablet" | "celular";

/** Uma frase pronta para `t(key, params)` (somado: o plano escreve o tipo por extenso). */
export type CasaTexto = { key: string; params?: Record<string, string | number> };

/** O que vai para o endereco (recarregar e "voltar" levam ao mesmo ponto). */
export type CasaLugar = {
  /** Padrao "produtos" (decisao do dono: abrir em Produtos). */
  area: CasaAreaId;
  /** Pagina longa que cobre o palco. */
  pagina: CasaPaginaId | null;
  /** `?produto=ID` (pagina "produto"). */
  produto: string | null;
  /** `?bloco=nome|complementos|preparo|canais|custo` (so com produto). */
  bloco: CasaBlocoId | null;
  agrupar: "praca" | null;
  filtro: CasaFiltro | null;
  /** Padrao "loja". */
  ordem: CasaOrdem;
  /** Id do grupo de sabores (Sabores ou Complementos). */
  lista: string | null;
  /** Grupo aberto em Complementos (ou no bloco Complementos do produto). */
  grupo: string | null;
  /** Linha aberta em Categorias, ou a categoria da pagina "ordem". */
  categoria: string | null;
  /** `publicId` da conexao (pagina "conexao"). */
  conexao: string | null;
};

/**
 * O que vive so na sessao (nao vai para o endereco) e vale so na visita em
 * que foi pedida (`useLugarEChegadaDaCasa`, casa-rota.ts): o voltar e o
 * avancar do navegador nunca a revivem, e trocar de loja na lente a esvazia
 * (fica so `veioDe` e a serie).
 */
export type CasaChegada = {
  /** O destino de onde a pagina abriu: rotulo do "voltar". */
  veioDe: CasaAreaId | null;
  /** `data-campo` que recebe o foco ao chegar. */
  foco: string | null;
  /** A serie do "Proximo (4 de 12)". */
  serie: { ids: readonly string[]; tipo: "categoria" | "filtro" | "busca"; nome?: string } | null;
  /** De onde a foto voa ao abrir o produto. */
  miniatura: HTMLElement | null;
  /** O veredito da linha ao voltar ("Mudou preco e descricao", com o Desfazer). */
  realcar: { produto: string; entradas: readonly number[] } | null;
  /**
   * Somado (P3, 30/11): o termo que a pessoa buscava de onde veio. O "Pausar
   * tudo com calabresa" de Produtos leva "calabresa" ao "O que acabou?" do
   * Inicio, que abre com a busca preenchida.
   */
  termo: string | null;
  /**
   * Somado (P5, 30/11): o produto de onde a pessoa veio. O "Mudar a regra em
   * Complementos" do bloco do produto leva o id, e o detalhe do grupo mostra
   * "Voltar a {produto}".
   */
  doProduto: string | null;
};

/**
 * Quem segura a troca de marca antes da guarda da casa (somado, P4 30/11):
 * abre a propria pergunta e devolve true, guardando `seguir` (a troca pela
 * guarda da casa) para quando a pessoa decidir; false deixa a casa decidir.
 */
export type CasaSegurarTroca = (seguir: () => void) => boolean;

export type CasaPode = {
  /** product.view (prop canView). */
  ver: boolean;
  /** product.manage (prop canManage). */
  editar: boolean;
  /** inventory.view (prop canViewInventory). */
  verEstoque: boolean;
  /** inventory.manage (prop canManageInventory). */
  editarEstoque: boolean;
  /** branch.manage (prop canManageBrands). */
  marcas: boolean;
  /** settings.view (permissao da conta). */
  verConfig: boolean;
  /** settings.manage (permissao da conta). */
  editarConfig: boolean;
  /** menu.manage (permissao da conta). */
  canais: boolean;
};

export type CasaMarcaNoCelular =
  | { tipo: "produto"; produto: string }
  | { tipo: "grupo"; produto: string; grupo: string }
  | { tipo: "opcao"; produto: string; grupo: string; opcao: string }
  /** Pizza meio a meio: o trilho de sabores e o "Monte sua pizza". */
  | { tipo: "trilho"; produto: string; grupo: string; opcao?: string }
  | { tipo: "categoria"; categoria: string };

export type CasaPreviaDePreco =
  /** productId para centavos. */
  | { origem: "lote"; precos: ReadonlyMap<string, number> }
  /** modifierId para centavos. */
  | { origem: "reajuste"; opcoes: ReadonlyMap<string, number> }
  /**
   * Somado (revisao D, 30/11): o rascunho da pagina Ordem (conceito 4.6, "o
   * celular acompanha cada troca"). `ids` e a secao inteira na ordem do
   * rascunho, inativos inclusive; `categoria` null e a secao "Sem categoria".
   */
  | { origem: "ordem"; categoria: string | null; ids: readonly string[] }
  | null;

/** A loja que a lente do painel mostra (o nome e a cor do resumo e do celular). */
export type CasaLojaDaLente = { id: string | null; nome: string; todas: boolean; cor: { cor: string; tinta: string } | null };

export type CasaAlturaBaixa = { ate959: boolean; ate860: boolean; ate799: boolean };

export type CasaEstadoDaGravacao = "ok" | "busy" | "warn" | "bad" | "muted";

export type CasaOpcoesDeIr = {
  modo?: "push" | "replace";
  chegada?: Partial<CasaChegada>;
  /**
   * Somado (etapa D, 30/11): quem ja perguntou no proprio lugar ("Descartar"
   * da pagina Ordem) ou passou por `gravacao.andar` diz; a guarda da casa nao
   * pergunta de novo pelo rascunho que vai sair.
   */
  jaPerguntou?: boolean;
};

/**
 * O lote da casa (somado ao plano): as acoes do gancho de lote mais as
 * recusas que ele so dizia na barra. Sem elas o selo dizia "Tudo salvo"
 * depois de um lote com produto recusado (conceito 3.3).
 */
export type CasaLote = BulkActions & {
  /** "acao:produtoId" de cada produto que o servidor recusou num lote, ate ele passar num lote da mesma acao. */
  errorKeys: readonly string[];
  hasErrors: boolean;
  /** A frase da ultima recusa do produto num lote, ou null. */
  errorOf(produtoId: string): string | null;
  /** Esquece as recusas de alguns produtos (ou de todos): quem desistiu do lote. */
  clearErrors(produtoIds?: readonly string[]): void;
};

/**
 * As acoes de pagina da casa (somado ao plano): produto novo, copia, ordem,
 * categoria nova e opcao nova, com o "gravando" e as recusas, que o gancho
 * so devolvia a quem pediu. O selo conta as duas coisas.
 */
export type CasaPaginaActions = PaginaActions & {
  /** Alguma criacao, copia ou ordem em andamento. */
  saving: boolean;
  /** A chave de cada acao recusada ("move:PRODUTO", "copy:PRODUTO", "new:CATEGORIA"...), ate a mesma chave passar. */
  errorKeys: readonly string[];
  hasErrors: boolean;
  errorOf(chave: string): string | null;
  /** O nome do que a acao recusada criava, copiava ou movia (a pergunta de saida diz qual). */
  nameOf(chave: string): string | null;
  clearError(chave: string): void;
};

/**
 * A pergunta de saida (conceito 4.11, somado ao plano). Abre quando a pessoa
 * pede para sair (trilho do app, outra marca, voltar do navegador) com falha
 * a vista ou com rascunho, e no lugar da janela de antes. Com falha, presa ao
 * selo do resumo (P1): "1 mudanca nao foi salva: Kuat 2 litros." com "Tentar
 * de novo" e "Sair sem salvar". Com rascunho, no lugar do rascunho (o rodape
 * da pagina que o guarda, `gravacao.saidaNoLugar`; GUIA 5.2): "Descartar as
 * alteracoes que nao foram salvas?" com "Continuar editando" e "Descartar".
 * Sem lugar registrado, a do rascunho tambem fica presa ao selo.
 */
export type CasaSaida = {
  motivo: "falha" | "rascunho";
  /** Somado (revisao D): a saida pedida e para fora do Cardapio (trilho do app, outra marca, voltar para fora). */
  fora: boolean;
  /** As falhas a vista (as chaves de `gravacao.falhas`). */
  falhas: readonly string[];
  /** O nome de cada coisa que nao foi salva, sem repetir, na ordem das falhas. */
  nomes: readonly string[];
  /** Os rotulos dos rascunhos registrados. */
  rascunhos: readonly CasaTexto[];
  /** Tenta de novo o que falhou; se tudo passar, a saida segue sozinha. Sem nada para tentar, fica. */
  tentarDeNovo(): void;
  /** "Sair sem salvar" ou "Descartar": a saida pedida segue. */
  sair(): void;
  /** "Continuar editando" (e o Esc): fica, sem tentar. */
  ficar(): void;
};

export type CasaContexto = {
  /* o que ja existe */
  data: CardapioData;
  actions: CardapioActions;
  /** O gancho de lote com as recusas a vista (somado: `CasaLote`). */
  bulk: CasaLote;
  /** O catalogo; o lote dele (`patchMany`) marca a recusa de cada item em `errorKeys` ("entidade:ID:lote"). */
  catalog: CatalogActions;
  /** As acoes de pagina com o "gravando" e as recusas (somado: `CasaPaginaActions`). */
  pagina: CasaPaginaActions;
  historico: {
    entries: readonly HistoryEntry[];
    desfazer(e: HistoryEntry): void;
    /** Soma ao plano: devolve o resultado (desfeitas, recusadas, falharam) para quem precisa dizer o que nao voltou. */
    desfazerVarios(es: readonly HistoryEntry[]): Promise<ResultadoDeDesfazerVarios>;
  };
  vitrine: Vitrine;
  /* novo */
  pode: CasaPode;
  prontidao: Prontidao;
  conexoes: readonly ConexaoDaCasa[];
  lojaDaLente: CasaLojaDaLente;
  largura: CasaLargura;
  alturaBaixa: CasaAlturaBaixa;
  /** Verdadeiro so na bancada e no prototipo; no ar, falso. */
  segundaOnda: boolean;
  /* lugar */
  lugar: CasaLugar;
  chegada: CasaChegada;
  /**
   * Vai a um lugar (`lugarDoDestino`, casa-rota.ts). O destino que nomeia
   * `area` sem nomear `pagina` nem `produto` e a ida a um destino: parte do
   * destino limpo (`destinoDaArea`) e poe o resto por cima. E o que os
   * consertos da prontidao pedem: `{ area: "complementos", grupo }` com o
   * produto aberto fecha o produto e nao leva filtro nem ordem de Produtos.
   * O destino sem `area` muda so o que nomeia, a partir do lugar de agora.
   * O pedido que chega com o endereco ja em outra secao do painel (depois de
   * uma gravacao ou de uma animacao) nao faz nada.
   * A ida que troca a pagina (destino, pagina, produto ou conexao) passa pela
   * guarda da casa: com rascunho registrado (a ordem, a ficha, os codigos),
   * ela pergunta antes, como o voltar do navegador (`jaPerguntou` pula).
   */
  ir(destino: Partial<CasaLugar>, opcoes?: CasaOpcoesDeIr): void;
  abrirProduto(
    id: string,
    opcoes?: { bloco?: CasaBlocoId; foco?: string; serie?: CasaChegada["serie"]; miniatura?: HTMLElement | null; jaPerguntou?: boolean },
  ): void;
  /** Volta ao lugar de onde o produto abriu, com o realce das mudancas. */
  fecharProduto(opcoes?: { jaPerguntou?: boolean }): void;
  /** Baixa o pedaco da pagina ou do bloco no pouso do mouse e no foco de "Editar". */
  preCarregar(o: CasaPaginaId | CasaBlocoId): void;
  /** O toque no celular: a tabela de `rotearToque` e o foco. */
  irPeloToque(alvo: EspelhoAlvo): void;
  /* coluna */
  coluna: {
    objeto: CasaObjeto;
    conexaoDaFicha: string | null;
    /** Faixa "Quem recebe"; null volta ao automatico. */
    escolher(o: CasaObjeto | null): void;
    /** Faixa de 56 (conteiner de 1120 a 1239) ou folha fechada (abaixo de 1120 e celular). */
    recolhida: boolean;
    setRecolhida(v: boolean): void;
    marca: CasaMarcaNoCelular | null;
    marcar(m: CasaMarcaNoCelular | null): void;
    /** A categoria cujo cabecalho grudou: o celular rola ate ela. */
    categoriaSeguida: string | null;
    seguirCategoria(id: string | null): void;
    previa: CasaPreviaDePreco;
    setPrevia(p: CasaPreviaDePreco): void;
    blocoAVista: CasaBlocoId | null;
    setBlocoAVista(b: CasaBlocoId | null): void;
    /**
     * A visita ao lugar (`useVisitaDoLugar`): muda a cada troca de base, mesmo
     * voltando a uma base ja vista. O que a coluna guarda vale so na visita em
     * que foi guardado (a escolha da faixa, o canal da ficha), e a chegada
     * tambem.
     */
    visita: number;
  };
  /* gravacao e rascunhos */
  gravacao: {
    estado: CasaEstadoDaGravacao;
    /** Hora da ultima mudanca aceita ("19:41"). */
    hora: string | null;
    /**
     * As falhas a vista, cada uma pela chave:
     *   "produto:ID:campo"             campo de produto recusado (o Desfazer que falhou e "produto:ID:undo");
     *   "catalogo:entidade:ID:campo"   categoria, praca, grupo ou opcao ("...:lote" num lote de catalogo);
     *   "lote:acao:ID"                 produto recusado num lote de produtos;
     *   "pagina:chave"                 produto novo, copia, ordem, categoria ou opcao nova recusada;
     *   "desfazer:ENTRADA"             o Desfazer de um lote ou de catalogo que falhou;
     *   "foto:produto:ID"              a foto do produto que nao subiu (arquivo guardado) ou subiu e nao foi gravada;
     *   "foto:opcao:GRUPO:OPCAO"       o mesmo, na foto de uma opcao ou de um sabor;
     *   "foto:galeria:ID", "foto:video:ID"  o mesmo, na galeria e no video do produto
     *                                  (o "Tentar de novo" mora no lugar, com o produto aberto);
     *   a chave de `registrarFalha`    a gravacao por fora das acoes da casa que a area recusou
     *                                  no lugar (comeca pela area, nunca por produto:, catalogo:,
     *                                  lote:, pagina:, desfazer: nem foto:, que sao da casa):
     *                                  "custo:fiscal:ID" (voltar a herdar), "custo:copia:ID"
     *                                  (copiar da original), "praca:nova" (a praca nova),
     *                                  "canal:CONEXAO:PRODUTO:price" (o preco do canal),
     *                                  "canal:CONEXAO:comando:ID" (sem confirmacao),
     *                                  "trazer:RECIBO" (o item do Trazer cardapio que nao foi
     *                                  salvo: o envio sem confirmacao e, com a pagina fora, o
     *                                  que faltava mandar).
     * A falha da foto conta uma vez: a recusa do PATCH dela ("produto:ID:image")
     * sai quando a "foto:..." esta a vista (`somarFalhasDasFotos`).
     * Sem a chave, so o nome da fonte ("produto", "catalogo").
     */
    falhas: readonly string[];
    /** Somado: a pessoa pediu para sair com gravacao em andamento ("Terminando de salvar..."). */
    terminando: boolean;
    /** Somado: a pergunta de saida aberta, ou null (conceito 4.11). A do rascunho com lugar registrado vem em `saidaNoLugar`. */
    saida: CasaSaida | null;
    /**
     * Somado (revisao D, 30/11): a pergunta de saida por rascunho, para o
     * lugar que a desenha (conceito 4.11, "Sair com rascunho de ficha ou
     * fiscal: pergunta no lugar"; GUIA 5.2: no rodape). Enquanto ha lugar
     * registrado (`receberSaida`), a pergunta por rascunho vem aqui e `saida`
     * fica null (o selo do resumo nao a desenha); a por falha e sempre do selo.
     */
    saidaNoLugar: CasaSaida | null;
    /**
     * Somado (revisao D, 30/11): o rodape da pagina que guarda rascunho (o
     * produto aberto, a pagina Ordem com o rascunho dela, o Trazer) diz que
     * desenha a pergunta por rascunho. Sem ninguem registrado (o celular, onde
     * esses rodapes nao se registram), ela fica presa ao selo, que no celular
     * sobe para o topo do palco. Devolve quem tira o registro.
     */
    receberSaida(): () => void;
    /**
     * Somado (revisao D, 30/11): a falha de uma gravacao feita por fora das
     * acoes da casa (por `acompanhar`), que a area mostra no lugar. Com ela
     * registrada, o selo diz "Nao foi salvo", a pergunta de saida diz `nome` e
     * o "Tentar de novo" dela roda `tentar`. A area registra ao mostrar a
     * recusa e solta no sucesso, no Fechar ou Cancelar e ao desmontar (o
     * "Sair sem salvar" para fora solta todas); o gancho da casa para isso e
     * `useFalhaPorFora` (use-gravacao.ts: Custo e Producao o usam; Sem
     * confirmacao, em Canais, ainda tem a copia propria, com a mesma regra).
     * O Trazer nao solta ao desmontar: o
     * recibo continua na gaveta da sessao, e o cadastro segue com a pagina
     * fora; solta quando o recibo passa. Excecao: a falha do preco do canal
     * ("canal:CONEXAO:PRODUTO:price", use-preco-no-canal.ts) so sai quando um
     * envio passa; ela sobrevive ao campo, e a recusa volta ao lugar quando
     * ele monta de novo. Fora esses dois (o Trazer e o preco do canal guardam
     * a recusa fora do componente), depois de desmontada a area nao registra
     * nada (a resposta tardia nao tem lugar). A chave e a da lista de
     * `falhas`. Devolve quem tira o registro.
     */
    registrarFalha(chave: string, nome: string, tentar: () => unknown): () => void;
    /**
     * Somado: quem mostra uma falha no lugar diz como tentar de novo, pela
     * chave dela em `falhas` (o campo de preco de P: "produto:P:price"). O
     * "Tentar de novo" da pergunta de saida roda o que estiver registrado.
     * Devolve quem tira o registro.
     */
    registrarTentativa(chave: string, tentar: () => unknown): () => void;
    /**
     * Somado (P4, 30/11): registra quem segura a troca de marca antes da
     * guarda da casa. O produto aberto com a capa ou a galeria subindo
     * pergunta no lugar da foto antes da espera dos 2 s. So a troca de marca
     * consulta; o trilho do app e o voltar do navegador seguem a guarda.
     * Devolve quem tira o registro.
     */
    segurarTroca(segurar: CasaSegurarTroca): () => void;
    /**
     * Somado (revisao C, 30/11): a gravacao que a area faz por fora das acoes
     * da casa (o grupo novo, o reenvio ao canal, um POST de outro modulo)
     * passa por aqui. Enquanto o trabalho corre, o selo diz "Salvando..." e a
     * saida espera, como nas acoes da casa. Devolve o que o trabalho devolve;
     * o erro continua voltando a quem pediu: a area diz a recusa no lugar e a
     * registra (`registrarFalha`), senao o selo voltaria a "Tudo salvo" ao
     * lado dela.
     */
    acompanhar<T>(trabalho: () => Promise<T>): Promise<T>;
    /**
     * Somado (etapa D, 30/11): andar para outra pagina da casa com um gesto
     * que anima antes de ir (o "< Produtos" e o "Proximo" do produto aberto)
     * ou que cria antes de ir ("Fazer uma copia"). Com rascunho registrado, a
     * casa pergunta antes; com gravacao da casa em andamento e rascunho, espera
     * ("Terminando de salvar...") e so pergunta se o rascunho continuar. Depois
     * do "Descartar" (ou sem nada a perguntar), roda `seguir`, que vai com
     * `jaPerguntou`.
     */
    andar(seguir: () => void): void;
  };
  /**
   * Os rascunhos que nao gravam sozinhos (a ficha, os codigos fiscais, a
   * ordem, o Trazer). `registrar` devolve quem tira o registro. Somado
   * (revisao D, 30/11): `assinar` e `ler`, para quem precisa saber QUAIS estao
   * registrados (a parte do produto diz "nao salvo" pelo dela, nunca pelo selo
   * da casa inteira), por `useSyncExternalStore`. As tres funcoes sao fixas:
   * o objeto nunca muda (quem o poe nas dependencias de um efeito nao entra em
   * laco).
   */
  rascunhos: {
    registrar(id: string, rotulo: CasaTexto): () => void;
    assinar(ouvinte: () => void): () => void;
    ler(): ReadonlyMap<string, CasaTexto>;
  };
  /** O rascunho do campo vive fora do componente: remontar a linha nao perde texto nem foco. */
  campos: {
    lerRascunho(chave: string): string | undefined;
    guardarRascunho(chave: string, valor: string | undefined): void;
    focar(chave: string): void;
  };
  /* busca do trilho */
  busca: { aberta: boolean; abrir(termo?: string): void; fechar(): void };
};

const Contexto = createContext<CasaContexto | null>(null);

/*
 * O provedor nasce de uma fabrica, e nao de uma funcao exportada com nome de
 * componente, para este arquivo poder exportar tambem os ganchos: a regra
 * `react-refresh/only-export-components` do painel (erro, sem orcamento)
 * reprova arquivo .tsx que exporta componente e funcao juntos.
 */
function criarProvedor() {
  return function CasaProvedor({ valor, children }: { valor: CasaContexto; children: ReactNode }) {
    return <Contexto.Provider value={valor}>{children}</Contexto.Provider>;
  };
}

export const CasaProvedor = criarProvedor();

export function useCasa(): CasaContexto {
  const valor = useContext(Contexto);
  if (!valor) throw new Error("useCasa fora da casa do Cardapio");
  return valor;
}

/** A casa, quando ha: o selo de um campo tambem roda solto (o teste do proprio selo monta sem a casa). */
export function useCasaSeHouver(): CasaContexto | null {
  return useContext(Contexto);
}
/** A 2a onda so aparece na bancada; fora da casa, nunca. */
export function useSegundaOnda(): boolean {
  return useContext(Contexto)?.segundaOnda === true;
}
