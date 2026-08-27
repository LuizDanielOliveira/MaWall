import { useEffect, useRef, useState } from 'react';
import { prefersReducedMotion } from '../state/motion';
import { t } from '../strings';

/**
 * Quanto tempo o toast fica LEGÍVEL antes de começar a sair.
 *
 * 5 segundos: o suficiente para ler uma frase curta e tocar "Desfazer" — e o
 * bastante curto para o aviso não virar mobília. (A janela antiga de 12s
 * existia porque o toast nascia ATRÁS da camada da sacola e passava metade da
 * vida invisível; com o empilhamento corrigido — z-index 70 sobre 60 — os 12s
 * viraram só espera.)
 */
const UNDO_LINGER_MS = 5_000;

/**
 * O TOAST DE DESFAZER — a única saída de uma remoção, com coreografia própria.
 *
 * Entra deslizando de baixo (translateY(16px) + opacity, `--store-dur-enter` +
 * curva de chegada) e sai pelo mesmo caminho, mais rápido (`--store-dur-standard`
 * + curva de saída) — sair é mais rápido que entrar, como em toda a loja. A
 * saída precisa de JS porque o componente tem de CONTINUAR MONTADO enquanto
 * ela toca: o `is-leaving` troca os keyframes e um timer com a MESMA duração
 * lida do token faz o desmonte real. Movimento reduzido pula tudo: o toast
 * some no instante em que a janela vence.
 *
 * O dono do estado continua sendo o App (é ele quem restaura a linha); este
 * componente só decide QUANDO avisar que a janela acabou.
 */
export function UndoToast({
  message,
  onUndo,
  onExpire,
}: {
  message: string;
  onUndo: () => void;
  onExpire: () => void;
}) {
  const [leaving, setLeaving] = useState(false);
  const expireRef = useRef(onExpire);
  expireRef.current = onExpire;

  useEffect(() => {
    let exitTimer = 0;
    const linger = window.setTimeout(() => {
      // Preferência lida NA HORA da saída, não na montagem: quem ativou o
      // movimento reduzido no meio da janela não deve esperar uma animação
      // invisível.
      if (prefersReducedMotion()) {
        expireRef.current();
        return;
      }
      const duration = Number.parseFloat(
        getComputedStyle(document.documentElement).getPropertyValue(
          '--store-dur-standard',
        ),
      );
      if (!Number.isFinite(duration) || duration <= 0) {
        expireRef.current();
        return;
      }
      setLeaving(true);
      exitTimer = window.setTimeout(() => expireRef.current(), duration);
    }, UNDO_LINGER_MS);
    return () => {
      window.clearTimeout(linger);
      window.clearTimeout(exitTimer);
    };
  }, []);

  return (
    <div
      className={leaving ? 'shop-undo is-leaving' : 'shop-undo'}
      role="status"
    >
      <span>{message}</span>
      <button type="button" onClick={onUndo}>
        {t.cart.undo}
      </button>
    </div>
  );
}
