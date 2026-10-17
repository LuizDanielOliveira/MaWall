import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Download, FileSpreadsheet, Upload } from "lucide-react";
import {
  useEffect,
  useId,
  useRef,
  useState,
  type ChangeEvent,
  type CSSProperties,
} from "react";
import { useTranslation } from "react-i18next";
import {
  fiscalGestureKey,
  importFiscalCodes,
  previewFiscalImport,
  type FiscalCodesList,
  type FiscalCsvIssue,
  type FiscalImportReport,
} from "../../../lib/fiscal-api";
import { serverErrorCode } from "../../../lib/operator-error";
import { rosMotion } from "../../../ui/use-surface-presence";
import { Button, type ButtonActionState } from "../../../ui/components/Button";
import { RollingNumber } from "../../../ui/components/RollingNumber";
import { useFiscalLocalDraft } from "./fiscal-local-draft";
import {
  buildFiscalCsvTemplate,
  cascadeIndex,
  csvFileIssues,
  csvPreviewLines,
  decodeCsvBytes,
  FISCAL_QUERY_KEYS,
  fiscalErrorMessage,
  gestureKeyFor,
  importTotals,
  serverCsvIssues,
  settleGesture,
  type FiscalGesture,
} from "./fiscal-view";

/** O teto do servidor para o texto do CSV (`FISCAL_CSV_MAX_TEXT_BYTES`). */
const MAX_FILE_BYTES = 512 * 1024;
/** Quantas linhas a previa desenha de cada vez. */
const LINES_PER_PAGE = 60;
const TEMPLATE_NAME = "codigos-fiscais.csv";
const HOLD_MS = rosMotion.duration.hold * 1000;

type LoadedFile = { name: string; size: number; text: string };
type Notice = { tone: "ok" | "error"; text: string } | null;

type Props = {
  token: string;
  list: FiscalCodesList | null;
  canManage: boolean;
};

function readText(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    // Os BYTES, e nao `readAsText`: o Excel em portugues salva em
    // Windows-1252, e so olhando os bytes da para saber (`decodeCsvBytes`).
    // Sem normalizar fim de linha: o hash e do texto, e o servidor confere.
    reader.onload = () => {
      const bytes = reader.result;
      resolve(
        bytes === null || typeof bytes === "string"
          ? (bytes ?? "")
          : decodeCsvBytes(new Uint8Array(bytes)),
      );
    };
    reader.onerror = () => reject(reader.error ?? new Error("read"));
    reader.readAsArrayBuffer(file);
  });
}

/**
 * A PLANILHA DO CONTADOR: baixar o modelo, escolher o arquivo preenchido, ver
 * a previa LINHA A LINHA e so entao gravar.
 *
 * A previa e do servidor (o mesmo crivo e o mesmo plano da gravacao): cada
 * linha do arquivo aparece com o que faz ("Atualiza Bebidas, muda NCM e
 * CFOP") ou com o que esta errado NELA, no lugar dela. A lista se monta em
 * fila e os contadores rolam. Gravar leva o hash da previa: se o arquivo
 * mudou, o servidor recusa e nada e gravado. Tudo ou nada.
 */
