import {
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useTranslation } from "react-i18next";
import { Check, Info, LoaderCircle, Lock, RefreshCw, X } from "lucide-react";
import { formatTime } from "../../../ui/formatters";
import {
  KitPanelHostContext,
  useKitPanelTab,
  useKitShell,
} from "./kit-context";
import { kitTabId, kitTabpanelId, type KitSaveState } from "./kit-types";

/*
 * AS PECAS DO CORPO DOS PAINEIS (o `panel-kit` e o kit de campos da Loja
 * publica, sem o motor dela): a aba montada na primeira visita e mantida, a
 * secao, a nota, o selo de gravacao do campo, os cartoes de escolha com a
 * CONFIRMACAO NO PROPRIO CARTAO, e o resumo de gravacao do trilho.
 *
 * Regra da casa (decisao do dono, "sem toast na tela de operacao"): o estado
 * mora no elemento. Nada aqui dispara aviso flutuante.
 */

/**
 * Uma aba do painel. Monta na primeira vez que fica ativa e continua montada
 * (escondida) depois: o rascunho de uma aba sobrevive a ida a outra. Antes da
 * primeira visita fica so a casca vazia, para o `aria-controls` da aba nunca
 * apontar para um id que nao existe.
 */
export function KitPanelTab({
  tab,
  children,
}: {
  tab: string;
  children: ReactNode;
}) {
  const host = useContext(KitPanelHostContext);
  const shell = useKitShell();
  const current = host?.tab ?? null;
  const [seen, setSeen] = useState(current === tab);
  if (current === tab && !seen) setSeen(true);
  if (!host) return null;
  return (
    <div
      className="skit-tabpanel"
      role="tabpanel"
      id={kitTabpanelId(shell.def.id, host.panel, tab)}
      aria-labelledby={kitTabId(shell.def.id, host.panel, tab)}
      hidden={current !== tab}
      data-tab={tab}
    >
      {seen ? children : null}
    </div>
  );
}

/**
 * A MOLDURA DE ABAS SOBRE UM CONTEUDO SO. Quando as abas sao etapas de UM
 * objeto (o endereco e o ponto no mapa do ponto de saida), o conteudo nao
 * pode remontar por aba — o rascunho mora nele. Esta moldura da o
 * `role="tabpanel"` da aba aberta ao conteudo e deixa as cascas vazias das
 * outras, para o `aria-controls` de cada aba apontar para um id que existe.
 */
export function KitTabsFrame({
  tabs,
  children,
  persistent = false,
}: {
  tabs: readonly string[];
  children: ReactNode;
  /**
   * O conteudo e UM componente que muda de etapa com a aba (o ponto de saida:
   * endereco -> mapa), e nao um conteudo por aba. Com a `key` da aba, trocar
   * de aba desmontava o cartao e o ponto recem-localizado sumia: conta nova
   * via Sao Paulo sem pino, conta antiga voltava ao ponto salvo. Aqui o painel
   * ativo tem identidade fixa e so os atributos acompanham a aba.
   */
  persistent?: boolean;
}) {
  const host = useContext(KitPanelHostContext);
  const shell = useKitShell();
  if (!host) return <>{children}</>;
  const active = host.tab && tabs.includes(host.tab) ? host.tab : tabs[0];
  return (
    <>
      {tabs.map((tab) =>
        tab === active ? (
          <div
            key={persistent ? "kit-persistent-tabpanel" : tab}
            className="skit-tabpanel"
            role="tabpanel"
            id={kitTabpanelId(shell.def.id, host.panel, tab)}
            aria-labelledby={kitTabId(shell.def.id, host.panel, tab)}
            data-tab={tab}
          >
            {children}
          </div>
        ) : (
          <div
            key={tab}
            role="tabpanel"
            id={kitTabpanelId(shell.def.id, host.panel, tab)}
            aria-labelledby={kitTabId(shell.def.id, host.panel, tab)}
            hidden
          />
        ),
      )}
    </>
  );
}

/** Um bloco do corpo do painel, com titulo de secao e frase opcional. */
export function KitSection({
  title,
  hint,
  children,
  className,
}: {
  title?: ReactNode;
  hint?: ReactNode;
  children?: ReactNode;
  className?: string;
}) {
  return (
    <section className={["skit-psec", className].filter(Boolean).join(" ")}>
      {title ? <h4 className="skit-psec__title">{title}</h4> : null}
      {hint ? <p className="skit-psec__hint">{hint}</p> : null}
      {children}
    </section>
  );
}

