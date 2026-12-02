import { Fragment, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode, type RefObject } from "react";
import { ListChecks } from "lucide-react";
import { useTranslation } from "react-i18next";
import { rosMotion } from "../../../../../design-system/v2/motion-config";
import { readDurationToken, readEasingToken, type FlipTiming } from "../../../../../ui/flip";
import { useFlip } from "../../../../../ui/use-flip";
import { ROTULO_DO_NIVEL, type Pendencia } from "../../../model/completude";
import { useCasa } from "../../casa-contexto";
import { areaDe } from "../../casa-registro";
import { semMovimento } from "../../movimento/voo";
import { Bandeja } from "../../pecas/Bandeja";
import { IrPara } from "../../pecas/IrPara";
import { gruposDaFalta, NIVEIS_DA_FALTA, produtosDaFalta, type GrupoDaFalta, type NivelDaFalta } from "./falta";
import { LinhaDaFalta, LinhaQueSai } from "./LinhasDoInicio";
import type { Consertos } from "./use-falta";

/*
 * "O QUE FALTA" (conceito 4.1, a bandeja da direita): as pendencias da
 * prontidao em tres grupos, com micro-rotulo e contagem, nesta ordem: "NAO
 * VENDE", "VENDE, MAS CONFIRA" e "FALTA COMPLETAR". Cada linha conserta no
 * lugar (LinhasDoInicio); o pe leva a Produtos com a pilula "Falta completar".
 * AS CONTAGENS sao de produtos, cada um uma vez por faixa (A1): o Calzone sem
 * foto e sem descricao conta 1; a cabeca da o numero da pilula.
 *
 * A LINHA QUE SAI (conceito 11, cena 7): o conserto gravado tira a pendencia
 * da conta, e a linha some da lista. A que saiu por um conserto feito AQUI
 * (`consertos`) fica no lugar por 140 apagando (o desenho parado, sem
 * controle); depois as de baixo sobem pelo FLIP de 520 da casa. O que sai por
 * outro motivo (a lente trocou, a releitura de 30 s) some seco: nada anima ao
 * montar, filtrar nem reler. Sem movimento (reduzido ou modo leve), troca
 * seca; o modo leve e ouvido com a tela aberta (ligar corta o voo no ar,
 * desligar volta a animar na troca seguinte), como em `useListFlip`.
 * O FLIP desta lista usa o atributo proprio `data-ini-flip` (uma porta por
 * linha, pela pendencia): a linha do produto traz o `data-flip-id` dela, e o
 * mesmo produto pode ter duas pendencias (sem preco e sem foto). O pedido do
 * atributo no `useListFlip` (gancho congelado) esta com o diretor; ate la, as
 * reservas sao as do espelho dos tokens (`rosMotion`), sem numero proprio.
 *
 * O FOCO NUNCA CAI NO <body> (a regra da casa): o conserto feito pelo teclado
 * tira a linha com o controle focado; o foco vai ao primeiro controle da
 * linha seguinte (ou da anterior) e, com a lista vazia, a frase "Nada falta".
 * Comentario sem acento (catraca de i18n).
 */

const ATRIBUTO_DO_FLIP = "data-ini-flip";
const ATRIBUTO_DO_MODO = "data-ros-power";
/* As reservas do voo (so quando o token nao e lido): o espelho dos tokens da casa. */
const VOO_RESERVA_MS = Math.round(rosMotion.duration.fly * 1000);
const CURVA_RESERVA = `cubic-bezier(${rosMotion.ease.standard.join(", ")})`;

/** Quanto a linha que saiu fica apagando antes de as de baixo subirem (`--ros-duration-fast`). */
const APAGAR_MS = Math.round(rosMotion.duration.fast * 1000);

/** O que recebe o foco numa linha: o primeiro controle de verdade (nem o campo de arquivo escondido). */
const CONTROLE = 'button:not([tabindex="-1"]), input:not([type="file"]):not([tabindex="-1"]), [role="switch"]';

