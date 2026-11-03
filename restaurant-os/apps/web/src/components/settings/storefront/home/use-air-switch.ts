import { useEffect, useRef, useState } from "react";
import { useStorefrontEngine } from "../engine-context";
import { hasStoreAddress } from "../signals";

/*
 * A CHAVE "LOJA NO AR" DO INICIO (computador e celular), num lugar so.
 *
 * Desligar e a unica chave da aba que zera as vendas: a pergunta aparece no
 * proprio heroi, com o foco em "Manter no ar" (SPEC §10), e so o "Tirar do
 * ar" grava. Ligar nao pergunta — ligar nao tira venda de ninguem. A gravacao
 * passa pelo motor (`update`), a mesma fila de todo campo da aba; a chave
 * mostra o que esta GRAVADO, nunca o clique.
 */
export function useAirSwitch() {
  const engine = useStorefrontEngine();
  const [asking, setAsking] = useState(false);
  const keep = useRef<HTMLButtonElement>(null);
  const enabled = engine.data.enabled;
  useEffect(() => {
    if (asking) keep.current?.focus();
  }, [asking]);
  // Se a loja saiu do ar por outro caminho (painel Situacao, outra aba), a
  // pergunta perdeu o sentido.
  useEffect(() => {
    if (!enabled) setAsking(false);
  }, [enabled]);
  return {
    enabled,
    asking,
    keep,
    disabled:
      !engine.canManage ||
      engine.update.isPending ||
      !hasStoreAddress(engine.data),
    onToggle(value: boolean) {
      if (!value) {
        setAsking(true);
        return;
      }
      engine.update.mutate({ enabled: true });
    },
    confirmOff() {
      setAsking(false);
      engine.update.mutate({ enabled: false });
    },
    cancel() {
      setAsking(false);
    },
  };
}
