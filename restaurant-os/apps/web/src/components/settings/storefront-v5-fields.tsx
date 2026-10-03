import {
  useEffect,
  useId,
  useRef,
  useState,
  type ChangeEvent,
  type ReactNode,
} from "react";
import { useTranslation } from "react-i18next";
import {
  Check,
  CircleAlert,
  CircleMinus,
  LoaderCircle,
  Plus,
  RefreshCw,
} from "lucide-react";
import type { StorefrontConfig, StorefrontConfigInput } from "../../lib/api";
import { Toggle } from "../../ui/components/Toggle";
import {
  MAX_PUBLIC_ORDER_CENTS,
  formatCurrency,
  formatTime,
  moneyInputErrorKey,
  parseMoneyInput,
} from "../../ui/formatters";
import { PhoneLinesChip, PhoneLinesNote } from "./storefront/PhoneLines";
import { usePhoneLines, type PhoneSurfaceId } from "./storefront/phone-lines";

/*
 * O KIT DE CAMPOS DA ABA LOJA PUBLICA (R2, SPEC §6.2, Agente B).
 *
 * Um campo e SEMPRE a mesma anatomia (SPEC §1.2 item 5 e o desenho final):
 * rotulo a esquerda e o estado de gravacao a direita (Nao salvo -> Salvando
 * -> Salvo as 19:41 -> Nao foi salvo), o controle de 16 px numa altura de
 * 44 px, a frase de ajuda embaixo e, quando o servidor recusa, o motivo com
 * "Tentar de novo" NO PROPRIO campo. Nada de aviso flutuante: o estado mora
 * no elemento (decisao do dono, "sem toast na tela de operacao").
 *
 * Os campos simples gravam ao SAIR (blur), nunca a cada tecla: digitar "20"
 * nao pode gravar "2" no caminho. Interruptor, escolha e passo gravam no
 * toque — o gesto ja e a decisao.
 *
 * Ganchos estaveis para teste e para o realce da previa: `data-field="<chave>"`
 * na raiz de todo campo, e o `input[role="switch"]` do `Toggle` do design
 * system. As classes `sfv__field` e `sfv__error` continuam na raiz e no erro
 * porque os contratos de comportamento da aba ainda localizam o campo por
 * elas; a folha velha que as pintava sai na Onda 2, e quem pinta este campo
 * e `storefront-panels.css` (trecho B).
 */

export type StorefrontFieldState = {
  state: "dirty" | "saving" | "saved" | "error";
  message?: string;
  value?: unknown;
};
export type StorefrontBlockProps = {
  data: StorefrontConfig;
  disabled: boolean;
  states: Partial<Record<keyof StorefrontConfigInput, StorefrontFieldState>>;
  onDraft: (patch: Partial<StorefrontConfigInput>) => void;
  onCommit: (patch: Partial<StorefrontConfigInput>) => Promise<boolean>;
};
export type StorefrontFieldKey = keyof StorefrontConfigInput &
  keyof StorefrontConfig;
type FieldProps = StorefrontBlockProps & {
  field: StorefrontFieldKey;
  /** Rotulo pronto; sem ele, `storefrontV5.fields.<campo>`. */
  label?: string;
  /** Frase de ajuda pronta; sem ela, `storefrontV5.hints.<campo>`. */
  hint?: ReactNode;
};

/**
 * A hora em que ESTE campo terminou de gravar, vista daqui. O motor guarda o
 * estado por campo mas nao a hora; a hora nasce quando o estado vira "salvo"
 * enquanto o campo esta na tela. Campo que ja chegou salvo diz so "Salvo".
 */
function useSavedAt(status: StorefrontFieldState | undefined) {
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const previous = useRef(status?.state);
  useEffect(() => {
    if (status?.state === "saved" && previous.current !== "saved")
      setSavedAt(Date.now());
    if (status?.state && status.state !== "saved") setSavedAt(null);
    previous.current = status?.state;
  }, [status?.state]);
  return savedAt;
}

/**
 * O SELO DE GRAVACAO DE UM CAMPO (S14). `detail` mostra o motivo do erro no
 * proprio selo — o uso solto, fora do kit (o editor do banner do Clube); os
 * campos do kit desenham o motivo embaixo do controle, com "Tentar de novo".
 */
