import { DialogPresence } from "../../ui/dialog-presence";
import { operatorErrorMessage } from "../../lib/operator-error";
import { useMutation } from "@tanstack/react-query";
import {
  ArrowLeftRight,
  CalendarX2,
  Info,
  Lock,
  RotateCcw,
  TriangleAlert,
} from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { api } from "../../lib/api";
import type { SubscriptionGate } from "../../lib/subscription-gate";
import {
  CANCELLATION_CONSEQUENCE_KEYS,
  subscriptionActionErrorKey,
  subscriptionSelfServiceActions,
} from "../../lib/subscription-self-service";
import { ConfirmDialog } from "../../ui/components/ConfirmDialog";
import { formatDate } from "../../ui/formatters";

/**
 * AS TRES ACOES DA PROPRIA ASSINATURA, FINALMENTE COM BOTAO.
 *
 * O servidor ganhou hoje `POST /commercial/subscription/cancellation`,
 * `.../cancellation/revoke` e `.../plan-change`. As tres estavam implementadas,
 * provadas contra Postgres real e alcancaveis por ninguem: para sair do
 * contrato o dono do restaurante tinha de pedir a alguem com acesso de
 * super-admin. Este componente e a porta.
 *
 * TRES DECISOES QUE NAO SAO ESTETICA:
 *
 *  1. QUEM VE O BOTAO. O painel abre com `settings.manage`, que o GERENTE tem;
 *     as rotas exigem `tenant.manage`, que ele explicitamente nao tem. Mostrar
 *     os tres botoes para o gerente seria ensinar que o sistema esta quebrado —
 *     ele clicaria e receberia 403. Entao o gerente ve o bloco com o motivo
 *     escrito ("quem age na assinatura e o dono da conta") e nenhum botao. A
 *     decisao mora em `subscription-self-service.ts` e e testada sem navegador.
 *
 *  2. CANCELAR PARECE CANCELAR. `.cust-danger` — a classe que ganhou regra hoje
 *     (`customers.css`), com contraste medido nos dois temas — e um dialogo que
 *     lista a CONSEQUENCIA em vez de perguntar "tem certeza?". O dono precisa
 *     ler, antes de confirmar, que o acesso continua ate o fim do periodo pago,
 *     que nada e apagado, e que da para voltar atras ate o ciclo virar. Essas
 *     tres frases sao fatos de `requestCancellation`, nao conforto.
 *
 *  3. A PAREDE DO PRECO E DITA, NAO ESCONDIDA. Sem catalogo publicado
 *     (BLK-PRICING-001) a troca responde 503 `BILLING_PRICE_CATALOG_EMPTY`,
 *     citando o codigo do bloqueio. Quem paga a conta nao tem o que fazer com
 *     um codigo: a tela traduz para "ainda nao ha planos disponiveis para
 *     troca". O que a tela NAO faz e adivinhar essa resposta sozinha — a lista
 *     de planos nao tem rota para o tenant (so o console de super-admin le
 *     `GET /platform/commercial/plans`), entao a unica autoridade sobre "existe
 *     plano para onde ir?" e a propria rota de troca. Um `disabled` decidido
 *     no cliente seria a tela afirmando por conta propria algo que ela nao
 *     sabe — o defeito que `subscription-gate.ts` existe para nao repetir.
 */
