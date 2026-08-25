/**
 * QUANTAS FILIAIS PODEM RECEBER PIX DE UM CLIENTE ANONIMO AGORA.
 *
 * O Pix do link publico tem DUAS chaves em serie: a capacidade de release
 * (`PUBLIC_PIX_ONLINE`, global) e `BranchSettings.publicOrderOnlinePixMode`
 * (coluna por filial, default `DISABLED`). Enquanto a primeira era parede, a
 * segunda nao importava — e por isso ninguem olhava para ela.
 *
 * POR QUE ISTO EXISTE. Ao derrubar a parede como canario em 25/08/2026, a
 * conferencia manual da producao achou UMA filial em `OFFERED`, com 2 links no
 * ar e nao pausada: alguem a configurara atras da parede, sem efeito nenhum na
 * epoca, e ninguem se lembrava. No minuto do deploy aquela vitrine passaria a
 * oferecer Pix a cliente real. Foi fechada a mao antes do merge.
 *
 * Conferencia manual nao se repete sozinha. Este medidor existe para que a
 * pergunta "o canario expoe alguem?" tenha resposta a qualquer hora, sem
 * ninguem lembrar de perguntar — e para que REABRIR uma filial deixe rastro
 * numerico, ja que o gesto e um radio numa tela de configuracao, sem deploy e
 * sem revisao de codigo.
 *
 * Estado em nivel de MODULO pelo mesmo motivo do contador de vereditos do
 * callback: quem mede e um monitor com timer, quem renderiza e o
 * MetricsService, e acoplar um ao outro inverteria a dependencia. O
 * MetricsService LE daqui.
 *
 * `null` e um valor com significado proprio e NAO deve virar zero: quer dizer
 * "ainda nao medido" (o monitor esta desligado, ou nao rodou o primeiro ciclo).
 * Zero quer dizer "medido, e nenhuma filial esta aberta". Confundir os dois
 * transformaria um medidor ausente em um alivio falso, que e exatamente o
 * problema que este arquivo existe para nao ter.
 */
export interface PublicPixExposure {
  /** Filiais com `publicOrderOnlinePixMode` diferente de `DISABLED`. */
  branches: number;
  /** Tenants distintos aos quais essas filiais pertencem. */
  tenants: number;
  /** Milissegundos desde a Epoch da medicao, para detectar medidor parado. */
  measuredAtMs: number;
}

let ultimaMedicao: PublicPixExposure | null = null;

export function recordPublicPixExposure(exposure: PublicPixExposure): void {
  ultimaMedicao = exposure;
}

export function readPublicPixExposure(): PublicPixExposure | null {
  return ultimaMedicao;
}

/** Apenas para specs: devolve ao estado "nunca medido". */
export function resetPublicPixExposure(): void {
  ultimaMedicao = null;
}
