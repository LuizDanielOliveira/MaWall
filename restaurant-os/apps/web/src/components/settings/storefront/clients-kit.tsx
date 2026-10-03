import {
  useContext,
  useEffect,
  useId,
  useRef,
  type HTMLAttributes,
  type ReactNode,
} from "react";
import { ChevronLeft, ChevronRight, TriangleAlert } from "lucide-react";
import { PanelHostContext } from "./panel-chrome";
import { PanelTab } from "./panel-kit";
import { PhoneLinesChip, PhoneLinesNote } from "./PhoneLines";
import { usePhoneLines, type PhoneSurfaceId } from "./phone-lines";

/*
 * PECAS DOS PAINEIS DE CLIENTES E PROMOCOES (Agente C, R2).
 *
 * O kit da gaveta (`panel-kit.tsx`, Agente A) tem a linha de interruptor, a
 * nota e a secao. Os editores desta area (cupom, programa do Clube, niveis,
 * recompensa, conta do cliente) precisam ainda de campo com rotulo, contador e
 * unidade colada, de escolha segmentada, de paginacao por registro e da
 * confirmacao no proprio cartao. Moram aqui para os seis paineis terem UM jeito
 * de cada coisa — e no padrao da casa: campo de 16 px numa caixa de 44 px, foco
 * que engrossa a MESMA borda, erro no proprio campo, nenhum aviso flutuante.
 *
 * Sem texto: rotulos, dicas e erros chegam prontos (traduzidos) por props.
 */

type FieldBase = {
  label: ReactNode;
  value: string;
  onChange: (value: string) => void;
  onBlur?: () => void;
  hint?: ReactNode;
  error?: string | null;
  /** Mostra "13/24" ao lado do rotulo. */
  counter?: boolean;
  maxLength?: number;
  required?: boolean;
  disabled?: boolean;
  /** Fonte monoespacada (codigos, numeros). */
  mono?: boolean;
  prefix?: ReactNode;
  suffix?: ReactNode;
  placeholder?: string;
  type?: "text" | "tel" | "datetime-local" | "search";
  inputMode?: HTMLAttributes<HTMLInputElement>["inputMode"];
  autoComplete?: string;
  /** Nome do dado (testes e realce da previa). */
  field?: string;
  className?: string;
  /** Estado de gravacao ao lado do rotulo (campo simples). */
  status?: ReactNode;
  /**
   * Texto que a LOJA mostra (titulo e descricao do cupom, textos do banner do
   * Clube): a linha "No celular" mede, ao vivo, em quantas linhas ele cabe a
   * 360 px (R4, E12). Avisa no proprio campo; nunca bloqueia salvar.
   */
  phone?: PhoneSurfaceId;
};

/** Campo de uma linha com rotulo em cima, unidade colada e erro no lugar. */
export function KField({
  label,
  value,
  onChange,
  onBlur,
  hint,
  error,
  counter,
  maxLength,
  required,
  disabled,
  mono,
  prefix,
  suffix,
  placeholder,
  type = "text",
  inputMode,
  autoComplete = "off",
  field,
  className,
  status,
  phone,
}: FieldBase) {
  const id = useId();
  const fit = usePhoneLines(value, phone);
  const described = [
    hint ? `${id}-hint` : null,
    error ? `${id}-error` : null,
    phone && fit !== null ? `${id}-phone` : null,
  ]
    .filter(Boolean)
    .join(" ");
  return (
    <div
      className={["sfk-f", phone ? "sfk-f--phone" : "", className]
        .filter(Boolean)
        .join(" ")}
      data-field={field}
    >
      <div className="sfk-f__top">
        {/* O asterisco de obrigatorio vem da folha (::after): o nome do campo
            continua sendo so o rotulo, para leitor de tela e para os testes. */}
        <label htmlFor={id} className={required ? "is-req" : undefined}>
          {label}
        </label>
        {status ? (
          status
        ) : counter && maxLength ? (
          <span className="sfk-f__meta">
            {phone ? <PhoneLinesChip fit={fit} surface={phone} /> : null}
            <span className="sfk-f__count" aria-hidden="true">
              {value.length}/{maxLength}
            </span>
          </span>
        ) : phone ? (
          <PhoneLinesChip fit={fit} surface={phone} />
        ) : null}
      </div>
      <div
        className={[
          "sfk-inp",
          mono ? "sfk-inp--mono" : "",
          error ? "is-invalid" : "",
          disabled ? "is-disabled" : "",
        ]
          .filter(Boolean)
          .join(" ")}
      >
        {prefix ? (
          <span className="sfk-inp__fix" aria-hidden="true">
            {prefix}
          </span>
        ) : null}
        <input
          id={id}
          type={type}
          value={value}
          maxLength={maxLength}
          required={required}
          disabled={disabled}
          placeholder={placeholder}
          inputMode={inputMode}
          autoComplete={autoComplete}
          aria-invalid={error ? true : undefined}
          aria-describedby={described || undefined}
          onChange={(event) => onChange(event.target.value)}
          onBlur={onBlur}
        />
        {suffix ? (
          <span className="sfk-inp__fix" aria-hidden="true">
            {suffix}
          </span>
        ) : null}
      </div>
      {phone ? <PhoneLinesChip fit={fit} surface={phone} below /> : null}
      {error ? (
        <p className="sfk-f__err" id={`${id}-error`} role="alert">
          <TriangleAlert size={14} aria-hidden="true" />
          {error}
        </p>
      ) : hint ? (
        <p className="sfk-f__hint" id={`${id}-hint`}>
          {hint}
        </p>
      ) : null}
      {phone ? (
        <PhoneLinesNote id={`${id}-phone`} fit={fit} surface={phone} />
      ) : null}
    </div>
  );
}

