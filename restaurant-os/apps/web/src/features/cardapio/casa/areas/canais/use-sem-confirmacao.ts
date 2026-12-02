import { useCallback, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "../../../../../auth/use-auth";
import { api, type CatalogUncertainCommand } from "../../../../../lib/api";
import { authenticationTransitionPending } from "../../../../../lib/authorization-session";
import { useCasa } from "../../casa-contexto";
import { corpoDaResolucao, type RascunhoDaResolucao } from "./sem-confirmacao";

/*
 * SEM CONFIRMACAO (conceito 4.8), a logica do `CatalogCommandResolutionPanel`
 * de Integracoes em gancho: as alteracoes do cardapio que foram ao iFood e
 * ficaram sem resposta definitiva, pagina por pagina, com a chave de
 * Integracoes (["catalog-command-resolutions", publicId, pagina]).
 *   - ler pede settings.manage e product.view; registrar pede tambem
 *     product.manage (sem ela, a lista e so leitura);
 *   - registrar passa pela casa (`gravacao.acompanhar`), nunca numa troca de
 *     login, com a chave de idempotencia do rascunho (o mesmo rascunho repete a
 *     mesma resposta) e as revisoes que o servidor confere;
 *   - registrar nunca reenvia o comando: so encerra a tentativa aqui;
 *   - a recusa de registrar e falha da casa (`gravacao.registrarFalha`, com a
 *     chave de `chaveDaFalhaDoRegistro`), registrada pela tela que a mostra
 *     (SemConfirmacao.tsx).
 * O 409 da publicacao ("Uma alteracao anterior ainda esta sem confirmacao")
 * aponta para ca.
 * Comentario sem acento (catraca de i18n).
 */

export function chaveDasPendencias(publicId: string, pagina?: number): readonly unknown[] {
  return pagina === undefined ? ["catalog-command-resolutions", publicId] : ["catalog-command-resolutions", publicId, pagina];
}

/** A chave da falha do registro de uma alteracao sem confirmacao ("canal:CONEXAO:comando:ID"). */
export function chaveDaFalhaDoRegistro(publicId: string, comandoId: string): string {
  return `canal:${publicId}:comando:${comandoId}`;
}

/** Uma chave de idempotencia nova (o navegador sem `randomUUID` usa o relogio e o acaso). */
function novaChave(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") return crypto.randomUUID();
  return `cardapio-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

export type SaidaDaResolucao = { ok: true; conclusao: "APPLIED" | "NOT_APPLIED" } | { ok: false; erro: unknown };

export type SemConfirmacao = {
  podeLer: boolean;
  podeResolver: boolean;
  itens: readonly CatalogUncertainCommand[];
  revisao: number;
  pagina: number;
  temMais: boolean;
  lendo: boolean;
  falhou: boolean;
  erroDaLeitura: unknown;
  setPagina: (pagina: number) => void;
  reler: () => void;
  /** A chave de idempotencia deste rascunho: muda quando o rascunho muda. */
  novaTentativa: () => void;
  resolver: (comando: CatalogUncertainCommand, rascunho: RascunhoDaResolucao) => Promise<SaidaDaResolucao>;
};

export function useSemConfirmacao(publicId: string | null): SemConfirmacao {
  const { token } = useAuth();
  const { pode, gravacao } = useCasa();
  const cliente = useQueryClient();
  const [pagina, setPagina] = useState(1);
  const [chave, setChave] = useState(novaChave);
  const podeLer = Boolean(token && publicId) && pode.editarConfig && pode.ver;
  const podeResolver = podeLer && pode.editar;
  const consulta = useQuery({
    queryKey: chaveDasPendencias(publicId ?? "", pagina),
    queryFn: () => api.catalogUncertainCommands(token as string, publicId as string, pagina),
    enabled: podeLer,
  });
  const dados = podeLer ? consulta.data : undefined;

  const { refetch } = consulta;
  const reler = useCallback(() => {
    if (podeLer) void refetch();
  }, [podeLer, refetch]);

  const novaTentativa = useCallback(() => setChave(novaChave()), []);

  const { acompanhar } = gravacao;
  const revisao = dados?.executionRevision ?? 0;
  const resolver = useCallback(
    async (comando: CatalogUncertainCommand, rascunho: RascunhoDaResolucao): Promise<SaidaDaResolucao> => {
      const corpo = corpoDaResolucao(comando, revisao, rascunho);
      if (!corpo || !podeResolver || !token || !publicId) return { ok: false, erro: null };
      if (authenticationTransitionPending()) return { ok: false, erro: null };
      try {
        const feito = await acompanhar(() => api.resolveCatalogCommand(token, publicId, comando.id, corpo, chave));
        setChave(novaChave());
        void cliente.invalidateQueries({ queryKey: chaveDasPendencias(publicId) });
        return { ok: true, conclusao: feito.outcome };
      } catch (falha) {
        return { ok: false, erro: falha };
      }
    },
    [revisao, podeResolver, token, publicId, acompanhar, chave, cliente],
  );

  return {
    podeLer,
    podeResolver,
    itens: dados?.items ?? [],
    revisao,
    pagina,
    temMais: dados?.hasMore === true,
    lendo: podeLer && !dados && consulta.isFetching,
    falhou: podeLer && !dados && consulta.isError,
    erroDaLeitura: consulta.isError ? consulta.error : null,
    setPagina,
    reler,
    novaTentativa,
    resolver,
  };
}
