import { useCallback, useEffect, useState } from "react";
import { Undo2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import { formatTime } from "../../../../ui/formatters";
import { Button } from "../../../../ui/components/Button";
import { formatMoney } from "../../model/dinheiro";
import { HISTORY_LIMIT, canUndo, labelOf, type HistoryEntry } from "../../model/historico";
import { joinList } from "../../model/texto";
import { useCasa } from "../casa-contexto";
import { PainelPreso } from "../pecas/PainelPreso";
import "./trilho.css";

/*
 * "MUDANCAS DESTA VISITA" (conceito 3.3, item 3): o botao fantasma de 44, na
 * largura do resumo, com o icone de desfazer e quantas mudancas a visita teve
 * ("Mudancas desta visita (4)"). So existe quando ha o que desfazer.
 * Abre o painel preso ao botao (260 a 400), uma linha por mudanca, da mais
 * nova para a mais velha: "Pausou Kuat 2 litros - 19:38 - Desfazer". O
 * Desfazer de cada linha e o da casa (`historico.desfazer`, que rele o
 * servidor antes); a linha diz no lugar o que aconteceu: desfeito, recusado
 * (mudou depois) ou que nao deu e da para tentar de novo. No pe, em 12,5/600
 * suave: "Vale enquanto esta tela estiver aberta." e, com mais de 30,
 * "Mostrando as 30 ultimas." (o historico guarda as 30 mais novas).
 * Comentario sem acento (catraca de i18n).
 */

/** Quanto a linha espera a resposta do Desfazer antes de soltar o botao ocupado. */
const ESPERA_DO_DESFAZER_MS = 8000;

/** O nome de quem mudou na entrada (a frase da recusa). */
function nomeDaEntrada(entrada: HistoryEntry, idioma: string): string {
  if (entrada.productName) return entrada.productName;
  const nomes = entrada.bulk
    ? entrada.bulk.items.map((item) => item.productName)
    : entrada.catalog
      ? entrada.catalog.items.map((item) => item.name)
      : [];
  return joinList(idioma, nomes);
}

function LinhaDaMudanca({ entrada }: { entrada: HistoryEntry }) {
  const { t, i18n } = useTranslation();
  const { historico } = useCasa();
  const [pedido, setPedido] = useState<{ status: HistoryEntry["status"]; ate: number } | null>(null);
  const rotulo = labelOf(entrada, formatMoney);
  const linha = t("cardapio.casa.trilho.linha", { frase: t(rotulo.key, rotulo.params), hora: formatTime(entrada.at) });
  const ocupada = pedido !== null && pedido.status === entrada.status && Date.now() < pedido.ate;

  /* A resposta mudou o estado da entrada: o botao volta a responder. */
  useEffect(() => {
    if (!pedido) return;
    if (pedido.status !== entrada.status) {
      setPedido(null);
      return;
    }
    const prazo = window.setTimeout(() => setPedido(null), Math.max(0, pedido.ate - Date.now()));
    return () => window.clearTimeout(prazo);
  }, [pedido, entrada.status]);

  const desfazer = () => {
    setPedido({ status: entrada.status, ate: Date.now() + ESPERA_DO_DESFAZER_MS });
    historico.desfazer(entrada);
  };

  const recusada = entrada.status === "refused";
  const falhou = entrada.status === "failed";
  const desfeita = entrada.status === "done";
  return (
    <li className={`cdk-mud__linha cdk-mud__linha--${entrada.status}`}>
      <span className="cdk-mud__frase">{linha}</span>
      {canUndo(entrada) && !recusada ? (
        <>
          <span className="cdk-mud__ponto" aria-hidden="true">
            {t("cardapio.casa.comum.separador")}
          </span>
          <Button variant="ghost" className="cdk-mud__desfazer" state={ocupada ? "loading" : "idle"} onClick={desfazer}>
            {falhou ? t("cardapio.casa.comum.tentarDeNovo") : t("cardapio.casa.comum.desfazer")}
          </Button>
        </>
      ) : null}
      {desfeita ? <span className="cdk-mud__estado">{t("cardapio.casa.comum.desfeito")}</span> : null}
      {recusada ? (
        <span className="cdk-mud__recusa" role="status">
          {t("cardapio.casa.estado.desfazerRecusado", { nome: nomeDaEntrada(entrada, i18n.language) })}
        </span>
      ) : null}
      {falhou ? (
        <span className="cdk-mud__recusa" role="status">
          {t("cardapio.undoFailed")}
        </span>
      ) : null}
    </li>
  );
}

export function MudancasDestaVisita() {
  const { t } = useTranslation();
  const { historico } = useCasa();
  const [ancora, setAncora] = useState<HTMLButtonElement | null>(null);
  /* O botao do sistema nao recebe ref: o painel se prende ao botao de dentro da caixa. */
  const guardarAncora = useCallback((caixa: HTMLSpanElement | null) => setAncora(caixa?.querySelector<HTMLButtonElement>("button") ?? null), []);
  const [aberto, setAberto] = useState(false);
  const entradas = historico.entries;
  const temOQueDesfazer = entradas.some(canUndo);
  /* O id cresce a cada mudanca: o mais novo passando do teto quer dizer que as mais velhas sairam da lista. */
  const cortou = (entradas[0]?.id ?? 0) > HISTORY_LIMIT;
  if (!temOQueDesfazer && !aberto) return null;
  return (
    <span className="cdk-summary__ancora" ref={guardarAncora}>
      <Button
        variant="ghost"
        block
        className="cdk-summary__acao cdk-summary__mudancas"
        aria-haspopup="dialog"
        aria-expanded={aberto}
        iconLeft={<Undo2 size={16} aria-hidden="true" />}
        data-inv="K.desfazer 12.desfazer N.desfazer"
        onClick={() => setAberto((antes) => !antes)}
      >
        <span className="cdk-summary__rotulo">{t("cardapio.casa.trilho.mudancas", { count: entradas.length })}</span>
      </Button>
      <PainelPreso ancora={ancora} aberto={aberto} aoFechar={() => setAberto(false)} papel="dialog" rotulo={t("cardapio.casa.trilho.painel")}>
        <ol className="cdk-mud">
          {entradas.map((entrada) => (
            <LinhaDaMudanca key={entrada.id} entrada={entrada} />
          ))}
        </ol>
        <p className="cdk-mud__pe">
          <span>{t("cardapio.casa.trilho.valeEnquanto")}</span>
          {cortou ? <span>{t("cardapio.casa.trilho.mostrandoUltimas", { count: HISTORY_LIMIT })}</span> : null}
        </p>
      </PainelPreso>
    </span>
  );
}