export function StorefrontFieldStatus({
  states,
  field,
  detail = true,
}: {
  states: StorefrontBlockProps["states"];
  field: keyof StorefrontConfigInput;
  detail?: boolean;
}) {
  const { t } = useTranslation();
  const status = states[field];
  const savedAt = useSavedAt(status);
  if (!status) return null;
  if (status.state === "error")
    return (
      <span
        className="sfx-fst sfx-fst--error"
        role={detail ? "alert" : undefined}
      >
        <CircleAlert size={14} aria-hidden="true" />
        {detail && status.message
          ? status.message
          : t("storefrontV5.ops.field.notSaved")}
      </span>
    );
  return (
    <span className={`sfx-fst sfx-fst--${status.state}`} role="status">
      {status.state === "saving" ? (
        <LoaderCircle className="sfx-spin" size={13} aria-hidden="true" />
      ) : status.state === "saved" ? (
        <Check size={14} aria-hidden="true" />
      ) : null}
      {t(`storefrontV5.${status.state}`)}
      {/* A hora mora num elemento proprio, depois de "Salvo": o selo diz
          "Salvo as 19:41" sem trocar a palavra que leitor de tela, contratos
          e o resumo de gravacao procuram. */}
      {status.state === "saved" && savedAt ? (
        <time
          className="sfx-fst__time"
          dateTime={new Date(savedAt).toISOString()}
        >
          {t("storefrontV5.ops.field.savedTime", {
            time: formatTime(new Date(savedAt)),
          })}
        </time>
      ) : null}
    </span>
  );
}

/**
 * A moldura de todo campo: rotulo + selo, o controle, a ajuda e o erro.
 * `retry` refaz a ultima gravacao recusada com o mesmo valor.
 */
function FieldFrame({
  id,
  field,
  label,
  states,
  hint,
  error,
  aside,
  extra,
  children,
  className,
  onRetry,
}: {
  id: string;
  field: string;
  label: ReactNode;
  states: StorefrontBlockProps["states"];
  hint?: ReactNode;
  /** Erro local (faixa, formato) — vence o erro do servidor. */
  error?: string | null;
  /** O que fica ao lado do selo (contador, cadeado). */
  aside?: ReactNode;
  /** Linha logo abaixo da ajuda (o "No celular" dos textos do dono, R4). */
  extra?: ReactNode;
  children: ReactNode;
  className?: string;
  onRetry?: () => void;
}) {
  const { t } = useTranslation();
  const status = states[field as keyof StorefrontConfigInput];
  const serverError =
    status?.state === "error"
      ? (status.message ?? t("storefrontV5.error"))
      : null;
  const shown = error ?? serverError;
  return (
    <div
      className={["sfx-field", "sfv__field", shown ? "is-error" : "", className]
        .filter(Boolean)
        .join(" ")}
      data-field={field}
    >
      <div className="sfx-field__top">
        <label className="sfx-field__label" htmlFor={id}>
          {label}
        </label>
        {aside}
        <StorefrontFieldStatus
          states={states}
          field={field as keyof StorefrontConfigInput}
          detail={false}
        />
      </div>
      {children}
      {hint ? (
        <p className="sfx-field__hint" id={`${id}-hint`}>
          {hint}
        </p>
      ) : null}
      {extra}
      {shown ? (
        <p className="sfx-field__error sfv__error" role="alert">
          <CircleAlert size={15} aria-hidden="true" />
          <span>{shown}</span>
          {!error && serverError && onRetry ? (
            <button
              type="button"
              className="sfx-field__retry"
              onClick={onRetry}
            >
              <RefreshCw size={14} aria-hidden="true" />
              {t("storefrontV5.ops.field.retry")}
            </button>
          ) : null}
        </p>
      ) : null}
    </div>
  );
}

function fieldLabel(
  t: (key: string) => string,
  field: string,
  label?: string,
): string {
  return label ?? t(`storefrontV5.fields.${field}`);
}

