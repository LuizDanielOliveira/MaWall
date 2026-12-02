import { useCallback, useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "../../../../../auth/use-auth";
import { api, type CatalogImportPreview, type CatalogImportResult } from "../../../../../lib/api";
import { authenticationTransitionPending } from "../../../../../lib/authorization-session";
import { isImportPlanExpired, providerSupportsCatalogImport } from "../../../../../lib/catalog-import-ui";
import { PRODUCTS_KEY } from "../../../hooks/use-cardapio-data";
import { useCasa } from "../../casa-contexto";
import type { ConexaoDaCasa } from "../../casa-dados";
import { chaveDoPlano } from "./use-publicacao-ifood";
import { chaveDosPrecos } from "./use-preco-no-canal";
import { IMPORT_PLAN_TTL_MS, conflitoDaImportacao, ritualDaImportacao, type RitualDaImportacao } from "./trazer";

/*
 * TRAZER DO iFOOD (conceito 4.8), a logica do `CatalogImportPanel` de
 * Integracoes em gancho: o mesmo ritual da publicacao (conferir, riscos,
 * confirmar) com a praca dos produtos novos.
 *   - o plano le o iFood AO VIVO: so sai por acao explicita (`lerPlano`), com
 *     a chave de Integracoes (["integration-catalog-import-preview", publicId]);
 *     vale 5 minutos; leitura nova zera o codigo e os reconhecimentos;
 *   - as pracas sao as do cardapio que a casa ja tem (as ligadas contam);
 *   - trazer escreve no NOSSO cardapio, de uma vez so: passa pela casa
 *     (`gravacao.acompanhar`), trava pelas acoes da casa os produtos que o
 *     plano completa ou vincula, nunca numa troca de login, e depois le de
 *     novo o cardapio, os precos do canal e o plano de publicacao (que ficou
 *     velho com os produtos novos);
 *   - o resultado e o da resposta do servidor.
 * Comentario sem acento (catraca de i18n).
 */

const TIQUE_MS = 20_000;

const ULTIMAS = new Map<string, CatalogImportResult>();

export function chaveDaImportacao(publicId: string): readonly unknown[] {
  return ["integration-catalog-import-preview", publicId];
}

export type TrazerDoIfood = {
  aberto: boolean;
  previa: CatalogImportPreview | null;
  lendo: boolean;
  erroDaLeitura: unknown;
  lidoEm: number;
  vencido: boolean;
  confirmacao: string;
  setConfirmacao: (valor: string) => void;
  motivo: string;
  setMotivo: (valor: string) => void;
  cientes: { casa: boolean; nome: boolean };
  marcarCiente: (risco: "casa" | "nome", ciente: boolean) => void;
  praca: string;
  setPraca: (id: string) => void;
  pracasLigadas: readonly { id: string; name: string }[];
  trazendo: boolean;
  erro: unknown;
  conflito: "mudou" | "confirmar" | null;
  ritual: RitualDaImportacao;
  resultado: CatalogImportResult | null;
  /** O iFood desta conexao sabe mandar o cardapio para ca. */
  suportado: boolean;
  lerPlano: () => void;
  trazer: () => Promise<boolean>;
};

export function useTrazerDoIfood(conexao: Pick<ConexaoDaCasa, "publicId" | "provedor" | "papel">): TrazerDoIfood {
  const { token } = useAuth();
  const { pode, gravacao, data, actions } = useCasa();
  const cliente = useQueryClient();
  const publicId = conexao.publicId;
  const [aberto, setAberto] = useState(false);
  const [confirmacao, setConfirmacao] = useState("");
  const [motivo, setMotivo] = useState("");
  const [cientes, setCientes] = useState({ casa: false, nome: false });
  const [praca, setPraca] = useState("");
  const [agora, setAgora] = useState(() => Date.now());
  const [trazendo, setTrazendo] = useState(false);
  const [erro, setErro] = useState<unknown>(null);
  const [resultado, setResultado] = useState<CatalogImportResult | null>(() => ULTIMAS.get(publicId) ?? null);

  const suportado = conexao.provedor === "ifood" && providerSupportsCatalogImport("ifood");
  const ler = Boolean(token) && pode.ver && pode.verConfig && suportado;
  const plano = useQuery({
    queryKey: chaveDaImportacao(publicId),
    queryFn: () => api.integrationCatalogImportPreview(token as string, publicId),
    enabled: aberto && ler,
    staleTime: Number.POSITIVE_INFINITY,
    gcTime: IMPORT_PLAN_TTL_MS,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    retry: false,
  });
  /* Como o plano de publicar: so o lido nesta montagem, nunca relendo nem invalidado. */
  const previa = aberto && !plano.isFetching && !plano.isStale ? (plano.data ?? null) : null;
  const lidoEm = previa ? plano.dataUpdatedAt : 0;

  useEffect(() => {
    if (!aberto) return undefined;
    const relogio = window.setInterval(() => setAgora(Date.now()), TIQUE_MS);
    return () => window.clearInterval(relogio);
  }, [aberto]);

  useEffect(() => {
    setConfirmacao("");
    setCientes({ casa: false, nome: false });
  }, [lidoEm]);

  const pracasLigadas = useMemo(() => data.stations.filter((estacao) => estacao.isActive).map((estacao) => ({ id: estacao.id, name: estacao.name })), [data.stations]);
  /* A praca escolhida que saiu (desligada noutro lugar) deixa de valer. */
  const pracaValida = pracasLigadas.some((estacao) => estacao.id === praca) ? praca : "";

  const vencido = previa !== null && isImportPlanExpired(lidoEm, agora);
  const conflito = conflitoDaImportacao(erro);
  const inutil = vencido || conflito === "mudou";
  const travada = conexao.papel !== "publica";

  const ritual = useMemo(
    () =>
      ritualDaImportacao({
        previa,
        publicId,
        confirmacao,
        motivo,
        cientes,
        praca: pracaValida,
        pracasLigadas: pracasLigadas.length,
        pendente: trazendo,
        inutil,
        travada,
        permitido: pode.canais && pode.ver,
      }),
    [previa, publicId, confirmacao, motivo, cientes, pracaValida, pracasLigadas.length, trazendo, inutil, travada, pode.canais, pode.ver],
  );

  const { refetch } = plano;
  const lerPlano = useCallback(() => {
    if (!ler) return;
    setErro(null);
    setConfirmacao("");
    setCientes({ casa: false, nome: false });
    setAgora(Date.now());
    if (aberto) {
      void refetch();
      return;
    }
    void cliente.resetQueries({ queryKey: chaveDaImportacao(publicId), exact: true });
    setAberto(true);
  }, [ler, aberto, refetch, cliente, publicId]);

  const marcarCiente = useCallback((risco: "casa" | "nome", ciente: boolean) => setCientes((antes) => ({ ...antes, [risco]: ciente })), []);

  const { acompanhar } = gravacao;
  const trazer = useCallback(async () => {
    if (!ritual.podeTrazer || trazendo || !previa || !token) return false;
    if (authenticationTransitionPending()) return false;
    /* Os produtos que ja existem e o plano completa ou vincula mudam por fora das acoes: travam ate a resposta. */
    const mexidos = [
      ...new Set(previa.plan.items.flatMap((item) => (item.localProductId && item.action !== "CREATE" && item.action !== "UNCHANGED" ? [item.localProductId] : []))),
    ].filter((id) => !actions.isPending(id));
    if (mexidos.length) actions.lock(mexidos, true);
    setTrazendo(true);
    setErro(null);
    try {
      const feito = await acompanhar(() =>
        api.importIntegrationCatalog(token, publicId, {
          confirm: confirmacao.trim(),
          reason: motivo.trim(),
          planFingerprint: previa.planFingerprint,
          ...(pracaValida ? { kitchenStationId: pracaValida } : {}),
        }),
      );
      ULTIMAS.set(publicId, feito);
      setResultado(feito);
      setAberto(false);
      void cliente.invalidateQueries({ queryKey: chaveDaImportacao(publicId), exact: true, refetchType: "none" });
      /* O plano de publicacao ficou velho (os produtos novos mudam o que ele diria): sai da tela, sem ler o iFood. */
      void cliente.invalidateQueries({ queryKey: chaveDoPlano(publicId), exact: true, refetchType: "none" });
      setConfirmacao("");
      setMotivo("");
      setCientes({ casa: false, nome: false });
      void Promise.all([
        cliente.invalidateQueries({ queryKey: PRODUCTS_KEY }),
        cliente.invalidateQueries({ queryKey: ["categories"] }),
        cliente.invalidateQueries({ queryKey: ["modifier-groups"] }),
        cliente.invalidateQueries({ queryKey: chaveDosPrecos(publicId) }),
      ]);
      return true;
    } catch (falha) {
      setErro(falha);
      return false;
    } finally {
      if (mexidos.length) actions.lock(mexidos, false);
      setTrazendo(false);
    }
  }, [ritual.podeTrazer, trazendo, previa, token, actions, acompanhar, publicId, confirmacao, motivo, pracaValida, cliente]);

  return {
    aberto,
    previa,
    lendo: aberto && plano.isFetching,
    erroDaLeitura: aberto && !plano.isFetching && plano.isError ? plano.error : null,
    lidoEm,
    vencido,
    confirmacao,
    setConfirmacao,
    motivo,
    setMotivo,
    cientes,
    marcarCiente,
    praca: pracaValida,
    setPraca,
    pracasLigadas,
    trazendo,
    erro,
    conflito,
    ritual,
    resultado,
    suportado,
    lerPlano,
    trazer,
  };
}