type Saindo = { pendencia: Pendencia; nivel: NivelDaFalta; antes: string | null };

type LinhaNaTela = { tipo: "linha"; pendencia: Pendencia } | { tipo: "saindo"; pendencia: Pendencia };

type GrupoNaTela = { nivel: NivelDaFalta; contagem: number; linhas: readonly LinhaNaTela[] };

/** O modo leve agora (o atributo na raiz do documento). */
function lerModoLeve(): boolean {
  return typeof document !== "undefined" && document.documentElement.getAttribute(ATRIBUTO_DO_MODO) === "lite";
}

/** Avisa quando o modo leve liga ou desliga com a tela aberta (MutationObserver, como `useListFlip`). */
function ouvirModoLeve(aoMudar: () => void): () => void {
  if (typeof document === "undefined" || typeof MutationObserver !== "function") return () => undefined;
  const observador = new MutationObserver(aoMudar);
  observador.observe(document.documentElement, { attributes: true, attributeFilter: [ATRIBUTO_DO_MODO] });
  return () => observador.disconnect();
}

function semModoLeve(): boolean {
  return false;
}

/** O foco esta perdido: ninguem tem o foco, o <body> tem, ou quem tinha ja saiu da tela. */
function focoPerdido(): boolean {
  if (typeof document === "undefined") return false;
  const foco = document.activeElement;
  return !foco || foco === document.body || !foco.isConnected;
}

/** Leva o foco ao primeiro controle da linha da pendencia (a que ficou no lugar da que saiu). */
function focarNaLinha(lista: HTMLElement | null, id: string): boolean {
  if (!lista) return false;
  const linha = [...lista.querySelectorAll<HTMLElement>(`[${ATRIBUTO_DO_FLIP}]`)].find((item) => item.getAttribute(ATRIBUTO_DO_FLIP) === id);
  const controle = linha?.querySelector<HTMLElement>(CONTROLE) ?? null;
  if (!controle) return false;
  controle.focus();
  return document.activeElement === controle;
}

/**
 * As linhas que sairam por um conserto daqui: ficam na lista ate apagar, e
 * entao `saidas` muda (o evento do FLIP). Quando a linha que saiu levou o foco
 * com ela, o foco vai a vizinha (a de baixo, ou a de cima); sem vizinha,
 * `pedirFocoNoVazio` fica ligado ate a frase "Nada falta" aparecer.
 */
function useSaidaDasLinhas(grupos: readonly GrupoDaFalta[], consertos: Consertos, lista: RefObject<HTMLElement | null>) {
  const anteriores = useRef<Map<string, Saindo>>(new Map());
  const [saindo, setSaindo] = useState<readonly Saindo[]>([]);
  const [saidas, setSaidas] = useState(0);
  const relogios = useRef<number[]>([]);
  const pedirFocoNoVazio = useRef(false);
  /* Quantas saidas estao apagando agora (a frase "Nada falta" so recebe o foco quando todas terminaram). */
  const saidasNoAr = useRef(0);

  useLayoutEffect(() => {
    const atuais = new Map<string, Saindo>();
    for (const grupo of grupos) {
      let antes: string | null = null;
      for (const pendencia of grupo.pendencias) {
        atuais.set(pendencia.id, { pendencia, nivel: grupo.nivel, antes });
        antes = pendencia.id;
      }
    }
    const ordemDeAntes = [...anteriores.current.keys()];
    const foram = ordemDeAntes.filter((id) => !atuais.has(id));
    const sairam = [...anteriores.current.values()].filter((linha) => !atuais.has(linha.pendencia.id) && consertos.tem(linha.pendencia.id));
    anteriores.current = atuais;

    /* O controle focado saiu com a linha (por um conserto daqui ou nao): o foco vai a vizinha que ficou (a de baixo, senao a de cima). */
    if (foram.length && focoPerdido()) {
      const posicao = ordemDeAntes.indexOf(foram[0] ?? "");
      const depois = ordemDeAntes.slice(posicao + 1).filter((id) => atuais.has(id));
      const antes = ordemDeAntes.slice(0, Math.max(0, posicao)).filter((id) => atuais.has(id)).reverse();
      const focou = [...depois, ...antes].some((id) => focarNaLinha(lista.current, id));
      if (!focou) pedirFocoNoVazio.current = true;
    }
    if (!sairam.length) return;

    if (semMovimento()) {
      setSaidas((n) => n + 1);
      return;
    }
    saidasNoAr.current += 1;
    setSaindo((atual) => [...atual, ...sairam]);
    const relogio = window.setTimeout(() => {
      saidasNoAr.current = Math.max(0, saidasNoAr.current - 1);
      setSaindo((atual) => atual.filter((linha) => !sairam.includes(linha)));
      setSaidas((n) => n + 1);
    }, APAGAR_MS);
    relogios.current.push(relogio);
  }, [grupos, consertos, lista]);

  useEffect(() => {
    const pendentes = relogios.current;
    return () => {
      for (const relogio of pendentes) window.clearTimeout(relogio);
    };
  }, []);

  return { saindo, saidas, pedirFocoNoVazio, saidasNoAr };
}

