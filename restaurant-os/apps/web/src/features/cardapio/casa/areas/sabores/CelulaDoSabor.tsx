import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronRight } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { Modifier } from "../../../../../lib/api";
import { CasaProvedor, useCasa, type CasaContexto } from "../../casa-contexto";
import { nomeCurto } from "../../coluna/alcance";
import { FotoMini } from "../../pecas/FotoMini";
import { useFotoDaOpcao, useTextoDaFase, useTextosDaFoto, useTextosDoCampo } from "../../use-gravacao";
import { ROTULO_DA_FAIXA, type FaixaDoSabor } from "./faixas";
import { celulaDaFoto, type ColunaDaGrade, type LinhaDaGrade } from "./grade";
import { celulasNaFamilia, useAcoesDosSabores } from "./use-sabores";
import "./sabores.css";

/*
 * A CELULA SABOR (conceito 4.4, a coluna de 280 que gruda a esquerda; regua
 * unica 4.2 e 4.5), como a loja mostra o sabor. Decisao A do diretor sobre a
 * observacao 8 (a linha da grade nunca cresce pela 2a linha):
 *   - a miniatura de 44, quadrada com raio 12 (nenhuma foto do painel e
 *     redonda), a da primeira lista que tem o sabor. No computador a foto E o
 *     botao (decisao 2 do dono): vazia, a camera no meio e o nome acessivel
 *     "Por foto no sabor Abobrinha"; nenhum "Por foto" escrito na grade. A
 *     foto nova vale nas listas em que o sabor esta, gravada nelas todas num
 *     lote so (um Desfazer);
 *   - no topo, SO o nome N 14/700 com a seta, que abre a linha no lugar: ate
 *     2 linhas, sem partir palavra;
 *   - na 2a linha, SEMPRE, a faixa da loja num selo de 24 ("Classica", "Da
 *     casa", "Especial"); enquanto a foto sobe, a fase do envio ("Enviando
 *     42%") entra no lugar do selo. Uma linha so.
 * O recheio NAO entra na linha da grade. Ele mora na linha aberta (o campo
 * Recheio), no celular e na busca. A altura da linha e a mesma em toda a
 * grade, em toda largura, com e sem "Selecionar" e com busca: o nome em 2
 * linhas e o selo de 24 (sabores.css, a linha de 72).
 * Com "Selecionar", a caixa de marcar de 44 na frente.
 * No celular (CelularSabores) o "Por foto" continua escrito na 2a linha, com
 * o recheio: la a miniatura nao basta como convite.
 * Os retornos no lugar (o historico da foto) dizem o nome curto (`nomeCurto`).
 * Comentario sem acento (catraca de i18n).
 */

type Celula = { coluna: ColunaDaGrade; opcao: Modifier };

/** A frase do historico da foto do sabor ("Sabor Abobrinha: foto em 3 listas"). */
const CHAVE_DA_FOTO = "cardapio.casa.sabores.historico.foto";

type CatalogoDaCasa = CasaContexto["catalog"];

export type FotoDoSaborProps = {
  celula: Celula;
  linha: LinhaDaGrade;
  /** As listas da familia (as escondidas inclusive): a foto nova vale em todas em que o sabor esta. */
  familia: readonly ColunaDaGrade[];
  nome: string;
  editar: boolean;
  /** 44 na celula e no celular (a miniatura); 56 na linha aberta (a foto de lista). */
  tamanho?: 44 | 56;
  /** A fase do envio ("Enviando 42%"), ou null quando nao ha envio: a linha a escreve na 2a linha (na grade, no lugar do selo). */
  aoEnvio?: (fase: string | null) => void;
  /**
   * O erro do envio (o curto da conceito 5.2, "A FOTO") ou a recusa da
   * gravacao, em frase; null quando some. Quem mostra e a linha: a foto de 44
   * nao tem lugar para a frase.
   */
  aoErro?: (frase: string | null) => void;
  /**
   * So o "Tentar de novo" da pergunta de saida, pela chave da falha
   * ("foto:opcao:GRUPO:OPCAO"), com a area fechada: registra o tentar do lote
   * e nao desenha nada (`ReenvioDaFotoDaOpcao`).
   */
  soTentar?: string;
};

