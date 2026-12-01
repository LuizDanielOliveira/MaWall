import { useCallback, useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";
import { useInfiniteQuery, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { useAuth } from "../../../../../auth/use-auth";
import { api, type Product, type ProductRecipe } from "../../../../../lib/api";
import { ApiError } from "../../../../../lib/api-error";
import { authenticationTransitionPending } from "../../../../../lib/authorization-session";
import {
  clearProductFiscalCodes,
  fiscalGestureKey,
  putProductFiscalCodes,
  readProductFiscalCodes,
  type FiscalCodesBody,
  type FiscalProductWrite,
} from "../../../../../lib/fiscal-api";
import { i18nTranslate, operatorErrorMessage } from "../../../../../lib/operator-error";
import {
  codesBody,
  codesDraft,
  FISCAL_QUERY_KEYS,
  gestureKeyFor,
  gestureStillOpen,
  settleGesture,
  type FiscalGesture,
} from "../../../../../components/settings/fiscal/fiscal-view";
import { formatTime } from "../../../../../ui/formatters";
import type { ActionField } from "../../../hooks/use-cardapio-actions";
import type { Change, HistoryEntry } from "../../../model/historico";
import { useCasa } from "../../casa-contexto";
import { CAMPOS_DO_PRODUTO, type CorpoDaFicha } from "./regras-do-custo";

/*
 * O QUE O BLOCO CUSTO E NOTA FISCAL LE E GRAVA (conceito 5.2). As rotas sao
 * as de sempre (`/products/:id/recipe`, `/ingredients`, `/fiscal/products/
 * :id/codes`), chamadas pelos clientes que o contrato de rotas confere
 * (`api.productRecipe`, `api.ingredients` e `updateProductRecipe` de
 * lib/api.ts; lib/fiscal-api.ts), nunca por um caminho escrito aqui (plano 5,
 * "Rotas do cliente"). As chaves de cache tambem sao as de sempre (plano,
 * risco R8: a ficha em `["product-recipe", id]`, os codigos em `["fiscal",
 * "product", id]`): o Estoque, a nota fiscal das Configuracoes e o cadastro
 * guiado acompanham.
 *
 * Toda gravacao daqui vai por fora das acoes da casa: passa pela casa
 * (`gravacao.acompanhar`), para o selo dizer "Salvando..." e a saida esperar,
 * e nunca sai durante uma troca de login. A gravacao de varios passos (salvar
 * a ficha, copiar da original) passa INTEIRA, leituras incluidas, numa vez so.
 * A recusa que a area diz no lugar entra no selo pela casa tambem
 * (`useFalhaPorFora`, o gancho da casa em use-gravacao.ts, sobre
 * `gravacao.registrarFalha`).
 * A leitura e sob demanda: so com a permissao e quando o bloco chega perto da
 * tela (`useAVista`).
 * Comentario sem acento (catraca de i18n).
 */

/** O resultado de uma gravacao: o que o servidor devolveu, ou o erro dele (dito no lugar). */
export type Resposta<T> = { ok: true; valor: T } | { ok: false; erro: unknown };

/** A troca de login ainda nao terminou: nada grava (a frase e a da casa). */
export class TrocaDeLogin extends Error {
  constructor() {
    super("troca de login");
    this.name = "TrocaDeLogin";
  }
}

/* ---------- a vista ---------- */

/**
 * O bloco chegou perto da tela (ou a tela nao sabe observar): so entao ele
 * le a ficha e os codigos. Uma vez visto, fica visto.
 */
export function useAVista<T extends HTMLElement>(): [(no: T | null) => void, boolean] {
  const [visto, setVisto] = useState(() => typeof IntersectionObserver === "undefined");
  const [no, setNo] = useState<T | null>(null);
  useEffect(() => {
    if (visto || !no) return;
    if (typeof IntersectionObserver === "undefined") {
      setVisto(true);
      return;
    }
    const observador = new IntersectionObserver(
      (entradas) => {
        if (entradas.some((entrada) => entrada.isIntersecting)) setVisto(true);
      },
      { rootMargin: "600px 0px" },
    );
    observador.observe(no);
    return () => observador.disconnect();
  }, [no, visto]);
  return [setNo, visto];
}

/* ---------- o foco que sobrevive a largura ---------- */

/** O campo do bloco que tinha o foco quando o bloco desmontou: a outra arvore do produto pega de volta. */
let focoDoBloco: { produto: string; campo: string; inicio: number | null; fim: number | null; ate: number } | null = null;
const VALIDADE_DO_FOCO_MS = 600;

function agora(): number {
  return typeof performance !== "undefined" ? performance.now() : Date.now();
}

/**
 * Mudar a largura da janela troca a arvore do produto aberto e remonta o
 * bloco (plano 2.3; conceito 4.11: "o texto digitado e o foco continuam").
 * O rascunho volta da casa (regras-do-custo.ts); o campo que tinha o foco,
 * achado pelo `data-campo`, recebe o foco de volta, com a selecao, se o
 * bloco do mesmo produto montar logo em seguida. Os filhos montam antes:
 * quando isto roda, o campo ja esta na tela.
 */
export function useFocoQueSobrevive(raiz: RefObject<HTMLElement | null>, produtoId: string): void {
  useLayoutEffect(() => {
    const caixa = raiz.current;
    const guardado = focoDoBloco;
    if (caixa && guardado && guardado.produto === produtoId && agora() < guardado.ate) {
      focoDoBloco = null;
      const alvo = [...caixa.querySelectorAll<HTMLElement>("[data-campo]")].find((no) => no.getAttribute("data-campo") === guardado.campo);
      if (alvo) {
        alvo.focus();
        if ((alvo instanceof HTMLInputElement || alvo instanceof HTMLTextAreaElement) && guardado.inicio !== null && guardado.fim !== null) {
          try {
            alvo.setSelectionRange(guardado.inicio, guardado.fim);
          } catch {
            /* Campo que nao aceita selecao: basta o foco. */
          }
        }
      }
    }
    return () => {
      if (!caixa) return;
      const ativo = caixa.ownerDocument.activeElement;
      if (!(ativo instanceof HTMLElement) || !caixa.contains(ativo)) return;
      const campo = ativo.getAttribute("data-campo");
      if (!campo) return;
      let inicio: number | null = null;
      let fim: number | null = null;
      if (ativo instanceof HTMLInputElement || ativo instanceof HTMLTextAreaElement) {
        try {
          inicio = ativo.selectionStart;
          fim = ativo.selectionEnd;
        } catch {
          /* Campo sem selecao (numero, por exemplo): so o foco volta. */
        }
      }
      focoDoBloco = { produto: produtoId, campo, inicio, fim, ate: agora() + VALIDADE_DO_FOCO_MS };
    };
  }, [raiz, produtoId]);
}

/* ---------- a frase do servidor ---------- */

/** A recusa em fala de gente: o 403 e a troca de login com a frase da casa; o resto, a do servidor. */
export function useFraseDoErro(): (erro: unknown) => string {
  const { t } = useTranslation();
  return useCallback(
    (erro: unknown) => {
      if (erro instanceof TrocaDeLogin) return t("cardapio.casa.estado.confirmandoConta");
      const status = typeof erro === "object" && erro !== null && "status" in erro ? (erro as { status: unknown }).status : null;
      if (status === 403) return t("cardapio.casa.estado.semPermissao");
      return operatorErrorMessage(erro, i18nTranslate({ t }), t("cardapio.casa.comum.gravacao.naoSalvo"));
    },
    [t],
  );
}

/**
 * "Tentar de novo" so aparece quando repetir o mesmo envio pode dar certo: a
 * rede, o tempo, o servidor fora do ar, muitos pedidos, a troca de login ou o
 * gesto que o servidor ainda segura. A permissao, a sessao e a recusa do que
 * foi digitado voltariam iguais.
 */
export function podeRepetir(erro: unknown): boolean {
  if (!(erro instanceof ApiError)) return true;
  if (gestureStillOpen(erro)) return true;
  return erro.kind === "network" || erro.kind === "timeout" || erro.kind === "unavailable" || erro.kind === "rate" || erro.kind === "malformed";
}

/* ---------- a falha por fora, no selo da casa ---------- */

/* O gancho e o da casa (use-gravacao.ts), o mesmo da Producao: voltar a
   herdar os codigos e copiar da original registram a recusa por ele. */
export { useFalhaPorFora } from "../../use-gravacao";

/* ---------- o campo do produto (codigo e custo) ---------- */

/** A frase do servidor para o campo, com o conflito e a permissao ditos pela casa. */
export function useErroDoCampoDoProduto(produtoId: string, campo: ActionField): string | null {
  const { t } = useTranslation();
  const { actions } = useCasa();
  const texto = actions.errorOf(produtoId, campo);
  if (!texto) return null;
  const curto = actions.shortErrorOf(produtoId, campo);
  if (curto !== null && curto === t("cardapio.errors.short.changed")) return t("cardapio.casa.produto.campo.conflito");
  if (curto !== null && curto === t("cardapio.errors.short.permission")) return t("cardapio.casa.estado.semPermissao");
  return texto;
}

/** A mudanca aceita mais nova deste produto num destes campos: o Desfazer no lugar do selo. */
export function useEntradaDoCampoDoProduto(produtoId: string, campos: readonly (keyof Change)[]): { entrada: HistoryEntry; hora: string } | null {
  const { historico } = useCasa();
  const chave = campos.join("|");
  return useMemo(() => {
    const procurados = chave.split("|");
    const entrada = historico.entries.find(
      (item) => item.productId === produtoId && item.kind === "field" && Object.keys(item.after).some((campo) => procurados.includes(campo)),
    );
    return entrada ? { entrada, hora: formatTime(entrada.at) } : null;
  }, [historico.entries, produtoId, chave]);
}

/* ---------- a ficha tecnica ---------- */

export const chaveDaReceita = (produtoId: string) => ["product-recipe", produtoId] as const;

/* A ficha pelo cliente de lib/api.ts (o contrato de rotas confere o caminho contra o servidor). */
function lerReceita(token: string | null, produtoId: string): Promise<ProductRecipe> {
  return api.productRecipe(token as string, produtoId);
}

/** A ficha do produto, so com acesso ao estoque e com o bloco perto da tela. */
export function useReceita(produtoId: string, ligado: boolean) {
  const { token } = useAuth();
  return useQuery({
    queryKey: chaveDaReceita(produtoId),
    queryFn: () => lerReceita(token, produtoId),
    enabled: Boolean(token) && ligado,
  });
}

/** Os insumos da busca, de 50 em 50 (o "Carregar mais insumos"), por nome e sem acento (o servidor dobra). */
export function useInsumos(termo: string, ligado: boolean) {
  const { token } = useAuth();
  const busca = useDeferredValue(termo.trim());
  return useInfiniteQuery({
    queryKey: ["ingredients", "ficha", busca],
    initialPageParam: 1,
    queryFn: ({ pageParam }) => api.ingredients(token as string, { search: busca || undefined, page: pageParam, limit: 50, sort: "name" }),
    getNextPageParam: (ultima) => (ultima.page * ultima.limit < ultima.total ? ultima.page + 1 : undefined),
    enabled: Boolean(token) && ligado,
  });
}

export type GravadorDaFicha = {
  /** Le a ficha de agora no servidor (o conflito e conferido antes de gravar). */
  lerAgora: () => Promise<Resposta<ProductRecipe>>;
  /** Grava a ficha inteira (o PUT troca a lista) e devolve a que o servidor guardou. */
  gravar: (corpo: CorpoDaFicha) => Promise<Resposta<ProductRecipe>>;
};

export function useGravadorDaFicha(produtoId: string): GravadorDaFicha {
  const { token } = useAuth();
  const cliente = useQueryClient();
  const { gravacao } = useCasa();
  const { acompanhar } = gravacao;
  const lerAgora = useCallback(async (): Promise<Resposta<ProductRecipe>> => {
    try {
      const valor = await cliente.fetchQuery({ queryKey: chaveDaReceita(produtoId), queryFn: () => lerReceita(token, produtoId), staleTime: 0 });
      return { ok: true, valor };
    } catch (erro) {
      return { ok: false, erro };
    }
  }, [cliente, token, produtoId]);
  const gravar = useCallback(
    async (corpo: CorpoDaFicha): Promise<Resposta<ProductRecipe>> => {
      if (authenticationTransitionPending()) return { ok: false, erro: new TrocaDeLogin() };
      try {
        const valor = await acompanhar(() => api.updateProductRecipe(token as string, produtoId, corpo));
        cliente.setQueryData(chaveDaReceita(produtoId), valor);
        /* O custo da ficha muda o custo do produto (a lista, a margem, a prontidao) e o que o estoque diz. */
        for (const chave of ["products", "ingredients", "menu-stock-diagnosis"]) void cliente.invalidateQueries({ queryKey: [chave] });
        return { ok: true, valor };
      } catch (erro) {
        return { ok: false, erro };
      }
    },
    [acompanhar, cliente, token, produtoId],
  );
  return { lerAgora, gravar };
}

/* ---------- os codigos fiscais ---------- */

/** Os codigos do produto (o que a nota leva e de onde vem), so com acesso e perto da tela. */
export function useCodigosFiscais(produtoId: string, ligado: boolean) {
  const { token } = useAuth();
  return useQuery({
    queryKey: FISCAL_QUERY_KEYS.product(produtoId),
    queryFn: ({ signal }) => readProductFiscalCodes(token as string, produtoId, signal),
    enabled: Boolean(token) && ligado,
  });
}

export type GravadorDosCodigos = {
  /** Grava a excecao do produto (o vazio continua herdando da categoria). */
  gravar: (corpo: FiscalCodesBody) => Promise<Resposta<FiscalProductWrite>>;
  /** "Voltar a herdar tudo": apaga a excecao inteira. */
  herdar: () => Promise<Resposta<FiscalProductWrite>>;
};

/**
 * Um gesto, uma chave (`gestureKeyFor`): repetir depois de um tempo esgotado
 * manda a mesma chave, e o servidor que ja gravou devolve a mesma resposta.
 */
export function useGravadorDosCodigos(produtoId: string): GravadorDosCodigos {
  const { token } = useAuth();
  const cliente = useQueryClient();
  const { gravacao } = useCasa();
  const { acompanhar } = gravacao;
  const gesto = useRef<FiscalGesture | null>(null);
  const assentar = useCallback(
    (valor: FiscalProductWrite) => {
      cliente.setQueryData(FISCAL_QUERY_KEYS.product(produtoId), valor);
      void cliente.invalidateQueries({ queryKey: FISCAL_QUERY_KEYS.codes });
      void cliente.invalidateQueries({ queryKey: FISCAL_QUERY_KEYS.readiness });
    },
    [cliente, produtoId],
  );
  const mandar = useCallback(
    async (comando: string, corpo: FiscalCodesBody | null, chamar: (chave: string) => Promise<FiscalProductWrite>): Promise<Resposta<FiscalProductWrite>> => {
      if (authenticationTransitionPending()) return { ok: false, erro: new TrocaDeLogin() };
      const chave = gestureKeyFor(gesto, comando, corpo, fiscalGestureKey);
      try {
        const valor = await acompanhar(() => chamar(chave));
        settleGesture(gesto, null);
        assentar(valor);
        return { ok: true, valor };
      } catch (erro) {
        settleGesture(gesto, erro);
        return { ok: false, erro };
      }
    },
    [acompanhar, assentar],
  );
  const gravar = useCallback(
    (corpo: FiscalCodesBody) => mandar("product", corpo, (chave) => putProductFiscalCodes(token as string, produtoId, corpo, chave)),
    [mandar, token, produtoId],
  );
  const herdar = useCallback(() => mandar("product-clear", null, (chave) => clearProductFiscalCodes(token as string, produtoId, chave)), [mandar, token, produtoId]);
  return { gravar, herdar };
}

/** O nome da filial de outro produto: so quem gerencia filiais le a lista delas. */
export function useNomeDaFilial(filialId: string, ligado: boolean): string | null {
  const { token } = useAuth();
  const filiais = useQuery({
    queryKey: ["branches"],
    queryFn: () => api.branches(token as string),
    enabled: Boolean(token) && ligado,
    staleTime: 300_000,
  });
  return filiais.data?.find((filial) => filial.id === filialId)?.name ?? null;
}

/* ---------- "Copiar da original" (a copia desta visita) ---------- */

export type ParteCopiada =
  | { tipo: "copiou"; itens: number }
  | { tipo: "sem" }
  | { tipo: "falhou"; erro: unknown }
  | { tipo: "semPermissao" };

export type ResultadoDaCopia = { ficha: ParteCopiada | null; codigos: ParteCopiada | null };

/**
 * Copia da original a ficha tecnica (os mesmos insumos e quantidades, e as
 * instrucoes) e os codigos fiscais proprios (a copia ja herda os da mesma
 * categoria). Cada parte so com a permissao dela; a frase de cada uma sai da
 * resposta do servidor (quantos insumos a ficha guardou).
 *
 * E um trabalho de quatro passos (ler a ficha da original, gravar a ficha,
 * ler os codigos da original, gravar os codigos) e passa INTEIRO, uma vez,
 * pela casa: o selo diz "Salvando..." do primeiro ao ultimo passo, sem voltar
 * a "Tudo salvo" entre a ficha e os codigos, e a saida espera o fim. A copia
 * e uma acao pedida, sem rascunho: sair no meio nao a cancela (a outra metade
 * se perderia calada); a saida espera ate 2 s e o servidor termina.
 */
export function useCopiarDaOriginal(copiaId: string, origemId: string) {
  const { token } = useAuth();
  const cliente = useQueryClient();
  const { gravacao, pode } = useCasa();
  const { acompanhar } = gravacao;
  const podeFicha = pode.verEstoque && pode.editarEstoque;
  const podeCodigos = pode.verConfig && pode.editarConfig;
  return useCallback(
    async (partes: { ficha: boolean; codigos: boolean }): Promise<ResultadoDaCopia> => {
      if (authenticationTransitionPending()) {
        const troca: ParteCopiada = { tipo: "falhou", erro: new TrocaDeLogin() };
        return { ficha: partes.ficha ? troca : null, codigos: partes.codigos ? troca : null };
      }
      return acompanhar(async () => {
        const resultado: ResultadoDaCopia = { ficha: null, codigos: null };
        if (partes.ficha) {
          if (!podeFicha) resultado.ficha = { tipo: "semPermissao" };
          else {
            try {
              const original = await lerReceita(token, origemId);
              const itens = original.recipe?.items ?? [];
              if (!itens.length) resultado.ficha = { tipo: "sem" };
              else {
                const corpo: CorpoDaFicha = {
                  instructions: original.recipe?.instructions ?? null,
                  items: itens.map((item) => ({ ingredientId: item.ingredientId, quantity: item.quantity })),
                };
                /* A troca de login pode ter comecado durante a leitura da original: nada grava nela. */
                if (authenticationTransitionPending()) throw new TrocaDeLogin();
                const salva = await api.updateProductRecipe(token as string, copiaId, corpo);
                cliente.setQueryData(chaveDaReceita(copiaId), salva);
                void cliente.invalidateQueries({ queryKey: ["products"] });
                resultado.ficha = { tipo: "copiou", itens: salva.recipe?.items.length ?? 0 };
              }
            } catch (erro) {
              resultado.ficha = { tipo: "falhou", erro };
            }
          }
        }
        if (partes.codigos) {
          if (!podeCodigos) resultado.codigos = { tipo: "semPermissao" };
          else {
            try {
              const original = await readProductFiscalCodes(token as string, origemId);
              if (!original.own) resultado.codigos = { tipo: "sem" };
              else {
                const corpo = codesBody(codesDraft(original.own), CAMPOS_DO_PRODUTO);
                /* A leitura da original (ou a copia da ficha, logo antes) pode ter atravessado o comeco de uma troca de login. */
                if (authenticationTransitionPending()) throw new TrocaDeLogin();
                const salvo = await putProductFiscalCodes(token as string, copiaId, corpo, fiscalGestureKey("product-copy"));
                cliente.setQueryData(FISCAL_QUERY_KEYS.product(copiaId), salvo);
                void cliente.invalidateQueries({ queryKey: FISCAL_QUERY_KEYS.codes });
                resultado.codigos = { tipo: "copiou", itens: 0 };
              }
            } catch (erro) {
              resultado.codigos = { tipo: "falhou", erro };
            }
          }
        }
        return resultado;
      });
    },
    [acompanhar, cliente, token, copiaId, origemId, podeFicha, podeCodigos],
  );
}

/** O produto e da filial de quem esta na tela (o fiscal recusa o de outra filial). */
export function useDaMesmaFilial(produto: Product): boolean {
  const { user } = useAuth();
  return Boolean(user) && produto.tenantId === user?.tenantId && produto.branchId === user?.branchId;
}
