import { useQuery } from "@tanstack/react-query";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  ArrowRight,
  Building2,
  FileText,
  KeyRound,
  ReceiptText,
  ShieldCheck,
} from "lucide-react";
import {
  listFiscalCodes,
  readFiscalProfile,
  readFiscalReadiness,
} from "../../../lib/fiscal-api";
import { rosMotion } from "../../../ui/use-surface-presence";
import { FiscalActivationCard } from "./FiscalActivationCard";
import { FiscalAlertsCard } from "./FiscalAlertsCard";
import { FiscalCodesTable } from "./FiscalCodesTable";
import { FiscalCsvImport } from "./FiscalCsvImport";
import { FiscalDocumentsDay } from "./FiscalDocumentsDay";
import { FiscalProfileForm } from "./FiscalProfileForm";
import { FiscalNumberVoids } from "./FiscalNumberVoids";
import { FiscalStatusCard } from "./FiscalStatusCard";
import { FiscalBeforeStart } from "./FiscalBeforeStart";
import { FiscalLocalDraftContext } from "./fiscal-local-draft";
import {
  FISCAL_QUERY_KEYS,
  fiscalErrorMessage,
  blockerTarget,
  type FiscalTarget,
} from "./fiscal-view";
import "./fiscal.css";
import "./fiscal-workspace.css";

type Props = {
  token: string;
  /** `settings.manage`: grava o emitente, os codigos e o CSV. */
  canManage: boolean;
  onLocalDraftChange?: (dirty: boolean) => void;
};

const HOLD_MS = rosMotion.duration.hold * 1000;

/**
 * A ABA "NOTA FISCAL" DE CONFIGURACOES (nota fiscal, passo F1).
 *
 * A emissao e ativada apos cadastro e testes, pelo
 * assistente do passo F6, dentro do teto global (D9). Esta aba e o cadastro
 * que vem antes, em quatro blocos que chegam em fila:
 *
 *  1. o ESTADO da nota em linguagem simples e o que falta, como lista
 *     acionavel (cada item leva ao bloco que o resolve);
 *  2. os DADOS DA EMPRESA, com o CEP que preenche o endereco e o IBGE;
 *  3. os CODIGOS POR CATEGORIA, editados no lugar, com a marca "a confirmar
 *     pelo contador" na sugestao do MaWall;
 *  4. a PLANILHA DO CONTADOR, com previa linha a linha antes de gravar;
 *  5. LIGAR A NOTA (F6): certificado e CSC para a Focus, e o botao de ligar;
 *  6. as NOTAS DO DIA (F4/F5), com a nota ligada: abrir, cancelar, emitir
 *     de novo e o CSV do contador.
 *
 * Buscada por `import()` so quando a aba abre, com o texto fiscal junto
 * (`fiscal-locale.ts`): a rota de Configuracoes so paga pelo botao da aba.
 */
