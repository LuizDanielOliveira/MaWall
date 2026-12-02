import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { PackageX } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "../../../../../ui/components/Button";
import { useCasa, type CasaTexto } from "../../casa-contexto";
import { areaDe } from "../../casa-registro";
import { estiloDoPavio, usePavio, useSegundosDoPavio } from "../../movimento/pavio";
import { semMovimento } from "../../movimento/voo";
import { Bandeja } from "../../pecas/Bandeja";
import { BuscaDoDestino } from "../../pecas/BuscaDoDestino";
import { IrPara } from "../../pecas/IrPara";
import { PerguntaNoLugar } from "../../pecas/PerguntaNoLugar";
import { contaDosAchados, nomesDasListas, type ItemDoAcabou } from "./acabou";
import { LinhaDoAcabou, RecusaNaLinha } from "./LinhasDoInicio";
import { FOCO_DO_ACABOU, juntarNomes, type DesfazerDoAcabou, type EstadoDoAcabou, type ResultadoDoAcabou } from "./use-acabou";

/*
 * "O QUE ACABOU?" (conceito 4.1, a bandeja da esquerda): a busca de 44 no
 * alto (presa quando a lista rola), "PAUSADOS AGORA - 3" e as linhas dos
 * pausados com a chave; com texto, "ACHADOS - 5" e as linhas achadas, e o
 * "Pausar os 5" dourado no pe enquanto ha texto (o lider da vista recua).
 *
 *   - Enter na busca so leva o foco ao primeiro achado: nunca pausa.
 *   - Depois de "Pausar os 5", as linhas riscam sem animar (troca seca, o
 *     teto da casa; tambem durante o Desfazer de uma vez) e o pe ganha a linha
 *     do resultado com o carimbo "ACABOU" (o unico da tela), que bate uma vez:
 *     "Pausou 5 itens com calabresa." e o Desfazer de uma vez (o pavio de 5 s
 *     da casa; sem movimento, escrito).
 *   - O "Pausar os 5" que some com o foco dentro (o gesto aceito por Enter ou
 *     Espaco) nunca deixa o foco no <body>: ele vai ao Desfazer, ou a busca.
 *   - "Voltar todos a vender (3)" pergunta no lugar (foco em "Manter"; Esc
 *     mantem).
 *   - A frase do resultado e a do servidor (o que ele aceitou); o que ele
 *     recusou fica dito no lugar, com "Tentar de novo", com os nomes curtos.
 *   - O produto bloqueado nos achados (o bloqueio vence a pausa) leva a porta
 *     T1.bloqueio-vence-pausa na propria linha.
 *   - No celular e na camada 1 o exemplo do campo e o curto (nada cortado a
 *     320); no computador, o da conceito.
 * Sem permissao de editar, a busca e as linhas ficam (ver o que acabou), sem
 * chave nem gesto.
 * Comentario sem acento (catraca de i18n).
 */

/** Quanto tempo as linhas trocam secas depois de um gesto de varias linhas (a resposta e a releitura chegam juntas). */
const SECO_DEPOIS_MS = 1500;

/** A porta da linha que cumpre "o bloqueio vence a pausa" (o produto bloqueado: "Nao vende" no lugar da chave). */
const PORTA_DO_BLOQUEIO = { "data-inv": "T1.bloqueio-vence-pausa" } as const;

/** "A e B" ou "A, B e mais 3" (ate dois nomes na frase, cada um curto). */
function useNomesCurtos() {
  const { t, i18n } = useTranslation();
  return (nomes: readonly string[]) => juntarNomes(t, i18n.language, nomes);
}

/** As linhas trocam secas durante um gesto de varias linhas (e do Desfazer dele) e logo depois. */
function useTrocaSeca(ocupado: boolean): boolean {
  const [seco, setSeco] = useState(ocupado);
  useEffect(() => {
    if (ocupado) {
      setSeco(true);
      return;
    }
    const relogio = window.setTimeout(() => setSeco(false), SECO_DEPOIS_MS);
    return () => window.clearTimeout(relogio);
  }, [ocupado]);
  return seco || ocupado;
}

