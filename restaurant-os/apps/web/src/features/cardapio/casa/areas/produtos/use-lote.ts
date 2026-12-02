import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { Product } from "../../../../../lib/api";
import type { ManyAction } from "../../../hooks/use-bulk-actions";
import { bulkItems, splitForBulk, type ServerBulkAction } from "../../../model/lote";
import { useCasa } from "../../casa-contexto";
import { lerRegua, previaDaRegua, type ItemDaRegua, type PreviaDaRegua, type Regua } from "./regua";
import type { FatoDoProduto } from "./filtros";
import type { ListaDeProdutos } from "./use-produtos";

/*
 * O LOTE DE PRODUTOS (conceito 4.2, "Selecionar"): quem esta marcado, a regua
 * do preco com a previa, o resultado do ultimo lote e o "saiu da selecao".
 * As acoes sao as da casa (`bulk.runServer` para pausar, voltar e tirar;
 * `bulk.runMany` para preco, categoria, praca e "Por de volta"); aqui so se
 * guarda quem foi, quem ficou e por que.
 *   - Quem deu certo sai da selecao; quem falhou continua marcado (a recusa
 *     do servidor fica na casa, `bulk.errorOf`).
 *   - Um marcado que sai do filtro sai da selecao, com a conta (A13). O lote
 *     que roda nao conta: a lista rele no meio e o resultado decide.
 *   - O resultado guarda o `updatedAt` de antes de cada falho: depois da
 *     releitura, quem mudou no servidor e "alguem mudou agora; confira."
 * Comentario sem acento (catraca de i18n).
 */

export type AcaoDoLote = ServerBulkAction | ManyAction;

const DO_SERVIDOR: ReadonlySet<AcaoDoLote> = new Set<AcaoDoLote>(["pause", "resume", "deactivate"]);

/* O que chega ao iFood (o diario de comandos leva): a pausa, a venda, o preco e o cardapio. */
const AO_CANAL: ReadonlySet<AcaoDoLote> = new Set<AcaoDoLote>(["pause", "resume", "deactivate", "price", "restore"]);

/** O lote desta acao vai ao canal: o resultado ganha "Ver se chegou". */
export function vaiAoCanal(acao: AcaoDoLote): boolean {
  return AO_CANAL.has(acao);
}

export type FalhoDoLote = { id: string; nome: string; antes: string };

export type OpcoesDoLote = { valor?: (produto: Product) => number | string | null; alvo?: string };

export type ResultadoDoLote = {
  acao: AcaoDoLote;
  /** Quando o lote comecou (acha a entrada dele no historico). */
  desde: number;
  /** Quantos precisavam mudar e mudaram. */
  feitos: number;
  /** Quantos precisavam mudar (os ja iguais nao contam). */
  total: number;
  falhos: readonly FalhoDoLote[];
  /** A frase do servidor para o primeiro falho. */
  motivo: string | null;
  /** Fora do cardapio: o lote do servidor nao mexe neles. */
  pulados: number;
  /** O nome da categoria ou da praca de destino. */
  alvo: string | null;
};

export type Lote = {
  selecionando: boolean;
  marcados: ReadonlySet<string>;
  /** Os fatos dos marcados, na ordem da lista. */
  fatosMarcados: readonly FatoDoProduto[];
  resultado: ResultadoDoLote | null;
  /** Quantos sairam da selecao por sair do filtro (A13), ate a proxima marca. */
  sairam: number;
  rodando: boolean;
  entrar(): void;
  /** "Limpar selecao": desmarca, esquece as recusas e sai do modo. */
  sair(): void;
  marcar(ids: readonly string[], marcado: boolean): void;
  /** O lote da selecao: quem deu certo sai dela, o resultado fica na barra. */
  rodar(acao: AcaoDoLote, produtos: readonly Product[], opcoes?: OpcoesDoLote): Promise<boolean>;
  /** O lote de fora da selecao ("Pausar os 12" da praca): so o resultado, quem chama mostra. */
  executar(acao: AcaoDoLote, produtos: readonly Product[], opcoes?: OpcoesDoLote): Promise<{ resultado: ResultadoDoLote; manter: readonly string[] } | null>;
  regua: Regua | null;
  setRegua(regua: Regua | null): void;
  previa: PreviaDaRegua;
};

