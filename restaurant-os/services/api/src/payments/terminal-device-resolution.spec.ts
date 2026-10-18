import {
  resolveTerminalForCharge,
  type HandInput,
  type RouteInput,
  type TerminalCandidate,
} from './terminal-device-resolution';

/**
 * RES — a regra de escolha da maquininha, sem banco.
 *
 * O que estes casos protegem e o que o operador ve no chip: UM aparelho, ja
 * escolhido, com o motivo certo. Errar a escolha nao quebra nada na hora; faz
 * a conta da Mesa 4 acender a maquininha que esta na mao de outro garcom, e o
 * cliente dele encostar o cartao no valor errado.
 */

const AGORA = new Date('2026-10-16T20:41:00.000Z');
const EU = 'user-eu';
const MARIA = 'user-maria';

function smart(
  publicId: string,
  parcial: Partial<TerminalCandidate> = {},
): TerminalCandidate {
  return {
    publicId,
    readiness: 'READY',
    isDefault: false,
    homeSurface: null,
    holderUserId: null,
    heldAt: null,
    holdKind: null,
    floorAreaId: null,
    queueLength: 0,
    lastUsedByMeAt: null,
    ...parcial,
  };
}

function naMao(parcial: Partial<HandInput>): HandInput {
  return {
    now: AGORA,
    devices: [],
    livePublicId: null,
    chosenPublicId: null,
    userId: EU,
    surface: 'TABLE',
    stationPublicId: null,
    miniAvailable: false,
    ...parcial,
  };
}

function paraMandar(parcial: Partial<RouteInput>): RouteInput {
  return {
    now: AGORA,
    devices: [],
    livePublicId: null,
    chosenPublicId: null,
    tableWaiter: null,
    tableFloorAreaId: null,
    ...parcial,
  };
}

const HA_UMA_HORA = new Date(AGORA.getTime() - 3_600_000);
const HA_TREZE_HORAS = new Date(AGORA.getTime() - 13 * 3_600_000);

