import { useEffect, useState, type CSSProperties } from "react";
import { GUARDA_DO_POLEGAR_MS } from "./guarda-do-polegar";
import { semMovimento } from "./voo";

/*
 * O PAVIO DO DESFAZER (conceito 4.0 e 11): o Desfazer arma 300 ms depois da
 * acao (a guarda do polegar, nunca no pixel do botao que agiu) e vive 5 s,
 * com o pavio de 3 px correndo da direita para a esquerda (so `transform`,
 * linear). Sem movimento (reduzido ou modo leve) o pavio vira texto: o botao
 * diz "Desfazer (5s)" e conta os segundos que faltam. Uma chave nova (outra
 * gravacao) arma de novo.
 *
 * O TEMPO CONTA DA GRAVACAO (`desde`, a hora da entrada do historico), nao da
 * montagem: a linha que remonta (um para dois andares, a volta do produto, a
 * lista que recarrega) mostra so o que resta do pavio, com o atraso negativo
 * descontando o que ja passou (guia 6.2); a entrada mais velha que 5,3 s ja
 * nasce sem Desfazer. Sem `desde`, conta da montagem.
 * Comentario sem acento (catraca de i18n).
 */

/** Quanto o Desfazer vive depois de armado (regra da casa, nao um passo de movimento: nao ha token). */
export const VIDA_DO_DESFAZER_MS = 5000;

/** A vida do pavio para a folha (`animation-duration: var(--cdk-pavio)`). */
export const ESTILO_DO_PAVIO: CSSProperties = { ["--cdk-pavio" as string]: `${VIDA_DO_DESFAZER_MS}ms` };

/** O Desfazer de uma gravacao feita em `desde` ainda vive agora? */
function aindaVive(desde: number | undefined, agora: number): boolean {
  return desde === undefined || agora < desde + GUARDA_DO_POLEGAR_MS + VIDA_DO_DESFAZER_MS;
}

/**
 * O estilo do fio do pavio desenhado: a vida e, com `desde`, o atraso que
 * desconta o tempo que ja passou (negativo depois dos 300 ms da guarda). Lido
 * uma vez, quando o fio aparece: a animacao corre sozinha dali.
 */
export function estiloDoPavio(desde?: number): CSSProperties {
  if (desde === undefined) return ESTILO_DO_PAVIO;
  const atraso = Math.round(GUARDA_DO_POLEGAR_MS - (Date.now() - desde));
  return { ...ESTILO_DO_PAVIO, ["--cdk-pavio-atraso" as string]: `${atraso}ms` };
}

type EstadoDoPavio = { chave: string | number | null; armado: boolean; vivo: boolean };

export function usePavio(chave: string | number | null, desde?: number): { armado: boolean; vivo: boolean } {
  const [estado, setEstado] = useState<EstadoDoPavio>(() => ({ chave, armado: false, vivo: chave !== null && aindaVive(desde, Date.now()) }));
  useEffect(() => {
    if (chave === null) return;
    const agora = Date.now();
    const inicio = desde ?? agora;
    const armarEm = Math.max(0, inicio + GUARDA_DO_POLEGAR_MS - agora);
    const apagarEm = inicio + GUARDA_DO_POLEGAR_MS + VIDA_DO_DESFAZER_MS - agora;
    if (apagarEm <= 0) {
      setEstado({ chave, armado: false, vivo: false });
      return;
    }
    const armar = window.setTimeout(() => setEstado({ chave, armado: true, vivo: true }), armarEm);
    const apagar = window.setTimeout(() => setEstado({ chave, armado: false, vivo: false }), apagarEm);
    return () => {
      window.clearTimeout(armar);
      window.clearTimeout(apagar);
    };
  }, [chave, desde]);
  if (estado.chave !== chave) return { armado: false, vivo: chave !== null && aindaVive(desde, Date.now()) };
  return { armado: estado.armado, vivo: estado.vivo };
}

/**
 * Os segundos que faltam para o Desfazer sumir, contados so quando o pavio e
 * texto (sem movimento): "Desfazer (5s)", "(4s)"... Com movimento, o pavio
 * desenhado ja diz o tempo e o texto fica parado em 5. Com `desde`, conta da
 * gravacao (a linha que remontou diz o que resta).
 */
export function useSegundosDoPavio(chave: string | number | null, vivo: boolean, desde?: number): number {
  const total = Math.round(VIDA_DO_DESFAZER_MS / 1000);
  const [restam, setRestam] = useState(total);
  useEffect(() => {
    if (chave === null || !vivo || !semMovimento()) {
      setRestam(total);
      return;
    }
    const inicio = (desde ?? Date.now()) + GUARDA_DO_POLEGAR_MS;
    const contar = () => {
      const passou = Math.max(0, Date.now() - inicio);
      setRestam(Math.max(1, total - Math.floor(passou / 1000)));
    };
    contar();
    const relogio = window.setInterval(contar, 1000);
    return () => window.clearInterval(relogio);
  }, [chave, vivo, total, desde]);
  return restam;
}
