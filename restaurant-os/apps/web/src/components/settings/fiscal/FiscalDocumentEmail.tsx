import { useMutation } from "@tanstack/react-query";
import { Mail } from "lucide-react";
import { useId, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { emailFiscalDocument } from "../../../lib/fiscal-api";
import { fiscalErrorMessage } from "./fiscal-view";
import "./fiscal-email.css";

/** Envio explicito ao cliente; a resposta confirma a fila, nao a entrega. */
export function FiscalDocumentEmail({
  token,
  documentId,
}: {
  token: string;
  documentId: string;
}) {
  const { t } = useTranslation();
  const id = useId();
  const [open, setOpen] = useState(false);
  const [email, setEmail] = useState("");
  const send = useMutation({
    mutationFn: (recipient: string) =>
      emailFiscalDocument(token, documentId, [recipient]),
    onSuccess: () => setEmail(""),
  });
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!email.trim() || send.isPending) return;
    send.mutate(email.trim());
  }
  return (
    <div className="fsc-email">
      <button
        type="button"
        className="fsc-btn is-quiet"
        aria-expanded={open}
        aria-controls={`${id}-form`}
        onClick={() => setOpen((value) => !value)}
      >
        <Mail size={14} aria-hidden="true" />
        {t("fiscal.email.open")}
      </button>
      {open ? (
        <form id={`${id}-form`} className="fsc-email__form" onSubmit={submit}>
          <label className="fsc-field__label" htmlFor={`${id}-email`}>
            {t("fiscal.email.recipient")}
          </label>
          <input
            id={`${id}-email`}
            type="email"
            autoComplete="email"
            required
            disabled={send.isPending}
            maxLength={254}
            value={email}
            onChange={(event) => {
              setEmail(event.target.value);
              send.reset();
            }}
          />
          <button
            className="fsc-btn"
            type="submit"
            disabled={!email.trim() || send.isPending}
          >
            {t(send.isPending ? "fiscal.email.sending" : "fiscal.email.send")}
          </button>
          {send.isSuccess ? (
            <p role="status" className="fsc-notice is-ok">
              {t("fiscal.email.queued")}
            </p>
          ) : null}
          {send.isError ? (
            <p role="alert" className="fsc-notice is-error">
              {fiscalErrorMessage(send.error, t, t("fiscal.email.failed"))}
            </p>
          ) : null}
        </form>
      ) : null}
    </div>
  );
}
