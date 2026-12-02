import { useId, useRef, useState } from "react";
import { ChevronDown } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { KitchenStation, Product } from "../../../../../lib/api";
import { Button } from "../../../../../ui/components/Button";
import { CasaPasso } from "../../casa-campos";
import { useCasa } from "../../casa-contexto";
import { FotoMini } from "../../pecas/FotoMini";
import { ItemDoPainel, PainelPreso } from "../../pecas/PainelPreso";
import { useGravacao, useTextosDoCampo } from "../../use-gravacao";
import { useAcoesDaProducao } from "./use-producao";
import { RecusaDaProducao } from "./RecusaDaProducao";

/*
 * A LINHA DA PRODUCAO (conceito 4.7): dois andares. Em cima, a miniatura de
 * 44 (raio 12) e o nome 14/700 (quebra, nunca corta); embaixo, o tempo (o
 * passo compacto: de 5 em 5, aceita digitar, de 1 a 240, valor em mono
 * 16/700, o numero digitado) e "Mudar
 * de praca" (fantasma 44, com o painel das pracas; a desligada com
 * "(desligada)"). O tempo grava pela acao do produto; a praca, pelo lote da
 * casa com este produto so, que nao e otimista: a linha so viaja para a outra
 * bandeja (o FLIP da casa) quando o servidor aceitou. Recusada, ela continua
 * nesta bandeja, a mesma montagem, com a frase do servidor e "Tentar de
 * novo"; a pergunta de saida tenta pela chave da casa ("lote:station:ID"),
 * que o lote registra (a linha nao registra a mesma chave: ao desmontar ela
 * apagaria o registro da casa). A linha que remonta com a recusa ainda a
 * vista (sair e voltar a area, o lote de varios que recusou este, ou a praca
 * recusada no bloco Preparo do produto: `actions.errorOf(ID, "station")`)
 * mostra a frase; o "Tentar de novo" dela mora no selo do resumo e no lote. Pausado e
 * praca desligada riscam o nome (2 px) e apagam a foto (55%): estado nao e
 * alerta. Selecionando, a caixa de marcar entra antes da foto (e a recusa do
 * lote fica na barra do lote). Sem permissao de editar, o tempo e so leitura.
 * Comentario sem acento (catraca de i18n).
 */

const TEMPO_MIN = 1;
const TEMPO_MAX = 240;
const TEMPO_PASSO = 5;

export type LinhaDaProducaoProps = {
  produto: Product;
  pracas: readonly KitchenStation[];
  /** A praca da bandeja esta desligada: o nome riscado (o produto nao vende). */
  pracaDesligada: boolean;
  /** Selecionando: a caixa de marcar e o estado dela. */
  marcando: { marcado: boolean; aoMarcar: (marcado: boolean) => void } | null;
  /** A linha tocada (a comanda dela esta na coluna): o anel neutro. */
  atual: boolean;
};

