import { useId, useState, type ChangeEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import {
  AlertTriangle,
  CheckCircle2,
  FileSpreadsheet,
  RefreshCw,
  Scale,
  Upload,
} from "lucide-react";
import {
  api,
  type SettlementDay,
  type SettlementImportReceipt,
} from "../../lib/api";
import {
  operatorErrorMessage,
  serverErrorCode,
  serverErrorInteger,
} from "../../lib/operator-error";
/*
 * `formatCurrency`/`formatDate`/`formatDateTime` e nunca a formatacao local
 * do aparelho: o app tem uma regionalizacao canonica por filial, e o motivo
 * escrito em PaymentAccountPanel.tsx e literalmente este painel — "no dia em
 * que a mesma funcao for copiada para uma tela de conciliacao, e uma cobranca
 * no dia errado".
 */
import {
  addCalendarDays,
  currentBranchDateKey,
  formatCurrency,
  formatDate,
  formatDateTime,
} from "../../ui/formatters";
import "./settlement-reconciliation-panel.css";
import "./personal-workspaces.css";
import { ReceivingPath } from "./ReceivingPath";

type Props = {
  token: string | null;
  canManage: boolean;
};

/**
 * A CONCILIACAO D+1 — o relatorio de liberacoes do Mercado Pago contra o razao.
 *
 * Ate aqui a unica prova de que "o que o provedor liberou" bate com "o que a
 * filial registrou" era um humano lendo o relatorio na tela do Mercado Pago e
 * conferindo ID por ID. Este painel recebe o CSV desse relatorio, manda para o
 * servidor casar linha a linha e mostra, por dia, o que fechou e o que nao
 * fechou: liberado sem cobranca, cobranca sem liberacao, valor divergente.
 *
 * O arquivo e lido AQUI, no navegador, e o SHA-256 dele vai junto: o servidor
 * recusa se o texto que chegou nao for o que o operador viu. O servidor so le
 * quinze colunas conhecidas; qualquer outra (inclusive de pagador) e
 * descartada por construcao e aparece so pelo NOME em `ignoredColumns`.
 */

const REASON_MIN = 8;
const REASON_MAX = 200;
/** O servidor aceita este formato de nome; fora dele o nome e omitido. */
const FILE_NAME = /^[\w .()-]+\.csv$/i;
const DEFAULT_RANGE_DAYS = 30;

type ArquivoLido = {
  name: string;
  size: number;
  text: string;
  sha256: string | null;
};

async function sha256Hex(text: string): Promise<string | null> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) return null;
  const digest = await subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

function lerTexto(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.onerror = () => reject(reader.error ?? new Error("read"));
    // Sem normalizar fim de linha: o hash e do ARQUIVO, e o servidor confere.
    reader.readAsText(file);
  });
}

type Tone = "danger" | "attention" | null;

function toneDe(dia: SettlementDay): Tone {
  if (
    dia.unmatchedNoCharge > 0 ||
    dia.chargesWithoutRelease > 0 ||
    dia.amountMismatch > 0 ||
    dia.refundMismatch > 0 ||
    dia.refundWithoutIntent > 0
  ) {
    return "danger";
  }
  if (dia.ignored > 0) return "attention";
  return null;
}

