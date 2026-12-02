import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { useBranchSettingsContext } from "../../../../../app/use-branch-settings-context";
import { useAuth } from "../../../../../auth/use-auth";
import { apiFetch, type Category, type Product } from "../../../../../lib/api";
import {
  authenticationTransitionPending,
  authorizationFingerprint,
  onAuthenticationTransition,
  readAuthenticationTransition,
} from "../../../../../lib/authorization-session";
import { IMPORT_LIMITS, buildImportPayload, parseMenuImport, validateImportRow, type ImportRow } from "../../../../../lib/marketing-import.js";
import { createImportedProduct } from "../../../../../lib/marketing-import-api";
import { canRetryImportAttempt, readImportJournal, writeImportJournal, type ImportAttempt } from "../../../../../lib/marketing-import-journal.js";
import { inspectOcrDimensions, recognizeMenuImage, validateOcrFile } from "../../../../../lib/marketing-import-ocr.js";
import { useCasa, type CasaContexto } from "../../casa-contexto";
import {
  categoriasNaOrdem,
  errosDoItem,
  mudarItem,
  nomesConhecidos,
  prontidaoDaImportacao,
  temRascunhoDoImportador,
  type CategoriaDoImportador,
} from "./importacao";

/*
 * A SESSAO DO "TRAZER CARDAPIO" (conceito 4.2): a logica do importador de
 * hoje (`MarketingMenuImport`), em gancho, para a pele da casa.
 *   - Foto (lida neste aparelho, com o andamento e "Cancelar leitura"),
 *     planilha (CSV ou TXT) ou texto colado; ate 100 itens.
 *   - Conferir: cada item com nome, preco, categoria e descricao; o nome que
 *     ja existe (desligados inclusos) e o repetido sao recusados; so segue com
 *     1 a 30 marcados, cada um conferido com o original.
 *   - Cadastrar desligados: o cardapio de agora e lido de novo antes (o
 *     mesmo nome nunca nasce duas vezes), o recibo de cada item e gravado
 *     ANTES de o item sair deste aparelho, e o envio que nao confirmou para a
 *     fila ("Tentar confirmar de novo" manda o mesmo item com o mesmo recibo).
 * O cardapio de agora vem de /products e /categories (como o importador de
 * hoje); a moeda, da regionalizacao da filial (a Divulgacao lia do contexto
 * de marketing, que pede a permissao de filial: aqui basta mudar o
 * cardapio). Nada grava durante uma troca de login; a troca de conta ou de
 * filial encerra a sessao.
 * O CADASTRO NAO SE PERDE (conceito 4.11, sair com "Salvando..."): o trabalho
 * inteiro passa pela casa (`acompanhar`: o selo diz "Salvando..." e sair do
 * Cardapio espera ate 2 s, "Terminando de salvar..."), e o que ele manda
 * deixa de ser rascunho enquanto ele corre: nenhuma saida pergunta
 * "Descartar" sobre o que esta sendo salvo. Ele mora fora do gancho
 * (`rodarCadastro`): sair da pagina no meio nao o interrompe, ele segue ate o
 * fim, grava os recibos e pede a lista nova de produtos. So a troca de conta
 * ou de filial o para, tambem com a pagina fora: ele mesmo assina a troca e
 * aborta o pedido no ar. O andamento mora fora do gancho, por escopo
 * (`andamentos`): a pagina que abre de novo enquanto ele corre diz
 * "Cadastrando 3 de 12...", nao comeca outro por cima nem grava recibos
 * (seriam duas listas na mesma gaveta) e le os recibos de novo quando ele
 * acaba.
 * O QUE NAO FOI SALVO FICA NA CASA (conceito 4.11, "Gravacao sem rede": no
 * selo, "Nao foi salvo"; plano 2.3: o "Tudo salvo" depois de uma falha nao
 * volta). O envio sem confirmacao entra em `registrarFalha` ("trazer:RECIBO",
 * com o nome do item), e o "Tentar de novo" da pergunta de saida manda de
 * novo com o mesmo recibo. Com a pagina na tela, o que ainda nao saiu
 * continua marcado (e rascunho, e "Cadastrar 1 desligado" segue). Com a
 * pagina fora, nada do que foi pedido some: o que faltava mandar ganha o
 * recibo na gaveta e entra na casa junto; o erro de antes de mandar (o
 * cardapio de agora que nao veio) deixa os itens na casa, e o "Tentar de
 * novo" cadastra tudo de novo. Um "Tentar de novo" so para os itens de uma
 * parada (a casa roda cada funcao uma vez). O registro sai quando o recibo
 * passa (aqui, no "Tentar confirmar de novo" ou no "Tentar de novo" da casa)
 * ou no "Sair sem salvar"; nao sai quando a pagina fecha, porque o recibo
 * continua na gaveta da sessao. A troca de conta nao deixa nada na casa.
 * Comentario sem acento (catraca de i18n).
 */

