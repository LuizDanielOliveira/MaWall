import { useEffect, useRef, useState, type CSSProperties } from "react";
import { useTranslation } from "react-i18next";
import type { Modifier } from "../../../../../lib/api";
import { moneyParts } from "../../../model/dinheiro";
import { CasaCampoDinheiro, type CasaTentarDeNovo } from "../../casa-campos";
import { useGravacao, useGravacaoDoCampo, useTextosDoCampo } from "../../use-gravacao";
import { useErroDoDinheiro } from "./erro-do-dinheiro";
import type { ColunaDaGrade, LinhaDaGrade } from "./grade";
import { useAcoesDosSabores } from "./use-sabores";
import "./sabores.css";

/*
 * A CELULA DE PRECO DA GRADE (conceito 4.4): o dinheiro compacto da casa
 * (44; o numero digitado em Pd, mono 16/700, a direita), que grava ao sair ou no Enter e
 * acende o veredito verde de 1400 ms. Enter e seta para baixo descem na mesma
 * coluna; Shift+Enter e seta para cima sobem; Tab vai a celula do lado; Esc
 * desiste (o `vizinho` da coluna). Gravando, o campo fica ocupado, nunca
 * desligado.
 *   - Celula vazia: tracejada, "+ preco"; digitar CRIA o sabor naquela lista
 *     (zero e recusado).
 *   - Pausado so naquela lista: o preco riscado.
 *   - Sem permissao de editar: o preco so lido (P, Hanken tabular 16/700;
 *     a mono fica so no numero digitado).
 *   - O reajuste aplicado acende as celulas que mudaram em fila de 36 ms
 *     (teto no oitavo): `ordemAcesa` e a posicao na fila.
 *   - A RECUSA nao cabe nos 140 da celula em 2 linhas: a celula fica marcada
 *     (borda de erro, `aria-invalid`) e a frase vai para quem desenha a linha
 *     (`aoErro`), que a escreve na largura da linha inteira.
 * `data-campo="sabores.preco:OPCAO"` e o foco que o toque no celular pede.
 * Comentario sem acento (catraca de i18n).
 */

export type CelulaDePrecoProps = {
  coluna: ColunaDaGrade;
  linha: LinhaDaGrade;
  /** O nome do sabor como a linha mostra. */
  nome: string;
  opcao: Modifier | null;
  editar: boolean;
  /** A celula que a chegada pediu (o anel neutro). */
  marcada?: boolean;
  /** A posicao na fila do reajuste que acabou de aplicar (null = nao acende). */
  ordemAcesa?: number | null;
  /** A recusa a vista desta celula (ou null), para a linha escrever na largura dela (obrigatorio: nos 140 ela nao cabe). */
  aoErro: (mensagem: string | null) => void;
  /** Na recusa do servidor, como tentar de novo (o "Tentar de novo" ao lado da frase); null no resto. */
  aoTentar?: (tentar: CasaTentarDeNovo | null) => void;
};

type AvisoDeErro = (mensagem: string | null) => void;
type AvisoDeTentar = (tentar: CasaTentarDeNovo | null) => void;

const TETO_DA_FILA = 7;

function estiloDaFila(ordem: number | null | undefined): CSSProperties | undefined {
  if (ordem === null || ordem === undefined) return undefined;
  return { ["--cda-fila" as string]: String(Math.min(ordem, TETO_DA_FILA)) };
}

/** Quem avisa a recusa tambem avisa que ela saiu de vista quando a celula desmonta (e o tentar com ela). */
function useAvisoDeErro(aoErro: AvisoDeErro, aoTentar?: AvisoDeTentar): AvisoDeErro {
  const avisar = useRef(aoErro);
  avisar.current = aoErro;
  const avisarTentar = useRef(aoTentar);
  avisarTentar.current = aoTentar;
  useEffect(
    () => () => {
      avisarTentar.current?.(null);
      avisar.current(null);
    },
    [],
  );
  return aoErro;
}

function CelulaExistente({
  coluna,
  nome,
  opcao,
  aoErro,
  aoTentar,
}: {
  coluna: ColunaDaGrade;
  nome: string;
  opcao: Modifier;
  aoErro: AvisoDeErro;
  aoTentar?: AvisoDeTentar;
}) {
  const { t } = useTranslation();
  const acoes = useAcoesDosSabores();
  const textos = useTextosDoCampo();
  const erroDe = useErroDoDinheiro();
  const { gravacao, gravar } = useGravacaoDoCampo(acoes.errorOf("modifier", opcao.id, "price"), `catalogo:modifier:${opcao.id}:price`);
  return (
    <CasaCampoDinheiro
      variante="compacto"
      centavos={opcao.priceCents}
      rotuloAcessivel={t("cardapio.casa.sabores.grade.precoDe", { sabor: nome, lista: coluna.rotulo })}
      zero="recusa"
      gravacao={gravacao}
      textos={textos}
      erroDe={erroDe}
      chave={`sabores.preco:${opcao.id}`}
      vizinho={`sabores:${coluna.id}`}
      aoErro={aoErro}
      aoTentar={aoTentar}
      onGravar={(centavos) => {
        if (centavos === null) return;
        void gravar(
          () => acoes.gravarPreco(coluna, opcao, nome, centavos),
          () => !acoes.isPending(opcao.id),
        );
      }}
    />
  );
}

