import { useEffect, useId, useRef, useState } from "react";
import { Copy } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { Product } from "../../../../../lib/api";
import { canonicalGalleryImageUrl } from "../../../../../lib/product-gallery";
import { Button } from "../../../../../ui/components/Button";
import { CasaCampoTexto } from "../../casa-campos";
import { VEREDITO_MS } from "../../movimento/veredito";
import { PainelPreso } from "../../pecas/PainelPreso";
import { useTextosDoCampo } from "../../use-gravacao";
import { linhasDoPedido, PEDIDO_MAX } from "./regras-do-produto";
import { useTraduzir } from "./use-produto-aberto";

/*
 * O PEDIDO AO FOTOGRAFO (conceito 4.3 e 5.2; T6 e o briefing da tela de antes,
 * `ProductPhotoBrief`): o "ir" "Pedido ao fotografo" abre o painel preso
 * (cartao de 560) com tres campos de ate 200 letras (o que a marca pede, como
 * e a capa, o que o detalhe mostra), as previas dos recortes que a loja usa
 * de fato (4:3 na pagina do produto e 1:1 no cartao e no sabor) e o texto
 * pronto embaixo, com "Copiar o pedido" (o botao diz "Copiado"). Nada vai ao
 * servidor: e um texto para mandar a quem fotografa. Outro produto comeca do
 * zero (a pagina monta o pedido de novo).
 * Comentario sem acento (catraca de i18n).
 */

type Campos = { marca: string; capa: string; detalhe: string };
const VAZIO: Campos = { marca: "", capa: "", detalhe: "" };

export function PedidoAoFotografo({ produto, aoMudarAberto }: { produto: Product; aoMudarAberto: (aberto: boolean) => void }) {
  const { t } = useTranslation();
  const traduzir = useTraduzir();
  const textos = useTextosDoCampo();
  const id = useId();
  const [aberto, setAberto] = useState(false);
  const [ancora, setAncora] = useState<HTMLButtonElement | null>(null);
  const [campos, setCampos] = useState<Campos>(VAZIO);
  const [copia, setCopia] = useState<"copiado" | "falhou" | null>(null);
  const vez = useRef(0);
  useEffect(() => {
    if (copia !== "copiado") return;
    const prazo = window.setTimeout(() => setCopia(null), VEREDITO_MS);
    return () => window.clearTimeout(prazo);
  }, [copia]);
  const capa = canonicalGalleryImageUrl(produto.imageUrl ?? "");
  const pronto = linhasDoPedido(produto.name, campos, t("cardapio.casa.produto.foto.pedido.linha.pendente"))
    .map((linha) => traduzir(linha) ?? "")
    .join("\n\n");
  const abrir = (valor: boolean) => {
    setAberto(valor);
    aoMudarAberto(valor);
  };
  const mudar = (campo: keyof Campos) => (valor: string) => {
    setCampos((antes) => ({ ...antes, [campo]: valor }));
    setCopia(null);
  };
  const copiar = async () => {
    const minha = ++vez.current;
    try {
      await navigator.clipboard.writeText(pronto);
      if (minha === vez.current) setCopia("copiado");
    } catch {
      if (minha === vez.current) setCopia("falhou");
    }
  };
  return (
    <>
      <button
        ref={setAncora}
        type="button"
        className="cdk-go"
        aria-haspopup="dialog"
        aria-expanded={aberto}
        data-inv="2.briefing T6 E2.briefing.limite E2.briefing.copiar"
        onClick={() => abrir(!aberto)}
      >
        {t("cardapio.casa.produto.foto.pedido.botao")}
      </button>
      <PainelPreso ancora={ancora} aberto={aberto} aoFechar={() => abrir(false)} variante="cartao" rotulo={t("cardapio.casa.produto.foto.pedido.titulo")}>
        <div className="cda-ed-painel cda-ed-painel--pedido">
          <p className="cda-ed-painel__titulo">{t("cardapio.casa.produto.foto.pedido.titulo")}</p>
          <CasaCampoTexto rotulo={t("cardapio.casa.produto.foto.pedido.marca")} valor={campos.marca} max={PEDIDO_MAX} textos={textos} onGravar={mudar("marca")} aoDigitar={mudar("marca")} />
          <CasaCampoTexto rotulo={t("cardapio.casa.produto.foto.pedido.capa")} valor={campos.capa} max={PEDIDO_MAX} textos={textos} onGravar={mudar("capa")} aoDigitar={mudar("capa")} />
          <CasaCampoTexto
            rotulo={t("cardapio.casa.produto.foto.pedido.detalhe")}
            valor={campos.detalhe}
            max={PEDIDO_MAX}
            textos={textos}
            onGravar={mudar("detalhe")}
            aoDigitar={mudar("detalhe")}
          />
          {capa ? (
            <div className="cda-ed-recortes">
              <span className="cda-ed-olho">{t("cardapio.casa.produto.foto.pedido.recortes")}</span>
              <div className="cda-ed-recortes__fila">
                <figure className="cda-ed-recorte cda-ed-recorte--pagina">
                  <img src={capa} alt="" loading="lazy" referrerPolicy="no-referrer" />
                  <figcaption>{t("cardapio.casa.produto.foto.pedido.recortePagina")}</figcaption>
                </figure>
                <figure className="cda-ed-recorte cda-ed-recorte--cartao">
                  <img src={capa} alt="" loading="lazy" referrerPolicy="no-referrer" />
                  <figcaption>{t("cardapio.casa.produto.foto.pedido.recorteCartao")}</figcaption>
                </figure>
              </div>
            </div>
          ) : null}
          <label className="cdf-field__label" htmlFor={`${id}-pronto`}>
            {t("cardapio.casa.produto.foto.pedido.pronto")}
          </label>
          <textarea id={`${id}-pronto`} className="cda-ed-pronto" readOnly rows={8} value={pronto} />
          <div className="cda-ed-painel__acoes">
            <Button variant="primary" iconLeft={<Copy size={16} aria-hidden="true" />} onClick={() => void copiar()}>
              <span aria-live="polite">{copia === "copiado" ? t("cardapio.casa.produto.foto.pedido.copiado") : t("cardapio.casa.produto.foto.pedido.copiar")}</span>
            </Button>
          </div>
          {copia === "falhou" ? (
            <p className="cdf-field__error cda-ed-erro" role="alert">
              <span>{t("cardapio.casa.produto.foto.pedido.naoCopiou")}</span>
            </p>
          ) : null}
        </div>
      </PainelPreso>
    </>
  );
}
