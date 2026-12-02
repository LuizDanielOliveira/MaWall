/**
 * CHAVE LIGA/DESLIGA, otimista (alvo de 56 x 48; trilha de 52 x 32).
 *
 *   <Switch checked={produto.ativo} label={`Vender ${nome}`}
 *     onChange={(next) => salvar(next)} busy={salvando} />
 *
 * OTIMISTA: o toque vira a chave na hora. Se `onChange` devolver uma
 * promessa, a chave mostra o novo estado ate ela terminar; recusada, volta
 * sozinha (o erro em frase e de quem usa, no proprio elemento). Sem
 * promessa, quem usa ja muda `checked` na hora (escrita otimista dele).
 * `busy` ignora o toque. A bolinha anda so por `transform`.
 */
import { useState } from "react";
import { cx } from "./layers";
import { Pressable } from "./Pressable";

export type SwitchProps = {
  checked: boolean;
  label: string;
  onChange: (next: boolean) => void | Promise<unknown>;
  busy?: boolean;
  disabled?: boolean;
  className?: string;
};

export function Switch({ checked, label, onChange, busy = false, disabled = false, className }: SwitchProps) {
  const [optimistic, setOptimistic] = useState<boolean | null>(null);
  const shown = optimistic ?? checked;
  const press = () => {
    const next = !shown;
    const result = onChange(next);
    if (result && typeof (result as Promise<unknown>).then === "function") {
      setOptimistic(next);
      (result as Promise<unknown>).then(
        () => setOptimistic(null),
        () => setOptimistic(null),
      );
    }
  };
  return (
    <Pressable
      role="switch"
      aria-checked={shown}
      aria-label={label}
      busy={busy || optimistic !== null}
      disabled={disabled}
      className={cx("dn-switch", className)}
      onPress={press}
    >
      <span className="dn-switch__track" aria-hidden="true">
        <span className="dn-switch__thumb" />
      </span>
    </Pressable>
  );
}