export function SettlementReconciliationPanel({ token, canManage }: Props) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const ids = {
    file: useId(),
    reason: useId(),
    from: useId(),
    to: useId(),
    mfa: useId(),
  };

  const hoje = currentBranchDateKey();
  const [from, setFrom] = useState(() =>
    addCalendarDays(hoje, -(DEFAULT_RANGE_DAYS - 1)),
  );
  const [to, setTo] = useState(hoje);
  const [arquivo, setArquivo] = useState<ArquivoLido | null>(null);
  const [lendo, setLendo] = useState(false);
  const [motivo, setMotivo] = useState("");
  const [falha, setFalha] = useState<string | null>(null);
  const [recibo, setRecibo] = useState<SettlementImportReceipt | null>(null);

  const dias = useQuery({
    queryKey: ["payment-settlements", "days", from, to],
    queryFn: () => api.paymentSettlements.days(token as string, { from, to }),
    enabled: Boolean(token) && from <= to,
    // Mesma cadencia dos dois paineis vizinhos da aba.
    refetchInterval: 150_000,
    refetchIntervalInBackground: false,
  });

  /*
   * O SEGUNDO FATOR, PERGUNTADO ANTES DO CLIQUE — como no painel da conta.
   * Importar passa pelo step-up, que recusa quem nao tem MFA cadastrado; nao
   * oferecer o botao a quem so pode ser recusado e o minimo.
   */
  const mfa = useQuery({
    queryKey: ["mfa", "status"],
    queryFn: () => api.mfaStatus(token as string),
    enabled: Boolean(token) && canManage,
    staleTime: 60_000,
  });
  const semSegundoFator = mfa.data ? !mfa.data.enabled : false;

  const importar = useMutation({
    mutationFn: () => {
      const lido = arquivo as ArquivoLido;
      return api.paymentSettlements.importMercadoPago(token as string, {
        csvText: lido.text,
        reason: motivo.trim(),
        ...(FILE_NAME.test(lido.name) ? { fileName: lido.name } : {}),
        ...(lido.sha256 ? { expectedSha256: lido.sha256 } : {}),
      });
    },
    onSuccess: (resultado) => {
      setRecibo(resultado);
      setFalha(null);
      setArquivo(null);
      setMotivo("");
      void queryClient.invalidateQueries({
        queryKey: ["payment-settlements"],
      });
    },
    onError: (erro) => setFalha(mensagemDe(erro)),
  });

  function mensagemDe(erro: unknown): string {
    const code = serverErrorCode(erro);
    if (code === "SETTLEMENT_CSV_INVALID") {
      // O servidor manda so o NUMERO da linha recusada (nunca a celula); com
      // ele a mensagem aponta onde olhar, sem ele e o arquivo inteiro.
      const line = serverErrorInteger(erro, "line");
      return line !== null
        ? t("settings.settlement.errors.csvInvalidLine", { line })
        : t("settings.settlement.errors.csvInvalid");
    }
    if (code === "SETTLEMENT_IMPORT_IN_PROGRESS") {
      return t("settings.settlement.errors.importInProgress");
    }
    if (code === "SETTLEMENT_CSV_HEADER_UNKNOWN") {
      return t("settings.settlement.errors.headerUnknown");
    }
    if (code === "SETTLEMENT_FILE_TOO_LARGE") {
      return t("settings.settlement.errors.tooLarge");
    }
    if (code === "SETTLEMENT_HASH_MISMATCH") {
      return t("settings.settlement.errors.hashMismatch");
    }
    if (code === "MERCADOPAGO_BRANCH_REQUIRED") {
      return t("settings.settlement.errors.branchRequired");
    }
    if (code === "MFA_ENROLLMENT_REQUIRED") {
      return t("settings.settlement.upload.mfaRequired");
    }
    return operatorErrorMessage(
      erro,
      t,
      t("settings.settlement.errors.generic"),
    );
  }

  async function escolherArquivo(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) {
      setArquivo(null);
      return;
    }
    setLendo(true);
    setFalha(null);
    setRecibo(null);
    try {
      const text = await lerTexto(file);
      setArquivo({
        name: file.name,
        size: file.size,
        text,
        sha256: await sha256Hex(text),
      });
    } catch {
      setArquivo(null);
      setFalha(t("settings.settlement.errors.unreadable"));
    } finally {
      setLendo(false);
    }
  }

  if (!token) return null;

  const motivoCurto = motivo.trim().length < REASON_MIN;
  const podeImportar =
    canManage &&
    arquivo !== null &&
    !motivoCurto &&
    !semSegundoFator &&
    !importar.isPending &&
    !lendo;

  const linhas = dias.data?.days ?? [];
  const semImport = dias.data ? dias.data.imports === 0 : false;

  return (
    <div className="srp pws-receiving">
      <header className="srp__head">
        <span className="cc-kicker">
          <Scale size={13} aria-hidden="true" />
          {t("settings.settlement.kicker")}
        </span>
        <h3>{t("settings.settlement.title")}</h3>
        <p>{t("settings.settlement.subtitle")}</p>
      </header>
      <ReceivingPath current="reconciliation" />
      {dias.data && !dias.isError && !dias.isFetching ? (
        <dl
          className="pws-facts"
          aria-label={t("settings.personalWorkspace.receiving.period")}
        >
          <div>
            <dt>{t("settings.personalWorkspace.receiving.imports")}</dt>
            <dd>{dias.data.imports}</dd>
          </div>
          <div>
            <dt>{t("settings.personalWorkspace.receiving.days")}</dt>
            <dd>{linhas.length}</dd>
          </div>
          <div>
            <dt>{t("settings.personalWorkspace.receiving.review")}</dt>
            <dd>{linhas.filter((day) => toneDe(day) === "danger").length}</dd>
          </div>
        </dl>
      ) : null}

      {canManage ? (
        <section className="srp__card srp__upload">
          <div className="srp__field">
            <label className="srp__label" htmlFor={ids.file}>
              {t("settings.settlement.upload.label")}
            </label>
            <input
              id={ids.file}
              type="file"
              accept=".csv,text/csv"
              disabled={importar.isPending || lendo}
              onChange={(event) => void escolherArquivo(event)}
            />
            <p className="srp__hint">{t("settings.settlement.upload.hint")}</p>
          </div>

          {arquivo ? (
            <dl className="srp__facts">
              <div>
                <dt>{t("settings.settlement.upload.fileChosen")}</dt>
                <dd>
                  <FileSpreadsheet size={14} aria-hidden="true" />
                  {t("settings.settlement.upload.fileSummary", {
                    name: arquivo.name,
                    size: Math.max(1, Math.round(arquivo.size / 1024)),
                  })}
                </dd>
              </div>
              {arquivo.sha256 ? (
                <div>
                  <dt>{t("settings.settlement.upload.sha256")}</dt>
                  <dd>
                    <code className="srp__hash">{arquivo.sha256}</code>
                  </dd>
                </div>
              ) : null}
            </dl>
          ) : null}

          <div className="srp__field">
            <label className="srp__label" htmlFor={ids.reason}>
              {t("settings.settlement.upload.reasonLabel")}
            </label>
            <input
              id={ids.reason}
              type="text"
              value={motivo}
              maxLength={REASON_MAX}
              placeholder={t("settings.settlement.upload.reasonPlaceholder")}
              disabled={importar.isPending}
              onChange={(event) => setMotivo(event.target.value)}
            />
            {motivo.length > 0 && motivoCurto ? (
              <p className="srp__hint" role="status">
                {t("settings.settlement.upload.reasonTooShort", {
                  min: REASON_MIN,
                })}
              </p>
            ) : null}
          </div>

          <div className="srp__actions">
            <button
              type="button"
              className="srp__btn srp__btn--primary"
              disabled={!podeImportar}
              aria-describedby={semSegundoFator ? ids.mfa : undefined}
              onClick={() => importar.mutate()}
            >
              <Upload size={15} aria-hidden="true" />
              {importar.isPending
                ? t("settings.settlement.upload.working")
                : t("settings.settlement.upload.submit")}
            </button>
          </div>

          {semSegundoFator ? (
            <p className="srp__hint" id={ids.mfa} role="status">
              {t("settings.settlement.upload.mfaRequired")}
            </p>
          ) : null}

          {falha ? (
            <p className="srp__failure" role="alert">
              <AlertTriangle size={15} aria-hidden="true" />
              {falha}
            </p>
          ) : null}

          {recibo ? (
            <div
              className={
                recibo.balanceConsistent
                  ? "srp__done"
                  : "srp__done srp__done--warn"
              }
              role="status"
            >
              <p>
                {recibo.balanceConsistent ? (
                  <CheckCircle2 size={15} aria-hidden="true" />
                ) : (
                  <AlertTriangle size={15} aria-hidden="true" />
                )}
                {recibo.duplicate && recibo.rematch?.status === "UPDATED"
                  ? t("settings.settlement.upload.rematched", {
                      importedAt: formatDateTime(recibo.importedAt),
                      count: recibo.rematch.changedRows,
                    })
                  : recibo.duplicate &&
                      recibo.rematch?.status === "SKIPPED_FILE_NOT_ACCEPTED"
                    ? t("settings.settlement.upload.rematchSkipped", {
                        importedAt: formatDateTime(recibo.importedAt),
                      })
                    : recibo.duplicate
                      ? t("settings.settlement.upload.duplicate", {
                          importedAt: formatDateTime(recibo.importedAt),
                        })
                      : t("settings.settlement.upload.done", {
                          rows: recibo.ledgerRowCount,
                          matched:
                            recibo.byStatus.MATCHED +
                            recibo.byStatus.REFUND_MATCHED,
                        })}
              </p>
              <p>
                {recibo.balanceConsistent
                  ? t("settings.settlement.days.balanceOk", {
                      opening: formatCurrency(recibo.openingBalanceCents ?? 0),
                      closing: formatCurrency(recibo.closingBalanceCents ?? 0),
                    })
                  : t("settings.settlement.days.balanceBroken")}
              </p>
              {recibo.ignoredColumns.length > 0 ? (
                <p>
                  {t("settings.settlement.upload.ignoredColumns", {
                    columns: recibo.ignoredColumns.join(", "),
                  })}
                </p>
              ) : null}
            </div>
          ) : null}
        </section>
      ) : null}

      <section className="srp__card">
        <div className="srp__days-head">
          <div>
            <h4>{t("settings.settlement.days.title")}</h4>
            <p className="srp__hint">{t("settings.settlement.days.desc")}</p>
          </div>
          <div className="srp__range">
            <label htmlFor={ids.from}>
              <span>{t("settings.settlement.days.from")}</span>
              <input
                id={ids.from}
                type="date"
                value={from}
                max={to}
                onChange={(event) => setFrom(event.target.value)}
              />
            </label>
            <label htmlFor={ids.to}>
              <span>{t("settings.settlement.days.to")}</span>
              <input
                id={ids.to}
                type="date"
                value={to}
                min={from}
                onChange={(event) => setTo(event.target.value)}
              />
            </label>
          </div>
        </div>

        {dias.isLoading ? (
          <p className="srp__loading">{t("settings.settlement.loading")}</p>
        ) : dias.isError || !dias.data ? (
          <>
            <p className="srp__failure" role="alert">
              {t("settings.settlement.loadFailed")}
            </p>
            <button
              type="button"
              className="srp__btn"
              onClick={() => void dias.refetch()}
            >
              <RefreshCw size={15} aria-hidden="true" />
              {t("common.retry")}
            </button>
          </>
        ) : semImport ? (
          <p className="srp__empty">{t("settings.settlement.days.empty")}</p>
        ) : linhas.length === 0 ? (
          <p className="srp__empty">
            {t("settings.settlement.days.emptyRange")}
          </p>
        ) : (
          <div className="srp__table-wrap">
            <table className="srp__table">
              <thead>
                <tr>
                  <th scope="col">
                    {t("settings.settlement.days.columns.day")}
                  </th>
                  <th scope="col" className="srp__cell--num">
                    {t("settings.settlement.days.columns.credits")}
                  </th>
                  <th scope="col" className="srp__cell--num">
                    {t("settings.settlement.days.columns.debits")}
                  </th>
                  <th scope="col" className="srp__cell--num">
                    {t("settings.settlement.days.columns.fees")}
                  </th>
                  <th scope="col" className="srp__cell--num">
                    {t(
                      "settings.settlement.days.columns.chargebacksAndWithdrawals",
                    )}
                  </th>
                  <th scope="col" className="srp__cell--num">
                    {t("settings.settlement.days.columns.matched")}
                  </th>
                  <th scope="col" className="srp__cell--num">
                    {t("settings.settlement.days.columns.unmatchedNoCharge")}
                  </th>
                  <th scope="col" className="srp__cell--num">
                    {t(
                      "settings.settlement.days.columns.chargesWithoutRelease",
                    )}
                  </th>
                  <th scope="col" className="srp__cell--num">
                    {t("settings.settlement.days.columns.amountMismatch")}
                  </th>
                  <th scope="col" className="srp__cell--num">
                    {t("settings.settlement.days.columns.refundMismatch")}
                  </th>
                </tr>
              </thead>
              <tbody>
                {linhas.map((dia) => {
                  const tone = toneDe(dia);
                  const alerta = (n: number) =>
                    n > 0
                      ? "srp__cell--num srp__cell--danger"
                      : "srp__cell--num";
                  return (
                    <tr
                      key={dia.day}
                      className={tone ? `srp__row--${tone}` : undefined}
                    >
                      <th scope="row">{formatDate(`${dia.day}T12:00:00`)}</th>
                      <td className="srp__cell--num">
                        {formatCurrency(dia.creditsCents)}
                      </td>
                      <td className="srp__cell--num">
                        {formatCurrency(dia.debitsCents)}
                      </td>
                      <td className="srp__cell--num">
                        {formatCurrency(dia.feesCents)}
                      </td>
                      <td className="srp__cell--num">
                        {formatCurrency(
                          dia.chargebackDebitsCents +
                            dia.withdrawalDebitsCents -
                            dia.chargebackCreditsCents -
                            dia.withdrawalCreditsCents,
                        )}
                      </td>
                      <td className="srp__cell--num">
                        {dia.matched + dia.refundMatched}
                      </td>
                      <td className={alerta(dia.unmatchedNoCharge)}>
                        {dia.unmatchedNoCharge}
                      </td>
                      <td className={alerta(dia.chargesWithoutRelease)}>
                        {dia.chargesWithoutRelease}
                      </td>
                      <td className={alerta(dia.amountMismatch)}>
                        {dia.amountMismatch}
                      </td>
                      <td
                        className={alerta(
                          dia.refundMismatch + dia.refundWithoutIntent,
                        )}
                      >
                        {dia.refundMismatch + dia.refundWithoutIntent}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {dias.data ? (
          <p className="srp__updated">
            {t("settings.settlement.updatedAt", {
              at: formatDateTime(new Date(dias.dataUpdatedAt)),
              count: dias.data.imports,
            })}
          </p>
        ) : null}
      </section>
    </div>
  );
}
