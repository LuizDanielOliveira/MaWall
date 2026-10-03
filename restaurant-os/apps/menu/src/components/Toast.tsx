import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { prefersReducedMotion } from '../state/motion';
import {
  dismissToast,
  readToasts,
  subscribeToasts,
} from '../state/toasts';
import { Icon } from './Icon';
import { t } from '../strings';

/**
 * Quanto tempo o toast fica LEGÍVEL antes de começar a sair.
 *
 * 5 segundos: o suficiente para ler uma frase curta — e o bastante curto
 * para o aviso não virar mobília. (A janela antiga de 12s
 * existia porque o toast nascia ATRÁS da camada da sacola e passava metade da
 * vida invisível; com o empilhamento corrigido — z-index 70 sobre 60 — os 12s
 * viraram só espera.)
 */
const TOAST_LINGER_MS = 5_000;

/**
 * O TOAST — antes só o de desfazer, agora a família inteira (Rodada 2, B-02).
 *
 * A geometria, o z-70 e a coreografia são EXATAMENTE as do toast de desfazer
 * (`.shop-undo`, que continua na raiz da classe): entra deslizando de baixo
 * (`--store-dur-enter` + curva de chegada) e sai pelo mesmo caminho, mais
 * rápido. A saída precisa de JS porque o componente tem de CONTINUAR MONTADO
 * enquanto ela toca: o `is-leaving` troca os keyframes e um timer com a MESMA
 * duração lida do token faz o desmonte real. Movimento reduzido pula tudo.
 *
 * As variantes mudam só a VOZ: `ok` confirma (check, `role="status"`), `bad`
 * avisa falha (alerta, `role="alert"`). O dono do estado continua sendo quem
 * chamou; este componente só decide QUANDO avisar que a janela acabou.
 *
 * A VARIANTE `undo` SAIU EM 02/10/2026 (achado m19): o "Desfazer" da sacola foi
 * removido a pedido do dono em #408 e a remocao passou a ser anunciada na
 * regiao viva; o `UndoToast`, o botao de acao e a barra do tempo ficaram sem
 * ninguem que os montasse, viajando na entrada de toda Home.
 */
export function Toast({
  variant,
  message,
  onExpire,
}: {
  variant: 'ok' | 'bad';
  message: string;
  onExpire: () => void;
}) {
  const [leaving, setLeaving] = useState(false);
  const expireRef = useRef(onExpire);
  expireRef.current = onExpire;

  /*
   * O TOAST SEGUE O FOCO DA PESSOA, nao o do script (revisao de UX da R1, M1).
   * O titulo de cada tela tem `tabIndex={-1}` e recebe foco por codigo quando
   * ela monta; quando a tela de destino e um pedaco preguicoso, esse foco chega
   * DEPOIS do toast e o matava antes de pintar — "Sua conta foi excluida" e
   * "Senha nova salva" sumiam sem ninguem ver. Alvo com `tabindex="-1"` nao e
   * gesto de ninguem: so um toque real num controle dispensa o aviso.
   */
  useEffect(() => {
    const initialFocus = document.activeElement;
    const followFocus = (event: FocusEvent) => {
      const target = event.target;
      if (target !== initialFocus && target instanceof HTMLElement && target.matches('button, input, select, textarea, a[href], [tabindex]:not([tabindex="-1"]), [contenteditable="true"]')) expireRef.current();
    };
    document.addEventListener('focusin', followFocus);
    return () => document.removeEventListener('focusin', followFocus);
  }, []);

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
    }, TOAST_LINGER_MS);
    return () => {
      window.clearTimeout(linger);
      window.clearTimeout(exitTimer);
    };
  }, []);

  return (
    <div
      className={`shop-undo shop-toast is-${variant} shop-toast--passive${leaving ? ' is-leaving' : ''}`}
      // Falha interrompe (o gesto não deu certo); o resto informa.
      role={variant === 'bad' ? 'alert' : 'status'}
    >
      <Icon name={variant === 'ok' ? 'check' : 'alert'} />
      <span className="shop-toast__text">{message}</span>
    </div>
  );
}

/**
 * Monta a fila numa árvore. A `key` pelo `id` remonta o componente a cada
 * aviso novo — mesma razão do toast de desfazer: o relógio e a animação de
 * entrada recomeçam em vez de herdar a metade do anterior.
 */
export function ToastHost({ paused = false }: { paused?: boolean }) {
  const toasts = useSyncExternalStore(subscribeToasts, readToasts);
  const head = toasts[0];
  // Unmounting the current toast stops its clock, preserving the queue while a banner is visible.
  if (!head || paused) return null;
  return (
    <Toast
      key={head.id}
      variant={head.kind}
      message={head.message}
      onExpire={() => dismissToast(head.id)}
    />
  );
}

/**
 * A FAIXA OFFLINE GLOBAL (Rodada 2, B-01).
 *
 * Fixa no topo, por cima de tudo: perder a conexão muda o que TODA a página
 * consegue prometer, e um aviso enterrado no fluxo não protege quem está três
 * telas de rolagem abaixo. Quem monta é quem sabe se está offline (o App pelo
 * `useOnline`; a confirmação pelo estado que ela já tinha) — e o mesmo dono
 * põe `is-offline` na raiz `.shop`, que é o que empurra a pilha sticky para
 * baixo da faixa em vez de deixá-la coberta.
 */
export function OfflineBanner() {
  const bannerRef = useRef<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    const banner = bannerRef.current;
    const root = banner?.closest<HTMLElement>('.shop');
    if (!banner || !root) return;
    const previousHeight = root.style.getPropertyValue('--shop-offline-height');
    const previousPriority = root.style.getPropertyPriority('--shop-offline-height');
    const previousFlow = root.getAttribute('data-offline-flow');
    let previousMeasurement = '';
    const measure = () => {
      const height = banner.getBoundingClientRect().height;
      const viewportHeight = window.visualViewport?.height ?? window.innerHeight;
      const flow = height > viewportHeight * 0.4;
      const measurement = `${height}:${flow}`;
      if (measurement === previousMeasurement) return;
      previousMeasurement = measurement;
      root.style.setProperty('--shop-offline-height', `${height}px`);
      root.toggleAttribute('data-offline-flow', flow);
      // Scoped to this shop: fixed-footer consumers remeasure after a banner
      // appears, wraps or disappears, without observing a layout feedback loop.
      root.dispatchEvent(new Event('shop:offline-layout'));
    };
    measure();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    observer?.observe(banner);
    window.addEventListener('resize', measure);
    window.visualViewport?.addEventListener('resize', measure);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', measure);
      window.visualViewport?.removeEventListener('resize', measure);
      if (previousHeight) root.style.setProperty('--shop-offline-height', previousHeight, previousPriority);
      else root.style.removeProperty('--shop-offline-height');
      if (previousFlow !== null) root.setAttribute('data-offline-flow', previousFlow);
      else root.removeAttribute('data-offline-flow');
      root.dispatchEvent(new Event('shop:offline-layout'));
    };
  }, []);
  return (
    <div ref={bannerRef} className="shop-offline" role="alert">
      <Icon name="wifi-off" />
      <span>{t.offline.banner}</span>
    </div>
  );
}
