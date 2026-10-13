import { useMutation } from "@tanstack/react-query";
import {
  AlertTriangle,
  ArrowRight,
  ArrowUpRight,
  Check,
  PencilLine,
  ShieldCheck,
  X,
} from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { api, type ChatActionCard, type ChatActionDetail } from "../../lib/api";
import { operatorErrorMessage } from "../../lib/operator-error";
import { emberPointerDown } from "../../ui/press-ember";
import { DishComparison } from "./DishComparison";

/**
 * A ACAO QUE A SINAPSE PREPAROU, ESPERANDO A PESSOA.
 *
 * O cartao mostra o que vai mudar ANTES de mudar: a ficha do prato (insumo,
 * quantidade, situacao no estoque, custo), o CMV e o antes/depois de cada
 * campo. So o clique em confirmar executa — no servidor, com a permissao de
 * quem clicou e numa transacao so (categoria, prato e ficha tecnica entram
 * juntos ou nada entra).
 *
 * CONFIRMAR NUNCA E TEATRO. Enquanto o servidor trabalha, o rodape mostra as
 * etapas na ordem em que o servidor executa (`detalhe.etapas`) e diz que e
 * tudo ou nada; o verde, o check e o "feito" so aparecem quando a resposta
 * do servidor chega dizendo EXECUTED. Se der erro, os botoes voltam com o
 * motivo.
 *
 * Comentario sem acento de proposito (catraca de i18n).
 */
/**
 * Mora aqui, e nao em `lib/api.ts`, de proposito: o cliente da API entra no
 * pacote de TODAS as telas, e estas duas chamadas so existem na tela de IA.
 */
function sendChatAction(token: string, id: string, verb: "confirm" | "cancel") {
  return api.request<ChatActionCard>(
    `/assistant/chat/actions/${encodeURIComponent(id)}/${verb}`,
    { method: "POST", token },
  );
}

/** Uma etapa a cada 900 ms enquanto o servidor trabalha (o tempo de leitura). */
const TICK_MS = 900;

export function ChatActionCards({
  token,
  cards,
  live = false,
  onChange,
  onAdjust,
  onDone,
}: {
  token: string;
  cards: readonly ChatActionCard[];
  /** Chegou agora nesta conversa: o cartao se monta; reaberto, ja esta montado. */
  live?: boolean;
  onChange: (card: ChatActionCard) => void;
  onAdjust?: (card: ChatActionCard) => void;
  onDone?: (card: ChatActionCard) => void;
}) {
  return (
    <div className="bchat-actions">
      {cards.map((card) => (
        <ChatActionCardView
          key={card.id}
          token={token}
          card={card}
          live={live}
          onChange={onChange}
          onAdjust={onAdjust}
          onDone={onDone}
        />
      ))}
    </div>
  );
}

