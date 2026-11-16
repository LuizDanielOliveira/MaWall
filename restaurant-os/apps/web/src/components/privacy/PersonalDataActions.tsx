import "./privacy-locale";
import { DialogPresence } from "../../ui/dialog-presence";
import { useMutation } from "@tanstack/react-query";
import { AlertTriangle, Download, UserX } from "lucide-react";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { api } from "../../lib/api";
import {
  Button,
  Input,
  Modal,
  Textarea,
  useToast,
} from "../../ui/components";
import { formatDateTime } from "../../ui/formatters";
import {
  downloadPersonalDataFile,
  personalDataRefusalMessage,
} from "./personal-data";
import "./personal-data.css";

/**
 * DIREITO DO TITULAR EXERCIDO SOBRE UM TERCEIRO — 30/08/2026.
 *
 * Duas telas num arquivo so porque o gesto e o mesmo e a diferenca esta no
 * TEXTO: exportar produz um documento que sai do sistema; anonimizar e
 * irreversivel e recusa por seis motivos distintos. O que muda entre o
 * funcionario e o entregador e quem pede e o que sobra depois, e essas duas
 * coisas estao nas props e no relatorio do servidor — nao no comportamento.
 *
 * A CONFIRMACAO E O NOME DIGITADO, e nao um "tem certeza?": a lista e clicavel
 * e um "sim" e um toque. Digitar o nome obriga a pessoa a LER quem esta
 * anonimizando — aqui com um agravante que o cliente nao tem, porque o alvo
 * pode ser quem abre a loja de manha.
 *
 * O DESFECHO VEM DO CORPO DA RESPOSTA. O relatorio de anonimizacao diz quais
 * linhas foram redigidas, quais foram apagadas e o que SOBROU com a razao de
 * cada sobra. Um "pronto!" sobre uma chamada que voltou seria a mesma mentira
 * que esta campanha ja encontrou tres vezes — e aqui ela seria pior, porque a
 * operacao nao tem volta e o operador precisa dizer ao titular o que ficou.
 */

type AnonymizationOutcome = {
  anonymizedAt: string;
  redactedRows: Record<string, number>;
  deletedRows: Record<string, number>;
  revokedRows?: Record<string, number>;
  remainders: ReadonlyArray<{
    resource: string;
    count: number;
    explanation: string;
  }>;
};

