import { useLayoutEffect, useRef } from 'react';
import { prefersReducedMotion } from './motion.ts';

/**
 * O INDICADOR QUE DESLIZA — a mecanica do segmented, em um lugar so.
 *
 * Ela nasceu dentro do seletor de modalidade e passou a ser precisa duas vezes
 * quando o agendamento ("Para agora" / "Agendar") pediu o mesmo controle no
 * mesmo formulario. Duas copias seriam duas mecanicas para manter em par, e a
 * primeira divergencia apareceria no escuro ou no movimento reduzido — onde
 * ninguem olha duas vezes.
 *
 * O QUE FICA DE FORA E DE PROPOSITO: o `<fieldset>`, a `<legend>` e os radios
 * nativos continuam escritos em cada tela. Nao e duplicacao por descuido — a
 * semantica de escolha e o que o contrato de acessibilidade prova LENDO cada
 * arquivo (`pub03-contract.test.mjs`), e uma tela que delegasse o proprio
 * `type="radio"` a outro modulo passaria a poder perde-lo sem nenhum teste
 * vermelho. O que se compartilha aqui e so a animacao.
 *
 * O indicador viaja por WAAPI com duracao e curva lidas DOS TOKENS na hora
 * (`--store-dur-standard` + `--store-ease-spring` — spring so em entrada e so
 * em transform, e chegar ao lado escolhido e uma entrada), e
 * `prefersReducedMotion()` e consultado no momento da troca: quem pediu
 * movimento reduzido ve o indicador TROCAR de lado, nao viajar.
 *
 * Layout effect, e nao effect: o primeiro posicionamento precisa acontecer
 * antes da pintura, ou o indicador pisca ausente.
 */
export function useSegmentThumb(
  selectedIndex: number,
  /**
   * Quantas opcoes o trilho tem AGORA.
   *
   * Ele e dependencia e nao enfeite: quando a loja responde e a modalidade
   * unica vira duas, o trilho nasce numa pintura em que `selectedIndex` nao
   * mudou — sem este segundo gatilho o efeito nao rodaria, e o indicador
   * ficaria invisivel num controle que ja aceita toque.
   */
  optionCount: number,
) {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const thumbRef = useRef<HTMLElement | null>(null);
  /** O ultimo destino do indicador — o "de onde" da proxima viagem. */
  const thumbFrom = useRef<string | null>(null);

  useLayoutEffect(() => {
    const track = trackRef.current;
    const thumb = thumbRef.current;
    // No colapso para frase unica o trilho nem monta.
    if (!track || !thumb) return;
    if (selectedIndex < 0) {
      // Valor fora do conjunto autoritativo: sem selecao nao ha indicador —
      // e ele esquece o "de onde" para nao reaparecer viajando.
      thumb.style.opacity = '0';
      thumbFrom.current = null;
      return;
    }
    const next = `translateX(${selectedIndex * 100}%)`;
    const previous = thumbFrom.current;
    thumb.style.opacity = '1';
    thumb.style.transform = next;
    thumbFrom.current = next;
    if (!previous || previous === next || prefersReducedMotion()) return;
    if (typeof thumb.animate !== 'function') return;
    const styles = getComputedStyle(track);
    const duration = Number.parseFloat(
      styles.getPropertyValue('--store-dur-standard'),
    );
    const easing = styles.getPropertyValue('--store-ease-spring').trim();
    // Sem token legivel nao ha numero inventado: o indicador apenas troca.
    if (!Number.isFinite(duration) || duration <= 0 || !easing) return;
    thumb.animate([{ transform: previous }, { transform: next }], {
      duration,
      easing,
    });
  }, [selectedIndex, optionCount]);

  return { trackRef, thumbRef };
}