/*
 * A FOTO DO SABOR NUM LOTE SO (conceito 4.4: "A gravacao vai as 3 opcoes, com
 * um Desfazer so"). O envio e o de sempre (`useFotoDaOpcao`, preso a opcao da
 * primeira lista: as fases, o "Cancelar envio", o erro curto e o "Tentar de
 * novo"). So a gravacao da foto que subiu muda: esta foto ve um catalogo
 * proprio, que troca o PATCH da opcao pelo lote de todas as celulas do sabor
 * na familia (`mudarNaLinha`, `catalog.patchMany`). Uma entrada no historico,
 * um Desfazer, e o Ctrl+Z volta as listas juntas; nada fica para espelhar
 * depois (sair de Sabores com a foto subindo grava em todas). A vez de gravar
 * espera todas as celulas, e a recusa do lote e a frase do selo da foto.
 */
export function FotoDoSabor(props: FotoDoSaborProps) {
  const casa = useCasa();
  const { mudarNaLinha } = useAcoesDosSabores();
  const { celula, linha, familia, nome } = props;
  const opcaoId = celula.opcao.id;
  const [recusa, setRecusa] = useState<string | null>(null);
  /* O sabor de agora: a foto que sobe grava nas celulas do momento em que ela chega. */
  const agora = useRef({ linha, familia, nome, mudarNaLinha });
  agora.current = { linha, familia, nome, mudarNaLinha };
  const base = casa.catalog;
  const catalog = useMemo<CatalogoDaCasa>(() => {
    const daFoto = (entidade: string, id: string, campo: string) => entidade === "modifier" && id === opcaoId && campo === "image";
    const celulas = () => celulasNaFamilia(agora.current.linha, agora.current.familia);
    /* A recusa do lote mora em cada item ("modifier:ID:lote"): vale para toda montagem desta foto (a celula e a linha aberta). */
    const doLote = () => celulas().reduce<string | null>((achada, item) => achada ?? base.errorOf("modifier", item.opcao.id, "lote"), null);
    return {
      ...base,
      isPending: (id) => (id === opcaoId ? celulas().some((item) => base.isPending(item.opcao.id)) : base.isPending(id)),
      errorOf: (entidade, id, campo) => (daFoto(entidade, id, campo) ? (recusa ?? base.errorOf(entidade, id, campo) ?? doLote()) : base.errorOf(entidade, id, campo)),
      patch: (alvo, antes, depois, campo, rotulo, desfaz) => {
        if (!daFoto(alvo.entity, alvo.id, campo)) return base.patch(alvo, antes, depois, campo, rotulo, desfaz);
        const imageUrl = typeof depois.imageUrl === "string" ? depois.imageUrl : null;
        const { nome: doSabor, mudarNaLinha: gravarNaLinha } = agora.current;
        return gravarNaLinha(celulas(), { imageUrl }, { key: CHAVE_DA_FOTO, params: { name: nomeCurto(doSabor) } }).then((saida) => {
          setRecusa(saida.motivo);
          return saida.ok;
        });
      },
    };
  }, [base, opcaoId, recusa]);
  const valor = useMemo<CasaContexto>(() => ({ ...casa, catalog }), [casa, catalog]);
  return (
    <CasaProvedor valor={valor}>
      <FotoDoSaborNoLote {...props} />
    </CasaProvedor>
  );
}