/** O Desfazer de uma vez do resultado: o pavio da casa (5 s da gravacao), escrito sem movimento. */
function DesfazerDoResultado({ desfazer, chave, aoDesfazer, desfazendo }: { desfazer: Extract<DesfazerDoAcabou, { estado: "aberto" }>; chave: string; aoDesfazer: () => void; desfazendo: boolean }) {
  const { t } = useTranslation();
  const { armado, vivo } = usePavio(chave, desfazer.desde);
  const segundos = useSegundosDoPavio(chave, vivo, desfazer.desde);
  const [estilo] = useState(() => estiloDoPavio(desfazer.desde));
  if (!vivo && !desfazendo) return null;
  const escrito = semMovimento();
  return (
    <>
      <span className="cda-ini-resultado__ponto" aria-hidden="true">
        {t("cardapio.casa.comum.separador")}
      </span>
      <button
        type="button"
        className="cdk-undo__botao cda-ini-resultado__desfazer"
        aria-disabled={armado && !desfazendo ? undefined : true}
        aria-busy={desfazendo || undefined}
        onClick={() => {
          if (armado && !desfazendo) aoDesfazer();
        }}
      >
        {escrito ? t("cardapio.casa.comum.desfazerEm", { segundos }) : t("cardapio.casa.comum.desfazer")}
        {escrito || desfazendo ? null : <span className="cdk-undo__fuse cdk-pavio" style={estilo} aria-hidden="true" />}
      </button>
    </>
  );
}

/** A frase do resultado (o que o servidor aceitou), por extenso. */
function fraseDoResultado(resultado: ResultadoDoAcabou): CasaTexto {
  const termo = resultado.termo;
  if (resultado.acao === "pausar") {
    if (resultado.feitos <= 0) return { key: "cardapio.casa.inicio.acabou.resultado.nadaPausado" };
    if (resultado.feitos < resultado.total) return { key: "cardapio.casa.inicio.acabou.resultado.pausouParte", params: { feitos: resultado.feitos, count: resultado.total, termo } };
    return { key: "cardapio.casa.inicio.acabou.resultado.pausou", params: { count: resultado.feitos, termo } };
  }
  if (resultado.feitos <= 0) return { key: "cardapio.casa.inicio.acabou.resultado.nadaVoltou" };
  if (resultado.feitos < resultado.total) return { key: "cardapio.casa.inicio.acabou.resultado.voltouParte", params: { feitos: resultado.feitos, count: resultado.total } };
  return { key: "cardapio.casa.inicio.acabou.resultado.voltou", params: { count: resultado.feitos } };
}

/** A linha do resultado no pe: o carimbo (so no que pausou), a frase, o Desfazer e o que nao foi salvo. */
function LinhaDoResultado({ estado, bate }: { estado: EstadoDoAcabou; bate: boolean }) {
  const { t } = useTranslation();
  const nomesCurtos = useNomesCurtos();
  const { resultado, desfazer, desfazendo } = estado;
  if (!resultado) return null;
  const desfazerAgora = () => {
    void estado.aoDesfazer();
  };
  let frase: string;
  if (desfazer.estado === "desfeito") {
    frase =
      resultado.acao === "pausar"
        ? t("cardapio.casa.inicio.acabou.resultado.desfeitoPausa", { count: resultado.feitos })
        : t("cardapio.casa.inicio.acabou.resultado.desfeitoVolta", { count: resultado.feitos });
  } else {
    const texto = fraseDoResultado(resultado);
    frase = t(texto.key, texto.params);
  }
  const carimbo = resultado.acao === "pausar" && resultado.feitos > 0 && desfazer.estado !== "desfeito";
  let recusa: ReactNode = null;
  if (desfazer.estado === "recusado") {
    recusa = <RecusaNaLinha texto={t("cardapio.casa.estado.desfazerRecusado", { nome: nomesCurtos(desfazer.nomes) })} tentar={null} />;
  } else if (estado.falhaAoDesfazer && desfazer.estado === "aberto") {
    recusa = <RecusaNaLinha texto={t("cardapio.casa.inicio.acabou.resultado.desfazerFalhou")} tentar={desfazendo ? null : desfazerAgora} />;
  } else if (resultado.falhos.length && desfazer.estado !== "desfeito") {
    const nomes = nomesCurtos(resultado.falhos);
    const texto = resultado.motivo
      ? t("cardapio.casa.inicio.acabou.resultado.naoSalvoPorque", { nomes, motivo: resultado.motivo })
      : t("cardapio.casa.inicio.acabou.resultado.naoSalvo", { nomes });
    const tentar = resultado.acao === "pausar" ? estado.pausar : estado.voltar;
    recusa = <RecusaNaLinha texto={texto} tentar={estado.gravando ? null : () => void tentar()} />;
  }
  return (
    <div className="cda-ini-resultado" role="status">
      <p className="cda-ini-resultado__linha">
        {carimbo ? (
          <span className={`cda-ini-carimbo${bate ? " cda-ini-carimbo--bate" : ""}`} aria-hidden="true">
            {t("cardapio.casa.inicio.acabou.carimbo")}
          </span>
        ) : null}
        <span className="cda-ini-resultado__frase">{frase}</span>
        {desfazer.estado === "aberto" ? (
          <DesfazerDoResultado desfazer={desfazer} chave={`acabou:${resultado.desde}:${resultado.acao}`} aoDesfazer={desfazerAgora} desfazendo={desfazendo} />
        ) : null}
      </p>
      {recusa}
    </div>
  );
}

