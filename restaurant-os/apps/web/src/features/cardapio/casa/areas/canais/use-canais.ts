import { useCallback, useLayoutEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { useAuth } from "../../../../../auth/use-auth";
import { api } from "../../../../../lib/api";
import { useCasa } from "../../casa-contexto";
import type { ConexaoDaCasa } from "../../casa-dados";
import { NOME_DO_CANAL, conexoesDaLente, nomeDaPagina } from "./conexoes";

/*
 * O QUE O PALCO, A PAGINA E O BLOCO DE CANAIS LEEM DA CASA DO MESMO JEITO: as
 * conexoes que a lente mostra, o estado da leitura delas (a mesma consulta da
 * casa e de Integracoes, ["integrations", "connections"], so com
 * settings.manage, que e o que a rota pede), o nome da conexao na pagina
 * ("iFood da Caserita") e a medida do editor da pagina da conexao.
 * Comentario sem acento (catraca de i18n).
 */

/** O editor da pagina da conexao ate esta largura (1366: palco de 658) e estreito: as partes viram "Partes" na cabeca. */
export const LARGURA_DO_EDITOR_ESTREITO = 1000;

/**
 * O editor e estreito? Medido no proprio no do editor, que chega por um ref
 * de funcao (`useState` como ref): o editor so existe fora do celular, e a
 * pagina que abriu no celular e alargou depois ganha o editor sem remontar.
 * A medida segue o no de agora: o novo e observado, o que desmontou e solto.
 * A primeira medida e no desenho; depois o ResizeObserver.
 */
export function useEstreito(editor: HTMLElement | null): boolean {
  const [estreito, setEstreito] = useState(false);
  useLayoutEffect(() => {
    if (!editor) return;
    const medir = (largura: number) => {
      if (largura > 0) setEstreito(largura <= LARGURA_DO_EDITOR_ESTREITO);
    };
    medir(editor.clientWidth);
    if (typeof ResizeObserver !== "function") return;
    const observador = new ResizeObserver((entradas) => {
      const caixa = entradas[0]?.contentRect;
      if (caixa) medir(caixa.width);
    });
    observador.observe(editor);
    return () => observador.disconnect();
  }, [editor]);
  return estreito;
}

export type LeituraDasConexoes = { lendo: boolean; falhou: boolean; reler: () => void };

/** O estado da leitura das conexoes (a lista mapeada mora no contexto: `ctx.conexoes`). */
export function useLeituraDasConexoes(): LeituraDasConexoes {
  const { token } = useAuth();
  const { pode } = useCasa();
  const ligado = Boolean(token) && pode.editarConfig;
  const consulta = useQuery({
    queryKey: ["integrations", "connections"],
    queryFn: () => api.integrationConnections(token as string),
    enabled: ligado,
    staleTime: 30_000,
  });
  const { refetch } = consulta;
  const reler = useCallback(() => {
    if (ligado) void refetch();
  }, [ligado, refetch]);
  return { lendo: ligado && !consulta.data && consulta.isFetching, falhou: ligado && !consulta.data && consulta.isError, reler };
}

/** As conexoes da lente: numa loja, as dela; em "Todas as marcas", todas. */
export function useConexoesDaLente(): readonly ConexaoDaCasa[] {
  const { conexoes, lojaDaLente, data } = useCasa();
  const ligadas = data.lens.enabled;
  return useMemo(() => conexoesDaLente(conexoes, lojaDaLente, ligadas), [conexoes, lojaDaLente, ligadas]);
}

/** "iFood da Caserita" para cada conexao. */
export function useNomeDaPagina(): (conexao: Pick<ConexaoDaCasa, "loja" | "provedor" | "nome">) => string {
  const { t } = useTranslation();
  const { data } = useCasa();
  const marcas = data.lens.brands;
  return useCallback(
    (conexao) => nomeDaPagina(conexao, marcas, (canal, loja) => t("cardapio.casa.canais.pagina.titulo", { canal: t(NOME_DO_CANAL[canal]), loja })),
    [marcas, t],
  );
}
