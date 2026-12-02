import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type RefObject } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import type { Product } from "../../../../../lib/api";
import { formatTime } from "../../../../../ui/formatters";
import type { ActionField } from "../../../hooks/use-cardapio-actions";
import { PRODUCTS_KEY } from "../../../hooks/use-cardapio-data";
import type { Pendencia } from "../../../model/completude";
import type { Change, HistoryEntry } from "../../../model/historico";
import { joinList } from "../../../model/texto";
import { useCasa, type CasaBlocoId, type CasaTexto } from "../../casa-contexto";
import { chaveDoErroDoDinheiro } from "../../casa-dinheiro";
import { BLOCOS_DO_PRODUTO } from "../../casa-registro";
import { useVersaoDosValores, VALOR_DA_PARTE } from "../../casa-valores";
import { escrever, lerRegistro } from "../../envios-de-foto";
import { virarParaSair } from "../../movimento/pagina-que-vira";
import { semMovimento } from "../../movimento/voo";
import type { ParteDoProduto } from "../../pecas/PartesDoProduto";
import { canaisDoTexto, lojasDoProduto, partesQueImpedem, type CanaisDoTexto, type LojasDoProduto } from "./regras-do-produto";
import { passoNaSerie, serieDoProduto, type SerieDoProduto } from "./serie";

/*
 * OS GANCHOS DO PRODUTO ABERTO: o que a cabeca, a coluna da foto, os blocos e
 * o rodape leem da casa do mesmo jeito (a mudanca mais nova de um campo, para
 * o "Salvo as 19:41 - Desfazer"; o erro do servidor no campo, com a frase do
 * conflito e da permissao; as lojas e os canais do produto; os motivos de nao
 * vender; a largura do editor; o produto mais novo no cache, para o envio que
 * termina depois de "Proximo"). Moram num .ts: os .tsx da pasta so exportam
 * componentes (regra react-refresh do painel).
 * Comentario sem acento (catraca de i18n).
 */

/** Traduz uma frase pronta (`CasaTexto`) ou nada. */
export function useTraduzir(): (texto: CasaTexto | null | undefined) => string | null {
  const { t } = useTranslation();
  return useCallback((texto) => (texto ? t(texto.key, texto.params) : null), [t]);
}

/** Junta uma lista no idioma da tela ("na Caserita e na Dom Vitorio"). */
export function useJuntar(): (itens: readonly string[]) => string {
  const { i18n } = useTranslation();
  return useCallback((itens) => joinList(i18n.language, itens), [i18n.language]);
}

/**
 * A mudanca aceita mais nova deste produto que gravou um destes campos: o
 * Desfazer no lugar do selo do campo ("Salvo as 19:41 - Desfazer"). Lote e
 * catalogo nao contam (o Desfazer deles mora em "Mudancas desta visita").
 */
export function useEntradaDoCampo(produtoId: string, campos: readonly (keyof Change)[]): { entrada: HistoryEntry; hora: string } | null {
  const { historico } = useCasa();
  const chave = campos.join("|");
  return useMemo(() => {
    const procurados = chave.split("|");
    const entrada = historico.entries.find(
      (item) =>
        item.productId === produtoId && item.kind !== "bulk" && item.kind !== "catalog" && Object.keys(item.after).some((campo) => procurados.includes(campo)),
    );
    return entrada ? { entrada, hora: formatTime(entrada.at) } : null;
  }, [historico.entries, produtoId, chave]);
}

/**
 * A frase do servidor para este campo, com as frases da casa no lugar das
 * genericas: o conflito (409) diz "Alguem mudou este produto agora" e o 403,
 * "Seu perfil nao pode mudar isto" (conceito 4.3 e 4.11).
 */
export function useErroDoCampo(produtoId: string, campo: ActionField): string | null {
  const { t } = useTranslation();
  const { actions } = useCasa();
  const texto = actions.errorOf(produtoId, campo);
  if (!texto) return null;
  const curto = actions.shortErrorOf(produtoId, campo);
  if (curto !== null && curto === t("cardapio.errors.short.changed")) return t("cardapio.casa.produto.campo.conflito");
  if (curto !== null && curto === t("cardapio.errors.short.permission")) return t("cardapio.casa.estado.semPermissao");
  return texto;
}