function FotoDoSaborNoLote({ celula, nome, editar, tamanho = 44, aoErro, aoEnvio, soTentar }: FotoDoSaborProps) {
  const { t } = useTranslation();
  const fase = useTextoDaFase();
  const foto = useFotoDaOpcao(celula.coluna.grupo, celula.opcao);
  const url = celula.opcao.imageUrl ?? null;
  const textosDaFoto = useTextosDaFoto(nome, Boolean(url));
  const { naoSalvo } = useTextosDoCampo();
  /* O erro do envio ("O arquivo passa de ...") ou a recusa da gravacao: nunca calado. */
  const frase = foto.erroDoEnvio ? textosDaFoto.erro(foto.erroDoEnvio) : foto.gravacao?.estado === "erro" ? (foto.gravacao.mensagem ?? naoSalvo) : null;
  const avisar = useRef(aoErro);
  avisar.current = aoErro;
  useEffect(() => {
    avisar.current?.(frase);
  }, [frase]);
  useEffect(() => () => avisar.current?.(null), []);
  /* A fase do envio vai para a 2a linha de quem mostra a miniatura (e sai quando acaba ou desmonta). */
  const faseDoEnvio = foto.envio ? fase(foto.envio) : null;
  const avisarEnvio = useRef(aoEnvio);
  avisarEnvio.current = aoEnvio;
  useEffect(() => {
    avisarEnvio.current?.(faseDoEnvio);
  }, [faseDoEnvio]);
  useEffect(() => () => avisarEnvio.current?.(null), []);
  const registrar = useCasa().gravacao.registrarTentativa;
  const { tentar } = foto;
  useEffect(() => (soTentar ? registrar(soTentar, tentar) : undefined), [soTentar, registrar, tentar]);
  if (soTentar) return null;
  const rotulo = url ? t("cardapio.casa.sabores.grade.fotoTrocar", { sabor: nome }) : t("cardapio.casa.sabores.grade.fotoPor", { sabor: nome });
  return (
    <span className="cda-sab-sabor__foto">
      <FotoMini
        tamanho={tamanho}
        url={url}
        nome={nome}
        rotulo={rotulo}
        envio={foto.envio && faseDoEnvio ? { fase: faseDoEnvio, porcento: foto.envio.porcento } : null}
        aoArquivo={editar ? (arquivo) => void foto.enviar(arquivo) : undefined}
      />
    </span>
  );
}

/**
 * A fase do envio da foto do sabor ("Enviando 42%"), ou null sem envio.
 * `aoEnvio` vai para a `FotoDoSabor` da linha. Na grade do computador a fase
 * entra no lugar do selo da faixa.
 */
export function useFaseDaFoto(): { fase: string | null; aoEnvio: (fase: string | null) => void } {
  const [fase, setFase] = useState<string | null>(null);
  return { fase, aoEnvio: setFase };
}

/**
 * O que a 2a linha do CELULAR diz ao lado da miniatura de 44 (regua unica
 * 4.5): a fase do envio, ou "Por foto" quando a miniatura vazia e botao (pode
 * editar); com foto, nada. O rotulo e so texto: o controle (44, com teclado)
 * e o botao da miniatura. A grade do computador nao escreve o "Por foto"
 * (decisao 2 do dono): ela usa so a fase (`useFaseDaFoto`).
 */
export function useAoLadoDaFoto(celula: Celula | null, editar: boolean): { aoLado: string | null; aoEnvio: (fase: string | null) => void } {
  const { t } = useTranslation();
  const { fase, aoEnvio } = useFaseDaFoto();
  const vazia = Boolean(celula && editar && !celula.opcao.imageUrl);
  return { aoLado: fase ?? (vazia ? t("cardapio.casa.comum.foto.por") : null), aoEnvio };
}

/**
 * A 2a linha do sabor no CELULAR (M 12/600): o "Por foto" (ou a fase) e o
 * recheio, correndo como texto. A grade do computador usa `SeloOuFase`.
 */
export function MetaDoSabor({ aoLado, recheio }: { aoLado: string | null; recheio: string | null }) {
  const { t } = useTranslation();
  if (!aoLado && !recheio) return null;
  return (
    <span className="cda-sab-sabor__meta">
      {aoLado ? (
        <span className="cda-sab-sabor__porfoto" aria-hidden="true">
          {aoLado}
        </span>
      ) : null}
      {aoLado && recheio ? (
        <span className="cda-sab-sabor__ponto" aria-hidden="true">
          {` ${t("cardapio.casa.comum.separador")} `}
        </span>
      ) : null}
      {recheio ? <span className="cda-sab-sabor__recheio">{recheio}</span> : null}
    </span>
  );
}

