import { useEffect, useId, useState, type ReactNode } from "react";
import { Info } from "lucide-react";
import { Toggle } from "../../../ui/components/Toggle";
import {
  KitFieldError,
  KitFieldStatus,
  KitNote,
  type KitFieldState,
} from "./kit-fields";
import "./kit-inputs.css";

/*
 * O INTERRUPTOR E O NUMERO DO KIT.
 *
 * As outras secoes de Configuracoes sao 39 interruptores e 12 numeros
 * (`settings.config.ts`); a aba Geral so tem escolha. Estas duas pecas tem o
 * mesmo contrato do `KitChoiceField`: o estado de gravacao mora no campo
 * ("Salvando..." -> "Salvo as 19:41" -> o motivo da recusa com "Tentar de
 * novo"), `busy` nunca vira `disabled` (o foco fica onde a pessoa mexeu) e
 * nada aqui dispara aviso flutuante.
 *
 * Moram num modulo proprio (com a sua folha) para a aba que nao usa nenhum
 * dos dois — a Geral — nao pagar por eles na rota de Configuracoes, que vive
 * perto do teto de 400 KiB de script.
 */

type CommonProps = {
  /** A chave do campo: vira `data-field` (o foco volta por ela). */
  field: string;
  label: string;
  description?: string;
  warning?: string;
  /** Selo ao lado do rotulo ("Sensivel"). */
  badge?: ReactNode;
  /** Nao pode alterar (sem permissao, sem leitura confirmada). */
  disabled?: boolean;
  /** Gravando: nao aceita outra mudanca, mas nao perde o foco. */
  busy?: boolean;
  status?: KitFieldState;
  onRetry?: () => void;
};

/**
 * UM INTERRUPTOR QUE GRAVA NO TOQUE. Enquanto grava mostra o que a pessoa
 * PEDIU (e nao o valor antigo, que faria o interruptor parecer travado); se o
 * servidor recusa, volta ao valor gravado e diz o motivo embaixo.
 */
export function KitToggleField({
  field,
  label,
  description,
  warning,
  badge,
  checked,
  disabled,
  busy,
  status,
  onChange,
  onRetry,
}: CommonProps & {
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  const id = useId();
  const [requested, setRequested] = useState<boolean | null>(null);
  // O pedido so vale enquanto grava: aceito ou recusado, a verdade e o valor
  // gravado.
  useEffect(() => {
    if (status?.state !== "saving") setRequested(null);
  }, [status?.state, checked]);
  const shown =
    status?.state === "saving" && requested !== null ? requested : checked;
  return (
    <div
      className={`skit-togglef${status?.state === "error" ? " is-error" : ""}`}
      data-field={field}
      data-on={shown ? "true" : "false"}
      aria-busy={busy ? "true" : undefined}
    >
      <div className="skit-togglef__row">
        <Toggle
          checked={shown}
          disabled={disabled}
          label={label}
          description={description}
          ariaDescribedBy={
            [
              warning ? `${id}-warning` : null,
              status?.state === "error" && status.message
                ? `${id}-error`
                : null,
            ]
              .filter(Boolean)
              .join(" ") || undefined
          }
          ariaInvalid={status?.state === "error"}
          onChange={(next) => {
            if (busy || disabled) return;
            setRequested(next);
            onChange(next);
          }}
        />
        <span className="skit-togglef__meta">
          {badge}
          <KitFieldStatus status={status} />
        </span>
      </div>
      {warning ? (
        <KitNote tone="warn" icon={<Info size={15} />} id={`${id}-warning`}>
          {warning}
        </KitNote>
      ) : null}
      <KitFieldError id={`${id}-error`} status={status} onRetry={onRetry} />
    </div>
  );
}

/**
 * UM NUMERO QUE GRAVA AO SAIR DO CAMPO (ou no Enter). O campo vazio vai como
 * `null` — `Number("")` e 0, e era 0 que a tela antiga gravava quando o dono
 * limpava o campo para digitar outro numero. Quem diz "o minimo e 1" e o
 * motor (`branch-settings-engine`), com a mesma regra do formulario generico.
 */
export function KitNumberField({
  field,
  label,
  description,
  warning,
  badge,
  value,
  min,
  max,
  unit,
  disabled,
  busy,
  status,
  onCommit,
  onRetry,
}: CommonProps & {
  value: number | null;
  min?: number;
  max?: number;
  unit?: string;
  onCommit: (value: number | null) => void;
}) {
  const id = useId();
  const [raw, setRaw] = useState(value === null ? "" : String(value));
  useEffect(() => setRaw(value === null ? "" : String(value)), [value]);
  const invalid = status?.state === "error";
  const describedBy =
    [
      description ? `${id}-hint` : null,
      warning ? `${id}-warning` : null,
      invalid ? `${id}-error` : null,
    ]
      .filter(Boolean)
      .join(" ") || undefined;

  function commit() {
    if (disabled || busy) return;
    const text = raw.trim();
    const next = text === "" ? null : Number(text);
    // Nada mudou e nada estava recusado: sair do campo nao e um pedido.
    if (next === value && !invalid) return;
    onCommit(next !== null && Number.isFinite(next) ? next : null);
  }

  return (
    <div
      className={`skit-numf${invalid ? " is-error" : ""}`}
      data-field={field}
      aria-busy={busy ? "true" : undefined}
    >
      <div className="skit-field__top">
        <label className="skit-field__label" htmlFor={id}>
          {label}
        </label>
        {badge}
        <KitFieldStatus status={status} />
      </div>
      {description ? (
        <p className="skit-field__hint" id={`${id}-hint`}>
          {description}
        </p>
      ) : null}
      <div className={`skit-inp${unit ? " skit-inp--suf" : ""}`}>
        <input
          id={id}
          type="number"
          inputMode="numeric"
          min={min}
          max={max}
          step={1}
          value={raw}
          disabled={disabled}
          readOnly={busy}
          aria-invalid={invalid || undefined}
          aria-describedby={describedBy}
          onChange={(event) => setRaw(event.target.value)}
          onBlur={commit}
          onKeyDown={(event) => {
            if (event.key !== "Enter") return;
            event.preventDefault();
            commit();
          }}
        />
        {unit ? (
          <span className="skit-inp__suf" aria-hidden="true">
            {unit}
          </span>
        ) : null}
      </div>
      {warning ? (
        <KitNote tone="warn" icon={<Info size={15} />} id={`${id}-warning`}>
          {warning}
        </KitNote>
      ) : null}
      <KitFieldError id={`${id}-error`} status={status} onRetry={onRetry} />
    </div>
  );
}