/** Escolha segmentada (radio): Porcentagem · Valor · Frete gratis. */
export function KSeg<T extends string>({
  label,
  value,
  options,
  onChange,
  disabled,
  hideLabel,
}: {
  label: string;
  value: T;
  options: readonly { value: T; label: ReactNode; icon?: ReactNode }[];
  onChange: (value: T) => void;
  disabled?: boolean;
  hideLabel?: boolean;
}) {
  const id = useId();
  return (
    <div className="sfk-f">
      {hideLabel ? null : (
        <div className="sfk-f__top">
          <span className="sfk-f__lbl" id={id}>
            {label}
          </span>
        </div>
      )}
      <div
        className="sfk-seg"
        role="radiogroup"
        aria-labelledby={hideLabel ? undefined : id}
        aria-label={hideLabel ? label : undefined}
        onKeyDown={(event) => {
          if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key))
            return;
          event.preventDefault();
          const at = options.findIndex((option) => option.value === value);
          const step =
            event.key === "ArrowLeft" || event.key === "ArrowUp" ? -1 : 1;
          const next = options[(at + step + options.length) % options.length];
          onChange(next.value);
          const buttons =
            event.currentTarget.querySelectorAll<HTMLButtonElement>("button");
          buttons[options.indexOf(next)]?.focus();
        }}
      >
        {options.map((option) => (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={option.value === value}
            tabIndex={option.value === value ? 0 : -1}
            disabled={disabled}
            onClick={() => onChange(option.value)}
          >
            {option.icon}
            {option.label}
          </button>
        ))}
      </div>
    </div>
  );
}

/** "Cupons 1–4 de 23 ‹ ›" — paginacao por registro, nunca por pagina. */
export function KPager({
  text,
  canPrev,
  canNext,
  onPrev,
  onNext,
  prevLabel,
  nextLabel,
}: {
  text: ReactNode;
  canPrev: boolean;
  canNext: boolean;
  onPrev: () => void;
  onNext: () => void;
  prevLabel: string;
  nextLabel: string;
}) {
  return (
    <div className="sfk-pager">
      <span role="status">{text}</span>
      <button
        type="button"
        className="sfx-btn sfx-btn--icon"
        aria-label={prevLabel}
        disabled={!canPrev}
        onClick={onPrev}
      >
        <ChevronLeft size={18} aria-hidden="true" />
      </button>
      <button
        type="button"
        className="sfx-btn sfx-btn--icon"
        aria-label={nextLabel}
        disabled={!canNext}
        onClick={onNext}
      >
        <ChevronRight size={18} aria-hidden="true" />
      </button>
    </div>
  );
}

