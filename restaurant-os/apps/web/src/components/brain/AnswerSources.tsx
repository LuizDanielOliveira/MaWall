import { useEffect, useRef, useState } from "react";
import {
  ArrowUpRight,
  BookOpen,
  ChevronDown,
  Globe,
  Table2,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import type { ChatSource } from "../../lib/api";
import { ChatAttachmentSource } from "./ChatAttachments";
import { safeSourceUrl, sourceKind } from "./sinapse-chat-model";

export type SourceFocusRequest = { number: number };

export function Citations({
  numbers,
  sources,
  onActivate,
}: {
  numbers: readonly number[];
  sources: readonly ChatSource[];
  onActivate: (number: number) => void;
}) {
  const { t } = useTranslation();
  return (
    <span className="bchat-cites">
      {numbers.map((number) => {
        const source = sources[number - 1];
        if (!source) return null;
        return (
          <button
            key={number}
            type="button"
            className="bchat-cite"
            aria-label={`${t("brain.sinapse.sourceN", { n: number })}: ${source.label}`}
            title={source.label}
            onClick={() => onActivate(number)}
          >
            {number}
          </button>
        );
      })}
    </span>
  );
}

/** Secondary evidence stays available without competing with the answer. */
export function AnswerSources({
  id,
  sources,
  token,
  conversationId,
  onOpenTable,
  focusRequest,
}: {
  id: string;
  sources: readonly ChatSource[];
  token: string | null;
  conversationId?: string;
  onOpenTable?: (tableId: string) => void;
  focusRequest: SourceFocusRequest | null;
}) {
  const { t } = useTranslation();
  const [expanded, setExpanded] = useState(false);
  const listRef = useRef<HTMLUListElement>(null);
  useEffect(() => {
    if (focusRequest) setExpanded(true);
  }, [focusRequest]);
  useEffect(() => {
    if (!expanded || !focusRequest) return;
    listRef.current
      ?.querySelector<HTMLElement>(
        `[data-source-number="${focusRequest.number}"]`,
      )
      ?.focus();
  }, [expanded, focusRequest]);

  return (
    <section
      className="bchat-sources-panel"
      aria-label={t("brain.sinapse.sourcesAria")}
    >
      <button
        type="button"
        className="bchat-sources-toggle"
        aria-expanded={expanded}
        aria-controls={id}
        onClick={() => setExpanded((value) => !value)}
      >
        <BookOpen size={15} aria-hidden="true" />
        <span>
          {t("brain.sinapse.sourcesCount", { count: sources.length })}
        </span>
        <ChevronDown size={14} aria-hidden="true" />
      </button>
      <ul id={id} ref={listRef} hidden={!expanded} className="bchat-sources">
        {sources.map((source, index) => {
          const number = index + 1;
          const kind = sourceKind(source.ref);
          const url = safeSourceUrl(source);
          const tableId =
            kind === "table" ? source.ref.slice("table:".length) : null;
          const content = (
            <>
              <span className="bchat-source-n" aria-hidden="true">
                {number}
              </span>
              <span className="sr-only">
                {t("brain.sinapse.sourceN", { n: number })}
              </span>
              {kind === "web" && <Globe size={13} aria-hidden="true" />}
              {kind === "table" && <Table2 size={13} aria-hidden="true" />}
              {["memory", "calc", "doc"].includes(kind) && (
                <span>{t(`brain.chat.sourceKind.${kind}`)}</span>
              )}
              <span className="bchat-source-label">{source.label}</span>
              {url && <ArrowUpRight size={13} aria-hidden="true" />}
            </>
          );
          return (
            <li key={source.ref} data-source-number={number} tabIndex={-1}>
              {url ? (
                <a
                  className="bchat-source is-web"
                  href={url}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  {content}
                </a>
              ) : kind === "doc" && token && conversationId ? (
                <ChatAttachmentSource
                  token={token}
                  conversationId={conversationId}
                  source={source}
                >
                  {content}
                </ChatAttachmentSource>
              ) : tableId && onOpenTable ? (
                <button
                  type="button"
                  className="bchat-source is-table"
                  title={t("brain.common.openTableInSalon")}
                  onClick={() => onOpenTable(tableId)}
                >
                  {content}
                </button>
              ) : (
                <span className="bchat-source">{content}</span>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