/* O erro da leitura de dinheiro em fala de gente (a tabela unica da casa, casa-dinheiro.ts). */
export function useErroDoDinheiro(): (codigo: string) => string {
  const { t } = useTranslation();
  return useCallback((codigo) => t(chaveDoErroDoDinheiro(codigo)), [t]);
}

/** Os motivos do produto na conta de prontidao, na ordem em que a cabeca os diz. */
export function useMotivosDoProduto(produtoId: string): readonly Pendencia[] {
  const { prontidao } = useCasa();
  return prontidao.porProduto.get(produtoId) ?? SEM_MOTIVOS;
}
const SEM_MOTIVOS: readonly Pendencia[] = [];

/** Onde o produto vende (linha 3 da cabeca e a ajuda do preco). */
export function useLojasDoProduto(produto: Product): LojasDoProduto {
  const { t } = useTranslation();
  const { data } = useCasa();
  const principal = t("cardapio.casa.lojaPrincipal");
  return useMemo(
    () => lojasDoProduto(produto, data.allCategories, data.lens.brands, principal),
    [produto, data.allCategories, data.lens.brands, principal],
  );
}

/** Os canais que leem o nome e a descricao do produto (os avisos de letras). */
export function useCanaisDoTexto(produto: Product): CanaisDoTexto {
  const { conexoes } = useCasa();
  return useMemo(() => canaisDoTexto(produto, conexoes), [produto, conexoes]);
}

/** O produto mais novo no cache (o envio que termina depois de "Proximo" grava sobre ele). */
export function useProdutoDoCache(): (id: string) => Product | null {
  const cliente = useQueryClient();
  return useCallback((id) => cliente.getQueryData<Product[]>(PRODUCTS_KEY)?.find((item) => item.id === id) ?? null, [cliente]);
}

/**
 * Onde o produto esta na serie do "Proximo": o passo e o anterior e o
 * proximo que ainda existem no cardapio (o rodape desenha os botoes; o
 * celular so monta a barra fixa quando ha para onde ir).
 */
export function usePassoNaSerie(produto: Product, serie: SerieDoProduto) {
  const { data } = useCasa();
  return useMemo(() => {
    const existe = (id: string) => data.allProducts.some((item) => item.id === id);
    const passo = passoNaSerie(serie, produto.id, existe);
    const achar = (id: string | null | undefined) => (id ? (data.allProducts.find((item) => item.id === id) ?? null) : null);
    return { passo, proximo: achar(passo?.proximo), anterior: achar(passo?.anterior) };
  }, [data.allProducts, serie, produto.id]);
}

/** O que a galeria e o video dizem quando a gravacao nao passou. */
export type RecusaDaMidia = {
  /** A frase no lugar: a do servidor (com o conflito e a permissao da casa) ou "Nao foi salvo"; null sem recusa. */
  texto: string | null;
  /** "Tentar de novo", quando a casa sabe o que refazer. */
  tentar: (() => Promise<boolean>) | null;
  /** Grava pela acao (o PATCH da galeria ou do video) e guarda como refazer se nao passar. */
  gravar: (fazer: () => Promise<boolean>) => Promise<boolean>;
};

/**
 * A RECUSA AO GRAVAR A GALERIA OU O VIDEO, dita no lugar (conceito 4.11,
 * "Gravacao sem rede": "Nao foi salvo - Tentar de novo"). Junta os tres
 * jeitos de nao gravar:
 *   - o PATCH que o servidor recusou (a frase dele no campo, com o conflito e
 *     a permissao ditos pela casa; ela tambem acende o selo do resumo);
 *   - o PATCH que nem saiu porque o produto seguiu ocupado (a acao recusa
 *     calada): sem frase do servidor, "Nao foi salvo";
 *   - o arquivo que subiu e nao foi gravado (`semGravar` no registro dos
 *     envios, que sobrevive a "Proximo" e a fechar o produto).
 * O "Tentar de novo" grava de novo o arquivo que subiu, ou refaz o ultimo
 * PATCH desta montagem, e fica registrado na casa pela chave da falha
 * ("produto:ID:gallery", "produto:ID:video") para o "Tentar de novo" da
 * pergunta de saida. A recusa calada so vale enquanto o campo continua com o
 * valor de quando ela aconteceu (`valor`): outra gravacao que passou a apaga.
 */
