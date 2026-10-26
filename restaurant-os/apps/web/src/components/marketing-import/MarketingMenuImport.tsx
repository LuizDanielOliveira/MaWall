import {
  marketingImportCopy as copy,
  subscribeImportLanguage,
  importLanguage,
} from "../../i18n/marketing-import-copy.js";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Button } from "../../ui/components/Button";
import {
  authenticationTransitionPending,
  onAuthenticationTransition,
  readAuthenticationTransition,
} from "../../lib/authorization-session";
import {
  loadImportCatalog,
  createImportedProduct,
} from "../../lib/marketing-import-api";
import {
  IMPORT_LIMITS,
  buildImportPayload,
  importNameKey,
  parseMenuImport,
  validateImportRow,
  type ImportRow,
} from "../../lib/marketing-import.js";
import {
  recognizeMenuImage,
  validateOcrFile,
  inspectOcrDimensions,
} from "../../lib/marketing-import-ocr.js";
import {
  canRetryImportAttempt,
  readImportJournal,
  writeImportJournal,
  type ImportAttempt,
} from "../../lib/marketing-import-journal.js";
import "./marketing-import.css";

export type MarketingMenuImportProps = {
  token: string | null;
  scopeKey: string;
  authorizationFingerprint: string;
  canCreate: boolean;
  onCreated?: () => void;
  onReviewMenu?: () => void;
  onClose?: () => void;
};

export function MarketingMenuImport(props: MarketingMenuImportProps) {
  return <ImportSession key={props.scopeKey} {...props} />;
}

