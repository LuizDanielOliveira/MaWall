import { useMutation } from "@tanstack/react-query";
import { AlertTriangle, Download, Trash2 } from "lucide-react";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  ApiError,
  api,
  type CustomerErasureReport,
  type CustomerPersonalDataExport,
} from "../../lib/api";
import { Input, Modal, Textarea } from "../../ui/components";
import { formatDate } from "../../ui/formatters";

/*
 * OS DIREITOS DO TITULAR, NA TELA — 29/08/2026.
 *
 * Sem estes dois botoes nada do que foi construido no servidor existe para o
 * restaurante. Um pedido de eliminacao chegaria por WhatsApp e o dono nao teria
 * onde clicar; o encarregado responderia "vou pedir para o suporte rodar um
 * comando", que e exatamente o estado que a LGPD chama de nao atender.
 *
 * DUAS DECISOES DE DESENHO, e as duas sao sobre o mesmo risco.
 *
 * 1. A CONFIRMACAO E O NOME DIGITADO, e nao um "tem certeza?". A lista de
 *    clientes e clicavel, o painel abre do lado, e um "sim" e um toque. Digitar
 *    o nome obriga a pessoa a LER quem esta apagando — e e a unica confirmacao
 *    que nao pode ser respondida no automatico. O padrao ja existe nesta base,
 *    na fila de mortos do BackgroundJobsDeadLetterPanel.
 *
 * 2. O RESULTADO FICA NA TELA depois de apagar. Um "pronto" e fechar deixaria o
 *    operador sem saber que a conta fechada continua por obrigacao fiscal e que
 *    a entrega sai pelo prazo de guarda. Ele vai precisar dizer isso ao titular,
 *    e a resposta precisa estar escrita em algum lugar que nao seja um log.
 */

type Props = {
  token: string;
  customerId: string;
  customerName: string;
  onErased: () => void;
};

type Etapa = "form" | "done";

export function CustomerPrivacyActions({
  token,
  customerId,
  customerName,
  onErased,
}: Props) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);

  const exportMutation = useMutation({
    mutationFn: () => api.customerPersonalData(token, customerId),
    onSuccess: (documento) => {
      setExportError(null);
      baixarComoArquivo(documento, customerId);
    },
    onError: (error) => setExportError(mensagemDeErro(error, t)),
  });

  return (
    <>
      <button
        className="cust-ghost"
        onClick={() => {
          setExportError(null);
          exportMutation.mutate();
        }}
        disabled={exportMutation.isPending}
      >
        <Download size={14} />
        {exportMutation.isPending
          ? t("customers.privacy.exporting")
          : t("customers.privacy.export")}
      </button>
      <button
        className="cust-ghost"
        style={{ color: "var(--ros-danger)" }}
        onClick={() => setOpen(true)}
      >
        <Trash2 size={14} />
        {t("customers.privacy.erase")}
      </button>
      {exportError && (
        <p className="cust-form-error" role="alert">
          {exportError}
        </p>
      )}
      {open && (
        <ErasureDialog
          token={token}
          customerId={customerId}
          customerName={customerName}
          onClose={() => setOpen(false)}
          onErased={() => {
            setOpen(false);
            onErased();
          }}
        />
      )}
    </>
  );
}