/** O cadastro em curso de cada escopo (um por vez), fora da pagina que o pediu. */
type Andamento = { feitos: number; total: number };
const andamentos = new Map<string, Andamento>();
const ouvintesDosAndamentos = new Set<() => void>();

function assinarAndamentos(ouvinte: () => void): () => void {
  ouvintesDosAndamentos.add(ouvinte);
  return () => {
    ouvintesDosAndamentos.delete(ouvinte);
  };
}

function mudarAndamento(escopo: string, andamento: Andamento | null) {
  if (andamento) andamentos.set(escopo, andamento);
  else andamentos.delete(escopo);
  for (const ouvinte of [...ouvintesDosAndamentos]) ouvinte();
}

/** A conta e a filial continuam as do comeco do cadastro (vale com a pagina fora, quando o ouvinte dela ja saiu). */
function mesmaConta(impressao: string | null): boolean {
  const [fase, confirmada] = readAuthenticationTransition();
  return fase === 0 && (confirmada === undefined || confirmada === impressao);
}

/** O que nao foi salvo de cada escopo, registrado na casa: a chave do recibo e quem tira o registro. */
const falhasDoCadastro = new Map<string, Map<string, () => void>>();

function guardarFalha(escopo: string, chave: string, soltar: () => void) {
  const doEscopo = falhasDoCadastro.get(escopo) ?? new Map<string, () => void>();
  doEscopo.set(chave, soltar);
  falhasDoCadastro.set(escopo, doEscopo);
}

function soltarFalha(escopo: string, chave: string) {
  const doEscopo = falhasDoCadastro.get(escopo);
  const soltar = doEscopo?.get(chave);
  if (!doEscopo || !soltar) return;
  doEscopo.delete(chave);
  if (!doEscopo.size) falhasDoCadastro.delete(escopo);
  soltar();
}

export type PassoDoImportador = "trazer" | "conferir" | "cadastrar";

export type Leitura = { tipo: "preparando" } | { tipo: "abrindo" } | { tipo: "lendo"; porcento: number } | { tipo: "planilha" };

type CardapioDeAgora = { produtos: Product[]; categorias: Category[] };

/** O cardapio inteiro de agora, sem cache (um nome desligado tambem barra o novo). */
async function lerCardapioDeAgora(token: string | null, signal: AbortSignal): Promise<CardapioDeAgora> {
  const [produtos, categorias] = await Promise.all([
    apiFetch<Product[]>("/products", { token, signal, cache: "no-store" }),
    apiFetch<Category[]>("/categories", { token, signal, cache: "no-store" }),
  ]);
  if (!Array.isArray(produtos) || !Array.isArray(categorias)) throw new Error("cardapio");
  return { produtos, categorias };
}

function guardarRecibos(escopo: string, recibos: ImportAttempt[]): boolean {
  try {
    writeImportJournal(window.sessionStorage, escopo, recibos);
    return true;
  } catch {
    return false;
  }
}