export function SubscriptionSelfService({
  token,
  gate,
  canManageTenant,
  onChanged,
}: {
  token: string;
  gate: SubscriptionGate;
  /** `tenant.manage`: "quem age na assinatura e o dono", escrito em RBAC. */
  canManageTenant: boolean;
  /** Recarrega o resumo comercial: o estado mudou no servidor. */
  onChanged: () => void;
}) {
  const { t } = useTranslation();
  const actions = subscriptionSelfServiceActions({ gate, canManageTenant });
  const [confirming, setConfirming] = useState<"cancel" | "revoke" | null>(null);
  const [planCode, setPlanCode] = useState("");
  const [planOpen, setPlanOpen] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);

  const settle = (message: string) => {
    setNotice(message);
    setFailure(null);
    setConfirming(null);
    onChanged();
  };

  /**
   * O erro do servidor, traduzido quando ha traducao e REPETIDO quando nao ha.
   * O fallback e a mensagem do proprio servidor (que ja vem em portugues), e
   * nunca um "algo deu errado" generico: apagar o motivo real transforma uma
   * parede nomeada em enigma.
   */
  const fail = (error: unknown) => {
    setNotice(null);
    const key = subscriptionActionErrorKey(error);
    setFailure(
      key
        ? t(key)
        : operatorErrorMessage(
            error,
            t,
            t("commercial.selfService.errors.unexpected"),
          ),
    );
  };

  const cancel = useMutation({
    mutationFn: () => api.requestSubscriptionCancellation(token),
    onSuccess: () => settle(t("commercial.selfService.cancel.done")),
    onError: fail,
  });

  const revoke = useMutation({
    mutationFn: () => api.revokeSubscriptionCancellation(token),
    onSuccess: () => settle(t("commercial.selfService.revoke.done")),
    onError: fail,
  });

  const changePlan = useMutation({
    mutationFn: () =>
      api.changeSubscriptionPlan(token, { planCode: planCode.trim() }),
    onSuccess: () => {
      setPlanOpen(false);
      settle(t("commercial.selfService.planChange.done"));
    },
    onError: fail,
  });

  const busy = cancel.isPending || revoke.isPending || changePlan.isPending;
  const periodEnd = gate.line ? formatDate(gate.line.periodEnd) : "";

  return (
    <section
      className="commerce-self-service"
      aria-labelledby="subscription-self-service-title"
    >
      <header>
        <h3 id="subscription-self-service-title">
          {t("commercial.selfService.title")}
        </h3>
        <p>{t("commercial.selfService.subtitle")}</p>
      </header>

      {actions.blockedReasonKey ? (
        /*
         * AUSENCIA COM MOTIVO. Um bloco vazio faria o gerente procurar para
         * sempre o botao que a permissao dele nunca vai revelar; e o dono de
         * uma conta sem linha de assinatura precisa saber que o caminho de
         * volta e falar com o suporte, nao clicar mais forte.
         */
        <p className="commerce-self-service-blocked" role="status">
          <Lock size={15} aria-hidden="true" />
          {t(actions.blockedReasonKey)}
        </p>
      ) : (
        <>
          <div className="commerce-self-service-actions">
            {actions.canRevoke && (
              <button
                type="button"
                className="cust-primary"
                disabled={busy}
                onClick={() => setConfirming("revoke")}
              >
                <RotateCcw size={15} aria-hidden="true" />
                {t("commercial.selfService.revoke.action")}
              </button>
            )}
            <button
              type="button"
              className="cust-ghost"
              disabled={busy}
              aria-expanded={planOpen}
              aria-controls="subscription-plan-change"
              onClick={() => setPlanOpen((open) => !open)}
            >
              <ArrowLeftRight size={15} aria-hidden="true" />
              {t("commercial.selfService.planChange.action")}
            </button>
            {actions.canCancel && (
              <button
                type="button"
                className="cust-danger"
                disabled={busy}
                onClick={() => setConfirming("cancel")}
              >
                <CalendarX2 size={15} aria-hidden="true" />
                {t("commercial.selfService.cancel.action")}
              </button>
            )}
          </div>

          {actions.canRevoke && (
            /*
             * Cancelamento ja agendado: a linha do prazo continua no cartao
             * acima, mas quem esta AQUI precisa saber por que o botao mudou de
             * "cancelar" para "voltar atras".
             */
            <p className="commerce-self-service-scheduled" role="status">
              <TriangleAlert size={15} aria-hidden="true" />
              {t("commercial.selfService.revoke.scheduled", {
                date: periodEnd,
              })}
            </p>
          )}

          {planOpen && (
            <form
              id="subscription-plan-change"
              className="commerce-plan-change"
              onSubmit={(event) => {
                event.preventDefault();
                if (!busy) changePlan.mutate();
              }}
            >
              <p>{t("commercial.selfService.planChange.explainer")}</p>
              <label htmlFor="subscription-plan-code">
                {t("commercial.selfService.planChange.planLabel")}
              </label>
              <select
                id="subscription-plan-code"
                value={planCode}
                disabled={busy}
                onChange={(event) => setPlanCode(event.target.value)}
              >
                {/*
                  A lista chega VAZIA hoje e nao ha rota de tenant para
                  enche-la: o unico catalogo publicado mora atras do console de
                  super-admin. Por isso o envio segue permitido com a opcao
                  vazia — quem responde "nao ha para onde trocar" e o servidor,
                  nomeando o bloqueio, e nao um `disabled` que a tela inventou.
                */}
                <option value="">
                  {t("commercial.selfService.planChange.planPlaceholder")}
                </option>
              </select>
              <p className="commerce-plan-change-note">
                <Info size={14} aria-hidden="true" />
                {t("commercial.selfService.planChange.catalogNote")}
              </p>
              <button type="submit" className="cust-primary" disabled={busy}>
                {changePlan.isPending
                  ? t("commercial.selfService.planChange.submitting")
                  : t("commercial.selfService.planChange.submit")}
              </button>
            </form>
          )}
        </>
      )}

      {notice && (
        <p className="commerce-self-service-notice" role="status">
          {notice}
        </p>
      )}
      {failure && (
        <p className="commerce-self-service-failure" role="alert">
          <TriangleAlert size={15} aria-hidden="true" />
          {failure}
        </p>
      )}

      <DialogPresence>{confirming === "cancel" && (
        <ConfirmDialog
          tone="danger"
          icon={<CalendarX2 size={20} />}
          title={t("commercial.selfService.cancel.confirmTitle")}
          description={t("commercial.selfService.cancel.confirmBody", {
            date: periodEnd,
          })}
          consequences={CANCELLATION_CONSEQUENCE_KEYS.map((key) =>
            t(key, { date: periodEnd }),
          )}
          footnote={t("commercial.selfService.cancel.footnote")}
          confirmLabel={t("commercial.selfService.cancel.confirmAction")}
          cancelLabel={t("commercial.selfService.cancel.keep")}
          busy={cancel.isPending}
          onClose={() => setConfirming(null)}
          onConfirm={() => cancel.mutate()}
        />
      )}</DialogPresence>

      <DialogPresence>{confirming === "revoke" && (
        <ConfirmDialog
          icon={<RotateCcw size={20} />}
          title={t("commercial.selfService.revoke.confirmTitle")}
          description={t("commercial.selfService.revoke.confirmBody", {
            date: periodEnd,
          })}
          confirmLabel={t("commercial.selfService.revoke.confirmAction")}
          busy={revoke.isPending}
          onClose={() => setConfirming(null)}
          onConfirm={() => revoke.mutate()}
        />
      )}</DialogPresence>
    </section>
  );
}