export function StorefrontTextField({
  field,
  data,
  disabled,
  states,
  onDraft,
  onCommit,
  maxLength,
  multiline = false,
  rows = 3,
  hint,
  label,
  placeholder,
  sanitize,
  mono = false,
  inputMode,
  aside,
  phone,
}: FieldProps & {
  maxLength: number;
  multiline?: boolean;
  rows?: number;
  placeholder?: string;
  sanitize?: (value: string) => string;
  mono?: boolean;
  inputMode?: "text" | "tel" | "decimal" | "numeric";
  aside?: ReactNode;
  /**
   * Texto que a LOJA mostra (aviso do dia): mede em quantas linhas ele cabe
   * no celular, ao vivo (R4, E12) — o numero na linha do rotulo, o aviso
   * embaixo do campo quando passa de duas. Nunca bloqueia salvar.
   */
  phone?: PhoneSurfaceId;
}) {
  const { t } = useTranslation();
  const id = useId();
  const value = String(data[field] ?? "");
  const fit = usePhoneLines(value, phone);
  const phoneId = phone && fit !== null ? `${id}-phone` : null;
  const commit = () => void onCommit({ [field]: value.trim() || null });
  const props = {
    id,
    value,
    maxLength,
    disabled,
    placeholder,
    "aria-describedby": phoneId ? `${id}-hint ${phoneId}` : `${id}-hint`,
    onChange: (event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
      onDraft({
        [field]: sanitize ? sanitize(event.target.value) : event.target.value,
      }),
    onBlur: commit,
  };
  return (
    <FieldFrame
      id={id}
      field={field}
      label={fieldLabel(t, field, label)}
      states={states}
      hint={hint ?? t(`storefrontV5.hints.${field}`)}
      onRetry={commit}
      extra={
        phone ? (
          <PhoneLinesNote id={`${id}-phone`} fit={fit} surface={phone} />
        ) : null
      }
      aside={
        aside ?? (
          <>
            {phone ? <PhoneLinesChip fit={fit} surface={phone} /> : null}
            <span className="sfx-field__count" aria-hidden="true">
              {t("storefrontV5.ops.field.count", {
                used: value.length,
                max: maxLength,
              })}
            </span>
          </>
        )
      }
    >
      <div className={`sfx-inp${mono ? " sfx-inp--mono" : ""}`}>
        {multiline ? (
          <textarea {...props} rows={rows} />
        ) : (
          <input
            {...props}
            type={field === "contactPhone" ? "tel" : "text"}
            inputMode={inputMode}
            autoComplete="off"
          />
        )}
      </div>
    </FieldFrame>
  );
}

/**
 * Numero inteiro com unidade colada ("min", "/h"). A faixa e a do DTO e o
 * erro aparece ao sair do campo, sem ida a rede; `validate` cobre a regra que
 * uma faixa nao expressa (minimo maior que maximo entre DOIS campos), e
 * `toPatch` deixa um campo levar o irmao no MESMO PUT.
 */
export function StorefrontNumberField({
  field,
  data,
  disabled,
  states,
  onDraft,
  onCommit,
  min,
  max,
  hint,
  label,
  unit,
  validate,
  toPatch,
}: FieldProps & {
  min: number;
  max: number;
  unit?: string;
  validate?: (value: number) => string | null;
  toPatch?: (value: number) => Partial<StorefrontConfigInput>;
}) {
  const { t } = useTranslation();
  const id = useId();
  const [error, setError] = useState<string | null>(null);
  const value = data[field];
  const [raw, setRaw] = useState(String(value ?? ""));
  useEffect(() => setRaw(String(value ?? "")), [value]);
  const patchOf = (next: number) =>
    toPatch ? toPatch(next) : { [field]: next };
  const commit = () => {
    const next = Number(raw);
    if (!raw.trim() || !Number.isInteger(next) || next < min || next > max) {
      setError(t("storefrontV5.range", { min, max }));
      return;
    }
    const custom = validate?.(next) ?? null;
    if (custom) {
      setError(custom);
      return;
    }
    setError(null);
    void onCommit(patchOf(next));
  };
  return (
    <FieldFrame
      id={id}
      field={field}
      label={fieldLabel(t, field, label)}
      states={states}
      hint={hint ?? t(`storefrontV5.hints.${field}`)}
      error={error}
      onRetry={commit}
    >
      <div className={`sfx-inp sfx-inp--mono${unit ? " sfx-inp--suf" : ""}`}>
        <input
          id={id}
          type="number"
          inputMode="numeric"
          min={min}
          max={max}
          step={1}
          value={raw}
          disabled={disabled}
          aria-invalid={Boolean(error)}
          aria-describedby={`${id}-hint`}
          onChange={(event) => {
            const text = event.target.value;
            setRaw(text);
            const next = Number(text);
            if (
              text.trim() &&
              Number.isInteger(next) &&
              next >= min &&
              next <= max &&
              !toPatch
            )
              onDraft({ [field]: next });
          }}
          onBlur={commit}
        />
        {unit ? (
          <span className="sfx-inp__suf" aria-hidden="true">
            {unit}
          </span>
        ) : null}
      </div>
    </FieldFrame>
  );
}

/**
 * Valor em dinheiro, sempre em centavos no PUT. Entrada invalida nunca vira
 * zero: o erro de formato aparece no campo e nada grava. `minCents` existe
 * porque nem todo teto aceita zero (o valor maximo de um pedido comeca em
 * R$ 0,01 — zero recusaria qualquer sacola).
 */
export function StorefrontMoneyField({
  field,
  data,
  disabled,
  states,
  onCommit,
  hint,
  label,
  minCents = 0,
  maxCents = MAX_PUBLIC_ORDER_CENTS,
  onValidCommit,
}: FieldProps & {
  minCents?: number;
  maxCents?: number;
  /** Intercepta o valor valido antes de gravar (confirmacao no lugar). */
  onValidCommit?: (cents: number) => boolean;
}) {
  const { t } = useTranslation();
  const id = useId();
  const valueCents = Number(data[field] ?? 0);
  const [draft, setDraft] = useState(() => formatCurrency(valueCents));
  const [touched, setTouched] = useState(false);
  useEffect(() => {
    setDraft(formatCurrency(valueCents));
    setTouched(false);
  }, [valueCents]);
  const parsed = parseMoneyInput(draft, { minCents, maxCents });
  const local =
    touched && !parsed.ok
      ? parsed.code === "OUT_OF_RANGE"
        ? t("storefrontV5.ops.field.moneyRange", {
            min: formatCurrency(minCents),
            max: formatCurrency(maxCents),
          })
        : t(moneyInputErrorKey(parsed.code))
      : null;
  const commit = () => {
    setTouched(true);
    if (!parsed.ok || parsed.cents === valueCents) return;
    if (onValidCommit && !onValidCommit(parsed.cents)) return;
    void onCommit({ [field]: parsed.cents });
  };
  return (
    <FieldFrame
      id={id}
      field={field}
      label={fieldLabel(t, field, label)}
      states={states}
      hint={hint}
      error={local}
      onRetry={commit}
    >
      <div className="sfx-inp sfx-inp--mono">
        <input
          id={id}
          type="text"
          inputMode="decimal"
          value={draft}
          disabled={disabled}
          aria-invalid={Boolean(local)}
          aria-describedby={`${id}-hint`}
          onChange={(event) => {
            setDraft(event.target.value.slice(0, 128));
            setTouched(true);
          }}
          onBlur={commit}
        />
      </div>
    </FieldFrame>
  );
}

/**
 * O INTERRUPTOR DE UMA CHAVE DA CONFIGURACAO — o `Toggle` do design system
 * (trilho 38x22, `--ros-brand-action` ligado) numa linha de 44 px ou mais,
 * com icone, a frase do que acontece LIGADO ou DESLIGADO e o selo do que a
 * loja publicada faz de fato.
 *
 * O nome acessivel e so o rotulo (`ariaLabel`); a frase fica fora do
 * `<label>` do `Toggle`, ligada por proximidade visual e lida em seguida.
 * Grava no toque, pelo `onCommit` do motor: o estado "Salvando/Salvo" do
 * campo vem do motor, e um segundo toque durante a gravacao entra na fila.
 */
export function StorefrontSwitchField({
  field,
  data,
  disabled,
  states,
  onCommit,
  label,
  hint,
  on,
  off,
  icon,
  badge,
  locked,
  onChange,
}: Omit<FieldProps, "onDraft"> & {
  onDraft?: StorefrontBlockProps["onDraft"];
  /** Frase quando ligado / desligado (vencem `hint`). */
  on?: ReactNode;
  off?: ReactNode;
  icon?: ReactNode;
  /** Selo do estado publicado (pagamento, disponibilidade). */
  badge?: ReactNode;
  /** Travado por uma regra (exige outra chave): a frase diz por que. */
  locked?: boolean;
  /** Substitui a gravacao direta (confirmacao no lugar, efeito colateral). */
  onChange?: (value: boolean) => void;
}) {
  const { t } = useTranslation();
  const checked = data[field] === true;
  const status = states[field];
  const retry = () => void onCommit({ [field]: status?.value === true });
  const sentence = checked ? (on ?? hint) : (off ?? hint);
  return (
    <div
      className={[
        "sfx-sw",
        "sfv__field",
        icon ? "sfx-sw--ic" : "",
        status?.state === "error" ? "is-error" : "",
      ]
        .filter(Boolean)
        .join(" ")}
      data-field={field}
      data-on={checked ? "true" : "false"}
    >
      {icon ? (
        <span className="sfx-sw__ic" aria-hidden="true">
          {icon}
        </span>
      ) : null}
      <div className="sfx-sw__main">
        <Toggle
          checked={checked}
          disabled={disabled || locked}
          ariaLabel={fieldLabel(t, field, label)}
          label={fieldLabel(t, field, label)}
          onChange={(value) =>
            onChange ? onChange(value) : void onCommit({ [field]: value })
          }
        />
        {badge || sentence || status ? (
          <div className="sfx-sw__meta">
            {badge}
            <StorefrontFieldStatus
              states={states}
              field={field}
              detail={false}
            />
            {sentence ? <span className="sfx-sw__hint">{sentence}</span> : null}
          </div>
        ) : null}
        {status?.state === "error" ? (
          <p className="sfx-field__error sfv__error" role="alert">
            <CircleAlert size={15} aria-hidden="true" />
            <span>{status.message ?? t("storefrontV5.error")}</span>
            <button type="button" className="sfx-field__retry" onClick={retry}>
              <RefreshCw size={14} aria-hidden="true" />
              {t("storefrontV5.ops.field.retry")}
            </button>
          </p>
        ) : null}
      </div>
    </div>
  );
}

export type ChoiceOption<V extends string | number | null> = {
  value: V;
  title: string;
  hint?: string;
  /** A miniatura do que o cliente ve com esta escolha. */
  picture?: ReactNode;
};

/**
 * CARTOES DE ESCOLHA (radio): titulo, frase e a miniatura do que o cliente
 * ve. Um toque grava. Setas movem entre as opcoes (padrao do radiogroup).
 */
export function StorefrontChoiceField<V extends string | number | null>({
  field,
  data,
  disabled,
  states,
  onCommit,
  label,
  options,
  columns,
  compact = false,
  value: forced,
  onPick,
}: Omit<FieldProps, "onDraft" | "hint"> & {
  onDraft?: StorefrontBlockProps["onDraft"];
  options: readonly ChoiceOption<V>[];
  columns?: number;
  compact?: boolean;
  /** Valor mostrado quando o gravado nao e o que vale (ex.: etapas forcadas). */
  value?: V;
  onPick?: (value: V) => void;
}) {
  const { t } = useTranslation();
  const current = (forced !== undefined ? forced : data[field]) as V;
  const refs = useRef<Array<HTMLButtonElement | null>>([]);
  const pick = (value: V) =>
    onPick ? onPick(value) : void onCommit({ [field]: value });
  return (
    <div className="sfx-choicef" data-field={field}>
      <div className="sfx-field__top">
        <span className="sfx-field__label" id={`sfx-choice-${field}`}>
          {fieldLabel(t, field, label)}
        </span>
        <StorefrontFieldStatus states={states} field={field} detail />
      </div>
      <div
        className={`sfx-choices${compact ? " sfx-choices--compact" : ""}`}
        role="radiogroup"
        aria-labelledby={`sfx-choice-${field}`}
        style={
          columns
            ? { gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }
            : undefined
        }
      >
        {options.map((option, index) => {
          const selected = option.value === current;
          return (
            <button
              key={String(option.value)}
              ref={(node) => {
                refs.current[index] = node;
              }}
              type="button"
              role="radio"
              aria-checked={selected}
              tabIndex={selected || (current == null && index === 0) ? 0 : -1}
              className="sfx-choice"
              disabled={disabled}
              onClick={() => {
                if (!selected) pick(option.value);
              }}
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
                pick(options[next].value);
              }}
            >
              <span className="sfx-choice__mark" aria-hidden="true">
                <Check size={14} />
              </span>
              {option.picture ? (
                <span className="sfx-choice__pic" aria-hidden="true">
                  {option.picture}
                </span>
              ) : null}
              <b>{option.title}</b>
              {option.hint ? <small>{option.hint}</small> : null}
            </button>
          );
        })}
      </div>
    </div>
  );
}

