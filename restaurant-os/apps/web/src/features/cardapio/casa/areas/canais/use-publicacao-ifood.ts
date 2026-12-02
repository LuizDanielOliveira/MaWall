import { useCallback, useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "../../../../../auth/use-auth";
import { api, type CatalogPublicationPreview, type CatalogPublicationResult } from "../../../../../lib/api";
import { authenticationTransitionPending } from "../../../../../lib/authorization-session";
import { isCatalogPlanExpired } from "../../../../../lib/catalog-publication-ui";
import { useCasa } from "../../casa-contexto";
import type { ConexaoDaCasa } from "../../casa-dados";
import { CATALOG_PLAN_TTL_MS, conflitoDaPublicacao, ritualDaPublicacao, type ConflitoDaPublicacao, type RitualDaPublicacao } from "./publicacao";

/*
 * PUBLICAR NO iFOOD (conceito 4.8), a logica do `CatalogPublicationPanel` de
 * Integracoes em gancho, com a pele da casa por cima:
 *   - o plano le o iFood AO VIVO (OAuth e paginacao, sujeito a 429): SO SAI POR
 *     ACAO EXPLICITA (`lerPlano`, o "Ver o que muda"), nunca ao montar nem ao
 *     desenhar; a chave e a de Integracoes (["integration-catalog-preview",
 *     publicId], fora da raiz ["integrations"], que outras acoes invalidam);
 *   - o plano vale 5 minutos (`isCatalogPlanExpired`, com um tique de 20 s):
 *     vencido, o ritual some ate ler de novo; leitura nova zera o codigo e os
 *     reconhecimentos (eles valiam para os numeros de antes), o motivo fica.
 *     No cache ele nunca envelhece sozinho (quem diz que venceu e o carimbo):
 *     so o gesto le de novo, e o plano invalidado (trazer do iFood mudou o
 *     cardapio) some da tela sem ler o iFood; nada aqui apaga a consulta
 *     observada (o React Query deixaria um relogio de 5 minutos orfao);
 *   - publicar passa pela casa (`gravacao.acompanhar`), nunca numa troca de
 *     login, e manda o codigo, o motivo e a assinatura do plano lido;
 *   - o resultado e o da resposta do servidor, item por item, e fica guardado
 *     na visita (`ultimaPublicacao`), com o momento em que saiu
 *     (`publicadaEm`): o "Ver se chegou" de uma mudanca feita antes dele volta
 *     a ele (o de uma mudanca depois dele vai a "Sem confirmacao");
 *   - o 409 e a confirmacao de identidade viram o conflito do ritual.
 * Comentario sem acento (catraca de i18n).
 */

const TIQUE_MS = 20_000;

/* O resultado da ultima publicacao de cada conexao nesta visita ao painel. */
const ULTIMAS = new Map<string, CatalogPublicationResult>();
/* Quando ela saiu, no relogio do navegador (o mesmo das mudancas do historico). */
const SAIDAS = new Map<string, number>();

export function ultimaPublicacao(publicId: string): CatalogPublicationResult | null {
  return ULTIMAS.get(publicId) ?? null;
}

/**
 * O momento em que a ultima publicacao desta visita saiu (ms): ela levou o
 * cardapio daquele momento, e so responde ao "Ver se chegou" de uma mudanca
 * feita antes dela (`resultadoResponde`).
 */
export function publicadaEm(publicId: string): number | null {
  return SAIDAS.get(publicId) ?? null;
}

export function chaveDoPlano(publicId: string): readonly unknown[] {
  return ["integration-catalog-preview", publicId];
}

export type PublicacaoIfood = {
  /** A pessoa pediu para ler nesta montagem. */
  aberto: boolean;
  previa: CatalogPublicationPreview | null;
  lendo: boolean;
  erroDaLeitura: unknown;
  /** Quando o plano na tela foi lido (ms); 0 sem plano. */
  lidoEm: number;
  vencido: boolean;
  confirmacao: string;
  setConfirmacao: (valor: string) => void;
  motivo: string;
  setMotivo: (valor: string) => void;
  cientes: { variacao: boolean; casa: boolean };
  marcarCiente: (risco: "variacao" | "casa", ciente: boolean) => void;
  publicando: boolean;
  erro: unknown;
  conflito: ConflitoDaPublicacao;
  ritual: RitualDaPublicacao;
  resultado: CatalogPublicationResult | null;
  lerPlano: () => void;
  publicar: () => Promise<boolean>;
};

export function usePublicacaoIfood(conexao: Pick<ConexaoDaCasa, "publicId" | "provedor" | "papel">): PublicacaoIfood {
  const { token } = useAuth();
  const { pode, gravacao } = useCasa();
  const cliente = useQueryClient();
  const publicId = conexao.publicId;
  const [aberto, setAberto] = useState(false);
  const [confirmacao, setConfirmacao] = useState("");
  const [motivo, setMotivo] = useState("");
  const [cientes, setCientes] = useState({ variacao: false, casa: false });
  const [agora, setAgora] = useState(() => Date.now());
  const [publicando, setPublicando] = useState(false);
  const [erro, setErro] = useState<unknown>(null);
  const [resultado, setResultado] = useState<CatalogPublicationResult | null>(() => ultimaPublicacao(publicId));

  const ler = Boolean(token) && pode.ver && pode.verConfig;
  const plano = useQuery({
    queryKey: chaveDoPlano(publicId),
    queryFn: () => api.integrationCatalogPreview(token as string, publicId),
    enabled: aberto && ler,
    staleTime: Number.POSITIVE_INFINITY,
    gcTime: CATALOG_PLAN_TTL_MS,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    retry: false,
  });

  /* So o plano lido nesta montagem vale: o do cache, sem o gesto, nao aparece;
     relendo ou invalidado, nenhum numero velho fica na tela. */
  const previa = aberto && !plano.isFetching && !plano.isStale ? (plano.data ?? null) : null;
  const lidoEm = previa ? plano.dataUpdatedAt : 0;

  /* O carimbo so vence com o tempo passando: sem o tique, a tela ofereceria publicar sobre uma leitura velha. */
  useEffect(() => {
    if (!aberto) return undefined;
    const relogio = window.setInterval(() => setAgora(Date.now()), TIQUE_MS);
    return () => window.clearInterval(relogio);
  }, [aberto]);

  /* Leitura nova descreve outra loja: o codigo e os reconhecimentos valiam para os numeros de antes. */
  useEffect(() => {
    setConfirmacao("");
    setCientes({ variacao: false, casa: false });
  }, [lidoEm]);

  const vencido = previa !== null && isCatalogPlanExpired(lidoEm, agora);
  const conflito = conflitoDaPublicacao(erro);
  const inutil = vencido || conflito === "mudou" || conflito === "semConfirmacao";
  const travada = !(conexao.provedor === "ifood" && conexao.papel === "publica");

  const ritual = useMemo(
    () =>
      ritualDaPublicacao({
        previa,
        publicId,
        confirmacao,
        motivo,
        cientes,
        pendente: publicando,
        inutil,
        travada,
        permitido: pode.canais && pode.ver,
      }),
    [previa, publicId, confirmacao, motivo, cientes, publicando, inutil, travada, pode.canais, pode.ver],
  );

  const { refetch } = plano;
  const lerPlano = useCallback(() => {
    if (!ler) return;
    setErro(null);
    setConfirmacao("");
    setCientes({ variacao: false, casa: false });
    setAgora(Date.now());
    if (aberto) {
      void refetch();
      return;
    }
    /* O que o cache guardou de outra leitura nao vale como a desta: zera (a consulta esta desligada, nada e lido) e le de novo. */
    void cliente.resetQueries({ queryKey: chaveDoPlano(publicId), exact: true });
    setAberto(true);
  }, [ler, aberto, refetch, cliente, publicId]);

  const marcarCiente = useCallback((risco: "variacao" | "casa", ciente: boolean) => setCientes((antes) => ({ ...antes, [risco]: ciente })), []);

  const { acompanhar } = gravacao;
  const publicar = useCallback(async () => {
    if (!ritual.podePublicar || publicando || !previa || !token) return false;
    if (authenticationTransitionPending()) return false;
    setPublicando(true);
    setErro(null);
    const saiu = Date.now();
    try {
      const feito = await acompanhar(() =>
        api.publishIntegrationCatalog(token, publicId, { confirm: confirmacao.trim(), reason: motivo.trim(), planFingerprint: previa.planFingerprint }),
      );
      ULTIMAS.set(publicId, feito);
      SAIDAS.set(publicId, saiu);
      setResultado(feito);
      /* O plano descrevia o iFood ANTES da escrita: deixa-lo na tela convidaria a publicar de novo. */
      setAberto(false);
      void cliente.invalidateQueries({ queryKey: chaveDoPlano(publicId), exact: true, refetchType: "none" });
      setConfirmacao("");
      setMotivo("");
      setCientes({ variacao: false, casa: false });
      void cliente.invalidateQueries({ queryKey: ["catalog-command-resolutions", publicId] });
      return true;
    } catch (falha) {
      setErro(falha);
      void cliente.invalidateQueries({ queryKey: ["catalog-command-resolutions", publicId] });
      return false;
    } finally {
      setPublicando(false);
    }
  }, [ritual.podePublicar, publicando, previa, token, acompanhar, publicId, confirmacao, motivo, cliente]);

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
    publicando,
    erro,
    conflito,
    ritual,
    resultado,
    lerPlano,
    publicar,
  };
}