function ChatActionCardView({
  token,
  card,
  live,
  onChange,
  onAdjust,
  onDone,
}: {
  token: string;
  card: ChatActionCard;
  live: boolean;
  onChange: (card: ChatActionCard) => void;
  onAdjust?: (card: ChatActionCard) => void;
  onDone?: (card: ChatActionCard) => void;
}) {
  const { t } = useTranslation();
  const [error, setError] = useState<string | null>(null);
  // O estouro do "feito" so na confirmacao feita AQUI, nunca ao reabrir.
  const [justDone, setJustDone] = useState(false);
  const confirm = useMutation({
    mutationFn: () => sendChatAction(token, card.id, "confirm"),
    onSuccess: (updated) => {
      setError(null);
      if (updated.status === "EXECUTED") {
        setJustDone(true);
        onDone?.(updated);
      }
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
  // Previa (modo so leitura) nunca entra no fluxo de confirmar: nao ha o que
  // confirmar, so o caminho para a pessoa cadastrar na tela.
  const phase =
    card.status === "PREVIEW"
      ? "preview"
      : confirm.isPending
        ? "running"
        : card.status === "EXECUTED"
          ? "done"
          : card.status === "PROPOSED"
            ? "waiting"
            : card.status === "EXECUTING"
              ? "running"
              : "closed";
  const detail = card.detalhe ?? null;
  const etapas =
    detail && detail.etapas.length > 0
      ? detail.etapas
      : [t("brain.sinapse.action.saving")];

  return (
    <section
      className={`bchat-action is-${card.status.toLowerCase()}${live ? " is-live" : ""}${justDone ? " is-just-done" : ""}`}
      data-phase={phase}
      aria-label={card.titulo}
    >
      <header className="bchat-action-head">
        <span className="bchat-action-eyebrow">
          {t("brain.sinapse.action.eyebrow")}
        </span>
        {/* A chave troca com a fase: o selo novo entra, nao so muda de cor. */}
        <span key={phase} className={`bchat-action-pill is-${phase}`}>
          {phase === "waiting" && (
            <i className="bchat-action-pill-dot" aria-hidden="true" />
          )}
          {phase === "running" && (
            <i className="bchat-action-pill-spin" aria-hidden="true" />
          )}
          {phase === "done" && <Check size={13} aria-hidden="true" />}
          {phase === "closed" || phase === "preview"
            ? t(`brain.chat.action.status.${card.status}`)
            : t(`brain.sinapse.action.pill.${phase}`)}
        </span>
      </header>

      {card.status === "PREVIEW" && card.comparacao ? (
        <DishComparison key={card.comparacao.snapshotToken} token={token} comparison={card.comparacao} onPrepared={onChange} />
      ) : detail?.tipo === "prato" ? (
        <DishBody detail={detail} />
      ) : detail?.tipo === "mudancas" ? (
        <ChangesBody title={card.titulo} detail={detail} />
      ) : (
        <LinesBody card={card} />
      )}

      {card.avisos.length > 0 && (
        <ul className="bchat-action-warnings">
          {card.avisos.map((warning) => (
            <li key={warning}>
              <AlertTriangle size={13} aria-hidden="true" /> {warning}
            </li>
          ))}
        </ul>
      )}

      {error && (
        <p className="bchat-action-error" role="alert">
          {error}
        </p>
      )}

      <footer className="bchat-action-foot">
        {phase === "preview" && (
          <div className="bchat-action-preview" role="note">
            <p className="bchat-action-preview-note">
              <ShieldCheck size={13} aria-hidden="true" />
              {t("brain.chat.preview.note")}
            </p>
            {card.link && (
              <a href={card.link} className="bchat-action-link">
                {t("brain.chat.preview.open")}
                <ArrowUpRight size={14} aria-hidden="true" />
              </a>
            )}
          </div>
        )}
        {phase === "waiting" && (
          <div className="bchat-action-buttons">
            <button
              type="button"
              className="bchat-action-confirm"
              disabled={busy}
              onPointerDown={emberPointerDown}
              onClick={() => confirm.mutate()}
            >
              <Check size={15} aria-hidden="true" />
              {card.actionKey === "menu.create_dish"
                ? t("brain.sinapse.action.confirmCreate")
                : t("brain.chat.action.confirm")}
            </button>
            {onAdjust && (
              <button
                type="button"
                className="bchat-action-adjust"
                disabled={busy}
                onClick={() => onAdjust(card)}
              >
                <PencilLine size={14} aria-hidden="true" />
                {t("brain.sinapse.action.adjust")}
              </button>
            )}
            <button
              type="button"
              className="bchat-action-cancel"
              disabled={busy}
              onClick={() => cancel.mutate()}
            >
              <X size={14} aria-hidden="true" />
              {t("brain.chat.action.cancel")}
            </button>
            <span className="bchat-action-hint">
              <ShieldCheck size={13} aria-hidden="true" />
              {t("brain.chat.action.hint")}
            </span>
          </div>
        )}
        {phase === "running" && <ActionProgress etapas={etapas} />}
        {phase === "done" && (
          <div className="bchat-action-done" role="status">
            <span className="bchat-burst" aria-hidden="true">
              <span className="bchat-burst-ring" />
              <i className="is-a" />
              <i className="is-b" />
              <i className="is-c" />
              <i className="is-d" />
              <i className="is-e" />
              <i className="is-f" />
              <span className="bchat-burst-disc">
                <svg viewBox="0 0 24 24">
                  <path d="M5 12.5l4.5 4.5L19 7" />
                </svg>
              </span>
            </span>
            <p className="bchat-action-result">
              <strong>{t("brain.sinapse.action.doneTitle")}</strong>{" "}
              {card.resultado}
            </p>
            {card.link && (
              <a href={card.link} className="bchat-action-link">
                {t("brain.chat.action.open")}
                <ArrowUpRight size={14} aria-hidden="true" />
              </a>
            )}
          </div>
        )}
      </footer>
    </section>
  );
}

/**
 * As etapas da transacao, na ordem do servidor, uma por vez, com a roda de
 * espera (nunca um check: o check e da resposta). A barra nao finge
 * porcentagem; ela so diz que ha trabalho em andamento.
 */
function ActionProgress({ etapas }: { etapas: readonly string[] }) {
  const { t } = useTranslation();
  const [index, setIndex] = useState(0);
  useEffect(() => {
    if (etapas.length < 2) return;
    const timer = window.setInterval(() => {
      setIndex((current) => Math.min(current + 1, etapas.length - 1));
    }, TICK_MS);
    return () => window.clearInterval(timer);
  }, [etapas.length]);
  return (
    <div className="bchat-action-progress" role="status">
      <span className="bchat-tick" aria-live="off">
        <span
          className="bchat-tick-col"
          style={{ "--bchat-tick": index } as React.CSSProperties}
        >
          {etapas.map((etapa, at) => (
            <span key={etapa} aria-hidden={at !== index || undefined}>
              <i className="bchat-tick-spin" aria-hidden="true" />
              {etapa}
            </span>
          ))}
        </span>
      </span>
      <span className="bchat-progress-bar" aria-hidden="true">
        <i />
      </span>
      <span className="bchat-progress-note">
        {t("brain.sinapse.action.allOrNothing")}
      </span>
    </div>
  );
}

function DishBody({
  detail,
}: {
  detail: Extract<ChatActionDetail, { tipo: "prato" }>;
}) {
  const { t } = useTranslation();
  const cmv = detail.cmv;
  const band =
    cmv === null ? null : cmv > 35 ? "high" : cmv >= 25 ? "common" : "low";
  return (
    <div className="bchat-dish">
      <div className="bchat-dish-head">
        <div className="bchat-dish-id">
          <p className="bchat-dish-name">{detail.nome}</p>
          <p className="bchat-dish-parts">{detail.partes.join(" · ")}</p>
        </div>
        <p className="bchat-dish-price">
          <small>{t("brain.sinapse.action.price")}</small>
          <strong>{detail.preco}</strong>
        </p>
      </div>
      <ul className="bchat-dish-items">
        {detail.itens.map((item, index) => (
          <li
            key={item.nome}
            className={`bchat-dish-item is-${item.situacao}`}
            style={{ "--bchat-i": index } as React.CSSProperties}
          >
            <span className="bchat-dish-item-name">{item.nome}</span>
            <span className="bchat-dish-item-qty">{item.quantidade}</span>
            <span className="bchat-dish-item-state">{item.nota}</span>
            <span className="bchat-dish-item-cost">{item.custo ?? "—"}</span>
          </li>
        ))}
      </ul>
      {cmv !== null && band && (
        <div className="bchat-cmv" data-band={band}>
          <p className="bchat-cmv-head">
            <span>
              {t("brain.sinapse.action.cmv")} <b>{cmv}%</b>{" "}
              <span className="bchat-cmv-band">
                {t(`brain.sinapse.action.cmvBand.${band}`)}
              </span>
            </span>
            {detail.custo && detail.margem && (
              <span>
                {t("brain.sinapse.action.costMargin", {
                  cost: detail.custo,
                  margin: detail.margem,
                })}
              </span>
            )}
          </p>
          <span className="bchat-cmv-meter" aria-hidden="true">
            <span className="bchat-cmv-common" />
            <i
              style={
                {
                  "--bchat-cmv": Math.min(cmv, 60) / 60,
                } as React.CSSProperties
              }
            />
          </span>
        </div>
      )}
      <p className="bchat-dish-portions">
        {t("brain.sinapse.action.portions", { count: detail.porcoes })}
      </p>
    </div>
  );
}

function ChangesBody({
  title,
  detail,
}: {
  title: string;
  detail: Extract<ChatActionDetail, { tipo: "mudancas" }>;
}) {
  const { t } = useTranslation();
  return (
    <div className="bchat-changes">
      <p className="bchat-dish-name">{detail.alvo ?? title}</p>
      <ul className="bchat-change-list">
        {detail.mudancas.map((change, index) => (
          <li
            key={change.campo}
            style={{ "--bchat-i": index } as React.CSSProperties}
          >
            <span className="bchat-change-field">{change.campo}</span>
            <span className="bchat-change-values">
              <span className="bchat-change-before">{change.antes ?? "—"}</span>
              <ArrowRight size={14} aria-hidden="true" />
              <span className="sr-only">{t("brain.sinapse.action.to")}</span>
              <span className="bchat-change-after">{change.depois}</span>
              {change.nota && (
                <span className="bchat-change-note">{change.nota}</span>
              )}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function LinesBody({ card }: { card: ChatActionCard }) {
  return (
    <div className="bchat-changes">
      <p className="bchat-dish-name">{card.titulo}</p>
      <ul className="bchat-action-lines">
        {card.linhas.map((line, index) => (
          <li key={line} style={{ "--bchat-i": index } as React.CSSProperties}>
            {line}
          </li>
        ))}
      </ul>
    </div>
  );
}
