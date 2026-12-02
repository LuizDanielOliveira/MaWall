import { useId, useState } from "react";
import { ChevronDown, CircleAlert } from "lucide-react";
import { useTranslation } from "react-i18next";
import { IMPORT_LIMITS, type ImportRow } from "../../../../../lib/marketing-import.js";
import { moneyParts } from "../../../model/dinheiro";
import { ItemDoPainel, PainelPreso } from "../../pecas/PainelPreso";
import { categoriaDoItem, numeroDoItem } from "./importacao";
import type { SessaoDeImportacao } from "./use-importacao";

/*
 * PASSO 2, CONFERIR OS ITENS (conceito 4.2): um cartao por item lido, com
 * "Trazer este item", o nome, o preco, a categoria (so as que existem no
 * cardapio: a importacao nunca cria categoria) e a descricao, e "Conferi com
 * o original". O que impede o item vem nas frases do importador, embaixo
 * dele. Os primeiros 30 nascem marcados (o lote do importador); o item
 * desmarcado encolhe para o nome e o preco. Mudar o que foi conferido
 * desmarca o "Conferi".
 * Comentario sem acento (catraca de i18n).
 */

export function PassoConferir({ sessao }: { sessao: SessaoDeImportacao }) {
  const { t } = useTranslation();
  const { itens, prontidao } = sessao;
  const marcados = prontidao.marcados.length;
  return (
    <div className="cda-tra-conferir" data-inv="12.importar P1 V7.importar">
      {/* Duas frases de tamanhos proprios (a regua de simetria nao compara texto com texto). */}
      <div className="cda-tra-resumo" data-simetria="livre">
        <p className="cda-tra-nota" role="status">
          {itens.length ? t("cardapio.casa.trazer.conferir.achados", { count: itens.length }) : t("cardapio.casa.trazer.conferir.nenhum")}
        </p>
        <p className="cda-tra-nota">
          {marcados ? t("cardapio.casa.trazer.conferir.marcados", { count: marcados, limite: IMPORT_LIMITS.batch }) : t("cardapio.casa.trazer.conferir.nenhumMarcado")}
        </p>
      </div>
      <ol className="cda-tra-itens">
        {itens.map((item, indice) => (
          <ItemParaConferir key={item.id} item={item} indice={indice} sessao={sessao} />
        ))}
      </ol>
    </div>
  );
}

function ItemParaConferir({ item, indice, sessao }: { item: ImportRow; indice: number; sessao: SessaoDeImportacao }) {
  const { t } = useTranslation();
  const id = useId();
  const erros = item.selected ? sessao.errosDe(item) : [];
  const numero = numeroDoItem(indice);
  const nome = item.name.trim() || t("cardapio.casa.trazer.conferir.item", { numero });
  const marcar = (
    <label className="cda-tra-marca">
      <input type="checkbox" checked={item.selected} onChange={(evento) => sessao.mudarLinha(item.id, { selected: evento.target.checked })} />
      <span>{t("cardapio.casa.trazer.conferir.incluir")}</span>
    </label>
  );
  if (!item.selected) {
    return (
      <li className="cda-tra-item cda-tra-item--fora" data-simetria="propria">
        <span className="cda-tra-item__numero" aria-hidden="true">
          {numero}
        </span>
        <span className="cda-tra-item__resumo">{item.price.trim() ? t("cardapio.casa.trazer.conferir.resumo", { nome, preco: item.price.trim() }) : nome}</span>
        {marcar}
      </li>
    );
  }
  return (
    <li className={erros.length ? "cda-tra-item is-error" : "cda-tra-item"} data-simetria="propria" aria-labelledby={`${id}-numero`}>
      <div className="cda-tra-item__cabeca">
        <span className="cda-tra-item__numero" id={`${id}-numero`}>
          {numero}
        </span>
        {marcar}
      </div>
      <div className="cda-tra-item__campos">
        <div className="cdf-field cda-tra-campo">
          <div className="cdf-field__top">
            <label className="cdf-field__label" htmlFor={`${id}-nome`}>
              {t("cardapio.casa.trazer.conferir.nome")}
            </label>
          </div>
          <span className="cdf-ctl">
            <input
              id={`${id}-nome`}
              type="text"
              value={item.name}
              maxLength={IMPORT_LIMITS.name}
              autoComplete="off"
              aria-invalid={erros.length ? true : undefined}
              aria-describedby={erros.length ? `${id}-erros` : undefined}
              onChange={(evento) => sessao.mudarLinha(item.id, { name: evento.target.value })}
            />
          </span>
        </div>
        <div className="cdf-field cda-tra-campo">
          <div className="cdf-field__top">
            <label className="cdf-field__label" htmlFor={`${id}-preco`}>
              {t("cardapio.casa.trazer.conferir.preco")}
            </label>
          </div>
          <span className="cdf-ctl cdf-ctl--mono cdf-ctl--pre">
            <span className="cdf-ctl__pre" aria-hidden="true">
              {moneyParts(0).symbol}
            </span>
            <input
              id={`${id}-preco`}
              type="text"
              inputMode="decimal"
              value={item.price.replace(/^R\$\s*/i, "")}
              autoComplete="off"
              aria-invalid={erros.length ? true : undefined}
              aria-describedby={erros.length ? `${id}-erros` : undefined}
              onChange={(evento) => sessao.mudarLinha(item.id, { price: evento.target.value })}
            />
          </span>
        </div>
        <CategoriaDoItem item={item} nome={nome} sessao={sessao} />
        <div className="cdf-field cda-tra-campo cda-tra-campo--largo">
          <div className="cdf-field__top">
            <label className="cdf-field__label" htmlFor={`${id}-descricao`}>
              {t("cardapio.casa.trazer.conferir.descricao")}
            </label>
          </div>
          <span className="cdf-ctl">
            <textarea
              id={`${id}-descricao`}
              value={item.description}
              rows={2}
              maxLength={IMPORT_LIMITS.description}
              onChange={(evento) => sessao.mudarLinha(item.id, { description: evento.target.value })}
            />
          </span>
        </div>
      </div>
      {erros.length ? (
        <ul className="cda-tra-item__erros" id={`${id}-erros`}>
          {erros.map((erro) => (
            <li key={erro} className="cdf-field__error">
              <CircleAlert size={16} aria-hidden="true" />
              <span>{erro}</span>
            </li>
          ))}
        </ul>
      ) : null}
      <label className="cda-tra-marca cda-tra-marca--conferi">
        <input
          type="checkbox"
          checked={item.reviewed}
          aria-disabled={erros.length ? true : undefined}
          onChange={(evento) => {
            /* Com erro, conferir nao vale: o item precisa ser corrigido antes. */
            if (!erros.length) sessao.mudarLinha(item.id, { reviewed: evento.target.checked });
          }}
        />
        <span>{t("cardapio.casa.trazer.conferir.conferi")}</span>
      </label>
    </li>
  );
}