export function FiscalCsvImport({ token, list, canManage }: Props) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const baseId = useId();
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [file, setFile] = useState<LoadedFile | null>(null);
  const [reading, setReading] = useState(false);
  const [report, setReport] = useState<FiscalImportReport | null>(null);
  const [visible, setVisible] = useState(LINES_PER_PAGE);
  const [notice, setNotice] = useState<Notice>(null);
  const [applyState, setApplyState] = useState<ButtonActionState>("idle");
  const gesture = useRef<FiscalGesture | null>(null);
  // Cada arquivo escolhido (ou descartado) abre uma vez nova. A resposta que
  // chega de um arquivo anterior nao pinta a tela do atual: o "Gravado" de A
  // nunca aparece ao lado do nome de B, e a previa de B nunca some por isso.
  const turn = useRef(0);
  const [appliedTurn, setAppliedTurn] = useState<number | null>(null);
  useFiscalLocalDraft(
    "csv",
    canManage && (reading || (file !== null && appliedTurn !== turn.current)),
  );

  useEffect(() => {
    if (applyState !== "success") return;
    const timer = window.setTimeout(() => setApplyState("idle"), HOLD_MS);
    return () => window.clearTimeout(timer);
  }, [applyState]);

  const preview = useMutation({
    mutationFn: (variables: { text: string; turn: number }) =>
      previewFiscalImport(token, variables.text),
    onSuccess: (result, variables) => {
      if (variables.turn !== turn.current) return;
      setReport(result);
      setVisible(LINES_PER_PAGE);
      setNotice(
        result.errorCount > 0
          ? { tone: "error", text: t("fiscal.import.blocked") }
          : result.importable
            ? null
            : { tone: "ok", text: t("fiscal.import.nothing") },
      );
    },
    onError: (error, variables) => {
      if (variables.turn !== turn.current) return;
      setNotice({
        tone: "error",
        text: fiscalErrorMessage(error, t, t("fiscal.import.failed")),
      });
    },
  });

  const apply = useMutation({
    mutationFn: (variables: { text: string; sha256: string; turn: number }) =>
      importFiscalCodes(
        token,
        variables.text,
        variables.sha256,
        // O hash da previa identifica o arquivo: o mesmo arquivo depois de
        // um timeout leva a mesma chave, e o servidor grava uma vez so.
        gestureKeyFor(
          gesture,
          "import",
          { sha256: variables.sha256 },
          fiscalGestureKey,
        ),
      ),
    onMutate: () => setApplyState("loading"),
    onSuccess: (result, variables) => {
      settleGesture(gesture, null);
      // Gravou no servidor de qualquer jeito: os codigos e a prontidao releem.
      void queryClient.invalidateQueries({ queryKey: FISCAL_QUERY_KEYS.root });
      if (variables.turn !== turn.current) return;
      setReport(result);
      setApplyState("success");
      setAppliedTurn(variables.turn);
      setNotice({ tone: "ok", text: t("fiscal.import.applied") });
    },
    onError: (error, variables) => {
      // Recusa nomeada fecha o gesto; timeout e "ainda gravando" mantem a chave.
      settleGesture(gesture, error);
      if (variables.turn !== turn.current) return;
      setApplyState("idle");
      const code = serverErrorCode(error);
      const issues = serverCsvIssues(error);
      if (code === "FISCAL_CSV_INVALID" && issues.length > 0) {
        // O cardapio mudou entre a previa e a gravacao: as linhas recusadas
        // voltam para o lugar delas na previa.
        setReport((current) =>
          current
            ? {
                ...current,
                errors: issues,
                errorCount: issues.length,
                importable: false,
              }
            : current,
        );
      }
      if (code === "FISCAL_CSV_CHANGED") {
        setFile(null);
        setReport(null);
      }
      setNotice({
        tone: "error",
        text: fiscalErrorMessage(error, t, t("fiscal.import.failed")),
      });
    },
  });

  async function choose(event: ChangeEvent<HTMLInputElement>) {
    const chosen = event.target.files?.[0];
    event.target.value = "";
    if (!chosen) return;
    turn.current += 1;
    const mine = turn.current;
    setReport(null);
    setNotice(null);
    setApplyState("idle");
    if (chosen.size > MAX_FILE_BYTES) {
      setFile(null);
      setNotice({
        tone: "error",
        text: t("fiscal.import.issues.CSV_TOO_LARGE"),
      });
      return;
    }
    setReading(true);
    try {
      const text = await readText(chosen);
      if (mine !== turn.current) return;
      setFile({ name: chosen.name, size: chosen.size, text });
      preview.mutate({ text, turn: mine });
    } catch {
      if (mine !== turn.current) return;
      setFile(null);
      setNotice({ tone: "error", text: t("fiscal.import.readFailed") });
    } finally {
      if (mine === turn.current) setReading(false);
    }
  }

  function downloadTemplate() {
    if (!list) return;
    const blob = new Blob([buildFiscalCsvTemplate(list)], {
      type: "text/csv;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = TEMPLATE_NAME;
    document.body.append(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 0);
  }

  function discard() {
    turn.current += 1;
    setReading(false);
    setFile(null);
    setReport(null);
    setNotice(null);
    setApplyState("idle");
  }

  const issueText = (issue: FiscalCsvIssue) =>
    t(`fiscal.import.issues.${issue.code}`, {
      defaultValue: t("fiscal.import.issues.generic"),
      column:
        issue.column ?? (issue.field ? t(`fiscal.fields.${issue.field}`) : ""),
      reason: issue.reason
        ? t(`fiscal.reasons.${issue.reason}`, {
            defaultValue: t("fiscal.reasons.generic"),
          })
        : t("fiscal.reasons.generic"),
    });

  const lines = report ? csvPreviewLines(report) : [];
  const fileIssues = report ? csvFileIssues(report) : [];
  const totals = report ? importTotals(report) : null;
  const busy = reading || preview.isPending;
  // Com a gravacao no ar, trocar ou descartar o arquivo espera a resposta:
  // a tela nunca mostra o resultado de um arquivo com o nome de outro.
  const saving = apply.isPending;

  return (
    <section
      className="fsc-card fsc-import"
      aria-labelledby={`${baseId}-title`}
    >
      <header className="fsc-section-head">
        <span className="fsc-section-icon" aria-hidden="true">
          <FileSpreadsheet size={18} />
        </span>
        <div>
          <h3 id={`${baseId}-title`}>{t("fiscal.import.title")}</h3>
          <p>{t("fiscal.import.intro")}</p>
        </div>
      </header>

      <div className="fsc-import__actions">
        <Button
          variant="secondary"
          className="fsc-cta"
          iconLeft={<Download size={16} aria-hidden="true" />}
          disabled={!list}
          onClick={downloadTemplate}
        >
          {t("fiscal.import.template")}
        </Button>
        {canManage ? (
          <>
            <input
              ref={inputRef}
              id={`${baseId}-file`}
              className="sr-only"
              type="file"
              accept=".csv,text/csv"
              onChange={(event) => void choose(event)}
            />
            <Button
              variant="primary"
              className="fsc-cta"
              iconLeft={<Upload size={16} aria-hidden="true" />}
              loading={busy}
              disabled={saving}
              aria-controls={`${baseId}-preview`}
              onClick={() => inputRef.current?.click()}
            >
              {file
                ? t("fiscal.import.chooseAgain")
                : t("fiscal.import.choose")}
            </Button>
          </>
        ) : null}
      </div>

      <div id={`${baseId}-preview`} className="fsc-preview" aria-live="polite">
        {busy ? (
          <p className="fsc-muted">
            {reading
              ? t("fiscal.import.reading")
              : t("fiscal.import.previewing")}
          </p>
        ) : null}

        {file && report ? (
          <>
            <div className="fsc-preview__file">
              <FileSpreadsheet size={16} aria-hidden="true" />
              <strong>{file.name}</strong>
              <small>
                {t("fiscal.import.size", {
                  size: Math.max(1, Math.round(file.size / 1024)),
                })}
              </small>
            </div>

            {fileIssues.length > 0 ? (
              <ul className="fsc-file-issues">
                {fileIssues.map((issue, index) => (
                  <li key={`${index}-${issue.code}-${issue.column ?? ""}`}>
                    {issueText(issue)}
                  </li>
                ))}
              </ul>
            ) : null}

            {totals ? (
              <dl
                className="fsc-tally"
                aria-label={t("fiscal.import.summaryTitle")}
              >
                {(
                  [
                    ["create", totals.create],
                    ["update", totals.update],
                    ["clear", totals.clear],
                    ["unchanged", totals.unchanged],
                    ["errors", report.errorCount],
                  ] as const
                ).map(([key, value]) => (
                  <div
                    key={key}
                    className={`fsc-tally__item is-${key} ${value > 0 ? "has-value" : ""}`}
                  >
                    <dt>{t(`fiscal.import.totals.${key}`)}</dt>
                    <dd>
                      <RollingNumber value={String(value)} />
                    </dd>
                  </div>
                ))}
              </dl>
            ) : null}

            {report.ignoredColumns.length > 0 ? (
              <p className="fsc-muted">
                {t("fiscal.import.ignored", {
                  columns: report.ignoredColumns.join(", "),
                })}
              </p>
            ) : null}

            {lines.length > 0 ? (
              <ol
                className="fsc-csv-lines"
                aria-label={t("fiscal.import.lines")}
                key={report.sha256}
              >
                {lines.slice(0, visible).map((entry, index) => (
                  <li
                    key={entry.line}
                    className={[
                      "fsc-csv-line",
                      entry.kind === "error"
                        ? "is-error"
                        : `is-${entry.item.action.toLowerCase()}`,
                    ].join(" ")}
                    style={
                      {
                        "--fsc-i": cascadeIndex(index % LINES_PER_PAGE),
                      } as CSSProperties
                    }
                  >
                    <span className="fsc-csv-line__no">
                      {t("fiscal.import.line", { line: entry.line })}
                    </span>
                    {entry.kind === "item" ? (
                      <span className="fsc-csv-line__body">
                        <span className="fsc-csv-line__kind">
                          {t(`fiscal.import.kinds.${entry.item.kind}`)}
                        </span>
                        <strong>{entry.item.name}</strong>
                        <span className="fsc-csv-line__action">
                          {t(`fiscal.import.actions.${entry.item.action}`)}
                          {entry.item.changedFields.length > 0 &&
                          entry.item.action === "UPDATE"
                            ? ` · ${t("fiscal.import.changes", {
                                fields: entry.item.changedFields
                                  .map((field) => t(`fiscal.fields.${field}`))
                                  .join(", "),
                              })}`
                            : ""}
                        </span>
                      </span>
                    ) : (
                      <span className="fsc-csv-line__body">
                        {entry.issues.map((issue, position) => (
                          <span
                            key={`${issue.code}-${position}`}
                            className="fsc-csv-line__issue"
                          >
                            {issueText(issue)}
                          </span>
                        ))}
                      </span>
                    )}
                  </li>
                ))}
              </ol>
            ) : null}

            {lines.length > visible ? (
              <button
                type="button"
                className="fsc-link"
                onClick={() => setVisible((count) => count + LINES_PER_PAGE)}
              >
                {t("fiscal.import.showMore", {
                  count: Math.min(LINES_PER_PAGE, lines.length - visible),
                })}
              </button>
            ) : null}
            {report.itemsTruncated ? (
              <p className="fsc-muted">{t("fiscal.import.truncated")}</p>
            ) : null}

            {canManage ? (
              <footer className="fsc-form__foot">
                <Button
                  variant="primary"
                  className="fsc-cta"
                  state={applyState}
                  disabled={!report.importable || report.applied}
                  onClick={() => {
                    if (saving) return;
                    apply.mutate({
                      text: file.text,
                      sha256: report.sha256,
                      turn: turn.current,
                    });
                  }}
                >
                  {t("fiscal.import.apply", { count: totals?.changed ?? 0 })}
                </Button>
                <Button
                  variant="ghost"
                  className="fsc-cta"
                  disabled={saving}
                  onClick={discard}
                >
                  {t("fiscal.import.discard")}
                </Button>
              </footer>
            ) : null}
          </>
        ) : null}

        {notice ? (
          <p
            className={`fsc-notice is-${notice.tone}`}
            role={notice.tone === "error" ? "alert" : "status"}
          >
            {notice.text}
          </p>
        ) : null}
      </div>
    </section>
  );
}
