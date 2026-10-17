import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  listFiscalCodes,
  readFiscalProfile,
  readFiscalReadiness,
} from "../../../lib/fiscal-api";
import { rosMotion } from "../../../ui/use-surface-presence";
import { FiscalActivationCard } from "./FiscalActivationCard";
import { FiscalCodesTable } from "./FiscalCodesTable";
import { FiscalCsvImport } from "./FiscalCsvImport";
import { FiscalDocumentsDay } from "./FiscalDocumentsDay";
import { FiscalProfileForm } from "./FiscalProfileForm";
import { FiscalStatusCard } from "./FiscalStatusCard";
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
};

const HOLD_MS = rosMotion.duration.hold * 1000;

/**
 * A ABA "NOTA FISCAL" DE CONFIGURACOES (nota fiscal, passo F1).
 *
 * A nota e OPCIONAL: a filial vende sem ela e liga quando quiser, pelo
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
export function FiscalPanel({ token, canManage }: Props) {
  const { t } = useTranslation();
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
  function resolve(target: FiscalTarget) {
    const element =
      target === "profile"
        ? profileHeading.current
        : target === "lines"
          ? linesGroup.current
          : target === "activation"
            ? activationHeading.current
            : codesHeading.current;
    if (!element) return;
    const reduced =
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
    element.scrollIntoView?.({
      block: "start",
      behavior: reduced ? "auto" : "smooth",
    });
    element.focus({ preventScroll: true });
    setCalled(target === "lines" ? "profile" : target);
  }

  // A leitura que falhou sem nada para mostrar (uma releitura que falha com
  // o dado na tela nao derruba a aba).
  const failed = [readiness, profile, codes].find(
    (query) => query.isError && !query.data,
  );
  if (failed) {
    return (
      <section className="fsc-card fsc-state" role="status">
        {/* A recusa nomeada diz o que fazer (sem filial ativa, tentar de
            novo nao resolve); o resto cai no "nao foi possivel ler". */}
        <p>
          {fiscalErrorMessage(
            failed.error,
            t,
            t("fiscal.panel.loadFailed"),
          )}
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
    );
  }
  if (!readiness.data || !profile.data) {
    return (
      <section className="fsc-card fsc-state is-loading" aria-busy="true">
        <span className="fsc-skeleton" aria-hidden="true" />
        <p>{t("fiscal.panel.loading")}</p>
      </section>
    );
  }

  return (
    <div className="fsc ros-cascade" data-fiscal-called={called ?? undefined}>
      <FiscalStatusCard
        readiness={readiness.data}
        onResolve={resolve}
        onOpenCategory={(categoryId) => {
          setOpenCategory((current) => ({
            categoryId,
            nonce: (current?.nonce ?? 0) + 1,
          }));
          setCalled("codes");
        }}
      />
      <div className={`fsc-slot ${called === "profile" ? "is-called" : ""}`}>
        <FiscalProfileForm
          token={token}
          profile={profile.data}
          canManage={canManage}
          headingRef={profileHeading}
          linesRef={linesGroup}
        />
      </div>
      <div className={`fsc-slot ${called === "codes" ? "is-called" : ""}`}>
        {codes.data ? (
          <FiscalCodesTable
            token={token}
            list={codes.data}
            canManage={canManage}
            openRequest={openCategory}
            headingRef={codesHeading}
          />
        ) : (
          <section className="fsc-card fsc-state is-loading" aria-busy="true">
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
      <div className={`fsc-slot ${called === "activation" ? "is-called" : ""}`}>
        <FiscalActivationCard
          token={token}
          readiness={readiness.data}
          canManage={canManage}
          headingRef={activationHeading}
        />
      </div>
      {readiness.data.state === "ENABLED" ||
      readiness.data.profile.issuanceEnabledAt ? (
        <FiscalDocumentsDay token={token} />
      ) : null}
    </div>
  );
}