/** "Pausa nas 3 listas. Para pausar numa so, use Sabores": embaixo do sabor achado em mais de uma lista. */
function DicaDoSabor({ item }: { item: Extract<ItemDoAcabou, { tipo: "sabor" }> }) {
  const { t } = useTranslation();
  const { data, ir } = useCasa();
  const listas = nomesDasListas(item, data.products, data.groupsById);
  const primeira = item.celulas[0];
  if (listas.length < 2 || !primeira) return null;
  return (
    <p className="cda-ini-dica">
      {t("cardapio.casa.inicio.acabou.pausaNasListas", { count: listas.length })}{" "}
      <IrPara
        rotulo={t("cardapio.casa.inicio.acabou.useSabores")}
        aoIr={() => ir({ area: "sabores", lista: primeira.grupo.id }, { chegada: { veioDe: "inicio", foco: `sabores.preco:${primeira.opcao.id}` } })}
      />
    </p>
  );
}

/** O foco esta perdido: ninguem tem o foco, o <body> tem, ou quem tinha ja saiu da tela. */
function focoPerdido(): boolean {
  if (typeof document === "undefined") return false;
  const foco = document.activeElement;
  return !foco || foco === document.body || !foco.isConnected;
}

export type BandejaAcabouProps = {
  estado: EstadoDoAcabou;
  /** No celular a pagina rola: a bandeja cresce com as linhas, sem rolar por dentro. */
  inteira?: boolean;
};

