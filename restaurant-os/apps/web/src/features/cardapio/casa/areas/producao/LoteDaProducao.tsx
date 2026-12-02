import { useState } from "react";
import { ChevronDown } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { KitchenStation, Product } from "../../../../../lib/api";
import { Button } from "../../../../../ui/components/Button";
import { joinList } from "../../../model/texto";
import { CasaPasso } from "../../casa-campos";
import { useCasa } from "../../casa-contexto";
import { nomeCurto } from "../../coluna/alcance";
import { BarraDoLote } from "../../pecas/BarraDoLote";
import { ItemDoPainel, PainelPreso } from "../../pecas/PainelPreso";
import { loteDepoisDe } from "./perguntas";
import { FraseDaProducao, RecusaDaProducao } from "./RecusaDaProducao";
import { useAcoesDaProducao } from "./use-producao";

/*
 * O LOTE DA PRODUCAO (conceito 4.7, "Selecionar"): a barra do lote da casa
 * com "6 selecionados", "Mandar para..." (o painel das pracas, cada item com
 * a conta: "Mandar 6 para Bar"; escolher manda) e "Mudar tempo..." (o passo
 * de 1 a 240 e "Mudar o tempo de 6 para 20 min", o dourado da vez: o lider
 * da area recua enquanto o lote esta aberto), e "Limpar selecao". A linha de
 * impacto diz por onde os marcados passam ("6 produtos - Cozinha e Bar").
 * Os dois vao pelo lote da casa (`bulk.runMany` "station" e "prep", com o
 * Desfazer); a frase do resultado sai do que o servidor aceitou ("Mandou 6
 * para Bar."), e quem falhou continua marcado, com o nome e o motivo.
 * Comentario sem acento (catraca de i18n).
 */

const TEMPO_MIN = 1;
const TEMPO_MAX = 240;
const TEMPO_PASSO = 5;
const TEMPO_INICIAL = 20;

export type LoteDaProducaoProps = {
  marcados: readonly Product[];
  pracas: readonly KitchenStation[];
  /** Os nomes das pracas por onde os marcados passam (a linha de impacto). */
  pracasDosMarcados: readonly string[];
  aoLimpar: () => void;
  /** Quem falhou continua marcado (os ids que ficam). */
  aoTerminar: (manter: readonly string[]) => void;
};

type Resultado = { desde: number; ids: readonly string[]; frase: string; acao: "station" | "prep" } | null;
type Recusa = { texto: string; tentar: () => void } | null;

