import { AlertSeverity } from '@prisma/client';

/**
 * A DECISAO de interromper alguem, separada do ATO de interromper.
 *
 * Tudo aqui e funcao pura: severidade, silencio noturno e escalada. Fica fora do
 * servico de propósito — e a parte que decide se um ser humano vai ser acordado
 * as 3h da manha, e essa parte precisa ser testavel sem banco, sem rede e sem
 * relogio de verdade.
 */

/** Ordem de gravidade: MENOR e mais grave. Espelha SEVERITY_ORDER do servico. */
const ORDEM: Record<AlertSeverity, number> = {
  [AlertSeverity.CRITICAL]: 0,
  [AlertSeverity.WARNING]: 1,
  [AlertSeverity.INFO]: 2,
};

export type PoliticaDeEntrega = {
  minSeverity: AlertSeverity;
  /** Minutos desde a meia-noite (0..1439), ou null quando nao ha silencio. */
  quietHoursStart: number | null;
  quietHoursEnd: number | null;
};

export type MotivoDeNaoEntregar =
  'ABAIXO_DO_LIMIAR' | 'SILENCIO_NOTURNO' | 'JA_INTERROMPEU';

export type VeredictoDeEntrega =
  { entregar: true } | { entregar: false; motivo: MotivoDeNaoEntregar };

export function estaNoSilencio(
  minutosDoDia: number,
  inicio: number | null,
  fim: number | null,
): boolean {
  if (inicio === null || fim === null) return false;
  if (inicio === fim) return false;
  // A janela CRUZA a meia-noite no caso comum (22h as 7h): inicio 1320, fim 420.
  // Tratar isso como intervalo simples inverteria o resultado e silenciaria
  // justamente o horario de movimento.
  if (inicio < fim) return minutosDoDia >= inicio && minutosDoDia < fim;
  return minutosDoDia >= inicio || minutosDoDia < fim;
}

/**
 * Decide se ESTE alerta interrompe ESTE destinatario agora.
 *
 * `severidadeJaEntregue` e a gravidade com que a pessoa ja foi interrompida por
 * este mesmo alerta. Repetir a mesma gravidade e ruido; ESCALAR de WARNING para
 * CRITICAL e informacao nova e interrompe de novo — a situacao piorou.
 *
 * SILENCIO NOTURNO NAO ENGOLE CRITICAL, e isso e deliberado. Silencio serve para
 * o dono nao receber aviso de mesa suja as 3h; nao serve para esconder que o
 * caixa nao fechou. Um canal que promete avisar e cala justamente na pior hora
 * seria pior do que nao existir, porque cria confianca falsa.
 */
export function decidirEntrega(params: {
  severidade: AlertSeverity;
  politica: PoliticaDeEntrega;
  minutosDoDia: number;
  severidadeJaEntregue: AlertSeverity | null;
}): VeredictoDeEntrega {
  const { severidade, politica, minutosDoDia, severidadeJaEntregue } = params;

  if (ORDEM[severidade] > ORDEM[politica.minSeverity]) {
    return { entregar: false, motivo: 'ABAIXO_DO_LIMIAR' };
  }

  if (
    severidadeJaEntregue !== null &&
    ORDEM[severidade] >= ORDEM[severidadeJaEntregue]
  ) {
    return { entregar: false, motivo: 'JA_INTERROMPEU' };
  }

  if (
    severidade !== AlertSeverity.CRITICAL &&
    estaNoSilencio(
      minutosDoDia,
      politica.quietHoursStart,
      politica.quietHoursEnd,
    )
  ) {
    return { entregar: false, motivo: 'SILENCIO_NOTURNO' };
  }

  return { entregar: true };
}

/**
 * Minutos desde a meia-noite NO FUSO DA FILIAL.
 *
 * Usar o fuso do servidor seria um erro silencioso: o processo roda em UTC e o
 * restaurante nao. Uma janela de silencio de 22h as 7h viraria 19h as 4h para
 * quem esta em Sao Paulo — silenciando o jantar e acordando de madrugada,
 * exatamente ao contrario do que o dono pediu.
 */
export function minutosDoDiaNoFuso(agora: Date, fusoIana: string): number {
  const formatador = new Intl.DateTimeFormat('en-US', {
    timeZone: fusoIana,
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
  const partes = formatador.formatToParts(agora);
  const hora = Number(partes.find((p) => p.type === 'hour')?.value ?? '0');
  const minuto = Number(partes.find((p) => p.type === 'minute')?.value ?? '0');
  // `hour12: false` devolve 24 a meia-noite em alguns runtimes; normalizar aqui
  // evita um minutosDoDia de 1440, que nunca casaria com nenhuma janela.
  return (hora % 24) * 60 + minuto;
}
