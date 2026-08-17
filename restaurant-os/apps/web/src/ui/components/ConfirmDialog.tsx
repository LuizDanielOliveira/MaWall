import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "./Button";
import { Modal } from "./Modal";

/**
 * Confirmacao de acao (sensivel/destrutiva). Pequeno, foco na decisao.
 *
 * POR QUE ELE EXISTE, E POR QUE GANHOU MAIS DUAS PROPRIEDADES EM 17/08/2026.
 *
 * O `window.confirm` do navegador tem tres problemas que nenhum CSS resolve:
 * aparece com o chrome do navegador (anunciando o dominio), so aceita DUAS
 * saidas com rotulos fixos, e BLOQUEIA a thread — num terminal de salao isso
 * congela o relogio do atendimento e a fila de lancamento no meio da acao.
 *
 * O que ele nunca fez e o que mais importa: explicar a CONSEQUENCIA. "Tem
 * certeza?" nao da ao operador nada para conferir contra a mesa que ele esta
 * olhando; uma lista de numeros — quantos itens, quanto de conta, qual mesa
 * volta a ficar livre — da. Dai `consequences`. E `footnote` carrega a
 * ressalva do que NAO volta atras, separada do corpo porque e a informacao
 * que decide entre continuar e desistir.
 *
 * As duas sao opcionais: as telas que ja usavam so `description` continuam
 * iguais.
 */
export function ConfirmDialog({
  title,
  description,
  consequences,
  footnote,
  icon,
  confirmLabel,
  cancelLabel,
  tone = "primary",
  busy = false,
  onConfirm,
  onClose,
}: {
  title: ReactNode;
  description?: ReactNode;
  /**
   * A consequencia item a item — os numeros que o operador confere contra a
   * tela antes de decidir.
   */
  consequences?: readonly string[];
  /** A ressalva final: o que NAO da para desfazer depois. */
  footnote?: string;
  icon?: ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: "primary" | "danger";
  busy?: boolean;
  onConfirm: () => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  return (
    <Modal
      title={title}
      icon={icon}
      size="sm"
      onClose={onClose}
      className={tone === "danger" ? "ds-confirm is-danger" : "ds-confirm"}
      bodyClassName="ds-confirm-body"
      footerClassName="ds-confirm-foot"
      footer={
        <>
          {/*
            A saida vem PRIMEIRO na ordem de leitura e de tabulacao. Numa acao
            destrutiva o caminho seguro tem de ser o mais facil de alcancar,
            inclusive para quem so aperta Tab e Enter com pressa.
          */}
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            {cancelLabel ?? t("ui.confirm.cancel")}
          </Button>
          <Button
            variant={tone === "danger" ? "danger" : "primary"}
            onClick={onConfirm}
            disabled={busy}
          >
            {busy
              ? t("ui.confirm.processing")
              : (confirmLabel ?? t("ui.confirm.confirm"))}
          </Button>
        </>
      }
    >
      {description && <p className="ds-confirm-desc">{description}</p>}

      {consequences && consequences.length > 0 ? (
        <ul className="ds-confirm-consequences">
          {consequences.map((linha) => (
            <li key={linha}>{linha}</li>
          ))}
        </ul>
      ) : null}

      {footnote ? <p className="ds-confirm-footnote">{footnote}</p> : null}
    </Modal>
  );
}
