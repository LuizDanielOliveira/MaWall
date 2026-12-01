import { useId } from "react";
import { Check, CircleAlert, RefreshCw } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { ImportAttempt } from "../../../../../lib/marketing-import-journal.js";
import { Button } from "../../../../../ui/components/Button";
import { formatMoney } from "../../../model/dinheiro";
import { nomeCurto } from "../../coluna/alcance";
import { categoriaDoItem, precoDoItem, reciboVencido } from "./importacao";
import type { SessaoDeImportacao } from "./use-importacao";

/*
 * PASSO 3, CADASTRAR DESLIGADOS (conceito 4.2): o que vai nascer (os
 * marcados, com o preco lido e a categoria), a frase de que nada muda nos
 * produtos de hoje e de que os novos chegam fora do cardapio, o andamento
 * ("Cadastrando 3 de 12") e o resultado, que sai das respostas do servidor
 * (so conta o item que ele confirmou). Os recibos desta sessao ficam
 * embaixo, em todos os passos, com "Tentar confirmar de novo".
 * Comentario sem acento (catraca de i18n).
 */

export function PassoCadastrar({ sessao }: { sessao: SessaoDeImportacao }) {
  const { t } = useTranslation();
  const { prontidao, cadastrando, feitos, naoConfirmado } = sessao;
  const marcados = prontidao.marcados;
  return (
    <div className="cda-tra-cadastrar" data-inv="12.importar P1 V7.importar">
      {marcados.length ? (
        <>
          <p className="cda-tra-nota">{t("cardapio.casa.trazer.cadastrar.resumo", { count: marcados.length })}</p>
          <ul className="cda-tra-lista">
            {marcados.map((item) => {
              const preco = precoDoItem(item);
              const categoria = categoriaDoItem(item, sessao.categorias);
              return (
                <li key={item.id} className="cda-tra-lista__item">
                  <span className="cda-tra-lista__nome">{item.name.trim()}</span>
                  <span className="cda-tra-lista__detalhe">
                    {categoria
                      ? t("cardapio.casa.trazer.cadastrar.detalhe", { preco: preco === null ? item.price : formatMoney(preco), categoria: categoria.name })
                      : t("cardapio.casa.trazer.cadastrar.detalheSemCategoria", { preco: preco === null ? item.price : formatMoney(preco) })}
                  </span>
                </li>
              );
            })}
          </ul>
          <p className="cda-tra-nota">{t("cardapio.casa.trazer.cadastrar.nota")}</p>
        </>
      ) : feitos === null ? (
        <p className="cda-tra-nota">{t("cardapio.casa.trazer.conferir.nenhumMarcado")}</p>
      ) : null}
      {cadastrando ? (
        <p className="cda-tra-nota" role="status">
          {t("cardapio.casa.trazer.cadastrar.cadastrando", { feitos: cadastrando.feitos, total: cadastrando.total })}
        </p>
      ) : null}
      {feitos ? (
        <p className="cda-tra-feito" role="status">
          <Check size={16} aria-hidden="true" />
          <span>{t("cardapio.casa.trazer.cadastrar.feito", { count: feitos })}</span>
        </p>
      ) : null}
      {naoConfirmado ? (
        <p className="cdf-field__error cda-tra-erro" role="alert">
          <CircleAlert size={16} aria-hidden="true" />
          {/* Retorno no lugar: o nome curto (regua unica 11), como a coluna. */}
          <span>{t("cardapio.casa.trazer.cadastrar.naoConfirmado", { nome: nomeCurto(naoConfirmado) })}</span>
        </p>
      ) : null}
    </div>
  );
}

/** Os recibos desta sessao: o que ja nasceu e o envio que nao confirmou, com o mesmo recibo para repetir. */
export function RecibosDaSessao({ sessao }: { sessao: SessaoDeImportacao }) {
  const { t } = useTranslation();
  const id = useId();
  const { recibos } = sessao;
  if (!recibos.length) return null;
  const travado = sessao.ocupado || !sessao.moedaEmReais || sessao.sessaoMudou;
  /* A frase de como repetir so quando ha o que repetir. */
  const repetivel = recibos.some((recibo) => recibo.status !== "created" && !reciboVencido(recibo, sessao.podeRepetir));
  return (
    <section className="cda-tra-recibos" aria-labelledby={`${id}-titulo`} data-inv="12.importar">
      <h3 className="cda-tra-olho" id={`${id}-titulo`}>
        {t("cardapio.casa.trazer.recibos.titulo")}
      </h3>
      {repetivel ? <p className="cda-tra-nota">{t("cardapio.casa.trazer.recibos.ajuda")}</p> : null}
      <ul className="cda-tra-lista">
        {recibos.map((recibo) => (
          <ReciboDaSessao key={recibo.key} recibo={recibo} travado={travado} sessao={sessao} />
        ))}
      </ul>
    </section>
  );
}

function ReciboDaSessao({ recibo, travado, sessao }: { recibo: ImportAttempt; travado: boolean; sessao: SessaoDeImportacao }) {
  const { t } = useTranslation();
  const vencido = reciboVencido(recibo, sessao.podeRepetir);
  return (
    <li className="cda-tra-lista__item cda-tra-recibo">
      <span className="cda-tra-lista__nome">{recibo.payload.name}</span>
      {recibo.status === "created" ? (
        <span className="cda-tra-lista__detalhe">{t("cardapio.casa.trazer.recibos.cadastrado")}</span>
      ) : vencido ? (
        <span className="cda-tra-lista__detalhe">{t("cardapio.casa.trazer.recibos.venceu")}</span>
      ) : (
        <>
          <span className="cda-tra-lista__detalhe">{t("cardapio.casa.trazer.recibos.semConfirmacao")}</span>
          <Button
            variant="secondary"
            className="cda-tra-recibo__tentar"
            iconLeft={<RefreshCw size={16} aria-hidden="true" />}
            aria-disabled={travado ? true : undefined}
            onClick={() => {
              if (!travado) void sessao.cadastrar(recibo);
            }}
          >
            {t("cardapio.casa.trazer.recibos.tentar")}
          </Button>
        </>
      )}
    </li>
  );
}