/** Um item do cadastro: o marcado que ainda vai ganhar o recibo (le o cardapio de agora antes) ou o recibo que vai de novo. */
type EntradaDoCadastro = { chave: string; item: ImportRow | null; recibo: ImportAttempt | null };
type EntradaPronta = { chave: string; item: ImportRow | null; recibo: ImportAttempt };

/** O que o cadastro leva da casa e da pagina que o pediu: com isto ele segue sem ela. */
type PedidoDeCadastro = {
  escopo: string;
  token: string | null;
  impressao: string | null;
  categoriasDaLente: readonly CategoriaDoImportador[];
  moedaEmReais: boolean;
  acompanhar: CasaContexto["gravacao"]["acompanhar"];
  registrarFalha: CasaContexto["gravacao"]["registrarFalha"];
  /** A lista de produtos pedida de novo (Produtos mostra o que nasceu). */
  invalidar: () => void;
  textos: { outraMoeda: string; naoPreparou: string; naoGravou: string };
};

/** A pagina que pediu o cadastro, enquanto ela esta na tela. */
type PaginaDoCadastro = {
  naTela: () => boolean;
  recibos: (lista: ImportAttempt[]) => void;
  saindo: (item: ImportRow) => void;
  naoConfirmado: (nome: string) => void;
  erro: (texto: string) => void;
  acabou: (certos: number) => void;
};

/**
 * Cadastra as entradas uma por vez, com o recibo de cada uma gravado ANTES de
 * ela sair deste aparelho, e para no primeiro envio sem confirmacao ("Os
 * proximos nao foram."). Mora fora do gancho: segue com a pagina fora.
 */