/**
 * O SEGMENTADO (radio em linha): duas a quatro opcoes curtas, como o modo do
 * Pix ou o intervalo da agenda.
 */
export function StorefrontSegmentField<V extends string | number>({
  field,
  data,
  disabled,
  states,
  onCommit,
  label,
  options,
  hint,
  onPick,
}: Omit<FieldProps, "onDraft"> & {
  onDraft?: StorefrontBlockProps["onDraft"];
  options: readonly { value: V; title: string; icon?: ReactNode }[];
  onPick?: (value: V) => void;
}) {
  const { t } = useTranslation();
  const current = data[field] as V;
  const refs = useRef<Array<HTMLButtonElement | null>>([]);
  const pick = (value: V) =>
    onPick ? onPick(value) : void onCommit({ [field]: value });
  return (
    <div className="sfx-field" data-field={field}>
      <div className="sfx-field__top">
        <span className="sfx-field__label" id={`sfx-seg-${field}`}>
          {fieldLabel(t, field, label)}
        </span>
        <StorefrontFieldStatus states={states} field={field} detail />
      </div>
      <div
        className="sfx-seg"
        role="radiogroup"
        aria-labelledby={`sfx-seg-${field}`}
      >
        {options.map((option, index) => {
          const selected = option.value === current;
          return (
            <button
              key={String(option.value)}
              ref={(node) => {
                refs.current[index] = node;
              }}
              type="button"
              role="radio"
              aria-checked={selected}
              tabIndex={selected ? 0 : -1}
              disabled={disabled}
              onClick={() => {
                if (!selected) pick(option.value);
              }}
              onKeyDown={(event) => {
                const step =
                  event.key === "ArrowRight"
                    ? 1
                    : event.key === "ArrowLeft"
                      ? -1
                      : 0;
                if (!step) return;
                event.preventDefault();
                const next = (index + step + options.length) % options.length;
                refs.current[next]?.focus();
                pick(options[next].value);
              }}
            >
              {option.icon}
              {option.title}
            </button>
          );
        })}
      </div>
      {hint ? <p className="sfx-field__hint">{hint}</p> : null}
    </div>
  );
}

