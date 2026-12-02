import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { useAuth } from "../../../../../auth/use-auth";
import { api, type ChannelPriceList, type ChannelPriceRow } from "../../../../../lib/api";
import { authenticationTransitionPending } from "../../../../../lib/authorization-session";
import { operatorErrorMessage } from "../../../../../lib/operator-error";
import type { CasaGravacao } from "../../casa-campos";
import { useCasa } from "../../casa-contexto";
import { useGravacao } from "../../use-gravacao";
import { erroDoPreco, gestoDoPreco, trocarLinha } from "./precos";
import { lembrarPrecosDoCanal } from "./valor-canais";

/*
 * O PRECO DE CADA PRODUTO NUM CANAL (conceito 4.8 "Preco so no iFood" e 5.2,
 * bloco Canais do produto), com a mesma chave de consulta de toda a casa e de
 * Integracoes (["channel-prices", publicId]: a grade, a ficha do canal, a
 * segunda linha de Produtos e o painel de antes dividem o cache). E leitura do
 * NOSSO banco, nunca do iFood: pode ler ao abrir.
 * Gravar passa pela casa (`gravacao.acompanhar`: o selo diz "Salvando..." e a
 * saida espera) e nunca no meio de uma troca de login. O campo vazio volta ao
 * preco da loja (`clearChannelPrice`); zero e preco decidido (`setChannelPrice`
 * com 0): `gestoDoPreco` decide, como a biblioteca manda. A resposta do
 * servidor troca a linha na hora e a lista e lida de novo (o tempo real nao
 * invalida esta consulta). O que foi lido fica para o valor da parte "Canais"
 * do produto (`lembrarPrecosDoCanal`). O preco recusado e falha da casa
 * (`useCampoDoPreco`), nunca rascunho.
 * Comentario sem acento (catraca de i18n).
 */

export type SaidaDoPreco = { ok: true; linha: ChannelPriceRow | null } | { ok: false; erro: string };

export type PrecoNoCanal = {
  lista: ChannelPriceList | null;
  /** A primeira leitura ainda nao chegou. */
  lendo: boolean;
  falhou: boolean;
  reler: () => void;
  gravar: (produtoId: string, centavos: number | null) => Promise<SaidaDoPreco>;
};

export function chaveDosPrecos(publicId: string | null): readonly unknown[] {
  return ["channel-prices", publicId];
}

export function usePrecoNoCanal(publicId: string | null): PrecoNoCanal {
  const { token } = useAuth();
  const { pode, gravacao } = useCasa();
  const { t } = useTranslation();
  const cliente = useQueryClient();
  const ligado = Boolean(token && publicId) && pode.ver && pode.verConfig;
  const consulta = useQuery({
    queryKey: chaveDosPrecos(publicId),
    queryFn: () => api.channelPrices(token as string, publicId as string),
    enabled: ligado,
    staleTime: 30_000,
  });
  const lista = ligado ? (consulta.data ?? null) : null;

  useEffect(() => {
    if (lista && publicId) lembrarPrecosDoCanal(publicId, lista.products);
  }, [lista, publicId]);

  const { acompanhar } = gravacao;
  const gravar = useCallback(
    async (produtoId: string, centavos: number | null): Promise<SaidaDoPreco> => {
      if (!publicId || !token) return { ok: false, erro: t("cardapio.casa.comum.gravacao.naoSalvo") };
      if (authenticationTransitionPending()) return { ok: false, erro: t("cardapio.casa.estado.confirmandoConta") };
      const atual = cliente.getQueryData<ChannelPriceList>(chaveDosPrecos(publicId));
      const linha = atual?.products.find((item) => item.productId === produtoId) ?? null;
      const gesto = gestoDoPreco(linha, centavos);
      if (gesto.tipo === "nada") return { ok: true, linha };
      try {
        const nova = await acompanhar(() =>
          gesto.tipo === "voltar"
            ? api.clearChannelPrice(token, publicId, produtoId)
            : api.setChannelPrice(token, publicId, produtoId, { priceCents: gesto.centavos }),
        );
        cliente.setQueryData<ChannelPriceList>(chaveDosPrecos(publicId), (antes) => trocarLinha(antes, nova));
        void cliente.invalidateQueries({ queryKey: chaveDosPrecos(publicId) });
        return { ok: true, linha: nova };
      } catch (falha) {
        const { texto, corrida } = erroDoPreco(falha);
        /* Outra pessoa mexeu na mesma linha: so a releitura diz a verdade. */
        if (corrida) void cliente.invalidateQueries({ queryKey: chaveDosPrecos(publicId) });
        return { ok: false, erro: texto ? t(texto.key, texto.params) : operatorErrorMessage(falha, t, t("cardapio.casa.comum.gravacao.naoSalvo")) };
      }
    },
    [publicId, token, cliente, acompanhar, t],
  );

  const { refetch } = consulta;
  const reler = useCallback(() => {
    if (ligado) void refetch();
  }, [ligado, refetch]);

  return { lista, lendo: ligado && !consulta.data && consulta.isFetching, falhou: ligado && !consulta.data && consulta.isError, reler, gravar };
}