/** Os grupos como a tela os mostra: as linhas de agora e, no lugar de antes, as que estao saindo. */
function gruposNaTela(grupos: readonly GrupoDaFalta[], saindo: readonly Saindo[]): GrupoNaTela[] {
  const saida: GrupoNaTela[] = [];
  for (const nivel of NIVEIS_DA_FALTA) {
    const grupo = grupos.find((item) => item.nivel === nivel);
    const linhas: LinhaNaTela[] = (grupo?.pendencias ?? []).map((pendencia) => ({ tipo: "linha", pendencia }));
    for (const linha of saindo) {
      if (linha.nivel !== nivel) continue;
      const depois = linha.antes === null ? -1 : linhas.findIndex((item) => item.pendencia.id === linha.antes);
      linhas.splice(depois + 1, 0, { tipo: "saindo", pendencia: linha.pendencia });
    }
    if (linhas.length) saida.push({ nivel, contagem: produtosDaFalta(grupo?.pendencias ?? []), linhas });
  }
  return saida;
}

export type BandejaFaltaProps = {
  consertos: Consertos;
  /** No celular a pagina rola: a bandeja cresce com as linhas, sem rolar por dentro. */
  inteira?: boolean;
};

export function BandejaFalta({ consertos, inteira = false }: BandejaFaltaProps) {
  const { t } = useTranslation();
  const { prontidao, data, ir } = useCasa();
  const area = areaDe("inicio");
  const id = useId();
  const lista = useRef<HTMLDivElement | null>(null);
  const vazio = useRef<HTMLParagraphElement | null>(null);
  const grupos = useMemo(() => gruposDaFalta(prontidao.pendencias), [prontidao.pendencias]);
  /* A cabeca conta produtos, cada um uma vez (o numero da pilula "Falta completar"). */
  const total = useMemo(() => produtosDaFalta(grupos.flatMap((grupo) => grupo.pendencias)), [grupos]);
  const temLinhas = grupos.length > 0;
  const { saindo, saidas, pedirFocoNoVazio, saidasNoAr } = useSaidaDasLinhas(grupos, consertos, lista);
  const naTela = useMemo(() => gruposNaTela(grupos, saindo), [grupos, saindo]);

  /* A ultima linha saiu com o foco: quando a frase "Nada falta" aparece (e a linha que apaga ja foi), o foco vai a ela. */
  useLayoutEffect(() => {
    if (!pedirFocoNoVazio.current || naTela.length || saidasNoAr.current > 0) return;
    pedirFocoNoVazio.current = false;
    if (focoPerdido()) vazio.current?.focus();
  }, [naTela.length, saidas, pedirFocoNoVazio, saidasNoAr]);

  /* O FLIP da casa (o mesmo de `useListFlip`, com o atributo proprio): a troca de loja mede de novo sem animar. */
  const leve = useSyncExternalStore(ouvirModoLeve, lerModoLeve, semModoLeve);
  const tempo = useRef<FlipTiming>({ duration: VOO_RESERVA_MS, easing: CURVA_RESERVA, fallbackEasing: CURVA_RESERVA });
  const raizLida = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    const raiz = lista.current;
    if (!raiz || raizLida.current === raiz) return;
    raizLida.current = raiz;
    tempo.current.duration = readDurationToken(raiz, "--ros-duration-fly", VOO_RESERVA_MS);
    tempo.current.easing = readEasingToken(raiz, "--ros-ease-spring", CURVA_RESERVA);
  });
  const lente = data.lens.activeBrandId ?? "todas";
  const evento = String(saidas);
  const seco = `${lente}|${evento}`;
  useFlip(lista, { attribute: ATRIBUTO_DO_FLIP, eventKey: leve ? seco : evento, layoutKey: leve ? seco : lente, timing: tempo.current });

  let corpo: ReactNode;
  if (!naTela.length) {
    corpo = (
      <p ref={vazio} className="cda-ini-vazio" role="status" tabIndex={-1}>
        {t("cardapio.casa.inicio.falta.nada")}
      </p>
    );
  } else {
    corpo = (
      <div ref={lista} className="cda-ini-lista">
        {naTela.map((grupo) => {
          const nome = t(ROTULO_DO_NIVEL[grupo.nivel]);
          return (
            <Fragment key={grupo.nivel}>
              <p className="cda-ini-rotulo" data-ini-flip={`grupo:${grupo.nivel}`}>
                {grupo.contagem > 0 ? t("cardapio.casa.inicio.falta.grupo", { nivel: nome, count: grupo.contagem }) : nome}
              </p>
              <ul className="cda-ini-linhas">
                {grupo.linhas.map((linha) =>
                  linha.tipo === "saindo" ? (
                    <li key={`saindo:${linha.pendencia.id}`} className="cda-ini-item cda-ini-item--saindo" aria-hidden="true" inert>
                      <LinhaQueSai pendencia={linha.pendencia} />
                    </li>
                  ) : (
                    <li key={linha.pendencia.id} className="cda-ini-item" data-ini-flip={linha.pendencia.id}>
                      <LinhaDaFalta pendencia={linha.pendencia} consertos={consertos} />
                    </li>
                  ),
                )}
              </ul>
            </Fragment>
          );
        })}
      </div>
    );
  }

  return (
    <div className={`cda-ini-bandeja cda-ini-bandeja--falta${inteira ? " cda-ini-bandeja--inteira" : ""}`} data-inv="T1 T2 A1.uma-vez-por-faixa 12.faixa">
      <Bandeja
        id={`${id}-falta`}
        icone={ListChecks}
        tom={area.tom}
        titulo={t("cardapio.casa.inicio.falta.titulo")}
        contagem={
          temLinhas && total > 0 ? (
            <span className="cdk-count cdk-count--fracao">
              <span aria-hidden="true">{total}</span>
              <span className="ros-sr-only">{t("cardapio.casa.inicio.falta.contagem", { count: total })}</span>
            </span>
          ) : undefined
        }
        pe={
          temLinhas ? (
            /* O pe com a altura do pe da outra bandeja (o botao de 44): os textos dos dois pes na mesma linha, e o alvo do "ir" dentro dele. */
            <div className="cda-ini-pe cda-ini-pe--ir">
              <IrPara rotulo={t("cardapio.casa.inicio.falta.verTodos")} aoIr={() => ir({ area: "produtos", filtro: "falta" }, { chegada: { veioDe: "inicio" } })} />
            </div>
          ) : undefined
        }
      >
        {corpo}
      </Bandeja>
    </div>
  );
}