/**
 * A 2a linha da grade do computador (decisao A da observacao 8): o selo da
 * faixa da loja (24, R 12/700) ou, enquanto a foto sobe, a fase do envio no
 * lugar dele (M 12/600). A fase e so texto para o olho (`aria-hidden`): o
 * leitor de tela ja a ouve no status da miniatura. Sem faixa e sem envio
 * (o sabor pausado nao entra no trilho da loja), nada.
 */
export function SeloOuFase({ faixa, fase }: { faixa: FaixaDoSabor | null; fase: string | null }) {
  const { t } = useTranslation();
  if (!fase && !faixa) return null;
  return (
    <span className="cda-sab-sabor__meta cda-sab-sabor__meta--grade">
      {fase ? (
        <span className="cda-sab-sabor__fase" aria-hidden="true">
          {fase}
        </span>
      ) : faixa ? (
        <span className="cda-sab-faixa">{t(ROTULO_DA_FAIXA[faixa])}</span>
      ) : null}
    </span>
  );
}

export type CelulaDoSaborProps = {
  linha: LinhaDaGrade;
  colunas: readonly ColunaDaGrade[];
  /** As listas da familia (as escondidas inclusive), para a foto nova valer em todas. */
  familia: readonly ColunaDaGrade[];
  editar: boolean;
  aberta: boolean;
  aoAbrir: () => void;
  faixa: FaixaDoSabor | null;
  /** "Selecionar": a caixa de marcar e o estado dela. */
  marcar?: { marcado: boolean; aoMarcar: (marcado: boolean) => void } | null;
  /** O id do nome (a linha aberta e nomeada por ele). */
  idDoNome: string;
  /** O erro da foto do sabor, para a linha do erro da grade (na largura da grade). */
  aoErroDaFoto?: (frase: string | null) => void;
};

export function CelulaDoSabor({ linha, colunas, familia, editar, aberta, aoAbrir, faixa, marcar = null, idDoNome, aoErroDaFoto }: CelulaDoSaborProps) {
  const { t } = useTranslation();
  const celula = celulaDaFoto(linha, colunas);
  const nome = linha.name;
  const { fase, aoEnvio } = useFaseDaFoto();
  return (
    <th scope="row" className="cda-sab-sabor">
      <span className="cda-sab-sabor__grade">
        {marcar ? (
          <label className="cda-sab-sabor__marcar">
            <input
              type="checkbox"
              checked={marcar.marcado}
              aria-label={t("cardapio.casa.sabores.grade.marcar", { sabor: nome })}
              onChange={(evento) => marcar.aoMarcar(evento.target.checked)}
            />
          </label>
        ) : null}
        {celula ? <FotoDoSabor celula={celula} linha={linha} familia={familia} nome={nome} editar={editar} aoErro={aoErroDaFoto} aoEnvio={aoEnvio} /> : null}
        <span className="cda-sab-sabor__texto">
          <span className="cda-sab-sabor__topo">
            <button
              type="button"
              id={idDoNome}
              className="cda-sab-sabor__nome"
              aria-expanded={aberta}
              aria-label={aberta ? t("cardapio.casa.sabores.grade.fecharLinha", { sabor: nome }) : t("cardapio.casa.sabores.grade.abrir", { sabor: nome })}
              data-inv="5.renomear"
              onClick={aoAbrir}
            >
              <span className="cda-sab-sabor__nome-texto">{nome}</span>
              <ChevronRight className="cda-sab-sabor__seta" size={16} aria-hidden="true" />
            </button>
          </span>
          <SeloOuFase faixa={faixa} fase={fase} />
        </span>
      </span>
    </th>
  );
}
