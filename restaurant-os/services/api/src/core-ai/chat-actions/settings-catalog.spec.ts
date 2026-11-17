import {
  AI_EDITABLE_SETTINGS,
  normalizeSettingValue,
} from './settings-catalog';

/**
 * O QUE A SINAPSE NAO PODE PREPARAR PARA MUDAR (pronto pelo tempo, 15/11/2026).
 *
 * Os tres campos do pronto do pedido ficam fora do catalogo no primeiro corte:
 * trocar quem diz que o pedido ficou pronto muda a operacao da cozinha no
 * meio do turno. A afirmacao e sobre as CHAVES do catalogo, e nao sobre o
 * texto do cabecalho: se alguem acrescentar a linha, este teste reprova.
 */
const READY_FIELDS = [
  'readyAuthority',
  'readyClockCounter',
  'readyOverdueAlert',
] as const;

describe('catalogo de configuracoes da Sinapse: pronto pelo tempo', () => {
  it.each(READY_FIELDS)('%s nao esta no catalogo', (field) => {
    expect(Object.keys(AI_EDITABLE_SETTINGS)).not.toContain(field);
    expect(
      Object.prototype.hasOwnProperty.call(AI_EDITABLE_SETTINGS, field),
    ).toBe(false);
  });

  it.each(READY_FIELDS)('pedir para mudar %s e recusado pela ALI', (field) => {
    const result = normalizeSettingValue(field, 'TIME_CONFIRM');
    expect(result.ok).toBe(false);
    expect(result.ok ? '' : result.problem).toContain(
      'pode ser alterada pela ALI',
    );
  });

  it('o catalogo continua com os campos de producao que ja tinha', () => {
    // Controle: prova que a leitura das chaves funciona (um catalogo vazio
    // passaria nas afirmacoes de ausencia acima).
    expect(Object.keys(AI_EDITABLE_SETTINGS)).toEqual(
      expect.arrayContaining([
        'lateOrderThresholdMinutes',
        'enableOperationalAlerts',
      ]),
    );
  });
});