export function FiscalPanel({ token, canManage, onLocalDraftChange }: Props) {
  const { t } = useTranslation();
  const panelId = useId();
  const [drafts, setDrafts] = useState<Record<string, boolean>>({});
  const reportDraft = useCallback((part: string, dirty: boolean) => {
    setDrafts((current) =>
      current[part] === dirty ? current : { ...current, [part]: dirty },
    );
  }, []);
  const dirty = canManage && Object.values(drafts).some(Boolean);
  useEffect(() => {
    onLocalDraftChange?.(dirty);
  }, [dirty, onLocalDraftChange]);
  useEffect(() => () => onLocalDraftChange?.(false), [onLocalDraftChange]);
  const readiness = useQuery({
    queryKey: FISCAL_QUERY_KEYS.readiness,
    queryFn: ({ signal }) => readFiscalReadiness(token, signal),
  });
  const profile = useQuery({
    queryKey: FISCAL_QUERY_KEYS.profile,
    queryFn: ({ signal }) => readFiscalProfile(token, signal),
  });
  const codes = useQuery({
    queryKey: FISCAL_QUERY_KEYS.codes,
    queryFn: ({ signal }) => listFiscalCodes(token, signal),
  });

  const profileHeading = useRef<HTMLHeadingElement | null>(null);
  const linesGroup = useRef<HTMLFieldSetElement | null>(null);
  const codesHeading = useRef<HTMLHeadingElement | null>(null);
  const activationHeading = useRef<HTMLHeadingElement | null>(null);
  const setupArea = useRef<HTMLDivElement | null>(null);
  const documentsArea = useRef<HTMLElement | null>(null);
  const numbersArea = useRef<HTMLDivElement | null>(null);
  const [stage, setStage] = useState<number | null>(null);
  const [codesExpanded, setCodesExpanded] = useState(false);
  const [focusRequest, setFocusRequest] = useState<{
    target: FiscalTarget;
  } | null>(null);
  const selectedStage = stage ?? (readiness.data?.state === "ENABLED" ? 2 : 0);
  const [openCategory, setOpenCategory] = useState<{
    categoryId: string;
    nonce: number;
  } | null>(null);
  const [called, setCalled] = useState<FiscalTarget | null>(null);

  useEffect(() => {
    if (!called) return;
    const timer = window.setTimeout(() => setCalled(null), HOLD_MS);
    return () => window.clearTimeout(timer);
  }, [called]);

  /*
   * "Resolver" leva ao bloco: rola ate ele, poe o foco no titulo (o leitor de
   * tela anuncia onde chegou) e acende o bloco uma vez, para o olho achar.
   */
  useEffect(() => {
    if (!focusRequest) return;
    const { target } = focusRequest;
    const element =
      target === "profile"
        ? profileHeading.current
        : target === "lines"
          ? linesGroup.current
          : target === "activation"
            ? activationHeading.current
            : codesHeading.current;
    if (!element) return;
    const detail = element.closest("details");
    if (detail) detail.open = true;
    const reduced =
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
    element.scrollIntoView?.({
      block: "start",
      behavior: reduced ? "auto" : "smooth",
    });
    const focusTarget =
      target === "activation"
        ? (element
            .closest("section")
            ?.querySelector<HTMLInputElement>('input[type="file"]') ?? element)
        : element;
    focusTarget.focus({ preventScroll: true });
  }, [focusRequest]);

  function resolve(target: FiscalTarget) {
    setStage(target === "activation" ? 1 : 0);
    if (target === "codes" || target === "import") setCodesExpanded(true);
    setFocusRequest({ target });
    setCalled(target === "lines" ? "profile" : target);
  }

  // A leitura que falhou sem nada para mostrar (uma releitura que falha com
  // o dado na tela nao derruba a aba).
  const failed = [readiness, profile, codes].find(
    (query) => query.isError && !query.data,
  );
  if (failed) {
    return (
      <div className="fsc">
        <FiscalBeforeStart />
        <section className="fsc-card fsc-state" role="status">
          {/* A recusa nomeada diz o que fazer (sem filial ativa, tentar de
            novo nao resolve); o resto cai no "nao foi possivel ler". */}
          <p>
            {fiscalErrorMessage(failed.error, t, t("fiscal.panel.loadFailed"))}
          </p>
          <button
            type="button"
            className="fsc-btn"
            onClick={() => {
              void readiness.refetch();
              void profile.refetch();
              void codes.refetch();
            }}
          >
            {t("fiscal.panel.retry")}
          </button>
        </section>
      </div>
    );
  }
  if (!readiness.data || !profile.data) {
    return (
      <div className="fsc">
        <FiscalBeforeStart />
        <section className="fsc-card fsc-state is-loading" aria-busy="true">
          <span className="fsc-skeleton" aria-hidden="true" />
          <p>{t("fiscal.panel.loading")}</p>
        </section>
      </div>
    );
  }

  const nextBlocker = readiness.data.blockers.find(
    (blocker) => blocker.owner === "BRANCH" && blockerTarget(blocker),
  );
  const serverBlockers = readiness.data.blockers.filter(
    (blocker) => blocker.owner === "MAWALL",
  );
  const documentsAvailable =
    readiness.data.state === "ENABLED" ||
    Boolean(readiness.data.profile.issuanceEnabledAt);
  const nextIsDocuments =
    readiness.data.state === "ENABLED" && readiness.data.blockers.length === 0;
  const nextLabel = nextBlocker
    ? "fiscal.workspace.resolve"
    : readiness.data.blockers.length > 0
      ? "fiscal.workspace.review"
      : nextIsDocuments
        ? "fiscal.workspace.seeDocuments"
        : "fiscal.workspace.reviewAndTest";
  const stepIcons = [Building2, KeyRound, ShieldCheck];
  function goTo(element: HTMLElement | null) {
    element?.scrollIntoView?.({ block: "start", behavior: "auto" });
    element?.focus({ preventScroll: true });
  }

  return (
    <FiscalLocalDraftContext.Provider value={reportDraft}>
      <div
        className="fsc fsc-workspace"
        data-fiscal-called={called ?? undefined}
      >
        <header className="fsc-workspace-overview">
          <div className="fsc-workspace-lead">
            <div className="fsc-workspace-eyebrow">
              <span className="fsc-kicker">
                <ReceiptText size={16} aria-hidden="true" />
                {t("fiscal.panel.kicker")}
              </span>
              <span className="fsc-chip is-env">
                {t(
                  `fiscal.state.environment.${readiness.data.profile.sefazEnvironment}`,
                )}
              </span>
            </div>
            <h2>{t(`fiscal.state.${readiness.data.state}.title`)}</h2>
            <p>{t(`fiscal.state.${readiness.data.state}.body`)}</p>
            {readiness.data.profile.sefazEnvironment === "HOMOLOGACAO" && (
              <p className="fsc-workspace-environment">
                {t("fiscal.workspace.testEnvironment")}
              </p>
            )}
          </div>
          <div className="fsc-workspace-next">
            <span className="fsc-kicker">
              <ShieldCheck size={16} aria-hidden="true" />
              {t("fiscal.workspace.next")}
            </span>
            <strong>
              {nextBlocker
                ? t(`fiscal.blockers.${nextBlocker.code}.title`)
                : serverBlockers.length > 0
                  ? t("fiscal.workspace.waitingServer")
                  : nextIsDocuments
                    ? t("fiscal.workspace.followDocuments")
                    : t("fiscal.workspace.reviewActivation")}
            </strong>
            <button
              type="button"
              className="fsc-btn"
              onClick={() => {
                if (nextBlocker) {
                  const target = blockerTarget(nextBlocker);
                  if (target) resolve(target);
                } else if (nextIsDocuments) goTo(documentsArea.current);
                else {
                  setStage(2);
                  goTo(setupArea.current);
                }
              }}
            >
              {t(nextLabel)}
              <ArrowRight size={16} aria-hidden="true" />
            </button>
          </div>
          <dl className="fsc-workspace-metrics">
            <div>
              <dt>{t("fiscal.counters.products")}</dt>
              <dd>
                {t("fiscal.counters.of", {
                  covered: readiness.data.products.covered,
                  total: readiness.data.products.active,
                })}
              </dd>
            </div>
            <div>
              <dt>{t("fiscal.workspace.branchPending")}</dt>
              <dd>
                {
                  readiness.data.blockers.filter(
                    (blocker) => blocker.owner === "BRANCH",
                  ).length
                }
              </dd>
            </div>
            <div>
              <dt>{t("fiscal.workspace.serverPending")}</dt>
              <dd>{serverBlockers.length}</dd>
            </div>
          </dl>
          {serverBlockers.length > 0 && (
            <p className="fsc-workspace-server" role="status">
              {t("fiscal.workspace.serverHint")}{" "}
              {serverBlockers
                .map((blocker) => t(`fiscal.blockers.${blocker.code}.title`))
                .join(" · ")}
            </p>
          )}
        </header>
        <nav
          className="fsc-workspace-shortcuts"
          aria-label={t("fiscal.workspace.navigation")}
        >
          <button type="button" onClick={() => goTo(setupArea.current)}>
            <ShieldCheck size={16} aria-hidden="true" />
            {t("fiscal.setup.title")}
          </button>
          <button type="button" onClick={() => goTo(documentsArea.current)}>
            <FileText size={16} aria-hidden="true" />
            {t("fiscal.workspace.seeDocuments")}
          </button>
          <button
            type="button"
            onClick={() => {
              goTo(numbersArea.current);
              const detail = numbersArea.current?.querySelector("details");
              if (detail) detail.open = true;
            }}
          >
            <ReceiptText size={16} aria-hidden="true" />
            {t("fiscal.workspace.numbering")}
          </button>
        </nav>
        <div ref={setupArea} tabIndex={-1} className="fsc-workspace-setup">
          <header className="fsc-setup-intro">
            <div>
              <h3>{t("fiscal.setup.title")}</h3>
              <p>{t("fiscal.setup.intro")}</p>
            </div>
            <span className="fsc-setup-position">
              {t("fiscal.setup.position", {
                current: selectedStage + 1,
                total: 3,
              })}
            </span>
          </header>
          <div className="fsc-setup-layout">
            <nav
              className="fsc-setup-nav"
              aria-label={t("fiscal.setup.stepsLabel")}
            >
              {["company", "credentials", "activate"].map((name, index) => {
                const StepIcon = stepIcons[index];
                return (
                  <button
                    key={name}
                    type="button"
                    aria-current={selectedStage === index ? "step" : undefined}
                    aria-controls={`${panelId}-${name}`}
                    onClick={() => setStage(index)}
                  >
                    <span className="fsc-setup-number" aria-hidden="true">
                      {index + 1}
                    </span>
                    <span className="fsc-setup-copy">
                      <strong>{t(`fiscal.setup.steps.${name}`)}</strong>
                      <small>{t(`fiscal.setup.stepHints.${name}`)}</small>
                    </span>
                    <StepIcon
                      className="fsc-setup-icon"
                      size={18}
                      aria-hidden="true"
                    />
                  </button>
                );
              })}
            </nav>
            <div className="fsc-setup-content">
              <div
                id={`${panelId}-company`}
                hidden={selectedStage !== 0}
                data-fiscal-step="company"
                className="fsc-setup-step"
              >
                <FiscalBeforeStart />
                <div
                  className={`fsc-slot ${called === "profile" ? "is-called" : ""}`}
                >
                  <FiscalProfileForm
                    token={token}
                    profile={profile.data}
                    canManage={canManage}
                    headingRef={profileHeading}
                    linesRef={linesGroup}
                  />
                </div>
                <details
                  className="fsc-accountant"
                  open={codesExpanded}
                  onToggle={(event) =>
                    setCodesExpanded(event.currentTarget.open)
                  }
                >
                  <summary>{t("fiscal.setup.accountantTitle")}</summary>
                  <p className="fsc-muted">
                    {t("fiscal.setup.accountantHint")}
                  </p>
                  <div
                    className={`fsc-slot ${called === "codes" ? "is-called" : ""}`}
                  >
                    {codes.data ? (
                      <FiscalCodesTable
                        token={token}
                        list={codes.data}
                        canManage={canManage}
                        openRequest={openCategory}
                        headingRef={codesHeading}
                      />
                    ) : (
                      <section
                        className="fsc-card fsc-state is-loading"
                        aria-busy="true"
                      >
                        <span className="fsc-skeleton" aria-hidden="true" />
                        <p>{t("fiscal.panel.loading")}</p>
                      </section>
                    )}
                  </div>
                  <FiscalCsvImport
                    token={token}
                    list={codes.data ?? null}
                    canManage={canManage}
                  />
                </details>
              </div>
              <div
                id={`${panelId}-credentials`}
                hidden={selectedStage !== 1}
                data-fiscal-step="credentials"
                className="fsc-setup-step"
              >
                <div
                  className={`fsc-slot ${called === "activation" ? "is-called" : ""}`}
                >
                  <FiscalActivationCard
                    token={token}
                    readiness={readiness.data}
                    canManage={canManage}
                    headingRef={activationHeading}
                    mode="credentials"
                    active={selectedStage === 1}
                  />
                </div>
              </div>
              <div
                id={`${panelId}-activate`}
                hidden={selectedStage !== 2}
                data-fiscal-step="activate"
                className="fsc-setup-step"
              >
                <FiscalStatusCard
                  readiness={readiness.data}
                  onResolve={resolve}
                  onOpenCategory={(categoryId) => {
                    setStage(0);
                    setCodesExpanded(true);
                    setOpenCategory((current) => ({
                      categoryId,
                      nonce: (current?.nonce ?? 0) + 1,
                    }));
                    setCalled("codes");
                  }}
                />
                <FiscalActivationCard
                  token={token}
                  readiness={readiness.data}
                  canManage={canManage}
                  mode="activate"
                />
              </div>
              <div className="fsc-setup-controls">
                <small className="fsc-muted">
                  {dirty
                    ? t("fiscal.setup.unsaved")
                    : t("fiscal.setup.saveReminder")}
                </small>
                {selectedStage > 0 ? (
                  <button
                    type="button"
                    className="fsc-btn is-quiet"
                    onClick={() => setStage(selectedStage - 1)}
                  >
                    {t("fiscal.setup.back")}
                  </button>
                ) : null}
                {selectedStage < 2 ? (
                  <button
                    type="button"
                    className="fsc-btn"
                    onClick={() => setStage(selectedStage + 1)}
                  >
                    {t("fiscal.setup.next")}
                  </button>
                ) : null}
              </div>
            </div>
          </div>
        </div>
        <FiscalAlertsCard
          token={token}
          onRenewCertificate={() => resolve("activation")}
        />
        <section
          ref={documentsArea}
          tabIndex={-1}
          className="fsc-workspace-documents"
          aria-label={t("fiscal.workspace.seeDocuments")}
        >
          <header className="fsc-workspace-section-title">
            <span className="fsc-kicker">{t("fiscal.workspace.everyday")}</span>
            <h3>{t("fiscal.workspace.seeDocuments")}</h3>
            <p>{t("fiscal.workspace.documentsHint")}</p>
          </header>
          {documentsAvailable ? (
            <FiscalDocumentsDay token={token} />
          ) : (
            <div className="fsc-card fsc-workspace-documents-empty">
              <FileText size={24} aria-hidden="true" />
              <h3>{t("fiscal.workspace.seeDocuments")}</h3>
              <p>{t("fiscal.workspace.documentsPending")}</p>
              <button
                type="button"
                className="fsc-btn is-quiet"
                onClick={() => {
                  setStage(2);
                  goTo(setupArea.current);
                }}
              >
                {t("fiscal.workspace.review")}
              </button>
            </div>
          )}
        </section>
        <div
          ref={numbersArea}
          tabIndex={-1}
          className="fsc-workspace-numbering"
        >
          <FiscalNumberVoids
            token={token}
            canManage={canManage}
            initialSeries={profile.data.nfceSeries ?? 1}
          />
        </div>
      </div>
    </FiscalLocalDraftContext.Provider>
  );
}
