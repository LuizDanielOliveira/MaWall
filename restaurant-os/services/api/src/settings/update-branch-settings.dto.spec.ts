import { plainToInstance } from 'class-transformer';
import { getMetadataStorage, validateSync } from 'class-validator';
import { UpdateBranchSettingsDto } from './dto/update-branch-settings.dto';

/**
 * OS TRES CAMPOS DO PRONTO PELO TEMPO NA FRONTEIRA (15/11/2026).
 *
 * O banco tem CHECK com o mesmo vocabulario; o DTO recusa antes, com 400, para
 * que um valor errado nunca chegue a virar 23514 (500) na gravacao.
 */
function errorsOf(body: Record<string, unknown>): string[] {
  return validateSync(plainToInstance(UpdateBranchSettingsDto, body)).map(
    (error) => error.property,
  );
}

describe('UpdateBranchSettingsDto: pronto pelo tempo', () => {
  it('aceita os valores do vocabulario e a ausencia dos tres campos', () => {
    expect(errorsOf({})).toEqual([]);
    for (const readyAuthority of ['KITCHEN_SCREEN', 'TIME_CONFIRM']) {
      expect(errorsOf({ readyAuthority })).toEqual([]);
    }
    for (const readyClockCounter of [true, false]) {
      expect(errorsOf({ readyClockCounter })).toEqual([]);
    }
    for (const readyOverdueAlert of [
      'AT_DEADLINE',
      'AFTER_5',
      'AFTER_10',
      'OFF',
    ]) {
      expect(errorsOf({ readyOverdueAlert })).toEqual([]);
    }
    expect(
      errorsOf({
        readyAuthority: 'TIME_CONFIRM',
        readyClockCounter: true,
        readyOverdueAlert: 'AFTER_5',
        lateOrderThresholdMinutes: 30,
      }),
    ).toEqual([]);
  });

  it.each(['AUTO', 15, 'sim', 'kitchen_screen', ''])(
    'recusa readyAuthority = %p',
    (readyAuthority) => {
      expect(errorsOf({ readyAuthority })).toEqual(['readyAuthority']);
    },
  );

  it.each(['AUTO', 15, 'sim', 'AFTER_15', 'off'])(
    'recusa readyOverdueAlert = %p',
    (readyOverdueAlert) => {
      expect(errorsOf({ readyOverdueAlert })).toEqual(['readyOverdueAlert']);
    },
  );

  it.each(['AUTO', 15, 'sim', 1, 'true'])(
    'recusa readyClockCounter = %p',
    (readyClockCounter) => {
      expect(errorsOf({ readyClockCounter })).toEqual(['readyClockCounter']);
    },
  );
});

/**
 * NULL NAO E "NAO MEXE" (16/11/2026, H3b-2).
 *
 * Toda coluna desta tela e NOT NULL, menos a cor do sistema (null volta ao
 * coral). O `@IsOptional()` pulava as regras tambem com null, o servico o
 * mantinha e ele morria no update do Prisma: 500 por um corpo que a fronteira
 * tinha aceitado. Agora so a AUSENCIA pula as regras; null volta 400.
 */
describe('UpdateBranchSettingsDto: null', () => {
  const fields = [
    ...new Set(
      getMetadataStorage()
        .getTargetValidationMetadatas(UpdateBranchSettingsDto, '', true, false)
        .map((metadata) => metadata.propertyName),
    ),
  ];

  it('le os campos da tela inteira, inclusive os tres do pronto', () => {
    expect(fields).toEqual(
      expect.arrayContaining([
        'timezone',
        'lateOrderThresholdMinutes',
        'allowDirectReadyFromOpen',
        'showDeliveredTicketsInKds',
        'readyAuthority',
        'readyClockCounter',
        'readyOverdueAlert',
        'enableOperationalAlerts',
        'accentColor',
      ]),
    );
    expect(fields.length).toBeGreaterThan(50);
  });

  it('recusa null em todo campo, menos a cor do sistema (e o par do silencio, so junto)', () => {
    // Sozinho, null tambem e recusado no silencio do push: o par vai junto
    // (ver o bloco do push abaixo). A gravidade do push e NOT NULL: recusa.
    const acceptedNull = fields.filter(
      (field) =>
        field !== 'accentColor' && errorsOf({ [field]: null }).join() !== field,
    );
    expect(acceptedNull).toEqual([]);
    expect(errorsOf({ accentColor: null })).toEqual([]);
    expect(
      errorsOf({ alertQuietHoursStart: null, alertQuietHoursEnd: null }),
    ).toEqual([]);
    // A mensagem e a da regra do campo, como a de um valor errado.
    const [error] = validateSync(
      plainToInstance(UpdateBranchSettingsDto, { readyAuthority: null }),
    );
    expect(Object.keys(error?.constraints ?? {})).toEqual(['isIn']);
  });
});