export function useRecusaDaMidia(
  produtoId: string,
  campo: "gallery" | "video",
  valor: string,
  envio: { chave: string; semGravar: string | null; subindo: boolean },
  regravar: (url: string) => Promise<boolean>,
): RecusaDaMidia {
  const { t } = useTranslation();
  const { gravacao } = useCasa();
  const doServidor = useErroDoCampo(produtoId, campo);
  const [falha, setFalha] = useState<{ refazer: () => Promise<boolean>; valor: string } | null>(null);
  const vivo = useRef(true);
  useEffect(() => {
    vivo.current = true;
    return () => {
      vivo.current = false;
    };
  }, []);
  const valorAgora = useRef(valor);
  valorAgora.current = valor;
  const regravarAgora = useRef(regravar);
  regravarAgora.current = regravar;

  const gravar = useCallback(async (fazer: () => Promise<boolean>) => {
    const antes = valorAgora.current;
    let ok: boolean;
    try {
      ok = await fazer();
    } catch {
      ok = false;
    }
    if (vivo.current) setFalha(ok ? null : { refazer: fazer, valor: antes });
    return ok;
  }, []);

  const semGravar = envio.subindo ? null : envio.semGravar;
  const chave = envio.chave;
  const calada = falha !== null && falha.valor === valor ? falha : null;
  const tentar = useMemo(() => {
    if (semGravar) {
      const url = semGravar;
      return async () => {
        const ok = await regravarAgora.current(url);
        const depois = lerRegistro(chave);
        if (ok && depois.semGravar === url && !depois.envio) escrever(chave, { ...depois, semGravar: null });
        return ok;
      };
    }
    return calada ? () => gravar(calada.refazer) : null;
  }, [semGravar, chave, calada, gravar]);

  const aVista = Boolean(semGravar || calada || doServidor);
  const registrar = gravacao.registrarTentativa;
  /* A casa conta a midia que nao gravou pela chave do envio ("foto:galeria:ID",
     que tira a recusa do PATCH da conta para nao dizer duas vezes) ou pela do
     campo: o mesmo tentar vai nas duas, e a pergunta de saida roda uma vez so. */
  useEffect(() => {
    if (!aVista || !tentar) return;
    const soltarDoCampo = registrar(`produto:${produtoId}:${campo}`, tentar);
    const soltarDoEnvio = registrar(`foto:${chave}`, tentar);
    return () => {
      soltarDoCampo();
      soltarDoEnvio();
    };
  }, [aVista, tentar, registrar, produtoId, campo, chave]);

  return { texto: aVista ? (doServidor ?? t("cardapio.casa.comum.gravacao.naoSalvo")) : null, tentar, gravar };
}

/**
 * O editor ate 1000 de conteudo (1366: palco de 658): a foto vira a faixa e
 * as partes vao para "Partes". O mesmo limite da consulta de conteiner do
 * editor (`@container cdk-editor (max-width: 62.5rem)`, pecas.css).
 */
export const LARGURA_DO_EDITOR_ESTREITO = 1000;

/**
 * O editor e estreito? Medido no proprio editor (a faixa da casa nao basta:
 * a coluna recolhida e a folha do tablet mudam o palco), e sempre no editor
 * que esta na tela agora, como `useEstreito` de Canais: o no chega por um ref
 * de funcao (`useState` como ref) ou pelo ref de objeto, relido a cada
 * desenho (o objeto nao avisa quando o no muda). O editor que aparece depois
 * (a pagina aberta no celular, sem editor, e alargada) passa a ser medido, e
 * o que desmonta deixa de ser observado. A primeira medida e no desenho em
 * que o editor aparece (funciona com a janela escondida e nao pede outro
 * desenho); depois o ResizeObserver. A largura e a do conteudo (sem a borda
 * de 1 px de cada lado), como a consulta.
 */