export function UserPrivacyActions({
  token,
  userId,
  userName,
  isSelf,
  onAnonymized,
}: {
  token: string;
  userId: string;
  userName: string;
  /** Quem executa nao pode anonimizar a si: o servidor recusa e a tela explica. */
  isSelf: boolean;
  onAnonymized: () => void;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  return (
    <>
      <ExportButton
        label={t("privacy.user.export")}
        busyLabel={t("privacy.common.exporting")}
        load={() => api.userPersonalData(token, userId)}
        fileName={`dados-pessoais-funcionario-${userId}.json`}
      />
      <Button
        variant="danger-outline"
        size="sm"
        onClick={() => setOpen(true)}
        disabled={isSelf}
        title={isSelf ? t("privacy.refusal.self") : undefined}
      >
        <UserX size={14} aria-hidden="true" />
        {t("privacy.user.anonymize")}
      </Button>
      <DialogPresence>{open && (
        <AnonymizeDialog
          title={t("privacy.user.anonymizeTitle")}
          subtitle={t("privacy.user.anonymizeSubtitle", { name: userName })}
          why={t("privacy.user.reasonWhy")}
          consequences={[
            t("privacy.user.consequenceIdentity"),
            t("privacy.user.consequenceSessions"),
            t("privacy.user.consequenceAudit"),
            t("privacy.user.consequenceIrreversible"),
          ]}
          subjectName={userName}
          submit={(confirmation, reason) =>
            api
              .anonymizeUser(token, userId, { confirmation, reason })
              .then((report) => report as AnonymizationOutcome)
          }
          onClose={() => setOpen(false)}
          onFinished={() => {
            setOpen(false);
            onAnonymized();
          }}
        />
      )}</DialogPresence>
    </>
  );
}

export function CourierPrivacyActions({
  token,
  courierId,
  courierName,
  onAnonymized,
}: {
  token: string;
  courierId: string;
  courierName: string;
  onAnonymized: () => void;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  return (
    <>
      <ExportButton
        label={t("privacy.courier.export")}
        busyLabel={t("privacy.common.exporting")}
        load={() => api.courierPersonalData(token, courierId)}
        fileName={`dados-pessoais-entregador-${courierId}.json`}
      />
      <Button variant="danger-outline" size="sm" onClick={() => setOpen(true)}>
        <UserX size={14} aria-hidden="true" />
        {t("privacy.courier.anonymize")}
      </Button>
      <DialogPresence>{open && (
        <AnonymizeDialog
          title={t("privacy.courier.anonymizeTitle")}
          subtitle={t("privacy.courier.anonymizeSubtitle", {
            name: courierName,
          })}
          /*
           * O MOTIVO PESA MAIS AQUI, e o texto diz por que. O entregador nao
           * tem credencial neste sistema: quem executa e um operador do
           * restaurante, por um pedido que chegou por fora. O motivo escrito e
           * o unico lugar onde fica registrado COMO o pedido chegou.
           */
          why={t("privacy.courier.reasonWhy")}
          consequences={[
            t("privacy.courier.consequenceIdentity"),
            t("privacy.courier.consequenceRuns"),
            t("privacy.courier.consequenceDeliveries"),
            t("privacy.courier.consequenceIrreversible"),
          ]}
          subjectName={courierName}
          submit={(confirmation, reason) =>
            api
              .anonymizeCourier(token, courierId, { confirmation, reason })
              .then((report) => report as AnonymizationOutcome)
          }
          onClose={() => setOpen(false)}
          onFinished={() => {
            setOpen(false);
            onAnonymized();
          }}
        />
      )}</DialogPresence>
    </>
  );
}

function ExportButton({
  label,
  busyLabel,
  load,
  fileName,
}: {
  label: string;
  busyLabel: string;
  load: () => Promise<unknown>;
  fileName: string;
}) {
  const { t } = useTranslation();
  const toast = useToast();
  const exportar = useMutation({
    mutationFn: load,
    onSuccess: (documento) => {
      downloadPersonalDataFile(documento, fileName);
      toast.success(t("privacy.common.exportDone"));
    },
    onError: (error) => toast.danger(personalDataRefusalMessage(error, t)),
  });
  return (
    <Button
      variant="secondary"
      size="sm"
      onClick={() => exportar.mutate()}
      disabled={exportar.isPending}
    >
      <Download size={14} aria-hidden="true" />
      {exportar.isPending ? busyLabel : label}
    </Button>
  );
}

function AnonymizeDialog({
  title,
  subtitle,
  why,
  consequences,
  subjectName,
  submit,
  onClose,
  onFinished,
}: {
  title: string;
  subtitle: string;
  why: string;
  consequences: readonly string[];
  subjectName: string;
  submit: (confirmation: string, reason: string) => Promise<AnonymizationOutcome>;
  onClose: () => void;
  onFinished: () => void;
}) {
  const { t } = useTranslation();
  const formId = useId();
  const [typed, setTyped] = useState("");
  const [reason, setReason] = useState("");
  const [refusal, setRefusal] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<AnonymizationOutcome | null>(null);

  /*
   * A comparacao repete a do servidor (igualdade exata depois do trim). Aceitar
   * aqui o que o servidor recusa produz um 400 que a pessoa nao entende;
   * recusar aqui o que o servidor aceita e pior — um botao morto sem
   * explicacao.
   */
  const confirmed = typed.trim() === subjectName.trim();
  const reasonValid = reason.trim().length >= 10 && reason.trim().length <= 500;

  const run = useMutation({
    mutationFn: () => submit(typed.trim(), reason.trim()),
    onSuccess: (report) => {
      // Conferido pelo CORPO: sem `anonymizedAt` o servidor nao afirmou que
      // anonimizou, e a tela nao pode afirmar por ele.
      if (!report?.anonymizedAt) {
        setRefusal(t("privacy.refusal.unconfirmed"));
        return;
      }
      setRefusal(null);
      setOutcome(report);
    },
    onError: (error) => setRefusal(personalDataRefusalMessage(error, t)),
  });

  if (outcome) {
    const redacted = Object.entries(outcome.redactedRows);
    const deleted = Object.entries(outcome.deletedRows);
    const revoked = Object.entries(outcome.revokedRows ?? {});
    return (
      <Modal
        title={t("privacy.report.title")}
        subtitle={t("privacy.report.subtitle", {
          at: formatDateTime(outcome.anonymizedAt),
        })}
        size="sm"
        onClose={onFinished}
        footer={
          <Button variant="primary" onClick={onFinished}>
            {t("privacy.common.close")}
          </Button>
        }
      >
        <div className="pv-report">
          <ul>
            {/* `total` e nao `count`: `count` liga a maquina de plural do
                i18next e passaria a procurar chave sufixada. */}
            {redacted.map(([resource, total]) => (
              <li key={`red-${resource}`}>
                {t("privacy.report.redacted", { resource, total })}
              </li>
            ))}
            {deleted.map(([resource, total]) => (
              <li key={`del-${resource}`}>
                {t("privacy.report.deleted", { resource, total })}
              </li>
            ))}
            {revoked.map(([resource, total]) => (
              <li key={`rev-${resource}`}>
                {t("privacy.report.revoked", { resource, total })}
              </li>
            ))}
          </ul>
          {outcome.remainders.length > 0 && (
            <div>
              <h4>{t("privacy.report.remaindersTitle")}</h4>
              <ul>
                {outcome.remainders.map((item) => (
                  <li key={item.resource} className="pv-remainder">
                    <strong>
                      {t("privacy.report.remainder", {
                        resource: item.resource,
                        total: item.count,
                      })}
                    </strong>
                    {/* A explicacao vem do SERVIDOR: e ela que o operador vai
                        repetir ao titular, e reescreve-la aqui criaria duas
                        versoes da mesma base legal. */}
                    <small>{item.explanation}</small>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </Modal>
    );
  }

  return (
    <Modal
      title={title}
      subtitle={subtitle}
      icon={<AlertTriangle size={18} aria-hidden="true" />}
      size="sm"
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={run.isPending}>
            {t("privacy.common.cancel")}
          </Button>
          <Button
            variant="danger"
            type="submit"
            form={formId}
            disabled={!confirmed || !reasonValid || run.isPending}
          >
            {run.isPending
              ? t("privacy.common.processing")
              : t("privacy.common.anonymizeConfirm")}
          </Button>
        </>
      }
    >
      <form
        id={formId}
        className="pv-form"
        onSubmit={(event) => {
          event.preventDefault();
          if (!confirmed || !reasonValid || run.isPending) return;
          run.mutate();
        }}
      >
        <ul className="pv-consequences">
          {consequences.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
        <p className="pv-why">{why}</p>
        <Input
          label={t("privacy.common.confirmLabel")}
          hint={t("privacy.common.confirmHint", { name: subjectName })}
          value={typed}
          autoComplete="off"
          spellCheck={false}
          onChange={(event) => setTyped(event.target.value)}
        />
        <Textarea
          label={t("privacy.common.reasonLabel")}
          hint={t("privacy.common.reasonHint")}
          rows={3}
          value={reason}
          onChange={(event) => setReason(event.target.value)}
        />
        {refusal && (
          <p className="pv-refusal" role="alert">
            {refusal}
          </p>
        )}
      </form>
    </Modal>
  );
}