export function LinhaDaProducao({ produto, pracas, pracaDesligada, marcando, atual }: LinhaDaProducaoProps) {
  const { t } = useTranslation();
  const { pode, actions, bulk } = useCasa();
  const acoes = useAcoesDaProducao();
  const textos = useTextosDoCampo();
  const tempo = useGravacao(actions.errorOf(produto.id, "prep"), `produto:${produto.id}:prep`);
  /* A recusa da praca deste produto num lote ("station:ID"): a frase e a do servidor. */
  const recusaDoLote = bulk.errorKeys.includes(`station:${produto.id}`) ? bulk.errorOf(produto.id) : null;
  const praca = useGravacao(recusaDoLote);
  /* A praca recusada noutro lugar (o bloco Preparo do produto aberto) tambem e a falha deste campo. */
  const recusaDoCampo = actions.errorOf(produto.id, "station");
  const [ancora, setAncora] = useState<HTMLElement | null>(null);
  /* O pedido le o produto e o lote de agora (o "Tentar de novo" nao manda o retrato velho). */
  const agora = useRef({ produto, ocupado: bulk.busy !== null });
  agora.current = { produto, ocupado: bulk.busy !== null };
  /* "Mudar de praca" se repete em toda linha: o nome do produto o descreve (o rotulo a vista fica inteiro). */
  const idDoNome = useId();
  const editar = pode.editar;
  const minutos = produto.preparationTimeMinutes ?? 0;
  const riscado = pracaDesligada || !produto.isAvailable;

  const escolher = (pracaId: string) => {
    setAncora(null);
    const destino = pracas.find((item) => item.id === pracaId);
    if (!destino || pracaId === produto.kitchenStationId) return;
    void praca.gravar(
      () => acoes.mudarPraca(agora.current.produto, destino),
      () => !agora.current.ocupado && !actions.isPending(produto.id),
    );
  };

  const erroDoTempo = tempo.gravacao?.estado === "erro" ? (tempo.gravacao.mensagem ?? textos.naoSalvo) : null;
  const pediuAqui = praca.gravacao?.estado === "erro";
  const erroDaPraca = pediuAqui ? (praca.gravacao?.mensagem ?? textos.naoSalvo) : !marcando && praca.gravacao === null ? (recusaDoLote ?? recusaDoCampo) : null;
  const classes = ["cda-prd-linha", riscado ? "cda-prd-linha--riscada" : "", atual ? "cda-prd-linha--atual" : "", marcando?.marcado ? "cda-prd-linha--marcada" : ""]
    .filter(Boolean)
    .join(" ");

  return (
    <li
      className={classes}
      data-produto={produto.id}
      data-flip-id={produto.id}
      data-simetria={erroDoTempo || erroDaPraca ? "propria" : undefined}
      aria-busy={tempo.gravacao?.estado === "gravando" || praca.gravacao?.estado === "gravando" || undefined}
    >
      <div className="cda-prd-linha__topo">
        {marcando ? (
          <label className="cda-prd-linha__marcar">
            <input type="checkbox" checked={marcando.marcado} aria-label={t("cardapio.casa.producao.linha.marcar", { nome: produto.name })} onChange={(evento) => marcando.aoMarcar(evento.target.checked)} />
          </label>
        ) : null}
        <span className="cda-prd-linha__foto">
          <FotoMini tamanho={44} url={produto.imageUrl ?? null} nome={produto.name} rotulo={produto.name} />
        </span>
        <span className="cda-prd-linha__nome" id={idDoNome}>
          {produto.name}
        </span>
      </div>
      <div className="cda-prd-linha__baixo">
        {editar ? (
          <span className="cda-prd-linha__tempo" data-inv="L8">
            <CasaPasso
              rotulo={t("cardapio.casa.producao.linha.tempo", { nome: produto.name })}
              valor={minutos}
              min={TEMPO_MIN}
              max={TEMPO_MAX}
              passo={TEMPO_PASSO}
              digitavel
              compacto
              sufixo={t("cardapio.casa.comum.passo.minutos")}
              menos={t("cardapio.casa.producao.linha.menos")}
              mais={t("cardapio.casa.producao.linha.mais")}
              mostrar={(valor) => (valor > 0 ? String(valor) : t("cardapio.casa.producao.linha.tempoVazio"))}
              chave={`producao.tempo:${produto.id}`}
              onMudar={(valor) => {
                void tempo.gravar(() => acoes.mudarTempo(produto, valor), () => !actions.isPending(produto.id));
              }}
            />
          </span>
        ) : (
          <span className="cda-prd-linha__lido">
            {minutos > 0 ? t("cardapio.casa.producao.linha.tempoLido", { min: minutos }) : t("cardapio.casa.producao.linha.tempoVazio")}
          </span>
        )}
        {editar && pracas.length ? (
          <span className="cda-prd-linha__praca">
            <Button
              variant="ghost"
              className="cda-prd-linha__mudar"
              iconRight={<ChevronDown size={16} aria-hidden="true" />}
              aria-haspopup="menu"
              aria-expanded={ancora !== null}
              aria-describedby={idDoNome}
              aria-busy={praca.gravacao?.estado === "gravando" || undefined}
              data-campo={`producao.praca:${produto.id}`}
              onClick={(evento) => setAncora(ancora ? null : evento.currentTarget)}
            >
              {t("cardapio.casa.producao.linha.mudarPraca")}
            </Button>
            <PainelPreso ancora={ancora} aberto={ancora !== null} aoFechar={() => setAncora(null)} rotulo={t("cardapio.casa.producao.linha.paraQual", { nome: produto.name })}>
              {pracas.map((item) => (
                <ItemDoPainel key={item.id} escolhido={item.id === produto.kitchenStationId} aoEscolher={() => escolher(item.id)}>
                  {item.isActive ? item.name : t("cardapio.casa.producao.linha.desligada", { nome: item.name })}
                </ItemDoPainel>
              ))}
            </PainelPreso>
          </span>
        ) : null}
      </div>
      {erroDoTempo ? <RecusaDaProducao texto={erroDoTempo} tentar={tempo.tentar} /> : null}
      {erroDaPraca ? <RecusaDaProducao texto={erroDaPraca} tentar={pediuAqui ? praca.tentar : null} /> : null}
    </li>
  );
}