export function useEditorEstreito(editor: HTMLElement | RefObject<HTMLElement | null> | null): boolean {
  const [estreito, setEstreito] = useState(false);
  /* O editor observado agora e como parar de observar. */
  const observado = useRef<{ no: HTMLElement; parar: () => void } | null>(null);
  /* Sem dependencias: cada desenho confere o editor de agora. O que apareceu
     e medido ja; o que saiu e solto. */
  useLayoutEffect(() => {
    const no = editor === null ? null : "current" in editor ? editor.current : editor;
    if (observado.current?.no === no) return;
    observado.current?.parar();
    observado.current = null;
    if (!no) return;
    const medir = (conteudo: number) => {
      if (conteudo > 0) setEstreito(conteudo <= LARGURA_DO_EDITOR_ESTREITO);
    };
    medir(no.clientWidth);
    const observador =
      typeof ResizeObserver === "function"
        ? new ResizeObserver((entradas) => {
            const caixa = entradas[0]?.contentRect;
            if (caixa) medir(caixa.width);
          })
        : null;
    observador?.observe(no);
    observado.current = { no, parar: () => observador?.disconnect() };
  });
  /* Ao desmontar, o observador sai junto (no modo estrito, a montagem de novo observa outra vez). */
  useLayoutEffect(
    () => () => {
      observado.current?.parar();
      observado.current = null;
    },
    [],
  );
  return estreito;
}

/** O primeiro campo de um bloco que recebe o foco (o "Partes" leva ate ele). */
const CAMPO_DO_BLOCO = 'textarea, input:not([type="hidden"]):not([type="file"]), [role="radio"][tabindex="0"], button';

/**
 * Leva a rolagem ate o bloco e o foco ao primeiro campo dele (conceito 4.3:
 * "tocar rola ate o bloco e poe o foco no primeiro campo"). Sem movimento, o
 * salto e seco.
 */
export function irAoBloco(raiz: HTMLElement | null, bloco: CasaBlocoId, focar: boolean): void {
  const secao = raiz?.querySelector<HTMLElement>(`[data-bloco="${bloco}"]`);
  if (!secao) return;
  secao.scrollIntoView({ block: "start", behavior: semMovimento() ? "auto" : "smooth" });
  if (!focar) return;
  const campo = secao.querySelector<HTMLElement>(`.cdk-bloco__corpo ${CAMPO_DO_BLOCO}`);
  campo?.focus({ preventScroll: true });
}

/* ---------- as partes e a navegacao do produto ---------- */

const NOME_DA_PARTE: Readonly<Record<CasaBlocoId, string>> = {
  nome: "cardapio.casa.produto.parte.nome",
  complementos: "cardapio.casa.produto.parte.complementos",
  preparo: "cardapio.casa.produto.parte.preparo",
  canais: "cardapio.casa.produto.parte.canais",
  custo: "cardapio.casa.produto.parte.custo",
};

/**
 * As partes deste produto que dizem "nao salvo" (conceito 4.0 e 4.3: "a que
 * tem rascunho diz 'nao salvo'"), pelo que esta registrado em nome DELE, nunca
 * pelo selo da casa inteira (o rascunho de outra pagina acenderia a parte
 * errada, e a falha de outro campo apagaria a certa):
 *   - Custo e nota fiscal: a ficha ou os codigos em rascunho
 *     ("custo:ficha:ID", "custo:fiscal:ID") ou a falha por fora do custo
 *     ("custo:fiscal:ID" ao voltar a herdar, "custo:copia:ID" ao copiar da
 *     original);
 *   - Canais: o preco de um canal que nao foi salvo ("canal:CONEXAO:ID:price"),
 *     em rascunho ou em falha.
 * `ids` sao os rascunhos registrados e as falhas a vista, juntos.
 */
export function partesNaoSalvas(produtoId: string, ids: Iterable<string>): ReadonlySet<CasaBlocoId> {
  const partes = new Set<CasaBlocoId>();
  const doCusto = new Set([`custo:ficha:${produtoId}`, `custo:fiscal:${produtoId}`, `custo:copia:${produtoId}`]);
  const doCanal = `:${produtoId}:price`;
  for (const id of ids) {
    if (doCusto.has(id)) partes.add("custo");
    else if (id.startsWith("canal:") && id.endsWith(doCanal)) partes.add("canais");
  }
  return partes;
}