/** Medidor de uso (usados de N). Sem teto, mostra so um traco discreto. */
export function KMeter({
  used,
  cap,
  label,
}: {
  used: number;
  cap: number;
  label: string;
}) {
  const ratio = cap > 0 ? Math.min(1, used / cap) : 0.06;
  return (
    <div
      className="sfk-meter"
      role="meter"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={cap > 0 ? cap : undefined}
      aria-valuenow={used}
    >
      <i style={{ inlineSize: `${Math.round(ratio * 100)}%` }} />
    </div>
  );
}

/**
 * A confirmacao no proprio cartao (SPEC §8: "Confirmacoes no lugar"): o foco
 * vai para a saida segura ("Manter", "Voltar") — desfazer o gesto e o padrao,
 * confirmar exige o segundo clique consciente.
 */
export function KConfirm({
  title,
  body,
  confirmLabel,
  keepLabel,
  onConfirm,
  onKeep,
  busy,
  tone = "bad",
  confirmDisabled,
  children,
}: {
  title: ReactNode;
  body?: ReactNode;
  confirmLabel: ReactNode;
  keepLabel: ReactNode;
  onConfirm: () => void;
  onKeep: () => void;
  busy?: boolean;
  tone?: "bad" | "warn";
  confirmDisabled?: boolean;
  children?: ReactNode;
}) {
  const keep = useRef<HTMLButtonElement>(null);
  const id = useId();
  useEffect(() => {
    keep.current?.focus();
  }, []);
  return (
    <div
      className={`sfk-confirm sfk-confirm--${tone}`}
      role="group"
      aria-labelledby={`${id}-title`}
      // Esc dentro da pergunta e "Manter" e fecha so a pergunta (m4 da
      // revisao de fidelidade): antes ele fechava a gaveta inteira.
      onKeyDown={(event) => {
        if (event.key !== "Escape" || busy) return;
        event.preventDefault();
        event.stopPropagation();
        onKeep();
      }}
    >
      <p className="sfk-confirm__title" id={`${id}-title`}>
        <TriangleAlert size={16} aria-hidden="true" />
        {title}
      </p>
      {body ? <p className="sfk-confirm__body">{body}</p> : null}
      {children}
      <div className="sfk-confirm__row">
        <button
          type="button"
          className={`sfx-btn ${tone === "bad" ? "sfx-btn--danger" : "sfx-btn--primary"}`}
          disabled={busy || confirmDisabled}
          onClick={onConfirm}
        >
          {confirmLabel}
        </button>
        <button
          ref={keep}
          type="button"
          className="sfx-btn"
          disabled={busy}
          onClick={onKeep}
        >
          {keepLabel}
        </button>
      </div>
    </div>
  );
}

/**
 * Uma aba de painel que tambem funciona FORA da gaveta: dentro dela e a
 * `PanelTab` da casa (monta na primeira visita, fica viva); sem gaveta (o
 * bloco montado sozinho, como nos testes de comportamento) as partes aparecem
 * empilhadas, e nenhum campo fica inalcancavel.
 */
export function KTab({ tab, children }: { tab: string; children: ReactNode }) {
  const host = useContext(PanelHostContext);
  if (!host)
    return (
      <div className="sfx-tabpanel" data-tab={tab}>
        {children}
      </div>
    );
  return <PanelTab tab={tab}>{children}</PanelTab>;
}

/**
 * O estado de gravacao de um campo simples, NO campo (SPEC §8, S14): "Nao
 * salvo" -> "Salvando…" -> "Salvo"; o erro com o motivo do servidor. Os
 * textos chegam prontos (o kit nao traduz).
 */
export function KFieldState({
  state,
  message,
  labels,
}: {
  state: "dirty" | "saving" | "saved" | "error" | undefined;
  message?: string;
  labels: { dirty: string; saving: string; saved: string; error: string };
}) {
  if (!state) return null;
  if (state === "error")
    return (
      <span className="sfx-st sfk-st--bad" role="alert">
        <TriangleAlert size={13} aria-hidden="true" />
        {message ?? labels.error}
      </span>
    );
  return (
    <span
      className={`sfx-st ${state === "dirty" ? "sfx-st--dirty" : state === "saved" ? "sfx-st--saved" : ""}`}
      role="status"
    >
      {labels[state]}
    </span>
  );
}

/** "exige servidor": um dado que a API desta instalacao ainda nao manda. */
export function KServerBadge({ children }: { children: ReactNode }) {
  return <span className="sfk-srv">{children}</span>;
}