async function rodarCadastro(entradas: readonly EntradaDoCadastro[], pedido: PedidoDeCadastro, pagina: PaginaDoCadastro | null): Promise<void> {
  const { escopo } = pedido;
  const naTela = () => pagina !== null && pagina.naTela();
  /* Um cadastro por vez em cada escopo, tambem o de uma visita de antes que ainda corre. */
  if (!entradas.length || andamentos.has(escopo) || authenticationTransitionPending()) {
    if (naTela()) pagina?.acabou(0);
    return;
  }
  const total = entradas.length;
  mudarAndamento(escopo, { feitos: 0, total });
  const controle = new AbortController();
  const sinal = controle.signal;
  /* So a troca de conta ou de filial o para, tambem com a pagina fora: o pedido no ar e abortado. */
  const soltarTroca = onAuthenticationTransition(() => {
    if (!mesmaConta(pedido.impressao)) controle.abort();
  });
  const segue = () => !sinal.aborted;
  let atuais: ImportAttempt[] = [];
  /* Grava a lista de recibos (o cadastro segue gravando com a pagina fora). */
  const gravar = (proximos: ImportAttempt[]) => {
    if (!guardarRecibos(escopo, proximos)) throw new Error(pedido.textos.naoGravou);
    atuais = proximos;
    if (naTela()) pagina?.recibos(proximos);
  };
  /* O que nao foi salvo fica na casa, com um "Tentar de novo" so para todos: manda de novo o que faltou, na ordem. */
  const registrar = (pendentes: readonly EntradaDoCadastro[]) => {
    const tentar = () => rodarCadastro(pendentes, pedido, null);
    for (const entrada of pendentes) {
      const nome = entrada.recibo?.payload.name ?? entrada.item?.name.trim() ?? "";
      guardarFalha(escopo, entrada.chave, pedido.registrarFalha(`trazer:${entrada.chave}`, nome, tentar));
    }
  };
  let prontas: EntradaPronta[] | null = null;
  let indice = 0;
  let certos = 0;
  try {
    await pedido.acompanhar(async () => {
      try {
        atuais = readImportJournal(window.sessionStorage, escopo);
        const novos = entradas.flatMap((entrada) => (entrada.recibo === null && entrada.item ? [entrada.item] : []));
        let ordem: CategoriaDoImportador[] = [];
        if (novos.length) {
          const agora = await lerCardapioDeAgora(pedido.token, sinal);
          if (!segue()) return;
          if (!pedido.moedaEmReais) throw new Error(pedido.textos.outraMoeda);
          ordem = categoriasNaOrdem(pedido.categoriasDaLente, agora.categorias.map((categoria) => ({ id: categoria.id, name: categoria.name })));
          const jaExistem = nomesConhecidos(agora.produtos, atuais);
          for (const item of novos) {
            const recusas = validateImportRow(item, jaExistem, novos);
            if (recusas.length) throw new Error(`${item.name}: ${recusas[0]}`);
          }
        }
        const fila = entradas.flatMap((entrada): EntradaPronta[] => {
          if (entrada.recibo) return [{ ...entrada, recibo: entrada.recibo }];
          if (!entrada.item) return [];
          return [{ ...entrada, recibo: { key: entrada.chave, startedAt: Date.now(), payload: buildImportPayload(entrada.item, ordem), status: "uncertain" } }];
        });
        prontas = fila;
        for (; indice < fila.length; indice += 1) {
          if (!segue()) return;
          const entrada = fila[indice];
          const { recibo } = entrada;
          const existente = atuais.find((outro) => outro.key === recibo.key);
          if (existente?.status === "created") {
            soltarFalha(escopo, recibo.key);
            continue;
          }
          /* O recibo e gravado ANTES de o item sair deste aparelho. */
          if (!existente) gravar([...atuais, recibo]);
          if (entrada.item && naTela()) pagina?.saindo(entrada.item);
          try {
            await createImportedProduct(pedido.token, recibo.payload, recibo.key, sinal);
          } catch {
            if (!segue()) return;
            if (naTela()) {
              /* Na tela, o que ainda nao saiu continua marcado (e rascunho): so o envio sem confirmacao vai a casa. */
              pagina?.naoConfirmado(recibo.payload.name);
              registrar([entrada]);
              return;
            }
            /* Sem a pagina que pediu, o que faltava mandar ganha o recibo (nada do que foi pedido some) e vai a casa junto. */
            const resto = fila.slice(indice);
            const semRecibo = resto.filter((outra) => !atuais.some((guardado) => guardado.key === outra.recibo.key));
            if (semRecibo.length) gravar([...atuais, ...semRecibo.map((outra) => outra.recibo)]);
            registrar(resto);
            return;
          }
          if (!segue()) return;
          gravar(atuais.map((outro) => (outro.key === recibo.key ? { ...outro, status: "created" } : outro)));
          soltarFalha(escopo, recibo.key);
          certos += 1;
          mudarAndamento(escopo, { feitos: certos, total });
        }
      } catch (falha) {
        /* Antes de mandar (o cardapio de agora, a moeda, um nome que passou a existir) ou ao gravar um recibo:
           sem a pagina, o que faltava fica na casa. Na tela, a pagina diz o erro e os itens continuam marcados. */
        if (segue() && !naTela()) registrar(prontas ? prontas.slice(indice) : entradas);
        throw falha;
      }
    });
  } catch (falha) {
    if (segue() && naTela()) pagina?.erro(falha instanceof Error && falha.message ? falha.message : pedido.textos.naoPreparou);
  } finally {
    soltarTroca();
    mudarAndamento(escopo, null);
    /* A lista nova de produtos sai tambem com a pagina fora: Produtos mostra o que nasceu. */
    if (certos > 0) pedido.invalidar();
    if (naTela()) pagina?.acabou(certos);
  }
}