/**
 * PUSH: GRAVIDADE MINIMA E SILENCIO NOTURNO (20/11/2026, app do dono S4).
 *
 * `alert-delivery.service.ts` le as tres colunas; ate aqui nenhuma rota as
 * gravava. O formato e o que `estaNoSilencio` entende: minutos desde a
 * meia-noite da filial (0..1439), os dois ou nenhum.
 */
describe('UpdateBranchSettingsDto: push', () => {
  it('ausentes, os tres nao pedem nada (o PATCH de outra aba segue igual)', () => {
    expect(errorsOf({ allowDiscounts: true })).toEqual([]);
    const dto = plainToInstance(UpdateBranchSettingsDto, {
      allowDiscounts: true,
    });
    // `undefined` e o que o servico descarta (`pickDefined`): nao vira coluna.
    expect([
      dto.alertDeliveryMinSeverity,
      dto.alertQuietHoursStart,
      dto.alertQuietHoursEnd,
    ]).toEqual([undefined, undefined, undefined]);
  });

  it.each(['INFO', 'WARNING', 'CRITICAL'])(
    'aceita a gravidade %p, do vocabulario do AlertSeverity',
    (alertDeliveryMinSeverity) => {
      expect(errorsOf({ alertDeliveryMinSeverity })).toEqual([]);
    },
  );

  it.each(['URGENT', 'critical', 'ERROR', '', 2, true, null])(
    'recusa a gravidade %p (inventada, minuscula, numero ou null na coluna NOT NULL)',
    (alertDeliveryMinSeverity) => {
      expect(errorsOf({ alertDeliveryMinSeverity })).toEqual([
        'alertDeliveryMinSeverity',
      ]);
    },
  );

  it.each([
    [22 * 60, 7 * 60, 'cruzando a meia-noite (22h as 7h)'],
    [13 * 60, 15 * 60, 'no mesmo dia'],
    [0, 1439, 'as pontas do dia'],
  ])('aceita o par %p -> %p (%s)', (start, end) => {
    expect(
      errorsOf({ alertQuietHoursStart: start, alertQuietHoursEnd: end }),
    ).toEqual([]);
  });

  it('aceita os dois null: desliga o silencio', () => {
    expect(
      errorsOf({ alertQuietHoursStart: null, alertQuietHoursEnd: null }),
    ).toEqual([]);
  });

  it.each([
    [{ alertQuietHoursStart: 1320 }, ['alertQuietHoursStart']],
    [{ alertQuietHoursEnd: 420 }, ['alertQuietHoursEnd']],
    [{ alertQuietHoursStart: null }, ['alertQuietHoursStart']],
    [{ alertQuietHoursEnd: null }, ['alertQuietHoursEnd']],
  ])(
    'recusa uma ponta sem a outra (a ponta velha do banco valeria): %p',
    (body, expected) => {
      expect(errorsOf(body)).toEqual(expected);
    },
  );

  it.each([
    [1320, null],
    [null, 420],
  ])(
    'recusa par meio nulo %p -> %p (ligado na tela, desligado no envio)',
    (start, end) => {
      expect(
        errorsOf({
          alertQuietHoursStart: start,
          alertQuietHoursEnd: end,
        }).sort(),
      ).toEqual(['alertQuietHoursEnd', 'alertQuietHoursStart']);
    },
  );

  it.each([
    [1440, 420, 'minuto 1440 nao existe'],
    [-1, 420, 'negativo'],
    [1320.5, 420, 'fracao'],
    ['22:00', '07:00', 'texto HH:MM (o envio le minutos)'],
    ['1320', '420', 'numero em texto'],
    [600, 600, 'inicio igual ao fim (o envio le como sem silencio)'],
  ])('recusa %p -> %p (%s)', (start, end) => {
    expect(
      errorsOf({ alertQuietHoursStart: start, alertQuietHoursEnd: end }).sort(),
    ).toEqual(['alertQuietHoursEnd', 'alertQuietHoursStart']);
  });

  it('a mensagem diz o formato, para a tela mostrar', () => {
    const [error] = validateSync(
      plainToInstance(UpdateBranchSettingsDto, { alertQuietHoursStart: 1320 }),
    );
    expect(Object.values(error?.constraints ?? {})).toEqual([
      expect.stringContaining('0 a 1439') as unknown,
    ]);
  });
});
