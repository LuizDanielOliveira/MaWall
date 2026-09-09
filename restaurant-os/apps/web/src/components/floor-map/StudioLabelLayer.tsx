import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useThree } from '@react-three/fiber';
import { Vector3 } from 'three';
import { hiddenLabelIds, type LabelBox } from './studio-label-layout';
import { EMPTY_STUDIO_LABEL_STATE, StudioLabelContext, type StudioLabelAnchor, type StudioLabelState } from './studio-label-context';

/**
 * A CAMADA QUE DECIDE QUAIS ROTULOS CABEM NA TELA.
 *
 * Cada rotulo continua sendo um <Html> preso ao seu objeto — quem move o
 * rotulo com a camera e o proprio drei, como antes. O que esta camada
 * acrescenta e a unica coisa que um rotulo sozinho nao consegue saber: se ele
 * esta por cima de outro.
 *
 * O calculo NAO roda por quadro. Roda quando a camera para, quando o zoom
 * muda e quando a lista de objetos muda — os tres momentos em que a resposta
 * pode mudar. Enquanto a mao arrasta, os rotulos de estacao somem inteiros:
 * eles sao ilegiveis em movimento de qualquer forma, e sumir e mais barato do
 * que reposicionar treze elementos absolutos a cada quadro.
 */

/** Quanto tempo depois do ultimo movimento a conta refaz (ms). */
const SETTLE_MS = 200;

export function StudioLabelLayer({ anchors, cameraKey, children }: { anchors: readonly StudioLabelAnchor[]; cameraKey: string; children: ReactNode }) {
  const camera = useThree((state) => state.camera);
  const size = useThree((state) => state.size);
  const controls = useThree((state) => state.controls) as { addEventListener?: (type: string, listener: () => void) => void; removeEventListener?: (type: string, listener: () => void) => void } | null;
  const [state, setState] = useState<StudioLabelState>(EMPTY_STUDIO_LABEL_STATE);
  const anchorsRef = useRef(anchors);
  anchorsRef.current = anchors;

  // Uma revisao que sobe quando a camera assenta. O efeito de calculo depende
  // dela em vez de depender da camera, que e um objeto mutavel: o three altera
  // a matriz no lugar, entao React nunca veria a mudanca.
  const [settled, setSettled] = useState(0);
  useEffect(() => {
    if (!controls?.addEventListener) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const settle = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        setState((previous) => (previous.moving ? { ...previous, moving: false } : previous));
        setSettled((revision) => revision + 1);
      }, SETTLE_MS);
    };
    const start = () => {
      setState((previous) => (previous.moving ? previous : { ...previous, moving: true }));
      clearTimeout(timer);
    };
    // `change` cobre a roda do mouse e os botoes de zoom, que nao emitem
    // `start`/`end`; `end` cobre o fim de um arrasto que terminou parado.
    controls.addEventListener('start', start);
    controls.addEventListener('change', settle);
    controls.addEventListener('end', settle);
    return () => {
      clearTimeout(timer);
      controls.removeEventListener?.('start', start);
      controls.removeEventListener?.('change', settle);
      controls.removeEventListener?.('end', settle);
    };
  }, [controls]);

  useEffect(() => {
    if (!size.width || !size.height) return;
    const point = new Vector3();
    const boxes: LabelBox[] = anchorsRef.current.map((anchor) => {
      point.set(anchor.world[0], anchor.world[1], anchor.world[2]).project(camera);
      return {
        id: anchor.id,
        x: (point.x * .5 + .5) * size.width,
        y: (-point.y * .5 + .5) * size.height,
        width: anchor.width,
        height: anchor.height,
        priority: anchor.priority,
        depth: point.z,
        // A folga de 20% deixa passar o rotulo cujo objeto esta na borda mas
        // cujo texto ainda entra na tela.
        offscreen: point.z > 1 || Math.abs(point.x) > 1.2 || Math.abs(point.y) > 1.2,
      };
    });
    const hidden = hiddenLabelIds(boxes);
    setState((previous) => {
      if (previous.hidden.size === hidden.size && [...hidden].every((id) => previous.hidden.has(id))) return previous;
      return { ...previous, hidden };
    });
    // `cameraKey` cobre o que os controles NAO avisam: o CameraFit
    // escreve `camera.zoom` direto (botoes de zoom, troca de sala, foco num
    // objeto) e o OrbitControls nao emite evento nenhum nesses casos.
  }, [anchors, camera, size.width, size.height, settled, cameraKey]);

  return <StudioLabelContext.Provider value={state}>{children}</StudioLabelContext.Provider>;
}
