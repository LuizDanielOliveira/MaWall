import { useState } from "react";
import { ArrowRight, Plus } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { ModifierGroup, Product } from "../../../../lib/api";
import { formatMoney } from "../../model/dinheiro";
import { cartaoDoBalcao } from "./balcao";

/*
 * "COMO O BALCAO VE" (`cdm-npc`; conceito 3.4 e 4.9): o cartao do produto no
 * Novo pedido de 1280 px para cima, em tamanho real (344 x 106 ou mais), copiado
 * com prefixo proprio (o Novo pedido nao entra no Cardapio): foto de 84 com
 * raio 16 (sem foto, a inicial), nome 15,5/700 que quebra e nunca corta,
 * etiquetas de 22, "a partir de" 12 sobre o preco em Space Grotesk 19/700 e a
 * acao "Montar" (36) ou "+". Pausado como o caixa ve: nome riscado, foto
 * apagada e "Pausado". Embaixo, fora do espelho, a frase da conceito.
 * Pedaco sob demanda (a coluna importa so o tipo das props): baixa quando a
 * coluna mostra o balcao.
 * Comentario sem acento (catraca de i18n).
 */

export type PropsDoCartaoDoBalcao = {
  produto: Pick<Product, "name" | "imageUrl" | "priceCents" | "modifierGroups" | "builderKind" | "isActive" | "isAvailable">;
  gruposPorId: ReadonlyMap<string, ModifierGroup>;
};

function FotoDoBalcao({ url, inicial }: { url: string | null; inicial: string }) {
  const [falhou, setFalhou] = useState(false);
  if (!url || falhou) return <span className="cdm-npc__inicial">{inicial}</span>;
  return <img src={url} alt="" loading="lazy" decoding="async" draggable={false} onError={() => setFalhou(true)} />;
}

export default function CartaoDoBalcao({ produto, gruposPorId }: PropsDoCartaoDoBalcao) {
  const { t } = useTranslation();
  const cartao = cartaoDoBalcao(produto, gruposPorId);
  const pausado = cartao.acao === "pausado";
  return (
    <div className="cdm-balcao">
      <div className="cdm-npc" data-espelho="balcao" data-pausado={pausado ? "" : undefined}>
        <span className="cdm-npc__foto" aria-hidden="true">
          <FotoDoBalcao key={cartao.foto ?? ""} url={cartao.foto} inicial={cartao.inicial} />
        </span>
        <span className="cdm-npc__texto">
          <span className="cdm-npc__nome">{cartao.nome}</span>
          {cartao.etiquetas.length ? (
            <span className="cdm-npc__etiquetas">
              {cartao.etiquetas.map((etiqueta) => (
                <span key={etiqueta.key} className="cdm-npc__etiqueta">
                  {t(etiqueta.key, etiqueta.params)}
                </span>
              ))}
            </span>
          ) : null}
          <span className="cdm-npc__pe">
            <span className="cdm-npc__preco">
              {cartao.preco.aPartir && !pausado ? <small>{t("cardapio.casa.coluna.balcao.aPartirDe")}</small> : null}
              <b>{formatMoney(cartao.preco.centavos)}</b>
            </span>
            {pausado ? (
              <span className="cdm-npc__etiqueta cdm-npc__etiqueta--pausado">{t("cardapio.casa.coluna.balcao.pausado")}</span>
            ) : cartao.acao === "montar" ? (
              <span className="cdm-npc__acao" aria-hidden="true">
                <span>{t("cardapio.casa.coluna.balcao.montar")}</span>
                <ArrowRight size={16} aria-hidden="true" />
              </span>
            ) : (
              <span className="cdm-npc__acao cdm-npc__acao--mais" aria-hidden="true">
                <Plus size={20} aria-hidden="true" />
              </span>
            )}
          </span>
        </span>
      </div>
      <p className="cdm-objeto__nota">{t("cardapio.casa.coluna.balcao.nota")}</p>
    </div>
  );
}