export function LoteDaProducao({ marcados, pracas, pracasDosMarcados, aoLimpar, aoTerminar }: LoteDaProducaoProps) {
  const { t, i18n } = useTranslation();
  const { historico } = useCasa();
  const acoes = useAcoesDaProducao();
  const [ancoraDaPraca, setAncoraDaPraca] = useState<HTMLElement | null>(null);
  const [ancoraDoTempo, setAncoraDoTempo] = useState<HTMLElement | null>(null);
  const [minutos, setMinutos] = useState(TEMPO_INICIAL);
  const [rodando, setRodando] = useState(false);
  const [resultado, setResultado] = useState<Resultado>(null);
  const [recusa, setRecusa] = useState<Recusa>(null);
  const quantos = marcados.length;

  const rodar = async (acao: "station" | "prep", produtos: readonly Product[], valor: string | number, alvo: string, frase: (feitos: number) => string) => {
    if (rodando || !produtos.length) return;
    setAncoraDaPraca(null);
    setAncoraDoTempo(null);
    setResultado(null);
    setRecusa(null);
    const desde = historico.entries[0]?.id ?? 0;
    setRodando(true);
    try {
      const saida = await acoes.mandarVarios(acao, produtos, () => valor, alvo);
      if (!saida) return;
      const manter = new Set(saida.keepIds);
      const feitos = produtos.filter((produto) => !manter.has(produto.id));
      const ruim = saida.lines.find((linha) => linha.tone === "bad");
      if (feitos.length) setResultado({ desde, ids: feitos.map((produto) => produto.id), frase: frase(feitos.length), acao });
      else if (!manter.size) setResultado({ desde, ids: [], frase: t("cardapio.casa.producao.lote.nada"), acao });
      if (manter.size) {
        const restantes = produtos.filter((produto) => manter.has(produto.id));
        /* O retorno no lugar diz o nome curto (o mesmo da coluna): a frase fica em 2 linhas. */
        const nomes = joinList(i18n.language, restantes.map((produto) => nomeCurto(produto.name)));
        const motivo = typeof ruim?.params?.reason === "string" ? ruim.params.reason : "";
        setRecusa({
          texto: feitos.length
            ? t("cardapio.casa.producao.lote.parcial", { feitos: feitos.length, total: produtos.length, nomes, motivo })
            : t("cardapio.casa.producao.lote.falhou", { nomes, motivo }),
          tentar: () => void rodar(acao, restantes, valor, alvo, frase),
        });
      }
      aoTerminar(produtos.filter((produto) => manter.has(produto.id)).map((produto) => produto.id));
    } finally {
      setRodando(false);
    }
  };

  const mandar = (praca: KitchenStation) =>
    void rodar("station", marcados, praca.id, praca.name, (feitos) => t("cardapio.casa.producao.lote.mandou", { count: feitos, praca: praca.name }));

  const mudarTempo = () =>
    void rodar("prep", marcados, minutos, String(minutos), (feitos) => t("cardapio.casa.producao.lote.mudouTempo", { count: feitos, min: minutos }));

  const impacto = quantos
    ? t("cardapio.casa.producao.lote.impacto", {
        produtos: t("cardapio.casa.producao.bandeja.produtos", { count: quantos }),
        pracas: joinList(i18n.language, [...pracasDosMarcados]),
      })
    : null;
  /* A entrada deste lote (a mesma acao): "Pausar os 8 da praca" depois de "Mandou 6 para Bar" nao toma o Desfazer dele. */
  const entrada = resultado && resultado.ids.length ? loteDepoisDe(historico.entries, resultado.desde, resultado.ids, resultado.acao) : null;

  return (
    <div className="cda-prd-lote" data-inv="T12.mudar-praca">
      <BarraDoLote
        quantos={quantos ? t("cardapio.casa.producao.lote.quantos", { count: quantos }) : t("cardapio.casa.producao.lote.nenhum")}
        limpar={t("cardapio.casa.comum.limparSelecao")}
        aoLimpar={aoLimpar}
        impacto={impacto}
        acoes={
          <>
            <Button
              variant="secondary"
              iconRight={<ChevronDown size={16} aria-hidden="true" />}
              aria-haspopup="menu"
              aria-expanded={ancoraDaPraca !== null}
              aria-disabled={!quantos ? true : undefined}
              state={rodando ? "loading" : "idle"}
              onClick={(evento) => {
                if (!quantos) return;
                setAncoraDoTempo(null);
                setAncoraDaPraca(ancoraDaPraca ? null : evento.currentTarget);
              }}
            >
              {t("cardapio.casa.producao.lote.mandarPara")}
            </Button>
            <Button
              variant="secondary"
              aria-haspopup="dialog"
              aria-expanded={ancoraDoTempo !== null}
              aria-disabled={!quantos ? true : undefined}
              onClick={(evento) => {
                if (!quantos) return;
                setAncoraDaPraca(null);
                setAncoraDoTempo(ancoraDoTempo ? null : evento.currentTarget);
              }}
            >
              {t("cardapio.casa.producao.lote.mudarTempo")}
            </Button>
          </>
        }
      />
      <PainelPreso ancora={ancoraDaPraca} aberto={ancoraDaPraca !== null} aoFechar={() => setAncoraDaPraca(null)} rotulo={t("cardapio.casa.producao.lote.paraQual")}>
        {pracas.map((praca) => (
          <ItemDoPainel key={praca.id} escolhido={false} aoEscolher={() => mandar(praca)} detalhe={praca.isActive ? undefined : t("cardapio.casa.producao.bandeja.desligada")}>
            {t("cardapio.casa.producao.lote.mandar", { count: quantos, praca: praca.name })}
          </ItemDoPainel>
        ))}
      </PainelPreso>
      <PainelPreso ancora={ancoraDoTempo} aberto={ancoraDoTempo !== null} aoFechar={() => setAncoraDoTempo(null)} variante="cartao" rotulo={t("cardapio.casa.producao.lote.tempoRotulo")}>
        <span className="cda-prd-lote__tempo">
          <CasaPasso
            rotulo={t("cardapio.casa.producao.lote.tempoRotulo")}
            valor={minutos}
            min={TEMPO_MIN}
            max={TEMPO_MAX}
            passo={TEMPO_PASSO}
            digitavel
            compacto
            sufixo={t("cardapio.casa.comum.passo.minutos")}
            menos={t("cardapio.casa.producao.linha.menos")}
            mais={t("cardapio.casa.producao.linha.mais")}
            mostrar={(valor) => String(valor)}
            onMudar={setMinutos}
          />
        </span>
        <p className="cda-prd-lote__ajuda">{t("cardapio.casa.producao.ajudaTempo")}</p>
        <Button variant="primary" state={rodando ? "loading" : "idle"} onClick={mudarTempo}>
          {t("cardapio.casa.producao.lote.tempoDe", { count: quantos, min: minutos })}
        </Button>
      </PainelPreso>
      {resultado ? <FraseDaProducao frase={resultado.frase} entrada={entrada} /> : null}
      {recusa ? <RecusaDaProducao texto={recusa.texto} tentar={recusa.tentar} /> : null}
    </div>
  );
}
