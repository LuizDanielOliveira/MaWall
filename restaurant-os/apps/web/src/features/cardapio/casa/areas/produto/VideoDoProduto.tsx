import { useCallback, useRef, useState } from "react";
import { Clapperboard, RefreshCw, Upload, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { Product } from "../../../../../lib/api";
import { PRODUCT_VIDEO_ACCEPT } from "../../../../../lib/product-media-upload";
import { isProductVideoUrl } from "../../../../../lib/product-video";
import { Button } from "../../../../../ui/components/Button";
import { CasaCampoTexto } from "../../casa-campos";
import { useCasa } from "../../casa-contexto";
import { cancelarEnvio, type CodigoDoErroDaFoto } from "../../envios-de-foto";
import { useGuardaDoPolegar } from "../../movimento/guarda-do-polegar";
import { PainelPreso } from "../../pecas/PainelPreso";
import { PerguntaNoLugar } from "../../pecas/PerguntaNoLugar";
import { useTextosDoCampo } from "../../use-gravacao";
import { chaveDoVideo, enviarMidias, esquecerEnvio, gravarNaVez, useEnvioDeMidia } from "./envio-de-midia";
import { LinhaDaRecusa, LinhaDeErro } from "./pecas-do-produto";
import { useProdutoDoCache, useRecusaDaMidia } from "./use-produto-aberto";

/*
 * O VIDEO DO PRODUTO (conceito 4.3 e 5.2): "Por video" e, com video, "Ver
 * video", que abrem o painel preso ao botao (cartao de 400) com a previa de
 * 368 x 207 (a capa como poster), "Trocar video", "Tirar o video" (pergunta no
 * lugar: "Tirar o video? A loja volta a mostrar so as fotos.") e "Colar o
 * link do video". O arquivo e MP4 ou WebM ate 50 MB, sem conversao; o link e
 * https direto, terminado em .mp4 ou .webm (`isProductVideoUrl`). O envio e o
 * da casa (o registro dos envios, com o andamento no proprio botao e o
 * "Cancelar envio"), e grava no produto em que comecou.
 * A gravacao que nao passa (o envio, o link ou "Tirar o video": o servidor
 * recusou, o produto seguiu ocupado, ou o video subiu e nao foi gravado) fica
 * dita no lugar, "Nao foi salvo - Tentar de novo" (conceito 4.11): dentro do
 * painel aberto, ou embaixo da fileira com ele fechado (`useRecusaDaMidia`).
 * Comentario sem acento (catraca de i18n).
 */

const ERRO_DO_VIDEO: Readonly<Record<CodigoDoErroDaFoto, string>> = {
  grande: "cardapio.casa.produto.foto.video.grande",
  tipo: "cardapio.casa.produto.foto.video.tipo",
  ler: "cardapio.casa.produto.foto.video.rede",
  megapixels: "cardapio.casa.produto.foto.video.rede",
  rede: "cardapio.casa.produto.foto.video.rede",
  permissao: "cardapio.casa.produto.foto.video.permissao",
  muitos: "cardapio.casa.comum.foto.erro.muitos",
  desligado: "cardapio.casa.produto.foto.video.desligado",
};

const LINK_MAX = 2048;

export function VideoDoProduto({ produto, aoMudarAberto }: { produto: Product; aoMudarAberto: (aberto: boolean) => void }) {
  const { t } = useTranslation();
  const { actions } = useCasa();
  const doCache = useProdutoDoCache();
  const textos = useTextosDoCampo();
  const entrada = useRef<HTMLInputElement | null>(null);
  const [aberto, setAberto] = useState(false);
  const [ancora, setAncora] = useState<HTMLButtonElement | null>(null);
  const guardarAncora = useCallback((caixa: HTMLSpanElement | null) => setAncora(caixa?.querySelector<HTMLButtonElement>("button") ?? null), []);
  const [perguntando, setPerguntando] = useState(false);
  const [link, setLink] = useState("");
  const [erro, setErro] = useState<string | null>(null);
  const [gravando, setGravando] = useState(false);
  const chave = chaveDoVideo(produto.id);
  const registro = useEnvioDeMidia(chave);
  const envio = registro.envio;
  const cancelavel = Boolean(envio && !envio.gravando);
  const podeCancelar = useGuardaDoPolegar(envio ? "enviando" : null);
  const video = produto.videoUrl ?? null;
  const rotulo = { key: "cardapio.casa.produto.historico.video", params: { name: produto.name } };

  const abrir = (valor: boolean) => {
    setAberto(valor);
    aoMudarAberto(valor);
    if (!valor) {
      setPerguntando(false);
      setErro(null);
      setLink("");
    }
  };

  const gravarVideo = (url: string | null, sinal?: AbortSignal) => {
    const atual = doCache(produto.id) ?? produto;
    return gravarNaVez(() => !actions.isPending(produto.id), () => actions.setField(atual, "video", { videoUrl: url }, rotulo), sinal);
  };
  const recusa = useRecusaDaMidia(produto.id, "video", video ?? "", { chave, semGravar: registro.semGravar, subindo: envio !== null }, (url) => gravarVideo(url));

  const enviar = (arquivo: File) => {
    setErro(null);
    esquecerEnvio(chave);
    void enviarMidias(chave, [arquivo], "PRODUCT_VIDEO", (url, sinal) => gravarVideo(url, sinal));
  };

  const usarLink = async () => {
    const limpo = link.trim();
    if (!limpo || !isProductVideoUrl(limpo)) {
      setErro(t("cardapio.casa.produto.foto.video.link"));
      return;
    }
    setErro(null);
    setGravando(true);
    const gravou = await recusa.gravar(() => gravarVideo(limpo));
    setGravando(false);
    if (gravou) setLink("");
  };
  const linhaDaRecusa = <LinhaDaRecusa texto={recusa.texto} tentar={t("cardapio.casa.comum.tentarDeNovo")} aoTentar={recusa.tentar} />;

  const fase = envio
    ? envio.fase === "conferindo"
      ? t("cardapio.casa.produto.foto.video.conferindo")
      : t("cardapio.casa.produto.foto.video.enviando", { porcento: Math.round(envio.porcento) })
    : null;
  const erroDoEnvio = registro.erro ? t(ERRO_DO_VIDEO[registro.erro]) : null;
  const tentavel = registro.erro === "rede" || registro.erro === "muitos";
  return (
    <>
      <span ref={guardarAncora} className="cda-ed-ancora">
        <Button
          variant="ghost"
          className="cda-ed-acao"
          iconLeft={<Clapperboard size={16} aria-hidden="true" />}
          aria-haspopup="dialog"
          aria-expanded={aberto}
          aria-busy={envio ? true : undefined}
          data-inv="2.video T7 E2.video.tamanho E2.video.link"
          onClick={() => abrir(!aberto)}
        >
          <span aria-live="polite">{fase ?? (video ? t("cardapio.casa.produto.foto.video.ver") : t("cardapio.casa.produto.foto.video.por"))}</span>
        </Button>
      </span>
      <PainelPreso ancora={ancora} aberto={aberto} aoFechar={() => abrir(false)} variante="cartao" rotulo={t("cardapio.casa.produto.foto.video.painel", { nome: produto.name })}>
        <div className="cda-ed-painel cda-ed-painel--video">
          {video ? (
            <video className="cda-ed-video" src={video} poster={produto.imageUrl ?? undefined} controls preload="metadata" playsInline />
          ) : null}
          {perguntando ? (
            <PerguntaNoLugar
              pergunta={t("cardapio.casa.produto.foto.video.perguntaTirar")}
              consequencia={t("cardapio.casa.produto.foto.video.consequenciaTirar")}
              manter={t("cardapio.casa.produto.foto.video.manter")}
              confirmar={t("cardapio.casa.produto.foto.video.simTirar")}
              perigo
              aoManter={() => setPerguntando(false)}
              aoConfirmar={() => {
                setPerguntando(false);
                void recusa.gravar(() => gravarVideo(null));
              }}
            />
          ) : (
            <div className="cda-ed-painel__acoes">
              <Button
                variant={video ? "secondary" : "primary"}
                iconLeft={<Upload size={16} aria-hidden="true" />}
                aria-busy={envio ? true : undefined}
                onClick={() => {
                  if (!envio) entrada.current?.click();
                }}
              >
                {fase ?? (video ? t("cardapio.casa.produto.foto.video.trocar") : t("cardapio.casa.produto.foto.video.enviar"))}
              </Button>
              {cancelavel ? (
                <Button
                  variant="ghost"
                  iconLeft={<X size={16} aria-hidden="true" />}
                  aria-disabled={podeCancelar ? undefined : true}
                  onClick={() => {
                    if (podeCancelar) cancelarEnvio(chave);
                  }}
                >
                  {t("cardapio.casa.comum.foto.cancelar")}
                </Button>
              ) : video && !envio ? (
                <Button variant="ghost" className="cda-ed-acao--perigo" onClick={() => setPerguntando(true)}>
                  {t("cardapio.casa.produto.foto.video.tirar")}
                </Button>
              ) : null}
            </div>
          )}
          <input
            ref={entrada}
            type="file"
            hidden
            tabIndex={-1}
            accept={PRODUCT_VIDEO_ACCEPT}
            onChange={(evento) => {
              const arquivo = evento.currentTarget.files?.[0];
              evento.currentTarget.value = "";
              if (arquivo && !envio) enviar(arquivo);
            }}
          />
          {erroDoEnvio ? (
            <p className="cdf-field__error cda-ed-erro" role="alert">
              <span>{erroDoEnvio}</span>
              {tentavel && registro.arquivo ? (
                <button
                  type="button"
                  className="cdf-field__retry"
                  onClick={() => {
                    if (registro.arquivo) enviar(registro.arquivo);
                  }}
                >
                  <RefreshCw size={16} aria-hidden="true" />
                  {t("cardapio.casa.comum.tentarDeNovo")}
                </button>
              ) : null}
            </p>
          ) : null}
          <p className="cda-ed-ajuda" role="status">
            {envio?.lento ? t("cardapio.casa.comum.foto.demorando") : registro.cancelado ? t("cardapio.casa.produto.foto.video.cancelado") : null}
          </p>
          <div className="cda-ed-painel__link">
            <CasaCampoTexto
              rotulo={t("cardapio.casa.produto.foto.video.colar")}
              valor={link}
              max={LINK_MAX}
              textos={textos}
              onGravar={(valor) => setLink(valor)}
              aoDigitar={(valor) => {
                setLink(valor);
                setErro(null);
              }}
            />
            <Button variant="secondary" state={gravando ? "loading" : "idle"} onClick={() => void usarLink()}>
              {t("cardapio.casa.produto.foto.video.usarLink")}
            </Button>
          </div>
          <LinhaDeErro texto={erro} />
          {aberto ? linhaDaRecusa : null}
        </div>
      </PainelPreso>
      {aberto ? null : linhaDaRecusa}
    </>
  );
}