/**
 * O PASSO (- valor +): numero pequeno com faixa curta (parcelas, dias do
 * selo Novo). Cada toque grava; a faixa do DTO trava os botoes nas pontas.
 */
export function StorefrontStepperField({
  field,
  data,
  disabled,
  states,
  onCommit,
  label,
  hint,
  min,
  max,
  step = 1,
  format,
}: Omit<FieldProps, "onDraft"> & {
  onDraft?: StorefrontBlockProps["onDraft"];
  min: number;
  max: number;
  step?: number;
  format?: (value: number) => string;
}) {
  const { t } = useTranslation();
  const value = Number(data[field] ?? min);
  const go = (delta: number) => {
    const next = Math.min(max, Math.max(min, value + delta));
    if (next !== value) void onCommit({ [field]: next });
  };
  const name = fieldLabel(t, field, label);
  return (
    <div className="sfx-field" data-field={field}>
      <div className="sfx-field__top">
        <span className="sfx-field__label">{name}</span>
        <StorefrontFieldStatus states={states} field={field} detail />
      </div>
      <div className="sfx-steprow">
        <div className="sfx-stepper" role="group" aria-label={name}>
          <button
            type="button"
            disabled={disabled || value <= min}
            aria-label={t("storefrontV5.ops.field.less", { name, step })}
            onClick={() => go(-step)}
          >
            <CircleMinus size={18} aria-hidden="true" />
          </button>
          <output aria-live="polite">{format ? format(value) : value}</output>
          <button
            type="button"
            disabled={disabled || value >= max}
            aria-label={t("storefrontV5.ops.field.more", { name, step })}
            onClick={() => go(step)}
          >
            <Plus size={18} aria-hidden="true" />
          </button>
        </div>
        {hint ? <span className="sfx-field__hint">{hint}</span> : null}
      </div>
    </div>
  );
}
