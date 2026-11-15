import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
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
