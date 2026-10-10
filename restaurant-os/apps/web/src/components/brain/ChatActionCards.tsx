import { useMutation } from "@tanstack/react-query";
import { AlertTriangle, Check, ExternalLink, X } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { api, type ChatActionCard } from "../../lib/api";
import { operatorErrorMessage } from "../../lib/operator-error";

/**
 * A ACAO QUE A SINAPSE PREPAROU, ESPERANDO A PESSOA.
 *
 * O cartao mostra o que vai mudar ANTES de mudar. So o clique em confirmar
 * executa — no servidor, com a permissao de quem clicou e numa transacao so
 * (categoria, prato e ficha tecnica entram juntos ou nada entra).
 */
/**
 * Mora aqui, e nao em `lib/api.ts`, de proposito: o cliente da API entra no
 * pacote de TODAS as telas, e estas duas chamadas so existem na tela de IA.
 */
function sendChatAction(
  token: string,
  id: string,
  verb: "confirm" | "cancel",
) {
  return api.request<ChatActionCard>(
    `/assistant/chat/actions/${encodeURIComponent(id)}/${verb}`,
    { method: "POST", token },
  );
}

export function ChatActionCards({
  token,
  cards,
  onChange,
}: {
  token: string;
  cards: readonly ChatActionCard[];
  onChange: (card: ChatActionCard) => void;
}) {
  return (
    <div className="bchat-actions">
      {cards.map((card) => (
        <ChatActionCardView
          key={card.id}
          token={token}
          card={card}
          onChange={onChange}
        />
      ))}
    </div>
  );
}

function ChatActionCardView({
  token,
  card,
  onChange,
}: {
  token: string;
  card: ChatActionCard;
  onChange: (card: ChatActionCard) => void;
}) {
  const { t } = useTranslation();
  const [error, setError] = useState<string | null>(null);
  const confirm = useMutation({
    mutationFn: () => sendChatAction(token, card.id, "confirm"),
    onSuccess: (updated) => {
      setError(null);
      onChange(updated);
    },
    onError: (failure) =>
      setError(
        operatorErrorMessage(failure, t, t("brain.chat.action.confirmError")),
      ),
  });
  const cancel = useMutation({
    mutationFn: () => sendChatAction(token, card.id, "cancel"),
    onSuccess: (updated) => {
      setError(null);
      onChange(updated);
    },
    onError: (failure) =>
      setError(
        operatorErrorMessage(failure, t, t("brain.chat.action.cancelError")),
      ),
  });
  const busy = confirm.isPending || cancel.isPending;
  const open = card.status === "PROPOSED";

  return (
    <section
      className={`bchat-action is-${card.status.toLowerCase()}`}
      aria-label={card.titulo}
    >
      <header className="bchat-action-head">
        <strong>{card.titulo}</strong>
        <span className="bchat-action-status">
          {t(`brain.chat.action.status.${card.status}`)}
        </span>
      </header>
      <ul className="bchat-action-lines">
        {card.linhas.map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
      {card.avisos.length > 0 && (
        <ul className="bchat-action-warnings">
          {card.avisos.map((warning) => (
            <li key={warning}>
              <AlertTriangle size={12} aria-hidden="true" /> {warning}
            </li>
          ))}
        </ul>
      )}
      {card.status === "EXECUTED" && card.resultado && (
        <p className="bchat-action-result">
          <Check size={13} aria-hidden="true" /> {card.resultado}
          {card.link && (
            <a href={card.link} className="bchat-action-link">
              {t("brain.chat.action.open")}{" "}
              <ExternalLink size={11} aria-hidden="true" />
            </a>
          )}
        </p>
      )}
      {error && (
        <p className="bchat-action-error" role="alert">
          {error}
        </p>
      )}
      {open && (
        <div className="bchat-action-buttons">
          <button
            type="button"
            className="bchat-action-confirm"
            disabled={busy}
            onClick={() => confirm.mutate()}
          >
            <Check size={13} aria-hidden="true" />
            {confirm.isPending
              ? t("brain.chat.action.confirming")
              : t("brain.chat.action.confirm")}
          </button>
          <button
            type="button"
            className="bchat-action-cancel"
            disabled={busy}
            onClick={() => cancel.mutate()}
          >
            <X size={13} aria-hidden="true" />
            {t("brain.chat.action.cancel")}
          </button>
          <span className="bchat-action-hint">
            {t("brain.chat.action.hint")}
          </span>
        </div>
      )}
    </section>
  );
}