/**
 * "Partes deste produto" (conceito 4.3): uma linha por bloco do registro, com
 * o valor de agora (a conta pura de casa-valores.ts), o triangulo na parte que
 * impede vender (os motivos da prontidao) e "nao salvo" na parte que tem
 * rascunho ou falha registrada em nome deste produto (`partesNaoSalvas`: o
 * registro dos rascunhos, assinado, e as falhas da casa).
 * Sem memo: a conta e de cinco linhas e o contexto da casa muda a cada
 * desenho; a versao dos valores so assina (um preco de canal que chega
 * redesenha a lista na hora, sem esperar o proximo desenho).
 */
export function usePartesDoProduto(produto: Product): readonly ParteDoProduto[] {
  const { t } = useTranslation();
  const ctx = useCasa();
  const motivos = useMotivosDoProduto(produto.id);
  useVersaoDosValores();
  const { assinar, ler } = ctx.rascunhos;
  const registrados = useSyncExternalStore(assinar, ler, ler);
  const naoSalvas = partesNaoSalvas(produto.id, [...registrados.keys(), ...ctx.gravacao.falhas]);
  const impedem = partesQueImpedem(motivos);
  return BLOCOS_DO_PRODUTO.map((bloco) => {
    const valor = VALOR_DA_PARTE[bloco.id](produto, ctx);
    const estado: ParteDoProduto["estado"] = impedem.has(bloco.id) ? "naoVende" : naoSalvas.has(bloco.id) ? "rascunho" : "normal";
    return { id: bloco.id, nome: t(NOME_DA_PARTE[bloco.id]), valor: valor ? t(valor.key, valor.params) : null, estado };
  });
}

/** Quanto a pagina insiste em rolar ate a parte pedida enquanto os corpos dos blocos chegam. */
export const ESPERA_DA_ROLAGEM_MS = 2500;

export type NavegacaoDoProduto = {
  serie: SerieDoProduto;
  /** A parte a vista (a barra dourada em "Partes deste produto"). */
  parte: CasaBlocoId;
  aVista: (bloco: CasaBlocoId) => void;
  /** "< Produtos", Esc: a pagina vira ao contrario e volta ao lugar de onde abriu. */
  fechar: () => void;
  /**
   * "Proximo", "Anterior", a copia: a pagina sai e o outro produto abre na
   * mesma parte. Quem ja perguntou antes de agir (a copia, que pergunta antes
   * de criar) diz `jaPerguntou`, e a casa nao pergunta de novo.
   */
  irPara: (produtoId: string, serie: SerieDoProduto | null, opcoes?: { jaPerguntou?: boolean }) => void;
  /** O corpo de um bloco chegou: rola de novo ate a parte pedida (os de cima cresceram). */
  aoChegarBloco: () => void;
};

/**
 * A navegacao do produto aberto: a serie do "Proximo", a parte a vista (que
 * tambem decide o objeto da coluna, `coluna.setBlocoAVista`), a saida com a
 * pagina que vira e a chegada numa parte (`?bloco=`), que rola ate ela; se a
 * pessoa rolar ou teclar antes, a pagina para de insistir.
 */