/** Uma nota com tom: informacao, aviso, perigo ou certo. */
export function KitNote({
  tone = "info",
  icon,
  children,
  role,
  id,
}: {
  tone?: "info" | "warn" | "bad" | "ok";
  icon?: ReactNode;
  children: ReactNode;
  role?: "note" | "status" | "alert";
  id?: string;
}) {
  return (
    <div
      className={`skit-note skit-note--${tone}`}
      role={role ?? "note"}
      id={id}
    >
      {icon ? (
        <span className="skit-note__icon" aria-hidden="true">
          {icon}
        </span>
      ) : null}
      <div className="skit-note__text">{children}</div>
    </div>
  );
}

/** "Voce ve, mas nao altera" — a mesma frase onde a permissao falta. */
export function KitReadOnly({ children }: { children: ReactNode }) {
  return (
    <KitNote tone="info" icon={<Lock size={15} />}>
      {children}
    </KitNote>
  );
}

/** O estado de gravacao de UM campo (o que a casca do kit sabe dele). */
export type KitFieldState = {
  state: "saving" | "saved" | "error";
  message?: string;
  savedAt?: number | null;
  /**
   * `false` quando reenviar o mesmo valor nao muda a resposta (numero fora
   * do limite, regra cruzada): o erro aparece sem "Tentar de novo".
   */
  retryable?: boolean;
};

/**
 * O motivo da recusa, embaixo do controle, com "Tentar de novo" quando
 * reenviar faz sentido. Um so desenho para escolha, interruptor e numero.
 */
export function KitFieldError({
  id,
  status,
  onRetry,
}: {
  id?: string;
  status?: KitFieldState;
  onRetry?: () => void;
}) {
  const { t } = useTranslation();
  if (status?.state !== "error" || !status.message) return null;
  return (
    <p className="skit-field__error" id={id} role="alert">
      <X size={15} aria-hidden="true" />
      <span>{status.message}</span>
      {onRetry && status.retryable !== false ? (
        <button type="button" className="skit-field__retry" onClick={onRetry}>
          <RefreshCw size={14} aria-hidden="true" />
          {t("settings.kit.field.retry")}
        </button>
      ) : null}
    </p>
  );
}

/**
 * O SELO DE GRAVACAO DE UM CAMPO, ao lado do rotulo: "Salvando..." -> "Salvo
 * as 19:41" -> "Nao foi salvo". O motivo da recusa mora embaixo do controle,
 * com "Tentar de novo" (ver `KitChoiceField`).
 */
export function KitFieldStatus({ status }: { status?: KitFieldState }) {
  const { t } = useTranslation();
  if (!status) return null;
  if (status.state === "error")
    return (
      <span className="skit-fst skit-fst--error">
        <X size={14} aria-hidden="true" />
        {t("settings.kit.field.notSaved")}
      </span>
    );
  return (
    <span className={`skit-fst skit-fst--${status.state}`} role="status">
      {status.state === "saving" ? (
        <LoaderCircle className="skit-spin ds-btn-spinner" size={13} aria-hidden="true" />
      ) : (
        <Check size={14} aria-hidden="true" />
      )}
      {t(`settings.kit.field.${status.state}`)}
      {status.state === "saved" && status.savedAt ? (
        <time
          className="skit-fst__time"
          dateTime={new Date(status.savedAt).toISOString()}
        >
          {t("settings.kit.field.savedTime", {
            time: formatTime(new Date(status.savedAt)),
          })}
        </time>
      ) : null}
    </span>
  );
}

/** O texto da confirmacao no cartao: a pergunta, as consequencias e os botoes. */
export type KitConfirmCopy = {
  question: string;
  lines?: readonly string[];
  footnote?: string;
  keep: string;
  confirm: string;
};

export type KitChoiceOption<V extends string> = {
  value: V;
  title: string;
  hint?: ReactNode;
  /** A miniatura do que muda com esta escolha. */
  picture?: ReactNode;
};

