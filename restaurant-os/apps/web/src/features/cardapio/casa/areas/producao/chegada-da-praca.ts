import { useEffect, type RefObject } from "react";
import type { CasaChegada } from "../../casa-contexto";
import { semMovimento } from "../../movimento/voo";
import type { BandejaDaProducao } from "./perguntas";

/*
 * A CHEGADA NUMA PRACA (a busca do cardapio, grupo PRACAS): o foco
 * "producao.nome:ID" e o campo Nome da cabeca aberta daquela praca. A casa ja
 * foca o campo quando ele aparece (`focarCampo`, que espera o campo nascer);
 * daqui saem as duas coisas que so a area sabe fazer:
 *   - abrir a cabeca da praca pedida (o Nome so existe com ela aberta);
 *   - trazer a bandeja dela a vista (`[data-praca=ID]`, do comeco), seca no
 *     movimento reduzido e no modo leve (`semMovimento`).
 * Cada chegada abre uma vez: fechar a cabeca depois e escolha da pessoa, e a
 * releitura dos dados nao a reabre, nem a arvore que remonta com a mesma
 * chegada (a largura que cruza o celular). A chegada nova (o mesmo resultado tocado
 * de novo, com a area ja na tela) abre de novo. Praca que nao existe (ou que
 * ainda nao chegou do servidor) espera; outra chegada nao pede nada.
 * Comentario sem acento (catraca de i18n).
 */

export const PREFIXO_DO_NOME_DA_PRACA = "producao.nome:";

/** A praca que o foco da chegada pede ("producao.nome:ID"), ou null. */
export function pracaDoFoco(foco: string | null): string | null {
  if (!foco?.startsWith(PREFIXO_DO_NOME_DA_PRACA)) return null;
  const id = foco.slice(PREFIXO_DO_NOME_DA_PRACA.length);
  return id || null;
}

/*
 * As chegadas ja atendidas, no modulo (o padrao do CHEGADAS_LIDAS de
 * inicio/use-acabou.ts): a arvore que remonta (a largura que troca o palco
 * pelo celular, ou o contrario) nao atende de novo a mesma chegada. Marcada so
 * dentro do quadro de animacao: no modo estrito, o efeito que roda duas vezes
 * ainda rola.
 */
const PRACAS_ATENDIDAS = new WeakSet<CasaChegada>();

/**
 * Abre a praca que a chegada pede (`abrir(ID)`, estavel: o `setAberta` da
 * area) e rola ate a bandeja dela dentro de `quadro`. O palco e o celular
 * usam o mesmo.
 */
export function useChegadaDaPraca(chegada: CasaChegada, bandejas: readonly BandejaDaProducao[], abrir: (id: string) => void, quadro: RefObject<HTMLElement | null>): void {
  const pedida = pracaDoFoco(chegada.foco);
  const existe = pedida !== null && bandejas.some((bandeja) => bandeja.tipo === "praca" && bandeja.id === pedida);
  useEffect(() => {
    if (pedida === null || !existe || PRACAS_ATENDIDAS.has(chegada)) return;
    abrir(pedida);
    const vez = window.requestAnimationFrame(() => {
      PRACAS_ATENDIDAS.add(chegada);
      const bandeja = [...(quadro.current?.querySelectorAll<HTMLElement>("[data-praca]") ?? [])].find((item) => item.dataset.praca === pedida);
      bandeja?.scrollIntoView({ block: "start", inline: "nearest", behavior: semMovimento() ? "auto" : "smooth" });
    });
    return () => window.cancelAnimationFrame(vez);
  }, [chegada, pedida, existe, abrir, quadro]);
}
