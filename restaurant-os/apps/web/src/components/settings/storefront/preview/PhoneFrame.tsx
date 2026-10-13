import {
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent,
  type ReactNode,
  type RefObject,
} from "react";

/*
 * O CELULAR: uma tela de 390x844 (o celular de referencia do gate da loja)
 * numa moldura de 410x864, escalada para caber na coluna sem rolar (SPEC §2).
 * A escala mora aqui; a tela por dentro e sempre a mesma, entao o que o dono
 * ve e o desenho da loja, e nao uma versao "encolhida".
 *
 * PONTOS CLICAVEIS (SPEC §7): todo trecho editavel tem `data-hot`. Com o mouse
 * em cima aparece o contorno tracejado com "✎ Rotulo"; o clique abre o painel
 * e a aba certos. E o terceiro caminho (depois do quadro e do indice), so de
 * mouse e toque: o celular nao entra na ordem do Tab.
 */
const FRAME_W = 410;
const FRAME_H = 864;

type Box = {
  left: number;
  top: number;
  width: number;
  height: number;
  label: string;
};

export function PhoneFrame({
  dark,
  style,
  label,
  children,
  screenRef,
  onHot,
}: {
  dark: boolean;
  style: CSSProperties | undefined;
  label: string;
  children: ReactNode;
  screenRef: RefObject<HTMLDivElement | null>;
  onHot: (panel: string, tab: string | null) => void;
}) {
  const stage = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(1);
  const [box, setBox] = useState<Box | null>(null);

  useLayoutEffect(() => {
    const node = stage.current;
    if (!node) return;
    const fit = () => {
      const next = Math.min(
        (node.clientWidth - 4) / FRAME_W,
        (node.clientHeight - 6) / FRAME_H,
        1,
      );
      setScale(next > 0.2 ? next : 1);
    };
    fit();
    if (typeof ResizeObserver !== "function") return;
    // A resize delivery must not synchronously resize its own layout tree.
    // Coalesce React updates into the next frame (including WebKit).
    let frame = 0;
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(fit);
    });
    observer.observe(node);
    return () => { observer.disconnect(); cancelAnimationFrame(frame); };
  }, []);

  function hotOf(target: EventTarget | null): HTMLElement | null {
    const screen = screenRef.current;
    const node = target as Element | null;
    if (!screen || typeof node?.closest !== "function") return null;
    const found = node.closest<HTMLElement>("[data-hot]");
    return found && screen.contains(found) ? found : null;
  }

  function onMove(event: PointerEvent<HTMLDivElement>) {
    const found = hotOf(event.target);
    const screen = screenRef.current;
    if (!found || !screen) {
      setBox(null);
      return;
    }
    const outer = screen.getBoundingClientRect();
    const rect = found.getBoundingClientRect();
    const next = {
      left: (rect.left - outer.left) / scale,
      top: (rect.top - outer.top) / scale,
      width: rect.width / scale,
      height: rect.height / scale,
      label: found.dataset.hotLabel ?? "",
    };
    setBox((current) =>
      current &&
      current.left === next.left &&
      current.top === next.top &&
      current.width === next.width &&
      current.label === next.label
        ? current
        : next,
    );
  }

  return (
    <div className="sfx-pvstage" ref={stage}>
      <div
        className="sfs-phone"
        style={{ transform: `translate(-50%, -50%) scale(${scale})` }}
        data-scale={scale.toFixed(3)}
      >
        <div
          className="sfs-phone__screen"
          onPointerMove={onMove}
          onPointerLeave={() => setBox(null)}
          onClick={(event) => {
            const found = hotOf(event.target);
            if (!found?.dataset.hot) return;
            onHot(found.dataset.hot, found.dataset.hotTab || null);
          }}
        >
          <div
            ref={screenRef}
            className={`sfs${dark ? " sfs--dark" : ""}`}
            style={style}
            role="img"
            aria-label={label}
          >
            {children}
          </div>
          {box ? (
            <div
              className={`sfs-hotbox${box.top < 64 ? " is-below" : ""}${box.top < 64 && box.top + box.height > 760 ? " is-inside" : ""}`}
              style={{
                left: box.left,
                top: box.top,
                width: box.width,
                height: box.height,
              }}
              aria-hidden="true"
            >
              <span>{`✎ ${box.label}`}</span>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
