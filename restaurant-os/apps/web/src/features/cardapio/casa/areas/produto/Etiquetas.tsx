import { useId, useRef, useState } from "react";
import { X } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { Product } from "../../../../../lib/api";
import { MAX_TAG_LENGTH } from "../../../model/product-payload";
import type { Change } from "../../../model/historico";
import { CasaCampo } from "../../casa-campos";
import { useCasa } from "../../casa-contexto";
import { useGravacaoDoCampo, useTextosDoCampo } from "../../use-gravacao";
import { DesfazerDaEntrada } from "./pecas-do-produto";
import { porEtiqueta, tirarEtiqueta } from "./regras-do-produto";
import { useEntradaDoCampo, useErroDoCampo } from "./use-produto-aberto";

/*
 * AS ETIQUETAS DO PRODUTO (conceito 5.2): ate 3, de 18 letras, que a loja
 * mostra em cima do nome. Cada uma e uma pilula com "Tirar" (alvo de 44 e o
 * nome acessivel "Tirar a etiqueta Mais pedida"); o campo "+ etiqueta" vira
 * etiqueta no Enter e ao sair dele. A repetida e recusada ("Esta etiqueta ja
 * esta no produto."), a quarta tambem; a posta e dita ("Etiqueta posta: Nova
 * receita."). Grava a lista inteira pela acao de sempre, com o Desfazer.
 * Comentario sem acento (catraca de i18n).
 */

const CAMPOS_DAS_ETIQUETAS: readonly (keyof Change)[] = ["tags"];

export function Etiquetas({ produto }: { produto: Product }) {
  const { t } = useTranslation();
  const { actions } = useCasa();
  const id = useId();
  const campo = useRef<HTMLInputElement | null>(null);
  const [texto, setTexto] = useState("");
  const [recusa, setRecusa] = useState<string | null>(null);
  const [posta, setPosta] = useState<string | null>(null);
  const textos = useTextosDoCampo();
  const { gravacao, gravar, tentar } = useGravacaoDoCampo(useErroDoCampo(produto.id, "tags"), `produto:${produto.id}:tags`);
  const desfazer = useEntradaDoCampo(produto.id, CAMPOS_DAS_ETIQUETAS);
  const etiquetas = produto.tags ?? [];
  const gravarLista = (lista: string[], aoGravar?: () => void) =>
    void gravar(
      () => actions.setField(produto, "tags", { tags: lista }, { key: "cardapio.casa.produto.historico.etiquetas", params: { name: produto.name } }),
      () => !actions.isPending(produto.id),
    ).then((gravou) => {
      if (gravou) aoGravar?.();
    });
  const por = () => {
    const resultado = porEtiqueta(etiquetas, texto);
    if (!resultado.ok) {
      if (resultado.motivo === "repetida") setRecusa(t("cardapio.casa.produto.campo.etiquetaRepetida"));
      else if (resultado.motivo === "cheia") setRecusa(t("cardapio.casa.produto.campo.etiquetasCheias"));
      else setRecusa(null);
      return;
    }
    setRecusa(null);
    setTexto("");
    gravarLista(resultado.etiquetas, () => setPosta(resultado.posta));
  };
  return (
    <div className="cda-ed-campo cda-ed-campo--largo" data-inv="1.etiquetas O2 E1.etiquetas.limite E1.etiquetas.repetida E1.etiquetas.ao-sair">
      <CasaCampo
        id={id}
        rotulo={t("cardapio.casa.produto.campo.etiquetas")}
        gravacao={gravacao}
        textos={textos}
        ajuda={t("cardapio.casa.produto.campo.etiquetasAjuda")}
        erro={recusa}
        onTentar={tentar}
        aposSalvo={desfazer ? <DesfazerDaEntrada nome={produto.name} entrada={desfazer.entrada} hora={desfazer.hora} /> : undefined}
      >
        <div className="cda-ed-etiquetas">
          {etiquetas.map((etiqueta) => (
            <span key={etiqueta} className="cda-ed-etiqueta">
              <span className="cda-ed-etiqueta__nome">{etiqueta}</span>
              <button
                type="button"
                className="cda-ed-etiqueta__tirar"
                aria-label={t("cardapio.casa.produto.campo.tirarEtiquetaRotulo", { nome: etiqueta })}
                onClick={() => {
                  setPosta(null);
                  gravarLista(tirarEtiqueta(etiquetas, etiqueta), () => campo.current?.focus());
                }}
              >
                <X size={16} aria-hidden="true" />
                <span aria-hidden="true">{t("cardapio.casa.produto.campo.tirarEtiqueta")}</span>
              </button>
            </span>
          ))}
          <span className="cdf-ctl cda-ed-etiquetas__nova">
            <input
              ref={campo}
              id={id}
              type="text"
              value={texto}
              maxLength={MAX_TAG_LENGTH}
              placeholder={t("cardapio.casa.produto.campo.etiquetaNova")}
              aria-label={t("cardapio.casa.produto.campo.etiquetaNovaRotulo", { nome: produto.name })}
              aria-busy={gravacao?.estado === "gravando" || undefined}
              data-campo={`produto.etiquetas:${produto.id}`}
              onChange={(evento) => {
                setTexto(evento.target.value);
                setRecusa(null);
                setPosta(null);
              }}
              onBlur={() => {
                if (texto.trim()) por();
              }}
              onKeyDown={(evento) => {
                if (evento.key === "Enter") {
                  evento.preventDefault();
                  por();
                } else if (evento.key === "Escape") {
                  setTexto("");
                  setRecusa(null);
                }
              }}
            />
          </span>
        </div>
      </CasaCampo>
      <p className="cda-ed-ajuda cda-ed-ajuda--viva" role="status">
        {posta ? t("cardapio.casa.produto.campo.etiquetaPosta", { nome: posta }) : null}
      </p>
    </div>
  );
}
