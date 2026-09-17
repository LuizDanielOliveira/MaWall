import { ChevronLeft, ChevronRight } from "lucide-react";
import { useTranslation } from "react-i18next";
import { emberPointerDown } from "../../ui/press-ember";

/*
 * O RODAPE DO LIVRO (17/09/2026): uma linha em mono de 12 px, so a paginacao.
 *
 * "1–7 de 7" e a paginacao REAL do servidor (de `page`, `limit` e `total`),
 * com as setas so quando ha mais de uma pagina. E so isso, como o mockup:
 * "turno 18h00 · Ana" so entraria se o servidor desse turno e operador na
 * lista de contas — nao da, entao a linha e so a paginacao. O recorte, a
 * mesa, a ordenacao e o atualizar moram no livro, ao lado da busca
 * (BillingHero.tsx), nao aqui.
 */
export function BillingToolbar({
  page,
  pageSize,
  total,
  onPage,
}: {
  page: number;
  pageSize: number;
  total: number;
  onPage: (page: number) => void;
}) {
  const { t } = useTranslation();
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const from = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const to = Math.min(page * pageSize, total);

  return (
    <div className="bil-book-foot">
      <div className="bil-pager">
        <span className="bil-range">
          {t("billing.book.range", { from, to, total })}
        </span>
        {totalPages > 1 && (
          <>
            <button
              type="button"
              className="bil-icon-btn"
              aria-label={t("billing.center.previous")}
              title={t("billing.center.previous")}
              disabled={page <= 1}
              onPointerDown={emberPointerDown}
              onClick={() => onPage(page - 1)}
            >
              <ChevronLeft size={16} aria-hidden="true" />
            </button>
            <button
              type="button"
              className="bil-icon-btn"
              aria-label={t("billing.center.next")}
              title={t("billing.center.next")}
              disabled={page >= totalPages}
              onPointerDown={emberPointerDown}
              onClick={() => onPage(page + 1)}
            >
              <ChevronRight size={16} aria-hidden="true" />
            </button>
          </>
        )}
      </div>
    </div>
  );
}