export function useImportacao(escopo: string) {
  const { t } = useTranslation();
  const { token, user } = useAuth();
  const { regionalization } = useBranchSettingsContext();
  const { pode, data, gravacao, rascunhos } = useCasa();
  const cliente = useQueryClient();
  const { acompanhar, registrarFalha } = gravacao;
  const impressao = user ? authorizationFingerprint(user) : null;

  const [passo, setPasso] = useState<PassoDoImportador>("trazer");
  const [fonte, setFonte] = useState("");
  const [itens, setItens] = useState<ImportRow[]>([]);
  const [erro, setErro] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [leitura, setLeitura] = useState<Leitura | null>(null);
  const [previa, setPrevia] = useState<string | null>(null);
  const [recibos, setRecibos] = useState<ImportAttempt[]>([]);
  const [recibosLidos, setRecibosLidos] = useState(false);
  const [sessaoMudou, setSessaoMudou] = useState(false);
  /* O cadastro em curso deste escopo, tenha sido pedido aqui ou numa visita de antes a pagina. */
  const lerAndamento = useCallback(() => andamentos.get(escopo) ?? null, [escopo]);
  const cadastrando = useSyncExternalStore(assinarAndamentos, lerAndamento, lerAndamento);
  /* Este gancho pediu o cadastro que corre: o que ele manda nao e rascunho. */
  const [cadastrandoAqui, setCadastrandoAqui] = useState(false);
  const [feitos, setFeitos] = useState<number | null>(null);
  const [naoConfirmado, setNaoConfirmado] = useState<string | null>(null);

  const vivo = useRef(true);
  /* A leitura (foto ou planilha) e desta pagina: sair a interrompe. O cadastro nao (`rodarCadastro`). */
  const geracao = useRef(0);
  const controle = useRef<AbortController | null>(null);
  const previaAgora = useRef<string | null>(null);

  const comecar = useCallback(() => {
    controle.current?.abort();
    controle.current = new AbortController();
    geracao.current += 1;
    return { vez: geracao.current, sinal: controle.current.signal };
  }, []);
  const valeAinda = (vez: number) => vivo.current && vez === geracao.current && !authenticationTransitionPending();

  const trocarPrevia = (url: string | null) => {
    if (previaAgora.current) URL.revokeObjectURL(previaAgora.current);
    previaAgora.current = url;
    setPrevia(url);
  };

  /* Os recibos desta sessao (sobrevivem a recarregar, nunca passam de uma pessoa ou filial a outra). */
  const lerRecibos = useCallback((): boolean => {
    try {
      setRecibos(readImportJournal(window.sessionStorage, escopo));
      return true;
    } catch {
      return false;
    }
  }, [escopo]);
  useEffect(() => {
    vivo.current = true;
    if (lerRecibos()) setRecibosLidos(true);
    else setErro(t("cardapio.casa.trazer.recibos.naoLidos"));
    return () => {
      /* Sair da pagina interrompe a leitura; o cadastro em curso segue (conceito 4.11). */
      vivo.current = false;
      geracao.current += 1;
      controle.current?.abort();
      if (previaAgora.current) URL.revokeObjectURL(previaAgora.current);
    };
  }, [lerRecibos, t]);

  /* O cadastro de uma visita de antes acabou (ou o "Tentar de novo" da casa): os recibos que ele gravou entram na lista. */
  const emCurso = cadastrando !== null;
  const corriaAntes = useRef(emCurso);
  useEffect(() => {
    const corria = corriaAntes.current;
    corriaAntes.current = emCurso;
    if (corria && !emCurso) lerRecibos();
  }, [emCurso, lerRecibos]);

  /* A conta ou a filial mudou no meio: a sessao acaba (nada do que estava na tela vale para a outra). O cadastro em curso
     para sozinho: ele assina a troca (`rodarCadastro`). */
  useEffect(
    () =>
      onAuthenticationTransition(() => {
        const [fase, digital] = readAuthenticationTransition();
        if (fase === 0 && digital === impressao) return;
        geracao.current += 1;
        controle.current?.abort();
        setSessaoMudou(true);
        setFonte("");
        setItens([]);
        setLeitura(null);
        trocarPrevia(null);
      }),
    [impressao],
  );

  /* O que a pessoa trouxe e ainda nao cadastrou e rascunho: sair pergunta. Enquanto o cadastro daqui
     corre, nao: o que ele manda esta sendo salvo (a casa espera por ele). Depois do cadastro que deu
     certo, so o que continua marcado (os desmarcados ela deixou de fora): "Conferir em Produtos" nao pergunta. */
  const temRascunho = temRascunhoDoImportador({ sessaoMudou, cadastrando: cadastrandoAqui, feitos, itens, fonte });
  const { registrar } = rascunhos;
  useEffect(() => {
    if (!temRascunho) return;
    return registrar("trazer:cardapio", { key: "cardapio.casa.trazer.rascunho" });
  }, [temRascunho, registrar]);

  /* ---------- trazer ---------- */

  const lerArquivo = async (arquivo: File | undefined, foto: boolean) => {
    if (!arquivo || andamentos.has(escopo) || sessaoMudou || authenticationTransitionPending()) return;
    const { vez, sinal } = comecar();
    setErro(null);
    setAviso(null);
    setLeitura(foto ? { tipo: "preparando" } : { tipo: "planilha" });
    try {
      if (foto) {
        trocarPrevia(null);
        validateOcrFile(arquivo);
        /* A previa decodifica o arquivo tambem: o tamanho e conferido antes de criar o endereco. */
        await inspectOcrDimensions(arquivo);
        if (!valeAinda(vez) || sinal.aborted) return;
        trocarPrevia(URL.createObjectURL(arquivo));
        const texto = await recognizeMenuImage(arquivo, {
          signal: sinal,
          onProgress: ({ progress, recognizing }) => {
            if (valeAinda(vez)) setLeitura(recognizing ? { tipo: "lendo", porcento: Math.round(progress * 100) } : { tipo: "abrindo" });
          },
        });
        if (valeAinda(vez)) {
          setFonte(texto);
          setItens([]);
          setFeitos(null);
          setAviso(t("cardapio.casa.trazer.trazer.lida"));
        }
      } else {
        if (!arquivo.size || arquivo.size > IMPORT_LIMITS.textBytes || !/\.(csv|txt)$/i.test(arquivo.name)) throw new Error(t("cardapio.casa.trazer.trazer.planilhaRecusada"));
        const texto = await arquivo.text();
        if (valeAinda(vez)) {
          setFonte(texto);
          setItens([]);
          setFeitos(null);
          setAviso(t("cardapio.casa.trazer.trazer.planilhaLida"));
        }
      }
    } catch (falha) {
      if (valeAinda(vez)) {
        if (foto) trocarPrevia(null);
        setErro(falha instanceof Error && falha.message ? falha.message : t("cardapio.casa.trazer.trazer.naoLeu"));
      }
    } finally {
      if (valeAinda(vez)) setLeitura(null);
    }
  };

  const cancelarLeitura = () => {
    geracao.current += 1;
    controle.current?.abort();
    setLeitura(null);
    trocarPrevia(null);
    setAviso(t("cardapio.casa.trazer.trazer.cancelada"));
  };

  /* Um texto novo e outra leva: o resultado da anterior sai, e o que se traz volta a ser rascunho. */
  const mudarFonte = (texto: string) => {
    setFonte(texto);
    setItens([]);
    setErro(null);
    setFeitos(null);
  };

  /** "Conferir os itens": le o texto com as regras do importador e vai ao passo 2. */
  const conferir = (): boolean => {
    try {
      const lidos = parseMenuImport(fonte);
      setItens(lidos);
      setFeitos(null);
      setErro(null);
      setAviso(null);
      setPasso("conferir");
      return true;
    } catch (falha) {
      setErro(falha instanceof Error && falha.message ? falha.message : t("cardapio.casa.trazer.trazer.naoLeu"));
      return false;
    }
  };

  /* ---------- conferir ---------- */

  const categoriasDaLente = useMemo<CategoriaDoImportador[]>(() => data.categories.map((categoria) => ({ id: categoria.id, name: categoria.name })), [data.categories]);
  const todasAsCategorias = useMemo<CategoriaDoImportador[]>(
    () => categoriasNaOrdem(categoriasDaLente, data.allCategories.map((categoria) => ({ id: categoria.id, name: categoria.name }))),
    [categoriasDaLente, data.allCategories],
  );
  const conhecidos = useMemo(() => nomesConhecidos(data.allProducts, recibos), [data.allProducts, recibos]);
  const naoExiste = t("cardapio.casa.trazer.conferir.categoriaQueNaoExiste");
  const errosDe = useCallback((item: ImportRow) => errosDoItem(item, conhecidos, itens, todasAsCategorias, naoExiste), [conhecidos, itens, todasAsCategorias, naoExiste]);
  const moeda = regionalization?.currency ?? null;
  const moedaEmReais = moeda === "BRL";
  const ocupado = leitura !== null || cadastrando !== null;
  const prontidao = prontidaoDaImportacao(itens, errosDe, { moedaEmReais, recibosLidos, podeCriar: pode.editar && !sessaoMudou, ocupado });

  const mudarLinha = (id: string, mudanca: Partial<ImportRow>) => {
    setItens((antes) => antes.map((item) => (item.id === id ? mudarItem(item, mudanca) : item)));
    setFeitos(null);
  };

  /* ---------- cadastrar ---------- */

  const cadastrar = async (repetir?: ImportAttempt) => {
    /* Um cadastro por vez em cada escopo, tambem o de uma visita de antes que ainda corre. */
    if (andamentos.has(escopo) || !pode.editar || sessaoMudou || authenticationTransitionPending() || !recibosLidos) return;
    if (!repetir && !prontidao.pronto) return;
    if (repetir && !canRetryImportAttempt(repetir)) return;
    const entradas: EntradaDoCadastro[] = repetir
      ? [{ chave: repetir.key, item: null, recibo: repetir }]
      : prontidao.marcados.map((item) => ({ chave: crypto.randomUUID(), item, recibo: null }));
    setCadastrandoAqui(true);
    setErro(null);
    setNaoConfirmado(null);
    setFeitos(null);
    await rodarCadastro(
      entradas,
      {
        escopo,
        token,
        impressao,
        categoriasDaLente,
        moedaEmReais,
        acompanhar,
        registrarFalha,
        invalidar: () => void cliente.invalidateQueries({ queryKey: ["products"] }),
        textos: {
          outraMoeda: t("cardapio.casa.trazer.cadastrar.outraMoeda"),
          naoPreparou: t("cardapio.casa.trazer.cadastrar.naoPreparou"),
          naoGravou: t("cardapio.casa.trazer.recibos.naoGravou"),
        },
      },
      {
        naTela: () => vivo.current,
        recibos: setRecibos,
        saindo: (item) => setItens((antes) => antes.filter((outro) => outro.id !== item.id)),
        naoConfirmado: setNaoConfirmado,
        erro: setErro,
        acabou: (certos) => {
          setCadastrandoAqui(false);
          if (certos > 0) setFeitos(certos);
        },
      },
    );
  };

  /* Tudo o que foi trazido nasceu: o texto de origem deixa de ser rascunho. */
  useEffect(() => {
    if (feitos !== null && feitos > 0 && itens.length === 0) setFonte("");
  }, [feitos, itens.length]);

  return {
    passo,
    setPasso,
    fonte,
    mudarFonte,
    itens,
    mudarLinha,
    erro,
    aviso,
    leitura,
    previa,
    recibos,
    recibosLidos,
    sessaoMudou,
    cadastrando,
    feitos,
    naoConfirmado,
    moeda,
    moedaEmReais,
    ocupado,
    prontidao,
    errosDe,
    categoriasDaLente,
    /** Todas as categorias, as da lente primeiro (a ordem em que o nome e procurado). */
    categorias: todasAsCategorias,
    lerArquivo,
    cancelarLeitura,
    conferir,
    cadastrar,
    podeRepetir: (recibo: ImportAttempt) => canRetryImportAttempt(recibo),
  };
}

export type SessaoDeImportacao = ReturnType<typeof useImportacao>;
