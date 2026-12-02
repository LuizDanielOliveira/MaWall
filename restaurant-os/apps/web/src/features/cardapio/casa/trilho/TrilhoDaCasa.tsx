import { useRef, useState } from "react";
import { Check, Search, TriangleAlert } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useCasa, type CasaAreaId } from "../casa-contexto";
import { CasaDestino, CasaGrupo, CasaTrilho } from "../casa-pecas";
import { AREAS } from "../casa-registro";
import { destinoDaArea } from "../casa-rota";
import { ResumoDoTrilho } from "./ResumoDoTrilho";
import { useTonsDoTrilho } from "./tons";
import "./trilho.css";

export { PerguntaDeSaida } from "./ResumoDoTrilho";

/*
 * O TRILHO DA CASA (conceito 3.2 e 3.3): a navegacao do Cardapio na familia
 * das Configuracoes.
 *   - O resumo (`ResumoDoTrilho`): a loja da lente, o selo de gravacao com a
 *     pergunta de saida presa a ele, "Mudancas desta visita" e "Cardapio de
 *     antes".
 *   - "Buscar no cardapio", logo abaixo: a pilula solida de 44 (nao e
 *     tracejada: tracejado quer dizer "falta"), a lupa de 18, o texto
 *     14,5/650 e a tecla "/" (some com conteiner ate 1239). Abre o indice
 *     sobre o palco (`useCasa().busca.abrir`).
 *   - Os 7 destinos nos 3 blocos (Inicio; "O que voce vende"; "Como sai"),
 *     cada um um `CasaDestino` de 46 (44 com janela ate 860): o ladrilho de 34
 *     no tom da area (pela regra dos 20 graus, `tons.ts`), o rotulo 14,5/650
 *     (14 com conteiner ate 1239), a barra de 4 px dourada e
 *     `aria-current="page"` no atual, e o contador so de problema (o aviso com
 *     triangulo) ou a fracao "58/61" no Inicio (o visto com tudo pronto),
 *     todos da prontidao (`useCasa().prontidao.contadores`); a fracao que
 *     sobe da o tranco (conceito 11, cena 7).
 * Trocar de destino entra no historico do navegador. O indice e os destinos
 * cabem sem rolar (651 de 897 a 1920; 637 de 665 a 1366).
 * Comentario sem acento (catraca de i18n).
 */

const BLOCOS = ["inicio", "vende", "sai"] as const;

const ROTULO_DO_BLOCO: Readonly<Record<"vende" | "sai", string>> = {
  vende: "cardapio.casa.bloco.vende",
  sai: "cardapio.casa.bloco.sai",
};

type FracaoVista = { pronto: number | null; total: number | null; loja: string | null; tranco: number; subiu: boolean };

/**
 * O tranco do contador do Inicio (conceito 11, cena 7: "58 de 61" vira "59 de
 * 61" quando um conserto grava): conta as vezes que a fracao subiu (mais
 * pronto, o mesmo total, a mesma loja) e diz se a ultima troca foi uma subida.
 * Montar, descer, trocar o total, trocar de loja (58/61 na Caserita para
 * 60/61 na Dom Vitorio nao e conserto) ou virar o visto nunca dao o tranco. A
 * abertura tambem nao: sem as quatro leituras a fracao nao existe
 * (`entradaDaProntidao`), e o primeiro numero e montar. Guardado no proprio
 * desenho, como `useVisitaDoLugar`, sem um quadro com o valor velho.
 */
function useTrancoDaFracao(fracao: readonly [number, number] | null, loja: string | null): { tranco: number; subiu: boolean } {
  const pronto = fracao ? fracao[0] : null;
  const total = fracao ? fracao[1] : null;
  const [vista, setVista] = useState<FracaoVista>({ pronto, total, loja, tranco: 0, subiu: false });
  if (vista.pronto === pronto && vista.total === total && vista.loja === loja) return vista;
  const subiu = loja === vista.loja && pronto !== null && vista.pronto !== null && total === vista.total && pronto > vista.pronto;
  const proxima: FracaoVista = { pronto, total, loja, tranco: subiu ? vista.tranco + 1 : vista.tranco, subiu };
  setVista(proxima);
  return proxima;
}

