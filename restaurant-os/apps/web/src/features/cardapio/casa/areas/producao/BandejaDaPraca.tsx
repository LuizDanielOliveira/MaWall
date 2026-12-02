import { useId } from "react";
import { useTranslation } from "react-i18next";
import type { KitchenStation } from "../../../../../lib/api";
import { Button } from "../../../../../ui/components/Button";
import { useCasa } from "../../casa-contexto";
import { CabecaDaPraca } from "./CabecaDaPraca";
import { LinhaDaProducao } from "./LinhaDaProducao";
import { padraoAtual, type BandejaDaProducao, type ContasDaFilial } from "./perguntas";

/*
 * A BANDEJA DA PRACA (conceito 4.7): a superficie suave, raio 16 (a moldura
 * de area da casa), borda de 1 e respiro de 12; a cabeca em cima e as
 * linhas de dois andares embaixo, que rolam por dentro quando as bandejas
 * ficam lado a lado (empilhadas, a bandeja cresce e a cabeca gruda).
 * "Sem praca propria" e tracejada (falta, e da para por aqui: "Mudar de
 * praca" em cada linha) e so existe quando ha produto sem praca; diz para
 * onde eles vao ("vao para a praca padrao, Cozinha") ou, sem nenhuma ligada,
 * que nao vendem. A bandeja desligada risca os nomes.
 * As linhas tem uma altura so (o nome em ate 2 linhas cabe na altura da
 * foto); a linha com recusa cresce sozinha. Selecionando, cada bandeja ganha
 * "Selecionar os 12".
 * A bandeja de praca e nomeada pela cabeca; a lista, pelo nome da praca.
 * Empilhada, cada secao tem a altura dos produtos dela (data-simetria
 * "propria"); lado a lado, a grade ja as estica iguais.
 * Comentario sem acento (catraca de i18n).
 */

export type BandejaDaPracaProps = {
  bandeja: BandejaDaProducao;
  pracas: readonly KitchenStation[];
  /** As contas de todas as lojas (as perguntas de desligar e de mudar a padrao). */
  filial: ContasDaFilial;
  /** A posicao da praca na fileira (so pracas). */
  indice: number;
  total: number;
  aberta: boolean;
  aoAbrir: (aberta: boolean) => void;
  selecionando: boolean;
  marcados: ReadonlySet<string>;
  aoMarcar: (ids: readonly string[], marcado: boolean) => void;
  atual: string | null;
};

export function BandejaDaPraca({ bandeja, pracas, filial, indice, total, aberta, aoAbrir, selecionando, marcados, aoMarcar, atual }: BandejaDaPracaProps) {
  const { t } = useTranslation();
  const { pode } = useCasa();
  const idDoNome = useId();
  const ids = bandeja.produtos.map((produto) => produto.id);
  const todos = ids.length > 0 && ids.every((id) => marcados.has(id));
  const desligada = bandeja.tipo === "praca" && !bandeja.praca.isActive;
  const nome = bandeja.tipo === "praca" ? bandeja.praca.name : t("cardapio.casa.producao.bandeja.sem");
  const padrao = bandeja.tipo === "sem" ? padraoAtual(pracas) : null;
  const classes = ["cda-prd-bandeja", bandeja.tipo === "sem" ? "cda-prd-bandeja--sem" : "", desligada ? "cda-prd-bandeja--desligada" : "", aberta ? "cda-prd-bandeja--aberta" : ""]
    .filter(Boolean)
    .join(" ");

  return (
    <section className={classes} aria-labelledby={idDoNome} data-praca={bandeja.id} data-simetria="propria">
      {bandeja.tipo === "praca" ? (
        <CabecaDaPraca
          praca={bandeja.praca}
          produtos={bandeja.produtos}
          vendendo={bandeja.vendendo}
          vendendoNaFilial={filial.vendendo.get(bandeja.id) ?? bandeja.vendendo}
          padrao={bandeja.padrao}
          pracas={pracas}
          soltos={filial.soltos}
          todasAsLojas={filial.recortada}
          indice={indice}
          total={total}
          aberta={aberta}
          aoAbrir={aoAbrir}
          idDoNome={idDoNome}
        />
      ) : (
        <header className="cda-prd-cabeca cda-prd-cabeca--sem" data-inv="L3 L3.vao-para-padrao L3.fora-do-pedido">
          <div className="cda-prd-cabeca__titulo">
            <h3 className="cda-prd-cabeca__nome" id={idDoNome}>
              {nome}
            </h3>
          </div>
          <p className="cda-prd-cabeca__meta">
            <span className="cda-prd-cabeca__tipo">
              {padrao ? t("cardapio.casa.producao.bandeja.semAjuda", { padrao: padrao.name }) : t("cardapio.casa.producao.bandeja.semNenhumaLigada")}
            </span>
            <span className="cda-prd-cabeca__conta">{t("cardapio.casa.producao.bandeja.produtos", { count: bandeja.produtos.length })}</span>
          </p>
        </header>
      )}
      {selecionando && ids.length && pode.editar ? (
        <div className="cda-prd-bandeja__selecionar">
          <Button variant="ghost" onClick={() => aoMarcar(ids, !todos)}>
            {todos
              ? t("cardapio.casa.producao.bandeja.desmarcarOs", { count: ids.length })
              : t("cardapio.casa.producao.bandeja.selecionarOs", { count: ids.length })}
          </Button>
        </div>
      ) : null}
      <div className="cda-prd-bandeja__corpo">
        {bandeja.produtos.length ? (
          <ul className="cda-prd-linhas" aria-label={t("cardapio.casa.producao.bandeja.lista", { nome })}>
            {bandeja.produtos.map((produto) => (
              <LinhaDaProducao
                key={produto.id}
                produto={produto}
                pracas={pracas}
                pracaDesligada={desligada}
                atual={atual === produto.id}
                marcando={selecionando && pode.editar ? { marcado: marcados.has(produto.id), aoMarcar: (marcado) => aoMarcar([produto.id], marcado) } : null}
              />
            ))}
          </ul>
        ) : (
          <p className="cda-prd-bandeja__vazia">{t("cardapio.casa.producao.bandeja.vazia")}</p>
        )}
      </div>
    </section>
  );
}
