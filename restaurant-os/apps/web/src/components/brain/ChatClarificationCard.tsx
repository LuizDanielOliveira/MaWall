import { useEffect, useId, useState } from "react";
import { ArrowRight, Check, PencilLine } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { ChatClarification } from "../../lib/api";

import { clarificationAnswer } from "./sinapse-chat-model";

export function ChatClarificationCard({
  card,
  disabled,
  onSubmit,
}: {
  card: ChatClarification;
  disabled: boolean;
  onSubmit: (answer: string) => void;
}) {
  const { t } = useTranslation();
  const prefix = useId();
  const [saved] = useState(() => {
    try {
      return JSON.parse(
        window.sessionStorage.getItem(`sinapse:clarification:${card.id}`) ??
          "null",
      ) as {
        values?: Record<string, string>;
        other?: Record<string, boolean>;
      } | null;
    } catch {
      return null;
    }
  });
  const [values, setValues] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      card.fields.map((field) => [
        field.id,
        typeof saved?.values?.[field.id] === "string"
          ? saved.values[field.id].slice(0, 1000)
          : (field.value ?? ""),
      ]),
    ),
  );
  const [other, setOther] = useState<Record<string, boolean>>(() =>
    Object.fromEntries(
      card.fields.map((field) => [
        field.id,
        saved?.other?.[field.id] === true ||
          (field.type === "choice" &&
            Boolean(values[field.id]) &&
            !field.options?.some(
              (option) => option.value === values[field.id],
            )),
      ]),
    ),
  );
  useEffect(() => {
    try {
      window.sessionStorage.setItem(
        `sinapse:clarification:${card.id}`,
        JSON.stringify({ values, other }),
      );
    } catch {
      /* Storage is optional; values remain in memory. */
    }
  }, [card.id, values, other]);
  const [sent, setSent] = useState(false);
  const [attempted, setAttempted] = useState(false);
  const invalid = (field: ChatClarification["fields"][number]) => {
    const value = values[field.id]?.trim() ?? "";
    return (
      (field.required && !value) ||
      (field.type === "number" &&
        value !== "" &&
        !/^-?\d+(?:[.,]\d+)?$/.test(value))
    );
  };
  const required = card.fields.filter((field) => field.required);
  const completed = required.filter((field) => !invalid(field)).length;
  const locked = disabled || sent;
  const answer = clarificationAnswer(card, values);
  const tooLong = answer.length > 1000;
  const setValue = (id: string, value: string) =>
    setValues((current) => ({ ...current, [id]: value }));

  return (
    <form
      className={`bchat-clarify${sent ? " is-sent" : ""}`}
      onSubmit={(event) => {
        event.preventDefault();
        setAttempted(true);
        if (locked || tooLong || card.fields.some(invalid)) return;
        setSent(true);
        onSubmit(answer);
      }}
    >
      <header className="bchat-clarify-head">
        <span className="bchat-clarify-kicker">
          <PencilLine size={14} aria-hidden="true" />
          {t("brain.chat.clarify.kicker")}
        </span>
        <h3>{card.title}</h3>
        <p>{card.description ?? t("brain.chat.clarify.description")}</p>
        {required.length > 0 && (
          <div
            className="bchat-clarify-progress"
            aria-label={t("brain.chat.clarify.progress", {
              completed,
              total: required.length,
            })}
          >
            {required.map((field) => (
              <span
                key={field.id}
                data-complete={!invalid(field) ? "true" : undefined}
              />
            ))}
            <small>
              {t("brain.chat.clarify.progress", {
                completed,
                total: required.length,
              })}
            </small>
          </div>
        )}
      </header>
      <div className="bchat-clarify-fields">
        {card.fields.map((field, index) => {
          const id = `${prefix}-${field.id}`;
          const error = attempted && invalid(field);
          return (
            <fieldset
              key={field.id}
              className={`bchat-clarify-field${field.type === "choice" ? " is-choice" : ""}`}
              disabled={locked}
              style={{ "--bchat-i": index } as React.CSSProperties}
            >
              <legend>
                <span>{String(index + 1).padStart(2, "0")}</span>
                {field.label}
                {!field.required && (
                  <small>{t("brain.chat.clarify.optional")}</small>
                )}
              </legend>
              {field.description && (
                <p className="bchat-clarify-description">{field.description}</p>
              )}
              {field.type === "choice" ? (
                <>
                  <div
                    className="bchat-clarify-options"
                    role="group"
                    aria-label={field.label}
                  >
                    {(field.options ?? []).map((option) => {
                      const selected =
                        !other[field.id] && values[field.id] === option.value;
                      return (
                        <button
                          key={option.value}
                          type="button"
                          aria-pressed={selected}
                          onClick={() => {
                            setOther((current) => ({
                              ...current,
                              [field.id]: false,
                            }));
                            setValue(field.id, option.value);
                          }}
                        >
                          <span
                            className="bchat-clarify-check"
                            aria-hidden="true"
                          >
                            {selected && <Check size={14} />}
                          </span>
                          <span>
                            <strong>{option.label}</strong>
                            {option.description && (
                              <small>{option.description}</small>
                            )}
                          </span>
                        </button>
                      );
                    })}
                    {field.allowOther !== false && (
                      <button
                        type="button"
                        aria-pressed={Boolean(other[field.id])}
                        onClick={() => {
                          setOther((current) => ({
                            ...current,
                            [field.id]: true,
                          }));
                          setValue(field.id, "");
                        }}
                      >
                        <PencilLine size={16} aria-hidden="true" />
                        <span>
                          <strong>{t("brain.chat.clarify.other")}</strong>
                          <small>{t("brain.chat.clarify.otherHint")}</small>
                        </span>
                      </button>
                    )}
                  </div>
                  {other[field.id] && (
                    <input
                      id={id}
                      aria-label={`${field.label} — ${t("brain.chat.clarify.other")}`}
                      value={values[field.id] ?? ""}
                      onChange={(event) =>
                        setValue(field.id, event.target.value)
                      }
                      placeholder={
                        field.placeholder ??
                        t("brain.chat.clarify.otherPlaceholder")
                      }
                      maxLength={1000}
                      aria-invalid={error}
                    />
                  )}
                </>
              ) : (
                <div className="bchat-clarify-input">
                  <input
                    id={id}
                    aria-label={field.label}
                    value={values[field.id] ?? ""}
                    onChange={(event) => setValue(field.id, event.target.value)}
                    inputMode={field.type === "number" ? "decimal" : "text"}
                    placeholder={field.placeholder}
                    maxLength={1000}
                    aria-invalid={error}
                    aria-describedby={error ? `${id}-error` : undefined}
                  />
                  {field.unit && <span>{field.unit}</span>}
                </div>
              )}
              {error && (
                <p
                  id={`${id}-error`}
                  className="bchat-clarify-error"
                  role="alert"
                >
                  {t(
                    field.type === "number"
                      ? "brain.chat.clarify.invalidNumber"
                      : "brain.chat.clarify.required",
                  )}
                </p>
              )}
            </fieldset>
          );
        })}
      </div>
      {tooLong && (
        <p className="bchat-clarify-limit" role="alert">
          {t("brain.chat.clarify.tooLong", {
            count: answer.length,
            limit: 1000,
          })}
        </p>
      )}
      <footer className="bchat-clarify-footer">
        <span>
          {t(sent ? "brain.chat.clarify.sent" : "brain.chat.clarify.note")}
        </span>
        <button type="submit" disabled={locked || tooLong}>
          {sent ? (
            <Check size={17} aria-hidden="true" />
          ) : (
            <ArrowRight size={17} aria-hidden="true" />
          )}
          {sent
            ? t("brain.chat.clarify.sentShort")
            : (card.submitLabel ?? t("brain.chat.clarify.submit"))}
        </button>
      </footer>
    </form>
  );
}
