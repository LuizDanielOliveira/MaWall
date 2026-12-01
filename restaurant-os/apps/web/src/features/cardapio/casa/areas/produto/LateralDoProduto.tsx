import { useCallback, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type { Product } from "../../../../../lib/api";
import { useCasa, useSegundaOnda } from "../../casa-contexto";
import { SegundaOnda } from "../../pecas/SegundaOnda";
import { SemFoto } from "../../pecas/SemFoto";
import { ColarLink } from "./ColarLink";
import { FotoPrincipal } from "./FotoPrincipal";
import { Galeria } from "./Galeria";
import { PedidoAoFotografo } from "./PedidoAoFotografo";
import { QualidadeDaFoto } from "./QualidadeDaFoto";
import { VideoDoProduto } from "./VideoDoProduto";

/*
 * A COLUNA DA FOTO E DAS PARTES do produto aberto (conceito 4.3).
 *   A 1920 (lateral de 392, respiro 12/16): a foto de 360 x 270 com "Trocar
 *   foto" (dourado) e "Remover"; a qualidade da foto; a fileira de "Por
 *   video" e "Colar link"; "MAIS FOTOS - 2 DE 7" com "Pedido ao fotografo" a
 *   direita; as 7 casas da galeria; e as partes deste produto (quando a
 *   janela tem mais de 959 de altura; senao elas viram "Partes" na cabeca).
 *   A 1366 (editor ate 1000, uma coluna so): a faixa que sobe com a rolagem,
 *   a foto de 160 x 120 a esquerda e, a direita, tres fileiras de 44: "Trocar
 *   foto" e "Remover"; as 7 casas; "Por video", "Colar link" e "Pedido ao
 *   fotografo".
 *   No celular (conceito 9, camada 3): a foto 4:3 na largura cheia, "Trocar
 *   foto" dourado na largura cheia e "Remover", "Por video" e "Colar link"
 *   numa fileira de tres iguais (com menos de 328 de largura util, numa coluna
 *   de tres; a fileira e montada na folha, produto.css); depois "MAIS FOTOS"
 *   com "Pedido ao fotografo", as 7 casas e as partes.
 * O dourado e um so: "Trocar foto" lidera ate uma tarefa do produto abrir
 * (colar link, video, pedido) ou a pagina pedir o dourado para ela ("Por de
 * volta"); ai a foto recua para o tonal.
 * Sem permissao de mudar, so a foto e a galeria, para ver.
 * Comentario sem acento (catraca de i18n).
 */

type Tarefa = "link" | "video" | "pedido";

export function LateralDoProduto({
  produto,
  estreito,
  partes,
  dourado,
  celular = false,
}: {
  produto: Product;
  estreito: boolean;
  /** A lista "Partes deste produto" (null quando ela mora na cabeca). */
  partes: ReactNode | null;
  /** A pagina deixa a foto liderar (falso quando a faixa "Por de volta" e o dourado da vista). */
  dourado: boolean;
  /** A camada 3 do celular: a foto e a fileira de tres botoes na largura cheia. */
  celular?: boolean;
}) {
  const { t } = useTranslation();
  const { pode } = useCasa();
  const segundaOnda = useSegundaOnda();
  /* Pausado: a foto fica a 55% (o mesmo jeito da linha). */
  const pausado = produto.isActive && !produto.isAvailable ? " cda-ed-lateral--pausado" : "";
  const [tarefas, setTarefas] = useState<ReadonlySet<Tarefa>>(() => new Set());
  const marcar = useCallback(
    (tarefa: Tarefa) => (aberta: boolean) =>
      setTarefas((antes) => {
        if (antes.has(tarefa) === aberta) return antes;
        const proximas = new Set(antes);
        if (aberta) proximas.add(tarefa);
        else proximas.delete(tarefa);
        return proximas;
      }),
    [],
  );
  const lider = dourado && tarefas.size === 0;
  if (!pode.editar) {
    return (
      <div className={`${estreito ? "cda-ed-lateral cda-ed-lateral--faixa cda-ed-lateral--lida" : "cda-ed-lateral cda-ed-lateral--palco"}${pausado}`} data-inv="C7">
        <div className={estreito ? "cda-ed-foto-lida cda-ed-foto-lida--faixa" : "cda-ed-foto-lida"}>
          {produto.imageUrl ? <img src={produto.imageUrl} alt="" decoding="async" /> : <SemFoto nome={produto.name} tamanho={estreito ? 120 : 270} encher />}
        </div>
        <Galeria produto={produto} editavel={false} />
        {partes}
      </div>
    );
  }
  const video = <VideoDoProduto produto={produto} aoMudarAberto={marcar("video")} />;
  const link = <ColarLink produto={produto} aoMudarAberto={marcar("link")} />;
  const pedido = <PedidoAoFotografo produto={produto} aoMudarAberto={marcar("pedido")} />;
  const enquadrar = segundaOnda ? (
    <SegundaOnda rotulo={t("cardapio.casa.produto.foto.enquadrar.rotulo")} frase={t("cardapio.casa.produto.foto.enquadrar.frase")} selo={t("cardapio.casa.comum.segundaOnda")} />
  ) : null;
  if (celular) {
    return (
      <div className={`cda-ed-lateral cda-ed-lateral--celular${pausado}`} data-inv="C7">
        <div className="cda-ed-foto-celular">
          <FotoPrincipal produto={produto} variante="palco" lider={lider} />
          <div className="cda-ed-lateral__fila">
            {video}
            {link}
          </div>
        </div>
        <QualidadeDaFoto url={produto.imageUrl} />
        {enquadrar}
        <Galeria produto={produto} editavel cabeca={pedido} />
        {partes}
      </div>
    );
  }
  if (estreito) {
    return (
      <div className={`cda-ed-lateral cda-ed-lateral--faixa${pausado}`} data-inv="C7">
        <FotoPrincipal produto={produto} variante="faixa" lider={lider} />
        <div className="cda-ed-faixa__galeria">
          <Galeria produto={produto} editavel rotuloVisivel={false} />
        </div>
        <div className="cda-ed-faixa__acoes">
          {video}
          {link}
          {pedido}
        </div>
        <QualidadeDaFoto url={produto.imageUrl} />
      </div>
    );
  }
  return (
    <div className={`cda-ed-lateral cda-ed-lateral--palco${pausado}`} data-inv="C7">
      <FotoPrincipal produto={produto} variante="palco" lider={lider} />
      <QualidadeDaFoto url={produto.imageUrl} />
      {enquadrar}
      <div className="cda-ed-lateral__fila">
        {video}
        {link}
      </div>
      <Galeria produto={produto} editavel cabeca={pedido} />
      {partes}
    </div>
  );
}
