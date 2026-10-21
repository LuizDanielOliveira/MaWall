import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import {
  OrdersTerminalPairDto,
  OrdersTerminalUpdateDto,
} from './payment-terminals-orders.controller';

describe('Orders setup input boundary', () => {
  it.each(['label', 'family', 'printOnTerminal', 'active', 'inService'])(
    'rejects null for %s instead of passing a database/trim error',
    async (key) => {
      expect(
        await validate(
          plainToInstance(OrdersTerminalUpdateDto, { [key]: null }),
        ),
      ).not.toHaveLength(0);
    },
  );
  it('allows clearing a home surface, but never trusts client readiness', async () => {
    expect(
      await validate(
        plainToInstance(OrdersTerminalUpdateDto, {
          homeSurface: null,
          inService: false,
        }),
      ),
    ).toHaveLength(0);
    expect(
      await validate(
        plainToInstance(OrdersTerminalUpdateDto, { inService: true }),
      ),
    ).not.toHaveLength(0);
  });
  it('requires a real family selection and a nonblank label', async () => {
    expect(
      await validate(
        plainToInstance(OrdersTerminalPairDto, {
          deviceId: 'TEST__LOCAL',
          family: 'MINI',
          label: '  ',
        }),
      ),
    ).toHaveLength(2);
    expect(
      await validate(
        plainToInstance(OrdersTerminalPairDto, {
          deviceId: 'TEST__LOCAL',
          family: 'SMART',
          label: 'Salao',
        }),
      ),
    ).toHaveLength(0);
  });
});