function CelulaVazia({
  coluna,
  linha,
  nome,
  aoErro,
  aoTentar,
}: {
  coluna: ColunaDaGrade;
  linha: LinhaDaGrade;
  nome: string;
  aoErro: AvisoDeErro;
  aoTentar?: AvisoDeTentar;
}) {
  const { t } = useTranslation();
  const acoes = useAcoesDosSabores();
  const textos = useTextosDoCampo();
  const erroDe = useErroDoDinheiro();
  const [recusa, setRecusa] = useState<string | null>(null);
  const { gravacao, gravar } = useGravacao(recusa);
  return (
    <CasaCampoDinheiro
      variante="compacto"
      centavos={null}
      permitirVazio
      placeholder={t("cardapio.casa.sabores.grade.maisPreco")}
      rotuloAcessivel={t("cardapio.casa.sabores.grade.precoDe", { sabor: nome, lista: coluna.rotulo })}
      zero="recusa"
      gravacao={gravacao}
      textos={textos}
      erroDe={erroDe}
      chave={`sabores.novo:${coluna.id}:${linha.key}`}
      vizinho={`sabores:${coluna.id}`}
      aoErro={aoErro}
      aoTentar={aoTentar}
      onGravar={(centavos) => {
        if (centavos === null) return;
        void gravar(async () => {
          const saida = await acoes.criarNaLista(coluna, nome, centavos);
          setRecusa(saida.ok ? null : saida.error || null);
          return saida.ok;
        });
      }}
    />
  );
}

/** O campo de preco sem a celula da tabela (a grade e a linha de dois andares do celular). */
export function CampoDoPreco({
  coluna,
  linha,
  nome,
  opcao,
  editar,
  aoErro,
  aoTentar,
}: Pick<CelulaDePrecoProps, "coluna" | "linha" | "nome" | "opcao" | "editar" | "aoErro" | "aoTentar">) {
  const aviso = useAvisoDeErro(aoErro, aoTentar);
  if (!editar) return opcao ? <span className="cda-sab-celula__leitura">{moneyParts(opcao.priceCents).amount}</span> : null;
  if (opcao)
    return (
      <span className="cda-sab-celula__campo" data-inv="I6 I6.vale-na-hora I6.esc-desfaz">
        <CelulaExistente coluna={coluna} nome={nome} opcao={opcao} aoErro={aviso} aoTentar={aoTentar} />
      </span>
    );
  return (
    <span className="cda-sab-celula__campo" data-inv="I6.mais-preco-cria">
      <CelulaVazia coluna={coluna} linha={linha} nome={nome} aoErro={aviso} aoTentar={aoTentar} />
    </span>
  );
}

export function CelulaDePreco({ coluna, linha, nome, opcao, editar, marcada = false, ordemAcesa = null, aoErro, aoTentar }: CelulaDePrecoProps) {
  const classes = [
    "cda-sab-celula",
    opcao ? "" : "cda-sab-celula--vazia",
    opcao && !opcao.isActive ? "cda-sab-celula--pausada" : "",
    marcada ? "cda-sab-celula--marcada" : "",
    ordemAcesa !== null ? "cda-sab-celula--acesa" : "",
  ]
    .filter(Boolean)
    .join(" ");
  return (
    <td className={classes} style={estiloDaFila(ordemAcesa)} data-grupo={coluna.id} data-opcao={opcao?.id}>
      <CampoDoPreco coluna={coluna} linha={linha} nome={nome} opcao={opcao} editar={editar} aoErro={aoErro} aoTentar={aoTentar} />
    </td>
  );
}

/**
 * A celula da coluna de um tamanho (a casa que vende por tamanho): o preco do
 * sabor naquele tamanho, calculado pelo multiplicador, em leitura e suave.
 */
export function CelulaCalculada({ centavos, rotulo }: { centavos: number | null; rotulo: string }) {
  return (
    <td className="cda-sab-celula cda-sab-celula--calculada">
      {centavos !== null ? (
        <>
          <span className="cda-sab-celula__calculada" aria-hidden="true">
            {moneyParts(centavos).amount}
          </span>
          <span className="ros-sr-only">{rotulo}</span>
        </>
      ) : null}
    </td>
  );
}
