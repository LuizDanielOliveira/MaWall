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

  it('recusa null em todo campo, menos a cor do sistema', () => {
    const acceptedNull = fields.filter(
      (field) =>
        field !== 'accentColor' && errorsOf({ [field]: null }).join() !== field,
    );
    expect(acceptedNull).toEqual([]);
    expect(errorsOf({ accentColor: null })).toEqual([]);
    // A mensagem e a da regra do campo, como a de um valor errado.
    const [error] = validateSync(
      plainToInstance(UpdateBranchSettingsDto, { readyAuthority: null }),
    );
    expect(Object.keys(error?.constraints ?? {})).toEqual(['isIn']);
  });
});
