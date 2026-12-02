/**
 * SELETOR DE 2 OU 3 OPCOES, com o realce que desliza ate a escolhida.
 *
 *   <Segmented
 *     label={t("owner.today.where.segment")}           // nome do grupo (leitor de tela)
 *     value={mode}
 *     onChange={setMode}
 *     options={[{ value: "canal", label: "Por canal" }, { value: "marca", label: "Por marca" }]}
 *   />
 *   // com contagem: { value: "abertos", label: "Abertos", count: 3 } -> "3 Abertos"
 *
 * Cada botao tem a altura INTEIRA da trilha (48 px; a sonda cobra >= 44) e as
 * colunas sao iguais. O texto nao quebra: com 3 opcoes, rotulos curtos.
 */
import type { CSSProperties, ReactNode } from "react";

export type SegmentedOption<T extends string> = {
  value: T;
  label: ReactNode;
  count?: number;
};

export function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
  className,
}: {
  label: string;
  value: T;
  options: readonly SegmentedOption<T>[];
  onChange: (value: T) => void;
  className?: string;
}) {
  const index = Math.max(
    0,
    options.findIndex((option) => option.value === value),
  );
  const style = {
    "--ow-seg-n": options.length,
    "--ow-seg-i": index,
  } as CSSProperties;
  return (
    <div
      className={className ? `ow-seg ${className}` : "ow-seg"}
      role="group"
      aria-label={label}
      style={style}
      data-ow-segmented=""
      data-ow-equal="segmented"
      data-ow-equal-width=""
    >
      <span className="ow-seg__thumb" aria-hidden="true" />
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          className="ow-seg__btn"
          aria-pressed={option.value === value}
          onClick={() => {
            if (option.value !== value) onChange(option.value);
          }}
        >
          {option.count !== undefined ? <b>{option.count}</b> : null}
          <span>{option.label}</span>
        </button>
      ))}
    </div>
  );
}