export function useNavegacaoDoProduto(produto: Product, pagina: RefObject<HTMLElement | null>): NavegacaoDoProduto {
  const { lugar, chegada, data, abrirProduto, fecharProduto, coluna, gravacao } = useCasa();
  const { andar } = gravacao;
  const serie = useMemo(() => serieDoProduto(produto, chegada.serie, data.products), [produto, chegada.serie, data.products]);
  const [parte, setParte] = useState<CasaBlocoId>(lugar.bloco ?? "nome");
  const parteAgora = useRef(parte);
  parteAgora.current = parte;
  const saindo = useRef(false);
  const { setBlocoAVista } = coluna;

  useEffect(() => {
    if (lugar.bloco) setParte(lugar.bloco);
  }, [lugar.bloco, produto.id]);

  const aVista = useCallback(
    (bloco: CasaBlocoId) => {
      setParte(bloco);
      setBlocoAVista(bloco);
    },
    [setBlocoAVista],
  );

  /* Com a ficha ou os codigos sem salvar, a casa pergunta antes de a pagina
     virar (`andar`); depois do "Descartar", a pagina vira e vai sem perguntar
     de novo (`jaPerguntou`). Enquanto a pagina vira, o gesto seguinte nao faz
     nada (`saindo`); quando ela termina de virar, o gesto destrava: a pagina
     do produto nao remonta no "Proximo" (a mesma montagem segue no outro
     produto), e sem destravar o "< Produtos", o Esc e o "Proximo" seguintes
     morreriam calados. */
  const fechar = useCallback(() => {
    if (saindo.current) return;
    andar(() => {
      if (saindo.current) return;
      saindo.current = true;
      void virarParaSair(pagina.current, "fechar").then(() => {
        saindo.current = false;
        fecharProduto({ jaPerguntou: true });
      });
    });
  }, [andar, fecharProduto, pagina]);

  const irPara = useCallback(
    (produtoId: string, novaSerie: SerieDoProduto | null, opcoes?: { jaPerguntou?: boolean }) => {
      if (saindo.current) return;
      const virar = () => {
        if (saindo.current) return;
        saindo.current = true;
        void virarParaSair(pagina.current, "proximo").then(() => {
          saindo.current = false;
          abrirProduto(produtoId, { bloco: parteAgora.current, serie: novaSerie, jaPerguntou: true });
        });
      };
      if (opcoes?.jaPerguntou) virar();
      else andar(virar);
    },
    [abrirProduto, andar, pagina],
  );

  /* A chegada numa parte: rola ate ela agora e de novo quando cada corpo chega. */
  const alvo = useRef<CasaBlocoId | null>(null);
  const comFoco = Boolean(chegada.foco);
  useEffect(() => {
    const bloco = lugar.bloco;
    if (!bloco || comFoco) {
      alvo.current = null;
      return;
    }
    alvo.current = bloco;
    irAoBloco(pagina.current, bloco, false);
    const desistir = () => {
      alvo.current = null;
    };
    const raiz = pagina.current;
    raiz?.addEventListener("wheel", desistir, { passive: true });
    raiz?.addEventListener("touchstart", desistir, { passive: true });
    raiz?.addEventListener("keydown", desistir);
    const prazo = window.setTimeout(desistir, ESPERA_DA_ROLAGEM_MS);
    return () => {
      window.clearTimeout(prazo);
      raiz?.removeEventListener("wheel", desistir);
      raiz?.removeEventListener("touchstart", desistir);
      raiz?.removeEventListener("keydown", desistir);
    };
  }, [produto.id, lugar.bloco, comFoco, pagina]);
  const aoChegarBloco = useCallback(() => {
    if (alvo.current) irAoBloco(pagina.current, alvo.current, false);
  }, [pagina]);

  return { serie, parte, aVista, fechar, irPara, aoChegarBloco };
}

/** Esc fora de um campo fecha o produto (conceito 4.3). Os paineis e as perguntas tratam o proprio Esc antes. */
export function useEscFecha(ativo: boolean, fechar: () => void, raiz: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    if (!ativo) return;
    const aoTeclar = (evento: KeyboardEvent) => {
      if (evento.key !== "Escape" || evento.defaultPrevented || evento.ctrlKey || evento.metaKey || evento.altKey) return;
      const alvo = evento.target instanceof Element ? evento.target : null;
      if (alvo?.closest("input, textarea, select, [contenteditable='true'], [role='dialog'], [role='menu'], .cdk-ask")) return;
      if (document.querySelector('[role="dialog"][aria-modal="true"], [role="alertdialog"]')) return;
      const dentro = !alvo || alvo === document.body || Boolean(raiz.current?.contains(alvo));
      if (!dentro || raiz.current?.closest("[inert]")) return;
      evento.preventDefault();
      fechar();
    };
    document.addEventListener("keydown", aoTeclar);
    return () => document.removeEventListener("keydown", aoTeclar);
  }, [ativo, fechar, raiz]);
}