export function BandejaAcabou({ estado, inteira = false }: BandejaAcabouProps) {
  const { t } = useTranslation();
  const { pode } = useCasa();
  const area = areaDe("inicio");
  const id = useId();
  const raiz = useRef<HTMLDivElement | null>(null);
  const linhas = useRef<HTMLUListElement | null>(null);
  const busca = useRef<HTMLSpanElement | null>(null);
  const [perguntando, setPerguntando] = useState(false);
  const seco = useTrocaSeca(estado.gravando !== null || estado.desfazendo);

  /* O carimbo bate so no resultado que nasce nesta montagem (voltar a tela nao anima). */
  const resultadoAoMontar = useRef(estado.resultado);
  const bate = estado.resultado !== null && estado.resultado !== resultadoAoMontar.current && !semMovimento();

  /* A busca com texto fecha a pergunta de "Voltar todos". */
  const temTexto = estado.temTexto;
  useEffect(() => {
    if (temTexto) setPerguntando(false);
  }, [temTexto]);

  /* Enter leva o foco ao nome do primeiro achado (o botao que abre), nunca a um gesto. */
  const focarPrimeiro = () => {
    const primeira = linhas.current?.querySelector<HTMLElement>("li");
    const alvo = primeira?.querySelector<HTMLElement>(".cda-pro-nome__abrir, .cda-ini-nome__abrir") ?? primeira?.querySelector<HTMLElement>("button, input");
    alvo?.focus();
  };

  const modo = temTexto ? "achados" : "pausados";
  const mostradas = temTexto ? estado.achados : estado.linhasPausadas;

  let rotulo: ReactNode = null;
  if (temTexto && estado.achados.length) {
    rotulo = <p className="cda-ini-rotulo">{t("cardapio.casa.inicio.acabou.achados", { count: contaDosAchados(estado.achados) })}</p>;
  } else if (!temTexto && estado.pausadosAgora > 0) {
    rotulo = <p className="cda-ini-rotulo">{t("cardapio.casa.inicio.acabou.pausadosAgora", { count: estado.pausadosAgora })}</p>;
  }

  let nada: ReactNode = null;
  if (temTexto && !estado.achados.length) {
    nada = (
      <p className="cda-ini-nada" role="status">
        {t("cardapio.casa.inicio.acabou.nadaAchado", { termo: estado.termo.trim() })}
      </p>
    );
  } else if (!temTexto && estado.pausadosAgora === 0) {
    nada = (
      <p className="cda-ini-nada" role="status">
        {t("cardapio.casa.inicio.acabou.nadaPausado")}
      </p>
    );
  }

  /* ---------- o pe ---------- */

  const podePausar = pode.editar && temTexto && estado.paraPausar.total > 0;
  const podeVoltar = pode.editar && !temTexto && estado.linhasParaVoltar > 0;

  /*
   * O "Pausar os N" sai da arvore quando o gesto e aceito (a releitura zera o
   * que pausar), com o foco dentro se ele foi ativado pelo teclado: o foco vai
   * ao Desfazer que acabou de aparecer, ou a busca, e nunca fica no <body>
   * (a regra de foco da casa). A releitura pode chegar antes ou depois do
   * resultado: vale a passagem de "podia pausar" para "nao pode", e com o
   * gesto ainda no ar o foco espera a resposta (o Desfazer nasce com ela).
   */
  const podiaPausar = useRef(podePausar);
  const focoPendente = useRef(false);
  const gravandoAgora = estado.gravando;
  useLayoutEffect(() => {
    const antes = podiaPausar.current;
    podiaPausar.current = podePausar;
    if (antes && !podePausar && focoPerdido()) focoPendente.current = true;
    if (!focoPendente.current || gravandoAgora === "pausar") return;
    focoPendente.current = false;
    if (!focoPerdido()) return;
    const desfazer = raiz.current?.querySelector<HTMLElement>(".cda-ini-resultado__desfazer") ?? null;
    (desfazer ?? busca.current?.querySelector<HTMLElement>("input") ?? null)?.focus();
  }, [podePausar, estado.resultado, gravandoAgora]);

  const pergunta =
    perguntando && podeVoltar ? (
      <PerguntaNoLugar
        pergunta={t("cardapio.casa.inicio.acabou.perguntaVoltar", { count: estado.linhasParaVoltar })}
        manter={t("cardapio.casa.inicio.acabou.manterPausados")}
        confirmar={t("cardapio.casa.inicio.acabou.simVoltar", { count: estado.linhasParaVoltar })}
        confirmando={estado.gravando === "voltar"}
        aoManter={() => setPerguntando(false)}
        aoConfirmar={() => {
          void estado.voltar().finally(() => setPerguntando(false));
        }}
        devolverA={() => busca.current?.querySelector<HTMLElement>("input") ?? null}
      />
    ) : null;
  const pe =
    estado.resultado || podePausar || podeVoltar ? (
      <div className="cda-ini-pe">
        <LinhaDoResultado estado={estado} bate={bate} />
        {podePausar ? (
          <Button
            variant="primary"
            className="cda-ini-pe__botao"
            state={estado.gravando === "pausar" ? "loading" : "idle"}
            data-inv="T3"
            onClick={() => void estado.pausar()}
          >
            {t("cardapio.casa.inicio.acabou.pausarOs", { count: estado.paraPausar.total })}
          </Button>
        ) : null}
        {podeVoltar && !perguntando ? (
          <Button variant="ghost" className="cda-ini-pe__botao" data-inv="T3" onClick={() => setPerguntando(true)}>
            {t("cardapio.casa.inicio.acabou.voltarTodos", { count: estado.linhasParaVoltar })}
          </Button>
        ) : null}
        {pergunta}
      </div>
    ) : undefined;

  return (
    <div ref={raiz} className={`cda-ini-bandeja cda-ini-bandeja--acabou${inteira ? " cda-ini-bandeja--inteira" : ""}`} data-inv="T3">
      <Bandeja id={`${id}-acabou`} icone={PackageX} tom={area.tom} titulo={t("cardapio.casa.inicio.acabou.titulo")} pe={pe}>
        <div className="cda-ini-acabou">
          <div className="cda-ini-acabou__busca">
            <span ref={busca} className="cda-ini-acabou__campo" data-campo={FOCO_DO_ACABOU}>
              <BuscaDoDestino
                valor={estado.termo}
                aoMudar={estado.setTermo}
                marcador={inteira ? t("cardapio.casa.inicio.acabou.marcadorCurto") : t("cardapio.casa.inicio.acabou.marcador")}
                rotulo={t("cardapio.casa.inicio.acabou.rotuloDaBusca")}
                atalho={t("cardapio.casa.inicio.acabou.atalho")}
                aoConfirmar={temTexto && estado.achados.length ? focarPrimeiro : undefined}
              />
            </span>
          </div>
          {rotulo}
          {nada}
          {mostradas.length ? (
            <ul ref={linhas} className="cda-ini-linhas" data-seco={seco ? "" : undefined}>
              {mostradas.map((item) => (
                <li key={item.chave} className="cda-ini-item" {...(item.tipo === "produto" && item.bloqueado ? PORTA_DO_BLOQUEIO : {})}>
                  <LinhaDoAcabou item={item} modo={modo} seco={seco} />
                  {modo === "achados" && item.tipo === "sabor" && pode.editar ? <DicaDoSabor item={item} /> : null}
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      </Bandeja>
    </div>
  );
}
