import { useQuery } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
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
  type FiscalTarget,
} from "./fiscal-view";
import "./fiscal.css";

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

  return (
    <FiscalLocalDraftContext.Provider value={reportDraft}>
      <div className="fsc ros-cascade" data-fiscal-called={called ?? undefined}>
        <header className="fsc-setup-intro">
          <h2>{t("fiscal.setup.title")}</h2>
          <p>{t("fiscal.setup.intro")}</p>
        </header>
        <FiscalBeforeStart />
        <nav
          className="fsc-setup-nav"
          aria-label={t("fiscal.setup.stepsLabel")}
        >
          {["company", "credentials", "activate"].map((name, index) => (
            <button
              key={name}
              type="button"
              aria-current={selectedStage === index ? "step" : undefined}
              onClick={() => setStage(index)}
            >
              <span aria-hidden="true">{index + 1}</span>
              {t(`fiscal.setup.steps.${name}`)}
            </button>
          ))}
        </nav>
        <div
          hidden={selectedStage !== 0}
          data-fiscal-step="company"
          className="fsc-setup-step"
        >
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
            onToggle={(event) => setCodesExpanded(event.currentTarget.open)}
          >
            <summary>{t("fiscal.setup.accountantTitle")}</summary>
            <p className="fsc-muted">{t("fiscal.setup.accountantHint")}</p>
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
            />
          </div>
        </div>
        <div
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
          <small className="fsc-muted">{t("fiscal.setup.saveReminder")}</small>
        </div>
        <FiscalAlertsCard
          token={token}
          onRenewCertificate={() => resolve("activation")}
        />
        <FiscalNumberVoids
          token={token}
          canManage={canManage}
          initialSeries={profile.data.nfceSeries ?? 1}
        />
        {readiness.data.state === "ENABLED" ||
        readiness.data.profile.issuanceEnabledAt ? (
          <FiscalDocumentsDay token={token} />
        ) : null}
      </div>
    </FiscalLocalDraftContext.Provider>
  );
}