export function useLote(lista: ListaDeProdutos): Lote {
  const { bulk, coluna } = useCasa();
  const queryClient = useQueryClient();
  const [selecionando, setSelecionando] = useState(false);
  const [marcados, setMarcados] = useState<ReadonlySet<string>>(() => new Set());
  const [resultado, setResultado] = useState<ResultadoDoLote | null>(null);
  const [sairam, setSairam] = useState(0);
  const [rodando, setRodando] = useState(false);
  const [regua, setReguaCrua] = useState<Regua | null>(null);
  const emCurso = useRef(false);

  const visiveis = useMemo(() => new Set(lista.visiveis.map((fato) => fato.produto.id)), [lista.visiveis]);

  /* A13: o marcado que sai do filtro sai da selecao (nunca no meio de um lote). */
  useEffect(() => {
    if (emCurso.current || !marcados.size) return;
    const fora = [...marcados].filter((id) => !visiveis.has(id));
    if (!fora.length) return;
    setMarcados(new Set([...marcados].filter((id) => visiveis.has(id))));
    setSairam(fora.length);
  }, [marcados, visiveis]);

  const fatosMarcados = useMemo(() => lista.visiveis.filter((fato) => marcados.has(fato.produto.id)), [lista.visiveis, marcados]);

  const entrar = useCallback(() => setSelecionando(true), []);

  const sair = useCallback(() => {
    bulk.clearErrors([...marcados]);
    setMarcados(new Set());
    setResultado(null);
    setSairam(0);
    setReguaCrua(null);
    setSelecionando(false);
  }, [bulk, marcados]);

  const marcar = useCallback((ids: readonly string[], marcado: boolean) => {
    setMarcados((antes) => {
      const depois = new Set(antes);
      for (const id of ids) {
        if (marcado) depois.add(id);
        else depois.delete(id);
      }
      return depois;
    });
    setSelecionando(true);
    setResultado(null);
    setSairam(0);
  }, []);

  const executar = useCallback<Lote["executar"]>(
    async (acao, produtos, opcoes = {}) => {
      if (emCurso.current || !produtos.length) return null;
      const doServidor = DO_SERVIDOR.has(acao);
      /* Os que precisam mudar (a conta do lote da casa: os ja iguais ficam de fora). */
      const alvos = doServidor ? splitForBulk(produtos) : { targets: [...produtos], skipped: [] as Product[] };
      const itens = bulkItems(alvos.targets, acao, opcoes.valor);
      const antes = new Map(produtos.map((produto) => [produto.id, produto.updatedAt]));
      const desde = Date.now();
      emCurso.current = true;
      setRodando(true);
      try {
        const saida = doServidor
          ? await bulk.runServer(acao as ServerBulkAction, produtos)
          : await bulk.runMany(acao as ManyAction, produtos, opcoes.valor, opcoes.alvo);
        if (!saida) return null;
        const pulados = new Set(alvos.skipped.map((produto) => produto.id));
        const mudariam = new Set(itens.map((item) => item.productId));
        const falhos = saida.keepIds
          .filter((id) => !pulados.has(id) && mudariam.has(id))
          .map((id) => {
            const produto = produtos.find((item) => item.id === id);
            return { id, nome: produto?.name ?? "", antes: antes.get(id) ?? "" };
          });
        /* O motivo e a frase DESTE lote (a linha "bad" do gancho). O `bulk.errorOf`
           daqui e o retrato de antes do `await`: na 2a falha do mesmo produto ele
           devolveria a recusa velha. */
        const motivoDoGancho = saida.lines.find((linha) => linha.tone === "bad")?.params?.reason;
        const motivo = typeof motivoDoGancho === "string" && motivoDoGancho ? motivoDoGancho : null;
        /* Sem nenhum feito a casa nao rele: e a releitura que diz se alguem mudou o falho. */
        if (falhos.length && falhos.length === itens.length) void queryClient.invalidateQueries({ queryKey: ["products"] });
        return {
          resultado: {
            acao,
            desde,
            feitos: itens.length - falhos.length,
            total: itens.length,
            falhos,
            motivo,
            pulados: pulados.size,
            alvo: opcoes.alvo ?? null,
          },
          manter: saida.keepIds,
        };
      } finally {
        emCurso.current = false;
        setRodando(false);
      }
    },
    [bulk, queryClient],
  );

  const rodar = useCallback<Lote["rodar"]>(
    async (acao, produtos, opcoes) => {
      const feito = await executar(acao, produtos, opcoes);
      if (!feito) return false;
      setResultado(feito.resultado);
      setMarcados(new Set(feito.manter));
      setSairam(0);
      return feito.resultado.falhos.length === 0;
    },
    [executar],
  );

  /* A regua so mexe nos marcados; a previa vai ao celular ("Previa - ainda nao salvo"). */
  const itensDaRegua = useMemo<ItemDaRegua[]>(
    () => fatosMarcados.map((fato) => ({ id: fato.produto.id, nome: fato.produto.name, antes: fato.produto.priceCents, montado: fato.montado })),
    [fatosMarcados],
  );
  const leitura = useMemo(() => (regua ? lerRegua(regua) : null), [regua]);
  const previa = useMemo(() => previaDaRegua(itensDaRegua, leitura ?? { tipo: "vazia" }), [itensDaRegua, leitura]);
  const { setPrevia } = coluna;
  /* So escreve na casa quando o CONTEUDO da previa muda (os pares produto e
     preco), nunca pela identidade: escrever na casa desenha a casa de novo, e
     uma previa recalculada com os mesmos precos voltaria a escrever (o laco). */
  const assinatura = regua && previa.precos.size ? [...previa.precos].map(([id, centavos]) => `${id}:${centavos}`).join("|") : "";
  const precosAgora = useRef(previa.precos);
  precosAgora.current = previa.precos;
  const pusPrevia = useRef(false);
  useEffect(() => {
    const valor = assinatura ? { origem: "lote" as const, precos: precosAgora.current } : null;
    if (!valor && !pusPrevia.current) return;
    pusPrevia.current = valor !== null;
    setPrevia(valor);
  }, [assinatura, setPrevia]);
  useEffect(
    () => () => {
      if (pusPrevia.current) setPrevia(null);
      pusPrevia.current = false;
    },
    [setPrevia],
  );

  const setRegua = useCallback((nova: Regua | null) => setReguaCrua(nova), []);

  return {
    selecionando,
    marcados,
    fatosMarcados,
    resultado,
    sairam,
    rodando,
    entrar,
    sair,
    marcar,
    rodar,
    executar,
    regua,
    setRegua,
    previa,
  };
}
