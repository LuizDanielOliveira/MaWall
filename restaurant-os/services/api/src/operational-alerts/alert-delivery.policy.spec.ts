import { AlertSeverity } from '@prisma/client';
import {
  decidirEntrega,
  estaNoSilencio,
  minutosDoDiaNoFuso,
  type PoliticaDeEntrega,
} from './alert-delivery.policy';

/**
 * A decisao de ACORDAR UMA PESSOA, sob teste.
 *
 * Esta e a parte do sistema com o pior modo de falha assimetrico: errar para
 * mais vira ruido e a pessoa desliga o aviso — e ai o canal morre justamente
 * antes da emergencia que ele existia para cobrir. Errar para menos e o proprio
 * problema que a entrega veio resolver, so que com aparencia de resolvido.
 */

const PADRAO: PoliticaDeEntrega = {
  minSeverity: AlertSeverity.CRITICAL,
  quietHoursStart: null,
  quietHoursEnd: null,
};

describe('silencio noturno', () => {
  it('cobre a janela que CRUZA a meia-noite, que e o caso comum', () => {
    // 22h as 7h. Tratar isso como intervalo simples inverteria o resultado e
    // silenciaria o horario de movimento em vez da madrugada.
    const inicio = 22 * 60;
    const fim = 7 * 60;

    expect(estaNoSilencio(23 * 60, inicio, fim)).toBe(true); // 23h
    expect(estaNoSilencio(3 * 60, inicio, fim)).toBe(true); // 3h
    expect(estaNoSilencio(6 * 60 + 59, inicio, fim)).toBe(true); // 6h59
    expect(estaNoSilencio(7 * 60, inicio, fim)).toBe(false); // 7h em ponto
    expect(estaNoSilencio(20 * 60, inicio, fim)).toBe(false); // 20h, jantar
  });

  it('cobre a janela que NAO cruza a meia-noite', () => {
    const inicio = 14 * 60;
    const fim = 17 * 60;
    expect(estaNoSilencio(15 * 60, inicio, fim)).toBe(true);
    expect(estaNoSilencio(13 * 60, inicio, fim)).toBe(false);
    expect(estaNoSilencio(17 * 60, inicio, fim)).toBe(false);
  });

  it('sem janela configurada, nunca silencia', () => {
    expect(estaNoSilencio(3 * 60, null, null)).toBe(false);
    expect(estaNoSilencio(3 * 60, 60, null)).toBe(false);
    // Inicio igual ao fim seria uma janela de duracao zero; interpretar como
    // "o dia inteiro" silenciaria tudo por um erro de digitacao.
    expect(estaNoSilencio(3 * 60, 600, 600)).toBe(false);
  });
});

describe('decisao de interromper', () => {
  it('nao interrompe abaixo do limiar da filial', () => {
    const veredicto = decidirEntrega({
      severidade: AlertSeverity.WARNING,
      politica: PADRAO,
      minutosDoDia: 12 * 60,
      severidadeJaEntregue: null,
    });
    expect(veredicto).toEqual({ entregar: false, motivo: 'ABAIXO_DO_LIMIAR' });
  });

  it('interrompe quando a filial baixa o limiar', () => {
    const veredicto = decidirEntrega({
      severidade: AlertSeverity.WARNING,
      politica: { ...PADRAO, minSeverity: AlertSeverity.WARNING },
      minutosDoDia: 12 * 60,
      severidadeJaEntregue: null,
    });
    expect(veredicto).toEqual({ entregar: true });
  });

  it('NAO repete a mesma gravidade — repetir e o que faz a pessoa desligar', () => {
    const veredicto = decidirEntrega({
      severidade: AlertSeverity.CRITICAL,
      politica: PADRAO,
      minutosDoDia: 12 * 60,
      severidadeJaEntregue: AlertSeverity.CRITICAL,
    });
    expect(veredicto).toEqual({ entregar: false, motivo: 'JA_INTERROMPEU' });
  });

  it('interrompe de novo quando o alerta ESCALA — a situacao piorou', () => {
    const veredicto = decidirEntrega({
      severidade: AlertSeverity.CRITICAL,
      politica: { ...PADRAO, minSeverity: AlertSeverity.WARNING },
      minutosDoDia: 12 * 60,
      severidadeJaEntregue: AlertSeverity.WARNING,
    });
    expect(veredicto).toEqual({ entregar: true });
  });

  it('nao interrompe quando o alerta MELHORA de CRITICAL para WARNING', () => {
    const veredicto = decidirEntrega({
      severidade: AlertSeverity.WARNING,
      politica: { ...PADRAO, minSeverity: AlertSeverity.WARNING },
      minutosDoDia: 12 * 60,
      severidadeJaEntregue: AlertSeverity.CRITICAL,
    });
    expect(veredicto).toEqual({ entregar: false, motivo: 'JA_INTERROMPEU' });
  });

  it('o silencio noturno segura WARNING', () => {
    const veredicto = decidirEntrega({
      severidade: AlertSeverity.WARNING,
      politica: {
        minSeverity: AlertSeverity.WARNING,
        quietHoursStart: 22 * 60,
        quietHoursEnd: 7 * 60,
      },
      minutosDoDia: 3 * 60,
      severidadeJaEntregue: null,
    });
    expect(veredicto).toEqual({ entregar: false, motivo: 'SILENCIO_NOTURNO' });
  });

  /**
   * O teste que justifica a existencia do canal.
   *
   * Silencio serve para o dono nao receber aviso de mesa suja as 3h. Nao serve
   * para esconder que o caixa nao fechou. Um canal que promete avisar e cala na
   * pior hora e pior do que canal nenhum, porque cria confianca falsa.
   */
  it('o silencio noturno NAO engole CRITICAL', () => {
    const veredicto = decidirEntrega({
      severidade: AlertSeverity.CRITICAL,
      politica: {
        minSeverity: AlertSeverity.CRITICAL,
        quietHoursStart: 22 * 60,
        quietHoursEnd: 7 * 60,
      },
      minutosDoDia: 3 * 60,
      severidadeJaEntregue: null,
    });
    expect(veredicto).toEqual({ entregar: true });
  });
});

describe('hora no fuso da filial', () => {
  /**
   * O processo roda em UTC e o restaurante nao. Sem converter, uma janela de
   * silencio de 22h as 7h viraria 19h as 4h em Sao Paulo — silenciando o jantar
   * e acordando de madrugada, o oposto do que o dono pediu.
   */
  it('converte para o fuso da filial, e nao o do servidor', () => {
    // 2026-08-09T03:00:00Z = 00:00 em Sao Paulo (UTC-3).
    const instante = new Date('2026-08-09T03:00:00Z');
    expect(minutosDoDiaNoFuso(instante, 'America/Sao_Paulo')).toBe(0);
    expect(minutosDoDiaNoFuso(instante, 'UTC')).toBe(180);
  });

  it('a meia-noite vale ZERO, e nao 1440', () => {
    // `hour12: false` devolve "24" a meia-noite em alguns runtimes. Um valor de
    // 1440 nunca casaria com nenhuma janela e o silencio falharia calado.
    const meiaNoite = new Date('2026-08-09T00:00:00Z');
    expect(minutosDoDiaNoFuso(meiaNoite, 'UTC')).toBe(0);
  });
});