/**
 * CARTOES DE ESCOLHA (radio): titulo, frase e a miniatura do efeito. Um toque
 * grava. Para o que e perigoso (`confirm`), o toque PERGUNTA no proprio cartao
 * — foco em "Manter", Esc mantem — e so o "sim" grava. Nunca um modal.
 *
 * Teclado: setas movem o foco entre as opcoes; Espaco/Enter escolhe. As setas
 * nao gravam: passar pelos fusos com a seta nao pode mandar um PATCH por
 * opcao (e com confirmacao, abriria uma pergunta a cada tecla).
 */
export function KitChoiceField<V extends string>({
  field,
  label,
  description,
  warning,
  options,
  value,
  disabled,
  busy,
  status,
  onPick,
  onRetry,
  confirm,
  onPendingChange,
  columns,
  badge,
}: {
  field: string;
  label: string;
  /** Selo ao lado do rotulo ("Sensivel"). */
  badge?: ReactNode;
  description?: string;
  warning?: string;
  options: readonly KitChoiceOption<V>[];
  value: V | null;
  /** Nao pode alterar (sem permissao, sem leitura confirmada). */
  disabled?: boolean;
  /**
   * Gravando: as opcoes nao aceitam toque, mas NAO viram `disabled` — o
   * navegador tira o foco de um botao que desabilita, e o foco tem de
   * continuar na opcao que a pessoa escolheu ate o "Salvo".
   */
  busy?: boolean;
  status?: KitFieldState;
  onPick: (value: V) => void;
  onRetry?: () => void;
  confirm?: (from: V | null, to: V) => KitConfirmCopy | null;
  /** A escolha que espera o "sim" (a previa mostra o efeito antes). */
  onPendingChange?: (value: V | null) => void;
  columns?: number;
}) {
  const base = useId();
  const labelId = `${base}-label`;
  const descriptionId = `${base}-description`;
  const warningId = `${base}-warning`;
  const errorId = `${base}-error`;
  const refs = useRef<Array<HTMLButtonElement | null>>([]);
  const keep = useRef<HTMLButtonElement>(null);
  const [pending, setPending] = useState<V | null>(null);
  const copy = pending !== null && confirm ? confirm(value, pending) : null;
  const pendingChange = useRef(onPendingChange);
  pendingChange.current = onPendingChange;

  useEffect(() => {
    pendingChange.current?.(pending);
  }, [pending]);
  useEffect(() => () => pendingChange.current?.(null), []);
  // A pergunta morre quando o valor gravado muda (outra pessoa, ou o "sim"
  // gravou), quando a escolha deixa de ser possivel ou quando o painel fecha
  // (ele fica montado e escondido: a pergunta nao pode sobreviver a isso).
  const host = useKitPanelTab();
  const hidden = host.panel !== null && !host.active;
  useEffect(() => {
    setPending(null);
  }, [value, disabled, hidden]);
  useEffect(() => {
    if (copy) keep.current?.focus();
  }, [copy]);

  function choose(next: V) {
    if (disabled || busy || next === value) return;
    if (confirm?.(value, next)) {
      setPending(next);
      return;
    }
    onPick(next);
  }

  function cancel() {
    setPending(null);
    const checked = options.findIndex((option) => option.value === value);
    refs.current[Math.max(0, checked)]?.focus();
  }

  const error = status?.state === "error" ? status.message : null;
  const describedBy = [
    description ? descriptionId : null,
    warning ? warningId : null,
    error ? errorId : null,
  ]
    .filter(Boolean)
    .join(" ");
  const tabbable =
    options.findIndex((option) => option.value === value) >= 0
      ? options.findIndex((option) => option.value === value)
      : 0;

  return (
    <div className="skit-choicef" data-field={field}>
      <div className="skit-field__top">
        <span className="skit-field__label" id={labelId}>
          {label}
        </span>
        {badge}
        <KitFieldStatus status={status} />
      </div>
      {description ? (
        <p className="skit-field__hint" id={descriptionId}>
          {description}
        </p>
      ) : null}
      <div
        className="skit-choices"
        role="radiogroup"
        aria-labelledby={labelId}
        aria-describedby={describedBy || undefined}
        style={
          columns
            ? { gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }
            : undefined
        }
      >
        {options.map((option, index) => {
          const selected = option.value === value;
          return (
            <button
              key={option.value}
              ref={(node) => {
                refs.current[index] = node;
              }}
              type="button"
              role="radio"
              aria-checked={selected}
              tabIndex={index === tabbable ? 0 : -1}
              className="skit-choice"
              data-value={option.value}
              data-pending={pending === option.value ? "true" : undefined}
              disabled={disabled}
              aria-disabled={busy && !disabled ? "true" : undefined}
              onClick={() => choose(option.value)}
              onKeyDown={(event) => {
                const step =
                  event.key === "ArrowRight" || event.key === "ArrowDown"
                    ? 1
                    : event.key === "ArrowLeft" || event.key === "ArrowUp"
                      ? -1
                      : 0;
                if (!step) return;
                event.preventDefault();
                const next = (index + step + options.length) % options.length;
                refs.current[next]?.focus();
              }}
            >
              <span className="skit-choice__mark" aria-hidden="true">
                <Check size={14} />
              </span>
              {option.picture ? (
                <span className="skit-choice__pic" aria-hidden="true">
                  {option.picture}
                </span>
              ) : null}
              <b>{option.title}</b>
              {option.hint ? <small>{option.hint}</small> : null}
            </button>
          );
        })}
      </div>
      {warning ? (
        <KitNote tone="warn" icon={<Info size={15} />} id={warningId}>
          {warning}
        </KitNote>
      ) : null}
      {copy && pending !== null ? (
        <div
          className="skit-confirm"
          role="group"
          aria-label={copy.question}
          onKeyDown={(event) => {
            if (event.key !== "Escape") return;
            event.preventDefault();
            event.stopPropagation();
            cancel();
          }}
        >
          <p className="skit-confirm__question">{copy.question}</p>
          {copy.lines?.length ? (
            <ul className="skit-confirm__lines">
              {copy.lines.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          ) : null}
          {copy.footnote ? (
            <p className="skit-confirm__foot">{copy.footnote}</p>
          ) : null}
          <div className="skit-confirm__actions">
            <button
              ref={keep}
              type="button"
              className="skit-btn"
              data-kit-keep=""
              onClick={cancel}
            >
              {copy.keep}
            </button>
            <button
              type="button"
              className="skit-btn skit-btn--danger"
              onClick={() => {
                const next = pending;
                setPending(null);
                // A pergunta some com o "sim": o foco vai para a opcao
                // escolhida (e la que o "Salvando..." -> "Salvo" aparece),
                // em vez de cair em <body> junto com o botao que sumiu.
                refs.current[
                  options.findIndex((option) => option.value === next)
                ]?.focus();
                onPick(next);
              }}
            >
              {copy.confirm}
            </button>
          </div>
        </div>
      ) : null}
      <KitFieldError id={errorId} status={status} onRetry={onRetry} />
    </div>
  );
}

/**
 * O RESUMO DE GRAVACAO da aba inteira, sempre visivel no trilho: "Tudo salvo
 * as 19:41", "Salvando...", "Nao foi salvo · confira", "Alteracao nao salva",
 * "So leitura". E o unico `role="status"` da casca, para o leitor de tela nao
 * ouvir a mesma gravacao duas vezes.
 */
export function KitSaveSummary({
  state,
  savedAt,
  failure,
}: {
  state: KitSaveState;
  savedAt?: number | null;
  failure?: string | null;
}) {
  const { t } = useTranslation();
  const tone =
    state === "error"
      ? "bad"
      : state === "draft" || state === "unread"
        ? "warn"
        : state === "saving" || state === "session" || state === "loading"
          ? "busy"
          : state === "readonly"
            ? "muted"
            : "ok";
  const text =
    state === "saved" && savedAt
      ? t("settings.kit.save.savedAt", { time: formatTime(new Date(savedAt)) })
      : t(`settings.kit.save.${state}`);
  return (
    <p
      className={`skit-savesum skit-savesum--${tone}`}
      role="status"
      title={state === "error" && failure ? failure : undefined}
    >
      {tone === "busy" ? (
        <LoaderCircle className="skit-spin ds-btn-spinner" size={15} aria-hidden="true" />
      ) : tone === "bad" ? (
        <X size={15} aria-hidden="true" />
      ) : tone === "warn" ? (
        <Info size={15} aria-hidden="true" />
      ) : tone === "muted" ? (
        <Lock size={14} aria-hidden="true" />
      ) : (
        <Check size={15} aria-hidden="true" />
      )}
      <span>{text}</span>
    </p>
  );
}