function ImportSession({
  token,
  scopeKey,
  authorizationFingerprint,
  canCreate,
  onCreated,
  onReviewMenu,
  onClose,
}: MarketingMenuImportProps) {
  useSyncExternalStore(subscribeImportLanguage, importLanguage, importLanguage);
  const [source, setSource] = useState("");
  const [rows, setRows] = useState<ImportRow[]>([]);
  const [catalog, setCatalog] = useState<Awaited<
    ReturnType<typeof loadImportCatalog>
  > | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState<
    "ocr" | "saving" | "catalog" | "file" | null
  >(null);
  const [progress, setProgress] = useState("");
  const [preview, setPreview] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [attempts, setAttempts] = useState<ImportAttempt[]>([]);
  const [journalReady, setJournalReady] = useState(false);
  const [invalidSession, setInvalidSession] = useState(false);
  const alive = useRef(true);
  const generation = useRef(0);
  const controller = useRef<AbortController | null>(null);
  const locked = useRef(false);
  const attemptsRef = useRef<ImportAttempt[]>([]);
  const reviewHeading = useRef<HTMLHeadingElement>(null);
  const previewRef = useRef("");
  const valid = (version: number) =>
    alive.current &&
    version === generation.current &&
    !authenticationTransitionPending();
  const begin = () => {
    controller.current?.abort();
    controller.current = new AbortController();
    generation.current += 1;
    return { version: generation.current, signal: controller.current.signal };
  };
  const persist = (entries: ImportAttempt[]) => {
    try {
      writeImportJournal(window.sessionStorage, scopeKey, entries);
    } catch {
      throw new Error(copy("text01"));
    }
    attemptsRef.current = entries;
    setAttempts(entries);
  };

  useEffect(() => {
    alive.current = true;
    const unsubscribe = onAuthenticationTransition(() => {
      const [phase, fingerprint] = readAuthenticationTransition();
      if (phase === 0 && fingerprint === authorizationFingerprint) return;
      generation.current += 1;
      controller.current?.abort();
      setInvalidSession(true);
      setSource("");
      setRows([]);
      setCatalog(null);
      if (previewRef.current) URL.revokeObjectURL(previewRef.current);
      previewRef.current = "";
      setPreview("");
    });
    try {
      const entries = readImportJournal(window.sessionStorage, scopeKey);
      attemptsRef.current = entries;
      setAttempts(entries);
      setJournalReady(true);
    } catch {
      setError(copy("text01"));
    }
    return () => {
      alive.current = false;
      generation.current += 1;
      controller.current?.abort();
      unsubscribe();
      if (previewRef.current) URL.revokeObjectURL(previewRef.current);
    };
  }, [scopeKey, authorizationFingerprint]);

  const refreshCatalog = async () => {
    if (locked.current || invalidSession || authenticationTransitionPending())
      return;
    const { version, signal } = begin();
    setBusy("catalog");
    setError("");
    try {
      const result = await loadImportCatalog(token, signal);
      if (valid(version)) setCatalog(result);
    } catch {
      if (valid(version)) {
        setCatalog(null);
        setError(copy("text02"));
      }
    } finally {
      if (valid(version)) setBusy(null);
    }
  };

  useEffect(() => {
    void refreshCatalog(); /* Scope owns this session; token refresh preserves the review. */
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scopeKey]);

  const cancel = () => {
    generation.current += 1;
    controller.current?.abort();
    setBusy(null);
    setProgress("");
    setNotice(copy("text03"));
  };
  const parse = () => {
    try {
      const parsed = parseMenuImport(source);
      setRows(parsed);
      setConfirmed(false);
      if (catalog) setError("");
      setNotice(copy("found", { count: parsed.length }));
      setTimeout(() => reviewHeading.current?.focus(), 0);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : copy("text04"));
    }
  };
  const upload = async (file: File | undefined, image: boolean) => {
    if (
      !file ||
      locked.current ||
      invalidSession ||
      authenticationTransitionPending()
    )
      return;
    const { version, signal } = begin();
    setError("");
    setNotice("");
    setBusy(image ? "ocr" : "file");
    setProgress(copy("text05"));
    try {
      if (image) {
        if (previewRef.current) URL.revokeObjectURL(previewRef.current);
        previewRef.current = "";
        setPreview("");
        validateOcrFile(file);
        // The browser preview decodes the file too: guard it before creating a URL.
        await inspectOcrDimensions(file);
        if (!valid(version) || signal.aborted) return;
        previewRef.current = URL.createObjectURL(file);
        setPreview(previewRef.current);
        const text = await recognizeMenuImage(file, {
          signal,
          onProgress: ({ progress: fraction, recognizing }) => {
            if (valid(version))
              setProgress(
                recognizing
                  ? copy("readingProgress", {
                      count: Math.round(fraction * 100),
                    })
                  : copy("text06"),
              );
          },
        });
        if (valid(version)) {
          setSource(text);
          setRows([]);
          setNotice(copy("text07"));
        }
      } else {
        if (
          !file.size ||
          file.size > IMPORT_LIMITS.textBytes ||
          !/\.(csv|txt)$/i.test(file.name)
        )
          throw new Error(copy("text08"));
        const text = await file.text();
        if (valid(version)) {
          setSource(text);
          setRows([]);
          setNotice(copy("text09"));
        }
      }
    } catch (cause) {
      if (valid(version)) {
        if (image) {
          if (previewRef.current) URL.revokeObjectURL(previewRef.current);
          previewRef.current = "";
          setPreview("");
        }
        setError(cause instanceof Error ? cause.message : copy("text10"));
      }
    } finally {
      if (valid(version)) {
        setBusy(null);
        setProgress("");
      }
    }
  };

  const knownNames = [
    ...(catalog?.products ?? []),
    ...attempts.map((attempt) => ({ name: attempt.payload.name })),
  ];
  const errorsFor = (row: ImportRow) => {
    const errors = validateImportRow(row, knownNames, rows);
    if (
      row.category.trim() &&
      !catalog?.categories.some(
        (category) =>
          importNameKey(category.name) === importNameKey(row.category),
      )
    )
      errors.push(copy("text11"));
    return errors;
  };
  const selected = rows.filter((row) => row.selected);
  const ready =
    !!catalog &&
    catalog.currency === "BRL" &&
    journalReady &&
    canCreate &&
    !invalidSession &&
    !busy &&
    selected.length > 0 &&
    selected.length <= IMPORT_LIMITS.batch &&
    selected.every((row) => row.reviewed && errorsFor(row).length === 0);
  const edit = (id: string, patch: Partial<ImportRow>) => {
    setRows((current) =>
      current.map((row) =>
        row.id === id
          ? {
              ...row,
              ...patch,
              ...(Object.keys(patch).some(
                (key) => !["reviewed", "selected"].includes(key),
              )
                ? { reviewed: false }
                : {}),
            }
          : row,
      ),
    );
    setConfirmed(false);
  };

  const save = async (retry?: ImportAttempt) => {
    if (
      locked.current ||
      !canCreate ||
      invalidSession ||
      authenticationTransitionPending() ||
      !journalReady ||
      (!retry && (!ready || !confirmed)) ||
      (retry && !canRetryImportAttempt(retry))
    )
      return;
    locked.current = true;
    const { version, signal } = begin();
    setBusy("saving");
    setError("");
    setNotice("");
    let successes = 0;
    try {
      const fresh = await loadImportCatalog(token, signal);
      if (!valid(version)) return;
      setCatalog(fresh);
      if (fresh.currency !== "BRL") throw new Error(copy("brlOnly"));
      const queue = retry
        ? [{ row: null, attempt: retry }]
        : selected.map((row) => {
            const validation = validateImportRow(
              row,
              [
                ...fresh.products,
                ...attemptsRef.current.map((attempt) => ({
                  name: attempt.payload.name,
                })),
              ],
              selected,
            );
            if (validation.length)
              throw new Error(`${row.name}: ${validation[0]}`);
            return {
              row,
              attempt: {
                key: crypto.randomUUID(),
                startedAt: Date.now(),
                payload: buildImportPayload(row, fresh.categories),
                status: "uncertain" as const,
              },
            };
          });
      for (const entry of queue) {
        if (!valid(version) || signal.aborted) return;
        const existing = attemptsRef.current.find(
          (attempt) => attempt.key === entry.attempt.key,
        );
        if (existing?.status === "created") continue;
        if (!existing) persist([...attemptsRef.current, entry.attempt]); // Receipt must succeed BEFORE a write may leave this browser.
        if (entry.row)
          setRows((current) =>
            current.filter((row) => row.id !== entry.row!.id),
          );
        try {
          await createImportedProduct(
            token,
            entry.attempt.payload,
            entry.attempt.key,
            signal,
          );
          if (!valid(version)) return;
          persist(
            attemptsRef.current.map((attempt) =>
              attempt.key === entry.attempt.key
                ? { ...attempt, status: "created" }
                : attempt,
            ),
          );
          successes += 1;
        } catch {
          if (valid(version)) setError(copy("text12"));
          break;
        }
      }
      if (valid(version)) {
        setConfirmed(false);
        if (successes) {
          setNotice(copy("createdCount", { count: successes }));
          onCreated?.();
        }
      }
    } catch (cause) {
      if (valid(version))
        setError(cause instanceof Error ? cause.message : copy("text13"));
    } finally {
      locked.current = false;
      if (valid(version)) setBusy(null);
    }
  };

  return (
    <section
      className="marketing-import"
      aria-label={copy("text14")}
      aria-busy={!!busy}
    >
      <header className="marketing-import__header">
        <div>
          <span className="marketing-import__eyebrow">{copy("text15")}</span>
          <h2>{copy("text16")}</h2>
          <p>{copy("text17")}</p>
        </div>
        {onClose && (
          <Button
            variant="ghost"
            onClick={onClose}
            disabled={busy === "saving"}
          >
            {copy("text18")}
          </Button>
        )}
      </header>
      {invalidSession ? (
        <p role="alert">{copy("text19")}</p>
      ) : (
        <>
          {!canCreate && <p role="status">{copy("text20")}</p>}
          {error && (
            <p className="marketing-import__error" role="alert">
              {error}
            </p>
          )}
          {catalog && catalog.currency !== "BRL" && (
            <p role="alert">{copy("brlOnly")}</p>
          )}
          <p
            className="marketing-import__notice"
            role="status"
            aria-live="polite"
          >
            {progress || notice}
          </p>
          <div className="marketing-import__source">
            <div>
              <h3>{copy("text21")}</h3>
              <p>{copy("text22")}</p>
              <div className="marketing-import__uploads">
                <label>
                  {copy("text23")}
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    disabled={!!busy}
                    onChange={(event) => {
                      void upload(event.currentTarget.files?.[0], true);
                      event.currentTarget.value = "";
                    }}
                  />
                </label>
                <label>
                  {copy("text24")}
                  <input
                    type="file"
                    accept=".csv,.txt,text/csv,text/plain"
                    disabled={!!busy}
                    onChange={(event) => {
                      void upload(event.currentTarget.files?.[0], false);
                      event.currentTarget.value = "";
                    }}
                  />
                </label>
              </div>
              {busy === "ocr" || busy === "file" ? (
                <Button variant="secondary" onClick={cancel}>
                  {copy("text25")}
                </Button>
              ) : null}
              <label className="marketing-import__field">
                {copy("text26")}
                <textarea
                  value={source}
                  maxLength={IMPORT_LIMITS.textBytes}
                  rows={8}
                  disabled={!!busy}
                  onChange={(event) => {
                    setSource(event.target.value);
                    setRows([]);
                    setConfirmed(false);
                  }}
                  placeholder={copy("text27")}
                />
              </label>
              <p>{copy("text28")}</p>
              <Button onClick={parse} disabled={!!busy || !source.trim()}>
                {copy("text29")}
              </Button>
            </div>
            {preview && (
              <figure>
                <img src={preview} alt={copy("text30")} />
                <figcaption>{copy("text31")}</figcaption>
              </figure>
            )}
          </div>
          {!catalog && (
            <div>
              <p>{copy("text32")}</p>
              <Button
                variant="secondary"
                disabled={!!busy}
                onClick={() => {
                  void refreshCatalog();
                }}
              >
                {copy("text33")}
              </Button>
            </div>
          )}
          {!!rows.length && (
            <div className="marketing-import__review">
              <h3 tabIndex={-1} ref={reviewHeading}>
                {copy("text34")}
              </h3>
              <p>{copy("selectedCount", { count: selected.length })}</p>
              {rows.map((row, index) => {
                const errors = errorsFor(row);
                const errorId = `import-errors-${row.id}`;
                return (
                  <fieldset
                    key={row.id}
                    disabled={!!busy}
                    className="marketing-import__item"
                  >
                    <legend>{copy("itemNumber", { count: index + 1 })}</legend>
                    <label className="marketing-import__check">
                      <input
                        type="checkbox"
                        checked={row.selected}
                        onChange={(event) =>
                          edit(row.id, { selected: event.target.checked })
                        }
                      />
                      {copy("text35")}
                    </label>
                    <div className="marketing-import__fields">
                      <label>
                        {copy("text36")}
                        <input
                          value={row.name}
                          maxLength={IMPORT_LIMITS.name}
                          aria-describedby={
                            row.selected && errors.length ? errorId : undefined
                          }
                          onChange={(event) =>
                            edit(row.id, { name: event.target.value })
                          }
                        />
                      </label>
                      <label>
                        {copy("text37")}
                        <input
                          value={row.price}
                          inputMode="decimal"
                          placeholder="29,90"
                          aria-describedby={
                            row.selected && errors.length ? errorId : undefined
                          }
                          onChange={(event) =>
                            edit(row.id, { price: event.target.value })
                          }
                        />
                      </label>
                      <label>
                        {copy("text38")}
                        <input
                          list="marketing-import-categories"
                          value={row.category}
                          maxLength={IMPORT_LIMITS.category}
                          onChange={(event) =>
                            edit(row.id, { category: event.target.value })
                          }
                        />
                      </label>
                      <label>
                        {copy("text39")}
                        <textarea
                          value={row.description}
                          maxLength={IMPORT_LIMITS.description}
                          rows={2}
                          onChange={(event) =>
                            edit(row.id, { description: event.target.value })
                          }
                        />
                      </label>
                    </div>
                    {row.selected && errors.length > 0 && (
                      <ul id={errorId} className="marketing-import__error">
                        {errors.map((message) => (
                          <li key={message}>{message}</li>
                        ))}
                      </ul>
                    )}
                    <label className="marketing-import__check">
                      <input
                        type="checkbox"
                        checked={row.reviewed}
                        disabled={errors.length > 0 || !row.selected}
                        onChange={(event) =>
                          edit(row.id, { reviewed: event.target.checked })
                        }
                      />
                      {copy("text40")}
                    </label>
                  </fieldset>
                );
              })}
              <datalist id="marketing-import-categories">
                {catalog?.categories.map((category) => (
                  <option key={category.id} value={category.name} />
                ))}
              </datalist>
              <div className="marketing-import__confirm">
                <h3>{copy("text41")}</h3>
                <p>{copy("text42")}</p>
                <label className="marketing-import__check">
                  <input
                    type="checkbox"
                    checked={confirmed}
                    disabled={!ready}
                    onChange={(event) => setConfirmed(event.target.checked)}
                  />
                  {copy("confirmCount", { count: selected.length })}
                </label>
                <Button
                  disabled={!ready || !confirmed}
                  loading={busy === "saving"}
                  onClick={() => {
                    void save();
                  }}
                >
                  {copy("createCount", { count: selected.length })}
                </Button>
              </div>
            </div>
          )}
          {!!attempts.length && (
            <div className="marketing-import__receipts">
              <h3>{copy("text43")}</h3>
              <p>{copy("text44")}</p>
              <ul>
                {attempts.map((attempt) => (
                  <li key={attempt.key}>
                    <strong>{attempt.payload.name}</strong>
                    <span>
                      {attempt.status === "created"
                        ? copy("text45")
                        : copy("text46")}
                    </span>
                    {attempt.status === "uncertain" &&
                      (canRetryImportAttempt(attempt) ? (
                        <Button
                          variant="secondary"
                          disabled={
                            !!busy ||
                            !canCreate ||
                            !catalog ||
                            catalog.currency !== "BRL"
                          }
                          onClick={() => {
                            void save(attempt);
                          }}
                        >
                          {copy("text47")}
                        </Button>
                      ) : (
                        <p>{copy("text48")}</p>
                      ))}
                  </li>
                ))}
              </ul>
              {attempts.some((attempt) => attempt.status === "created") && (
                <div>
                  <p>{copy("text49")}</p>
                  {onReviewMenu && (
                    <Button onClick={onReviewMenu} disabled={!!busy}>
                      {copy("text50")}
                    </Button>
                  )}
                </div>
              )}
            </div>
          )}
        </>
      )}
    </section>
  );
}