describe('resolveTerminalForCharge (RES)', () => {
  describe('modo na mao', () => {
    it('a cobranca viva da conta vence tudo, mesmo fora de servico', () => {
      expect(
        resolveTerminalForCharge(
          'hand',
          naMao({
            devices: [smart('a', { readiness: 'NEEDS_RESTART' }), smart('b')],
            livePublicId: 'a',
            chosenPublicId: 'b',
          }),
        ),
      ).toEqual({ publicId: 'a', why: 'LIVE' });
    });

    it('a escolha explicita vence a posse', () => {
      expect(
        resolveTerminalForCharge(
          'hand',
          naMao({
            devices: [
              smart('a', { holderUserId: EU, heldAt: HA_UMA_HORA }),
              smart('b'),
            ],
            chosenPublicId: 'b',
          }),
        ),
      ).toEqual({ publicId: 'b', why: 'CHOSEN' });
    });

    it('posse minha de menos de 12 h; posse vencida nao conta', () => {
      const devices = [
        smart('a', { holderUserId: EU, heldAt: HA_UMA_HORA }),
        smart('b'),
      ];
      expect(resolveTerminalForCharge('hand', naMao({ devices }))).toEqual({
        publicId: 'a',
        why: 'HELD_BY_ME',
      });
      expect(
        resolveTerminalForCharge(
          'hand',
          naMao({
            devices: [
              smart('a', { holderUserId: EU, heldAt: HA_TREZE_HORAS }),
              smart('b'),
            ],
          }),
        ),
      ).toBeNull();
    });

    it('posto da tela, depois posto da superficie', () => {
      const devices = [
        smart('salao', { homeSurface: 'FLOOR' }),
        smart('balcao', { homeSurface: 'COUNTER' }),
      ];
      expect(
        resolveTerminalForCharge(
          'hand',
          naMao({ devices, stationPublicId: 'balcao', surface: 'TABLE' }),
        ),
      ).toEqual({ publicId: 'balcao', why: 'STATION' });
      expect(
        resolveTerminalForCharge('hand', naMao({ devices, surface: 'SELL' })),
      ).toEqual({ publicId: 'balcao', why: 'SURFACE' });
      expect(
        resolveTerminalForCharge('hand', naMao({ devices, surface: 'WAITER' })),
      ).toEqual({ publicId: 'salao', why: 'SURFACE' });
    });

    it('a ultima que eu usei nas ultimas 12 h, depois a unica pronta', () => {
      expect(
        resolveTerminalForCharge(
          'hand',
          naMao({
            surface: null,
            devices: [
              smart('a', { lastUsedByMeAt: HA_UMA_HORA }),
              smart('b', { lastUsedByMeAt: HA_TREZE_HORAS }),
            ],
          }),
        ),
      ).toEqual({ publicId: 'a', why: 'LAST_USED' });
      expect(
        resolveTerminalForCharge(
          'hand',
          naMao({
            surface: null,
            devices: [smart('a'), smart('b', { readiness: 'NOT_PDV' })],
          }),
        ),
      ).toEqual({ publicId: 'a', why: 'ONLY' });
    });

    it('[S08] preferida ocupada, irma livre: FREE_SIBLING, do mesmo posto quando houver', () => {
      expect(
        resolveTerminalForCharge(
          'hand',
          naMao({
            devices: [
              smart('salao1', {
                readiness: 'BUSY',
                holderUserId: EU,
                heldAt: HA_UMA_HORA,
                homeSurface: 'FLOOR',
              }),
              smart('balcao', { homeSurface: 'COUNTER' }),
              smart('salao2', { homeSurface: 'FLOOR' }),
            ],
          }),
        ),
      ).toEqual({ publicId: 'salao2', why: 'FREE_SIBLING' });
    });

    it('[S08] sem irma livre, a preferida ocupada continua (a reserva responde 409 TERMINAL_BUSY)', () => {
      expect(
        resolveTerminalForCharge(
          'hand',
          naMao({
            devices: [
              smart('salao1', {
                readiness: 'BUSY',
                holderUserId: EU,
                heldAt: HA_UMA_HORA,
              }),
            ],
          }),
        ),
      ).toEqual({ publicId: 'salao1', why: 'HELD_BY_ME' });
    });

    it('[S09] empate: duas livres sem posse nem posto devolve nulo (a fileira abre)', () => {
      expect(
        resolveTerminalForCharge(
          'hand',
          naMao({ surface: null, devices: [smart('a'), smart('b')] }),
        ),
      ).toBeNull();
    });

    it('aparelho com outra pessoa so entra no empate, nunca e escolhido sozinho', () => {
      expect(
        resolveTerminalForCharge(
          'hand',
          naMao({
            surface: 'TABLE',
            devices: [
              smart('a', {
                homeSurface: 'FLOOR',
                holderUserId: MARIA,
                heldAt: HA_UMA_HORA,
              }),
            ],
          }),
        ),
      ).toBeNull();
    });

    it('nenhuma Smart pronta e Mini disponivel: MINI (o caso do dono hoje)', () => {
      expect(
        resolveTerminalForCharge(
          'hand',
          naMao({
            devices: [smart('a', { readiness: 'UNREACHABLE' })],
            miniAvailable: true,
          }),
        ),
      ).toEqual({ publicId: 'MINI', why: 'MINI' });
      expect(
        resolveTerminalForCharge(
          'hand',
          naMao({ devices: [], miniAvailable: false }),
        ),
      ).toBeNull();
    });
  });

  describe('modo mandar', () => {
    it('viva e escolhida primeiro; ocupada NAO vira irma (a mesa entra na fila)', () => {
      const devices = [
        smart('salao1', { readiness: 'BUSY', isDefault: true }),
        smart('salao2'),
      ];
      expect(
        resolveTerminalForCharge('route', paraMandar({ devices })),
      ).toEqual({ publicId: 'salao1', why: 'BRANCH_DEFAULT' });
      expect(
        resolveTerminalForCharge(
          'route',
          paraMandar({ devices, chosenPublicId: 'salao2' }),
        ),
      ).toEqual({ publicId: 'salao2', why: 'CHOSEN' });
    });

    it('a Smart do turno do garcom da mesa (posse SHIFT de garcom)', () => {
      expect(
        resolveTerminalForCharge(
          'route',
          paraMandar({
            devices: [
              smart('joao', {
                holderUserId: 'joao',
                heldAt: HA_UMA_HORA,
                holdKind: 'SHIFT',
              }),
              smart('padrao', { isDefault: true }),
            ],
            tableWaiter: { userId: 'joao', isWaiter: true },
          }),
        ),
      ).toEqual({ publicId: 'joao', why: 'TABLE_WAITER' });
    });

    it('[S86] o garcom da mesa sem Smart cai na Smart do setor, a de fila mais curta', () => {
      expect(
        resolveTerminalForCharge(
          'route',
          paraMandar({
            devices: [
              smart('varanda1', { floorAreaId: 'varanda', queueLength: 3 }),
              smart('varanda2', { floorAreaId: 'varanda', queueLength: 1 }),
              smart('padrao', { isDefault: true }),
            ],
            tableWaiter: { userId: 'joao', isWaiter: true },
            tableFloorAreaId: 'varanda',
          }),
        ),
      ).toEqual({ publicId: 'varanda2', why: 'TABLE_AREA' });
    });

    it('[S231] o caixa que abriu a mesa e segura a Smart do balcao (posse SELF) nao puxa a mesa', () => {
      const devices = [
        smart('balcao', {
          holderUserId: 'caixa',
          heldAt: HA_UMA_HORA,
          holdKind: 'SELF',
        }),
        smart('varanda1', { floorAreaId: 'varanda' }),
      ];
      expect(
        resolveTerminalForCharge(
          'route',
          paraMandar({
            devices,
            tableWaiter: { userId: 'caixa', isWaiter: true },
            tableFloorAreaId: 'varanda',
          }),
        ),
      ).toEqual({ publicId: 'varanda1', why: 'TABLE_AREA' });
      // Nem com posse de turno: quem abriu sem o papel de garcom nao e o garcom.
      expect(
        resolveTerminalForCharge(
          'route',
          paraMandar({
            devices: [
              smart('balcao', {
                holderUserId: 'caixa',
                heldAt: HA_UMA_HORA,
                holdKind: 'SHIFT',
              }),
              smart('varanda1', { floorAreaId: 'varanda' }),
            ],
            tableWaiter: { userId: 'caixa', isWaiter: false },
            tableFloorAreaId: 'varanda',
          }),
        ),
      ).toEqual({ publicId: 'varanda1', why: 'TABLE_AREA' });
    });

    it('sem Smart em servico: NONE (bandeja Sem maquininha), nunca nulo', () => {
      expect(
        resolveTerminalForCharge(
          'route',
          paraMandar({
            devices: [smart('a', { readiness: 'NOT_PDV', isDefault: true })],
          }),
        ),
      ).toEqual({ publicId: null, why: 'NONE' });
    });
  });
});
