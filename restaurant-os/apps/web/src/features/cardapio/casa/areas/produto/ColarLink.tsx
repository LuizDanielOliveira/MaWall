import { useCallback, useEffect, useState } from "react";
import { Link2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { Product } from "../../../../../lib/api";
import { useImageProbe } from "../../../../../lib/image-probe";
import { canonicalGalleryImageUrl, MAX_PRODUCT_GALLERY_IMAGES, validateProductGallery } from "../../../../../lib/product-gallery";
import { Button } from "../../../../../ui/components/Button";
import { CasaCampoTexto } from "../../casa-campos";
import { useCasa } from "../../casa-contexto";
import { PainelPreso } from "../../pecas/PainelPreso";
import { useTextosDoCampo } from "../../use-gravacao";
import { gravarNaVez } from "./envio-de-midia";
import { LinhaDeErro } from "./pecas-do-produto";
import { useProdutoDoCache } from "./use-produto-aberto";

/*
 * "COLAR LINK" (conceito 5.2): o painel preso ao botao (cartao) com "Link da
 * foto (https://...)", "Usar como capa" e "Por na galeria". So link https
 * publico, sem senha, porta, fragmento nem endereco interno, ate 2048 letras
 * (`canonicalGalleryImageUrl`, a regra da galeria). O servidor nao confere se
 * o link abre uma foto: o painel carrega a imagem antes de gravar
 * (`useImageProbe`), mostra a previa e so grava a que abriu ("Este link nao
 * abriu uma foto. Confira o endereco."). Pedido enquanto a foto abre fica
 * guardado e segue quando ela abrir.
 * Comentario sem acento (catraca de i18n).
 */

type Pedido = "capa" | "galeria";
const LINK_MAX = 2048;

export function ColarLink({ produto, aoMudarAberto }: { produto: Product; aoMudarAberto: (aberto: boolean) => void }) {
  const { t } = useTranslation();
  const { actions } = useCasa();
  const doCache = useProdutoDoCache();
  const textos = useTextosDoCampo();
  const [aberto, setAberto] = useState(false);
  const [ancora, setAncora] = useState<HTMLButtonElement | null>(null);
  const guardarAncora = useCallback((caixa: HTMLSpanElement | null) => setAncora(caixa?.querySelector<HTMLButtonElement>("button") ?? null), []);
  const [texto, setTexto] = useState("");
  const [erro, setErro] = useState<string | null>(null);
  const [pedido, setPedido] = useState<Pedido | null>(null);
  const [gravando, setGravando] = useState<Pedido | null>(null);
  const link = canonicalGalleryImageUrl(texto);
  const sonda = useImageProbe(link ?? "");

  const abrir = (valor: boolean) => {
    setAberto(valor);
    aoMudarAberto(valor);
    if (!valor) {
      setTexto("");
      setErro(null);
      setPedido(null);
    }
  };

  const gravar = useCallback(
    async (jeito: Pedido, url: string) => {
      const atual = doCache(produto.id) ?? produto;
      let gravou = false;
      setGravando(jeito);
      if (jeito === "capa") {
        gravou = await gravarNaVez(() => !actions.isPending(produto.id), () => actions.setImage(atual, url));
        if (!gravou) setErro(actions.errorOf(produto.id, "image") ?? t("cardapio.casa.comum.foto.erro.rede"));
      } else {
        const galeria = atual.galleryImageUrls ?? [];
        const conferida = validateProductGallery([...galeria, url], atual.imageUrl ?? "");
        if (galeria.length >= MAX_PRODUCT_GALLERY_IMAGES) setErro(t("cardapio.casa.produto.foto.limite"));
        else if (!conferida.ok) setErro(t(conferida.error === "duplicate" ? "cardapio.casa.produto.foto.repetida" : "cardapio.casa.produto.foto.link.invalido"));
        else {
          gravou = await gravarNaVez(
            () => !actions.isPending(produto.id),
            () =>
              actions.setField(atual, "gallery", { galleryImageUrls: conferida.images }, { key: "cardapio.casa.produto.historico.galeria", params: { name: atual.name } }),
          );
          if (!gravou) setErro(actions.errorOf(produto.id, "gallery") ?? t("cardapio.casa.comum.foto.erro.rede"));
        }
      }
      setGravando(null);
      if (gravou) {
        setAberto(false);
        aoMudarAberto(false);
        setTexto("");
      }
    },
    [actions, doCache, produto, t, aoMudarAberto],
  );

  /* O pedido feito enquanto a foto abria segue quando ela abre (ou diz que nao abriu). */
  useEffect(() => {
    if (!pedido || !link) return;
    if (sonda.status === "broken") {
      setPedido(null);
      setErro(t("cardapio.casa.produto.foto.link.quebrado"));
    } else if (sonda.status === "ready") {
      setPedido(null);
      void gravar(pedido, link);
    }
  }, [pedido, link, sonda.status, gravar, t]);

  const pedir = (jeito: Pedido) => {
    if (gravando) return;
    if (!link) {
      setErro(t("cardapio.casa.produto.foto.link.invalido"));
      return;
    }
    setErro(null);
    if (sonda.status === "ready") void gravar(jeito, link);
    else if (sonda.status === "broken") setErro(t("cardapio.casa.produto.foto.link.quebrado"));
    else setPedido(jeito);
  };

  const abrindo = Boolean(link) && (sonda.status === "loading" || sonda.status === "idle") && !erro;
  return (
    <>
      <span ref={guardarAncora} className="cda-ed-ancora">
        <Button
          variant="ghost"
          className="cda-ed-acao"
          iconLeft={<Link2 size={16} aria-hidden="true" />}
          aria-haspopup="dialog"
          aria-expanded={aberto}
          data-inv="2.colar E2.capa.link E2.galeria.link"
          onClick={() => abrir(!aberto)}
        >
          {t("cardapio.casa.produto.foto.link.botao")}
        </Button>
      </span>
      <PainelPreso ancora={ancora} aberto={aberto} aoFechar={() => abrir(false)} variante="cartao" rotulo={t("cardapio.casa.produto.foto.link.painel")}>
        <div className="cda-ed-painel">
          <CasaCampoTexto
            rotulo={t("cardapio.casa.produto.foto.link.rotulo")}
            valor={texto}
            max={LINK_MAX}
            textos={textos}
            onGravar={(valor) => setTexto(valor)}
            aoDigitar={(valor) => {
              setTexto(valor);
              setErro(null);
            }}
          />
          {link && sonda.status === "ready" ? <img className="cda-ed-painel__previa" src={link} alt="" referrerPolicy="no-referrer" /> : null}
          <p className="cda-ed-ajuda" role="status">
            {abrindo ? t("cardapio.casa.produto.foto.link.conferindo") : null}
          </p>
          <LinhaDeErro texto={erro} />
          <div className="cda-ed-painel__acoes">
            <Button variant="primary" state={gravando === "capa" || pedido === "capa" ? "loading" : "idle"} onClick={() => pedir("capa")}>
              {t("cardapio.casa.produto.foto.link.capa")}
            </Button>
            <Button variant="secondary" state={gravando === "galeria" || pedido === "galeria" ? "loading" : "idle"} onClick={() => pedir("galeria")}>
              {t("cardapio.casa.produto.foto.link.galeria")}
            </Button>
          </div>
        </div>
      </PainelPreso>
    </>
  );
}
