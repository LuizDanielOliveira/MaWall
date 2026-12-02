import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { RefreshCw } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { Category } from "../../../../../lib/api";
import { Button } from "../../../../../ui/components/Button";
import { useCasa } from "../../casa-contexto";
import { nomeCurto } from "../../coluna/alcance";
import { LinhaDeCriacao } from "../../pecas/LinhaDeCriacao";
import { ondeNasce } from "./ordem";

/*
 * A CATEGORIA NOVA (conceito 4.6; G4, G7 e 3.criar de antes): a linha de
 * criacao tracejada no topo da lista, com "Nome da categoria" e "Criar", que
 * continua aberta para a proxima. Embaixo, em C 14 apagado, onde ela nasce
 * (a mesma regra de `addCategory`): "Nasce so na Dom Vitorio.", "Nasce nas
 * 3 lojas." ou, sem acesso a filial, "Nasce na Caserita: as marcas mudam com
 * acesso a filial.". Nome curto e recusado aqui; a recusa do servidor (nome
 * repetido, por exemplo) fica na linha, com "Tentar de novo" (a casa registra
 * a falha "pagina:new-category"). O nome digitado vive no rascunho da casa.
 * Comentario sem acento (catraca de i18n).
 */

const RASCUNHO_DO_NOME = "categorias.nova.nome";

type Retorno = { tom: "ok" | "erro"; texto: string; tentar: boolean } | null;

export type NovaCategoriaProps = {
  aoFechar: () => void;
  aoCriar: (categoria: Category) => void;
};

export function NovaCategoria({ aoFechar, aoCriar }: NovaCategoriaProps) {
  const { t } = useTranslation();
  const { data, pagina, campos } = useCasa();
  const [nome, setNomeCru] = useState(() => campos.lerRascunho(RASCUNHO_DO_NOME) ?? "");
  const [retorno, setRetorno] = useState<Retorno>(null);
  const [gravando, setGravando] = useState(false);
  const campo = useRef<HTMLInputElement | null>(null);
  const setNome = (valor: string) => {
    setNomeCru(valor);
    campos.guardarRascunho(RASCUNHO_DO_NOME, valor || undefined);
  };

  useEffect(() => {
    campo.current?.focus();
  }, []);

  const fechar = () => {
    campos.guardarRascunho(RASCUNHO_DO_NOME, undefined);
    pagina.clearError("new-category");
    aoFechar();
  };

  const criar = async () => {
    if (gravando) return;
    const limpo = nome.replace(/\s+/g, " ").trim();
    if (limpo.length < 2) {
      setRetorno({ tom: "erro", texto: t("cardapio.casa.categorias.nova.nomeCurto"), tentar: false });
      campo.current?.focus();
      return;
    }
    setGravando(true);
    try {
      const saida = await pagina.addCategory(limpo);
      if (!saida.ok) {
        /* Erro vazio: nem comecou (sem vez ou troca de login); nada a dizer. */
        if (saida.error) setRetorno({ tom: "erro", texto: saida.error, tentar: true });
        return;
      }
      setRetorno({ tom: "ok", texto: t("cardapio.casa.categorias.nova.criou", { nome: nomeCurto(saida.value.name) }), tentar: false });
      setNome("");
      aoCriar(saida.value);
      campo.current?.focus();
    } finally {
      setGravando(false);
    }
  };

  const teclar = (evento: KeyboardEvent<HTMLInputElement>) => {
    if (evento.key === "Enter") {
      evento.preventDefault();
      void criar();
    } else if (evento.key === "Escape") {
      evento.preventDefault();
      fechar();
    }
  };

  /* A frase diz o que `addCategory` faz de fato: as lojas so vao com quem gerencia a filial na lente. */
  const onde = ondeNasce(data.lens, data.lens.canManage);
  let frase: string | null = null;
  if (onde?.tipo === "soNa") frase = t("cardapio.casa.categorias.nova.nasceSoNa", { loja: onde.loja });
  else if (onde?.tipo === "todas") frase = t("cardapio.casa.categorias.nova.nasceEmTodas", { count: onde.quantas });
  else if (onde?.tipo === "semFilial") frase = t("cardapio.casa.categorias.nova.nasceSemFilial", { loja: onde.loja });

  const rodape = (
    <>
      {retorno ? (
        <span className={`cda-cat-nova__retorno cda-cat-nova__retorno--${retorno.tom}`} role={retorno.tom === "erro" ? "alert" : undefined}>
          {retorno.texto}
          {retorno.tentar ? (
            <button type="button" className="cda-cat-tentar" onClick={() => void criar()}>
              <RefreshCw size={16} aria-hidden="true" />
              {t("cardapio.casa.categorias.linha.tentar")}
            </button>
          ) : null}
        </span>
      ) : null}
      {frase ? (
        <span className="cda-cat-nova__onde" data-inv="G7 G7.na-marca G7.em-todas G7.so-principal">
          {frase}
        </span>
      ) : null}
    </>
  );

  return (
    <div className="cda-cat-nova" data-inv="3.criar G4">
      <LinhaDeCriacao aberta rodape={rodape}>
        <span className="cda-cat-nova__nome cdf-ctl">
          <input
            ref={campo}
            type="text"
            autoComplete="off"
            value={nome}
            maxLength={80}
            placeholder={t("cardapio.casa.categorias.nova.marcador")}
            aria-label={t("cardapio.casa.categorias.nova.rotulo")}
            aria-invalid={retorno?.tom === "erro" && !retorno.tentar ? true : undefined}
            data-campo="categorias.nova"
            data-inv="G6.nome.minimo"
            onChange={(evento) => {
              setNome(evento.target.value);
              if (retorno) setRetorno(null);
            }}
            onKeyDown={teclar}
          />
        </span>
        <span className="cda-cat-nova__acoes">
          <Button variant="secondary" state={gravando ? "loading" : "idle"} onClick={() => void criar()}>
            {t("cardapio.casa.categorias.nova.criar")}
          </Button>
          <Button variant="ghost" onClick={fechar}>
            {t("cardapio.casa.categorias.nova.fechar")}
          </Button>
        </span>
      </LinhaDeCriacao>
    </div>
  );
}
