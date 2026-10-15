import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { TicketQueryDto } from './ticket-query.dto';

describe('TicketQueryDto dashboard view', () => {
  it('accepts only the explicit dashboard view and preserves legacy queries', () => {
    for (const query of [
      {},
      { includeFinished: 'true' },
      { view: 'dashboard' },
    ]) {
      expect(validateSync(plainToInstance(TicketQueryDto, query))).toEqual([]);
    }
    for (const view of ['all', 'Dashboard', '', true, ['dashboard'], {}]) {
      expect(
        validateSync(plainToInstance(TicketQueryDto, { view })).some(
          (error) => error.property === 'view',
        ),
      ).toBe(true);
    }
  });
});