/** A categoria do item: so as do cardapio (a da lente primeiro), ou nenhuma. */
function CategoriaDoItem({ item, nome, sessao }: { item: ImportRow; nome: string; sessao: SessaoDeImportacao }) {
  const { t } = useTranslation();
  const id = useId();
  const [ancora, setAncora] = useState<HTMLButtonElement | null>(null);
  const [aberto, setAberto] = useState(false);
  const atual = categoriaDoItem(item, sessao.categorias);
  const escrita = item.category.trim();
  const texto = atual?.name ?? (escrita ? t("cardapio.casa.trazer.conferir.categoriaEscrita", { nome: escrita }) : t("cardapio.casa.trazer.conferir.semCategoria"));
  const escolher = (nome: string) => {
    setAberto(false);
    if (nome !== item.category) sessao.mudarLinha(item.id, { category: nome });
  };
  return (
    <div className="cdf-field cda-tra-campo">
      <div className="cdf-field__top">
        {/* O botao se nomeia pelo rotulo e pelo proprio texto ("ID-rotulo ID", como o CasaCampo): o leitor de
            tela ouve a categoria escolhida ("Categoria, Pizzas Tradicionais"), nao so "Categoria". */}
        <label id={`${id}-rotulo`} className="cdf-field__label" htmlFor={id}>
          {t("cardapio.casa.trazer.conferir.categoria")}
        </label>
      </div>
      <span className="cdf-ctl cda-tra-escolha">
        <button
          ref={setAncora}
          id={id}
          type="button"
          className={atual ? "cda-tra-escolha__botao" : "cda-tra-escolha__botao cda-tra-escolha__botao--vazio"}
          aria-labelledby={`${id}-rotulo ${id}`}
          aria-haspopup="menu"
          aria-expanded={aberto}
          onClick={() => setAberto((antes) => !antes)}
        >
          <span className="cda-tra-escolha__texto">{texto}</span>
          <ChevronDown className="cda-tra-escolha__seta" size={16} aria-hidden="true" />
        </button>
      </span>
      <PainelPreso
        ancora={ancora}
        aberto={aberto}
        aoFechar={() => setAberto(false)}
        rotulo={t("cardapio.casa.trazer.conferir.escolherCategoria", { nome })}
      >
        <ItemDoPainel escolhido={!escrita} aoEscolher={() => escolher("")}>
          {t("cardapio.casa.trazer.conferir.semCategoria")}
        </ItemDoPainel>
        {sessao.categoriasDaLente.map((categoria) => (
          <ItemDoPainel key={categoria.id} escolhido={atual?.id === categoria.id} aoEscolher={() => escolher(categoria.name)}>
            {categoria.name}
          </ItemDoPainel>
        ))}
      </PainelPreso>
    </div>
  );
}