/** A chave da falha do preco de um produto numa conexao ("canal:CONEXAO:PRODUTO:price"). */
export function chaveDaFalhaDoPreco(publicId: string, produtoId: string): string {
  return `canal:${publicId}:${produtoId}:price`;
}

/* ---------- a recusa do preco, fora do componente ---------- */

/**
 * O envio recusado de cada preco, pela chave da falha: a frase do servidor, o
 * valor que foi (null volta ao preco da loja) e quem tira a falha da casa.
 * Mora fora do componente porque a falha sobrevive a ele: "Proximo",
 * "< Produtos" ou sair da pagina da conexao nao a soltam (so um envio que
 * passa solta), e o campo que monta de novo mostra a recusa no lugar, com o
 * "Tentar de novo" que repete aquele envio.
 */
type RecusaDoPreco = { texto: string; centavos: number | null; soltar: () => void };

const RECUSAS = new Map<string, RecusaDoPreco>();
const OUVINTES = new Set<() => void>();
/* O envio mais novo de cada chave: so ele decide a falha (o mais velho que responde depois nao pinta por cima). */
const ULTIMO_ENVIO = new Map<string, number>();
let envios = 0;

function avisarRecusas() {
  for (const ouvir of [...OUVINTES]) ouvir();
}

function assinarRecusas(ouvir: () => void): () => void {
  OUVINTES.add(ouvir);
  return () => {
    OUVINTES.delete(ouvir);
  };
}

/** A recusa entrou na casa: guarda o envio e quem solta (o registro novo da mesma chave toma o lugar do velho). */
function guardarRecusa(chave: string, recusa: RecusaDoPreco) {
  RECUSAS.set(chave, recusa);
  avisarRecusas();
}

/** Um envio desta chave passou: a falha sai da casa. */
function soltarRecusa(chave: string) {
  const recusa = RECUSAS.get(chave);
  if (!recusa) return;
  RECUSAS.delete(chave);
  recusa.soltar();
  avisarRecusas();
}

export type CampoDoPreco = {
  /** O selo do ultimo envio desta montagem (Salvando, Salvo as 19:41, Nao foi salvo), seja do campo ou de fora dele. */
  gravacao: CasaGravacao | null;
  /**
   * O selo que o campo de dinheiro recebe: sem a recusa que nao saiu dele (o
   * "Tentar de novo" do campo regrava o que esta escrito nele, igual ao
   * valor, e nao mandaria nada) nem a que a casa ja soltou.
   */
  gravacaoDoCampo: CasaGravacao | null;
  /** O campo grava o valor (o vazio volta ao preco da loja). */
  enviar: (centavos: number | null) => Promise<boolean>;
  /** "Voltar ao preco da loja", por fora do campo: apaga a decisao. */
  voltar: () => Promise<boolean>;
  /** Repete o ultimo envio recusado (o valor ou a volta): o desta montagem ou o que sobreviveu a de antes. */
  tentar: () => void;
  /** A recusa do servidor a vista, ou null. */
  erro: string | null;
  /**
   * A recusa que quem desenha mostra fora do campo, com o "Tentar de novo"
   * que repete o envio recusado: a da volta, qualquer uma quando o campo nao
   * esta la (conexao desconectada, so leitura) e a que sobreviveu a montagem
   * de antes. A do valor digitado nesta montagem o proprio campo mostra, com
   * o tentar dele.
   */
  recusa: { texto: string; tentar: () => void } | null;
};