/**
 * O contador do destino (o trilho e a camada 1 do celular usam o mesmo). A
 * fracao que sobe da o tranco do sistema (`cdk-count--tranco`, trilho.css):
 * a chave nova monta o no de novo e a animacao corre uma vez; seco no
 * movimento reduzido e no modo leve.
 */
export function ContadorDoTrilho({ area }: { area: CasaAreaId }) {
  const { t } = useTranslation();
  const { prontidao, lojaDaLente } = useCasa();
  const valor = prontidao.contadores[area];
  const { tranco, subiu } = useTrancoDaFracao(valor && "fracao" in valor ? valor.fracao : null, lojaDaLente.id);
  if (!valor) return null;
  if ("fracao" in valor) {
    const [pronto, total] = valor.fracao;
    if (total > 0 && pronto >= total) {
      return (
        <span className="cdk-okmark">
          <Check size={16} aria-hidden="true" />
          <span className="ros-sr-only">{t("cardapio.casa.contador.tudoPronto")}</span>
        </span>
      );
    }
    return (
      <span key={tranco} className={subiu ? "cdk-count cdk-count--fracao cdk-count--tranco" : "cdk-count cdk-count--fracao"}>
        <span aria-hidden="true">{t("cardapio.casa.contador.fracao", { pronto, total })}</span>
        <span className="ros-sr-only">{t("cardapio.casa.contador.prontos", { pronto, total })}</span>
      </span>
    );
  }
  if (valor.n <= 0) return null;
  return (
    <span className="cdk-count cdk-count--warn">
      <TriangleAlert size={16} aria-hidden="true" />
      <span aria-hidden="true">{valor.n}</span>
      <span className="ros-sr-only">{t("cardapio.casa.contador.problemas", { count: valor.n })}</span>
    </span>
  );
}

/**
 * "Buscar no cardapio": a busca do trilho (o "/" a abre nos destinos sem busca
 * propria). A camada 1 do celular usa a mesma, sem a tecla (`tecla={false}`).
 */
export function BuscaDoTrilho({ tecla = true }: { tecla?: boolean }) {
  const { t } = useTranslation();
  const { busca } = useCasa();
  return (
    <button
      type="button"
      className="cdk-busca"
      data-barra="trilho"
      aria-expanded={busca.aberta}
      aria-keyshortcuts={tecla ? "/" : undefined}
      onClick={() => (busca.aberta ? busca.fechar() : busca.abrir())}
    >
      <Search className="cdk-busca__lupa" size={16} aria-hidden="true" />
      <span className="cdk-busca__t">{t("cardapio.casa.buscarNoCardapio")}</span>
      {tecla ? (
        <kbd className="cdk-kbd cdk-busca__tecla" aria-hidden="true">
          {t("cardapio.casa.trilho.atalhoDaBusca")}
        </kbd>
      ) : null}
    </button>
  );
}

export function TrilhoDaCasa() {
  const { t } = useTranslation();
  const { lugar, ir, largura, lojaDaLente } = useCasa();
  const nav = useRef<HTMLElement | null>(null);
  const tons = useTonsDoTrilho(nav, AREAS, lojaDaLente.id);
  /* Com conteiner abaixo de 1120 (trilho de icones) a pergunta de saida mora
     no palco: a casa a desenha la. */
  const resumoAVista = largura === "larga" || largura === "media";
  return (
    <CasaTrilho ref={nav} rotulo={t("cardapio.casa.navegacao")} resumo={<ResumoDoTrilho perguntaAqui={resumoAVista} />}>
      <BuscaDoTrilho />
      {BLOCOS.map((bloco) => [
        bloco === "inicio" ? null : <CasaGrupo key={`g-${bloco}`}>{t(ROTULO_DO_BLOCO[bloco])}</CasaGrupo>,
        ...AREAS.filter((area) => area.bloco === bloco).map((area) => (
          <CasaDestino
            key={area.id}
            icon={area.icone}
            tom={tons[area.id] ?? area.tom}
            ativo={area.id === lugar.area}
            rotulo={t(area.rotulo)}
            estado={<ContadorDoTrilho area={area.id} />}
            onClick={() => ir(destinoDaArea(area.id))}
          />
        )),
      ])}
    </CasaTrilho>
  );
}
