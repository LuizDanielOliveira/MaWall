import { useEffect, useState } from 'react';
import type { ImageMeasurement } from './image-weight';

/**
 * A MEDICAO ACONTECE NO NAVEGADOR DE QUEM CADASTRA — e so podia ser ali.
 *
 * A alternativa obvia seria uma rota que buscasse a URL colada no servidor e
 * respondesse com o peso. Ela esta descartada de proposito: seria um servidor
 * fazendo requisicao para endereco arbitrario a mando de quem preenche o
 * formulario, que e a definicao de SSRF — o mesmo campo passaria a alcancar o
 * metadata da nuvem e qualquer coisa que so a rede interna enxerga. Medir aqui
 * nao adiciona alcance nenhum: o navegador do operador ja ia buscar essa foto
 * na previa, e e exatamente a mesma requisicao que o cliente fara depois.
 *
 * O QUE SE CONSEGUE LER, E O QUE NAO SE CONSEGUE. `naturalWidth` e
 * `naturalHeight` chegam sempre, mesmo de outro dominio — e por isso a
 * dimensao e o sinal principal. O PESO depende de o servidor da foto mandar
 * `Timing-Allow-Origin`, o que hospedagem de imagem quase nunca faz; sem ele o
 * navegador zera `transferSize` por privacidade. Zero ali significa "nao sei",
 * e este modulo devolve `null` em vez de repassar o zero adiante: um aviso que
 * anuncia "0 kB" para uma foto de 6 MB e pior que aviso nenhum.
 */

export type ImageProbeState =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'broken' }
  | { status: 'ready'; measurement: ImageMeasurement };

/**
 * Espera antes de sair buscando. O campo e digitado (ou colado e ajustado), e
 * medir a cada tecla dispararia um GET por caractere para o servidor de outra
 * pessoa. Meio segundo e o intervalo em que o endereco ja parou de mudar.
 */
const SETTLE_MS = 500;

/** So endereco absoluto vale medida — o resto o `<img>` nem tentaria buscar. */
function isProbeable(raw: string) {
  return /^https?:\/\/\S+$/i.test(raw);
}

function readTransferBytes(url: string): number | null {
  if (typeof performance === 'undefined') return null;
  if (typeof performance.getEntriesByType !== 'function') return null;

  const entries = performance.getEntriesByType(
    'resource',
  ) as PerformanceResourceTiming[];

  // De tras para frente: se o mesmo endereco foi buscado mais de uma vez, a
  // ultima entrada e a desta medicao.
  for (let index = entries.length - 1; index >= 0; index -= 1) {
    const entry = entries[index];
    if (entry.name !== url) continue;
    // `transferSize` conta o que passou na rede; `encodedBodySize` cobre o caso
    // de resposta vinda do cache, onde a transferencia foi zero mas o tamanho
    // do corpo continua conhecido. Zero nos dois = o navegador nao contou.
    const bytes = entry.transferSize || entry.encodedBodySize;
    return bytes > 0 ? bytes : null;
  }
  return null;
}

/**
 * Carrega o endereco num `<img>` fora da arvore e devolve o que der para medir.
 *
 * A foto vem do MESMO cache que a previa da tela usa, entao a medicao nao custa
 * um segundo download — e o tempo de carga sai realista na primeira vez, que e
 * quando ele interessa.
 */
export function useImageProbe(url: string): ImageProbeState {
  const [state, setState] = useState<ImageProbeState>({ status: 'idle' });
  const target = url.trim();

  useEffect(() => {
    if (!isProbeable(target)) {
      setState({ status: 'idle' });
      return;
    }

    setState({ status: 'loading' });
    let cancelled = false;
    let settle = 0;

    const timer = window.setTimeout(() => {
      const image = new Image();
      image.decoding = 'async';
      // O MESMO `referrerPolicy` da loja publica: medir nao pode contar ao dono
      // da foto de qual tela administrativa o endereco esta sendo cadastrado.
      image.referrerPolicy = 'no-referrer';

      image.onload = () => {
        if (cancelled) return;
        const width = image.naturalWidth;
        const height = image.naturalHeight;
        const source = image.src;
        // A entrada de resource timing pode ser enfileirada DEPOIS do `onload`.
        // Ler no proximo tick evita dizer "peso desconhecido" sobre uma foto
        // cujo peso o navegador sabia e ainda nao tinha publicado.
        settle = window.setTimeout(() => {
          if (cancelled) return;
          setState({
            status: 'ready',
            measurement: {
              width,
              height,
              bytes: readTransferBytes(source),
            },
          });
        }, 0);
      };

      image.onerror = () => {
        if (!cancelled) setState({ status: 'broken' });
      };

      image.src = target;
    }, SETTLE_MS);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      window.clearTimeout(settle);
    };
  }, [target]);

  return state;
}