/**
 * O campo de um preco: o selo de gravacao (Salvando, Salvo as 19:41, Nao foi
 * salvo) e a recusa no lugar, com "Tentar de novo" que repete o envio recusado
 * (o valor ou a volta ao preco da loja). `comCampo`: o campo de dinheiro esta
 * na tela (sem ele, toda recusa vai para `recusa`).
 * A recusa e FALHA DA CASA (`gravacao.registrarFalha`, a chave de
 * `chaveDaFalhaDoPreco`, o nome "preco do iFood de Kuat 2 litros"): o selo
 * diz "Nao foi salvo", a pergunta de saida diz o nome e o "Tentar de novo"
 * dela repete o ultimo envio, e a parte Canais do produto diz "nao salvo". So
 * um envio que passa solta a falha: desmontar o campo nao solta (a recusa
 * volta quando ele monta de novo); a casa solta todas no "Sair sem salvar"
 * para fora. Registrar e soltar acontecem dentro do `acompanhar`: a saida que
 * espera a gravacao nunca ve "nada gravando e nada falho" entre a resposta e
 * a falha.
 */
export function useCampoDoPreco(
  publicId: string,
  produto: { id: string; nome: string },
  gravar: PrecoNoCanal["gravar"],
  comCampo: boolean,
): CampoDoPreco {
  const { gravacao } = useCasa();
  const { t } = useTranslation();
  const [erro, setErro] = useState<string | null>(null);
  /* O ultimo envio desta montagem nao saiu do campo: o "Voltar", ou o "Tentar de novo" da recusa que sobreviveu. */
  const [foraDoCampo, setForaDoCampo] = useState(false);
  const chave = chaveDaFalhaDoPreco(publicId, produto.id);
  /* Sem a chave: o "Tentar de novo" da pergunta de saida e o da falha registrada (uma tentativa por chave). */
  const campo = useGravacao(erro);
  const { gravar: gravarNoCampo, tentar } = campo;
  const { acompanhar, registrarFalha, falhas } = gravacao;
  const nome = t("cardapio.casa.canais.preco.naoSalvo", { nome: produto.nome });
  const mandar = useCallback(
    (centavos: number | null, fora: boolean) => {
      setForaDoCampo(fora);
      return gravarNoCampo(() =>
        acompanhar(async () => {
          envios += 1;
          const minha = envios;
          ULTIMO_ENVIO.set(chave, minha);
          const saida = await gravar(produto.id, centavos);
          if (ULTIMO_ENVIO.get(chave) !== minha) return saida.ok;
          setErro(saida.ok ? null : saida.erro);
          if (saida.ok) soltarRecusa(chave);
          else guardarRecusa(chave, { texto: saida.erro, centavos, soltar: registrarFalha(chave, nome, tentar) });
          return saida.ok;
        }),
      );
    },
    [gravarNoCampo, acompanhar, chave, gravar, produto.id, registrarFalha, nome, tentar],
  );
  const enviar = useCallback((centavos: number | null) => mandar(centavos, false), [mandar]);
  const voltar = useCallback(() => mandar(null, true), [mandar]);
  const lerGuardada = useCallback(() => RECUSAS.get(chave) ?? null, [chave]);
  const guardada = useSyncExternalStore(assinarRecusas, lerGuardada, lerGuardada);
  const repetirAGuardada = useCallback(() => {
    const agora = RECUSAS.get(chave);
    if (agora) void mandar(agora.centavos, true);
  }, [chave, mandar]);
  /* A casa ainda conta a falha (o "Sair sem salvar" para fora solta todas): so entao a recusa aparece. */
  const naCasa = falhas.includes(chave);
  const propria = campo.gravacao?.estado === "erro";
  const falhou = propria && naCasa;
  /* Nada saiu desta montagem e a recusa da de antes continua na casa: ela volta ao lugar. */
  const sobreviveu = campo.gravacao === null && guardada !== null && naCasa ? guardada : null;
  const texto = falhou ? (erro ?? t("cardapio.casa.comum.gravacao.naoSalvo")) : (sobreviveu?.texto ?? null);
  const recusa =
    falhou && texto !== null && (!comCampo || foraDoCampo)
      ? { texto, tentar }
      : sobreviveu
        ? { texto: sobreviveu.texto, tentar: repetirAGuardada }
        : null;
  return {
    gravacao: campo.gravacao,
    gravacaoDoCampo: propria && (foraDoCampo || !naCasa) ? null : campo.gravacao,
    enviar,
    voltar,
    tentar: sobreviveu ? repetirAGuardada : tentar,
    erro: texto,
    recusa,
  };
}