function ErasureDialog({
  token,
  customerId,
  customerName,
  onClose,
  onErased,
}: {
  token: string;
  customerId: string;
  customerName: string;
  onClose: () => void;
  onErased: () => void;
}) {
  const { t } = useTranslation();
  const formId = useId();
  const [etapa, setEtapa] = useState<Etapa>("form");
  const [digitado, setDigitado] = useState("");
  const [motivo, setMotivo] = useState("");
  const [erro, setErro] = useState<string | null>(null);
  const [relatorio, setRelatorio] = useState<CustomerErasureReport | null>(null);

  /*
   * A comparacao e por igualdade EXATA depois do trim, do mesmo jeito que o
   * servidor compara. Aceitar aqui o que o servidor recusa produziria um 400
   * que a pessoa nao entenderia; recusar aqui o que o servidor aceita seria
   * pior — um botao morto sem explicacao.
   */
  const confirmado = digitado.trim() === customerName.trim();
  const motivoValido = motivo.trim().length >= 10;

  const mutation = useMutation({
    mutationFn: () =>
      api.eraseCustomer(token, customerId, {
        confirmation: digitado.trim(),
        reason: motivo.trim(),
      }),
    onSuccess: (report) => {
      setRelatorio(report);
      setErro(null);
      setEtapa("done");
    },
    onError: (error) => setErro(mensagemDeErro(error, t)),
  });

  if (etapa === "done" && relatorio) {
    return (
      <Modal
        title={t("customers.privacy.doneTitle")}
        subtitle={t("customers.privacy.doneSubtitle")}
        size="sm"
        onClose={onErased}
        footer={
          <button className="cust-primary" onClick={onErased}>
            {t("customers.privacy.doneClose")}
          </button>
        }
      >
        <div style={{ display: "grid", gap: 14 }}>
          <ul style={{ display: "grid", gap: 6, paddingLeft: 18 }}>
            {Object.entries(relatorio.deletedRows).map(([recurso, total]) => (
              <li key={`del-${recurso}`}>
                {t("customers.privacy.deletedRow", { resource: recurso, count: total })}
              </li>
            ))}
            {Object.entries(relatorio.redactedRows).map(([recurso, total]) => (
              <li key={`red-${recurso}`}>
                {t("customers.privacy.redactedRow", { resource: recurso, count: total })}
              </li>
            ))}
          </ul>
          {relatorio.remainders.length > 0 && (
            <div>
              <strong>{t("customers.privacy.remaindersTitle")}</strong>
              <ul style={{ display: "grid", gap: 8, paddingLeft: 18, marginTop: 6 }}>
                {relatorio.remainders.map((item) => (
                  <li key={item.resource}>
                    <b>
                      {t("customers.privacy.remainderCount", {
                        resource: item.resource,
                        count: item.count,
                      })}
                    </b>
                    <br />
                    <small>{item.explanation}</small>
                    {item.clearsAt && (
                      <>
                        <br />
                        <small>
                          {t("customers.privacy.remainderClearsAt", {
                            // `toLocaleDateString()` daria a data do NAVEGADOR,
                            // e o prazo de guarda e do restaurante: um gerente
                            // acessando de outro fuso leria um dia diferente do
                            // que a purga vai usar. Fuso e locale saem da
                            // regionalizacao da filial, como no resto da tela.
                            date: formatDate(item.clearsAt),
                          })}
                        </small>
                      </>
                    )}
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
      title={t("customers.privacy.eraseTitle")}
      subtitle={t("customers.privacy.eraseSubtitle", { name: customerName })}
      icon={<AlertTriangle size={18} />}
      size="sm"
      onClose={onClose}
      footer={
        <>
          <button className="cust-ghost" onClick={onClose}>
            {t("customers.dialog.cancel")}
          </button>
          <button
            className="cust-primary"
            form={formId}
            type="submit"
            style={{ background: "var(--ros-danger)" }}
            disabled={!confirmado || !motivoValido || mutation.isPending}
          >
            {mutation.isPending
              ? t("ui.confirm.processing")
              : t("customers.privacy.eraseConfirm")}
          </button>
        </>
      }
    >
      <form
        id={formId}
        onSubmit={(event) => {
          event.preventDefault();
          if (!confirmado || !motivoValido) return;
          mutation.mutate();
        }}
        style={{ display: "grid", gap: 14 }}
      >
        <ul className="ds-confirm-consequences">
          <li>{t("customers.privacy.consequenceProfile")}</li>
          <li>{t("customers.privacy.consequenceNotes")}</li>
          <li>{t("customers.privacy.consequenceReservations")}</li>
          <li>{t("customers.privacy.consequenceFiscal")}</li>
        </ul>
        <Input
          label={t("customers.privacy.confirmLabel")}
          hint={t("customers.privacy.confirmHint", { name: customerName })}
          value={digitado}
          onChange={(event) => setDigitado(event.target.value)}
          autoComplete="off"
          spellCheck={false}
        />
        <Textarea
          label={t("customers.privacy.reasonLabel")}
          hint={t("customers.privacy.reasonHint")}
          rows={3}
          value={motivo}
          onChange={(event) => setMotivo(event.target.value)}
        />
        {erro && (
          <p className="cust-form-error" role="alert">
            {erro}
          </p>
        )}
      </form>
    </Modal>
  );
}

/**
 * O download acontece aqui, e nao em `api.ts`: a camada de rede devolve o
 * documento e quem decide que ele vira arquivo e a apresentacao. Mesmo padrao
 * do CSV de vendas do iFood (`ChannelFinancePanel`).
 */
function baixarComoArquivo(
  documento: CustomerPersonalDataExport,
  customerId: string,
) {
  const blob = new Blob([JSON.stringify(documento, null, 2)], {
    type: "application/json;charset=utf-8",
  });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = `dados-pessoais-${customerId}.json`;
  anchor.click();
  URL.revokeObjectURL(url);
}

function mensagemDeErro(
  error: unknown,
  t: (key: string) => string,
): string {
  if (error instanceof ApiError) {
    const payload = error.payload as { message?: string } | undefined;
    if (payload?.message) return payload.message;
  }
  if (error instanceof Error && error.message) return error.message;
  return t("customers.errors.save");
}
