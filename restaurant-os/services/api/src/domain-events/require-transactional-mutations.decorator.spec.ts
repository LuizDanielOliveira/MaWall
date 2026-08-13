import { Controller, Get, Patch, Post } from '@nestjs/common';
import {
  REQUIRE_IDEMPOTENCY,
  RequireIdempotency,
} from './require-idempotency.decorator';
import { RequireTransactionalMutations } from './require-transactional-mutations.decorator';
import { SkipHttpIdempotency } from './skip-http-idempotency.decorator';
import { handlerOf } from '../testing/controller-metadata';

@RequireTransactionalMutations('proof.commands')
@Controller('proof')
class ProofController {
  @Get()
  read() {}

  @Post()
  create() {}

  @Patch(':id')
  updateRecord() {}

  @RequireIdempotency({ scope: 'proof.manual', receiptVersion: 3 })
  @Post('manual')
  manual() {}

  @SkipHttpIdempotency({
    reason: 'SIGNED_CALLBACK',
    justification:
      'Callback de prova possui autenticacao e deduplicacao especificas do protocolo.',
  })
  @Post('callback')
  callback() {}
}

describe('RequireTransactionalMutations', () => {
  it('adds one stable HTTP-owned policy to every unsafe non-exempt handler', () => {
    const prototype = ProofController.prototype;
    expect(
      Reflect.getMetadata(REQUIRE_IDEMPOTENCY, handlerOf(prototype, 'read')),
    ).toBeUndefined();
    expect(
      Reflect.getMetadata(REQUIRE_IDEMPOTENCY, handlerOf(prototype, 'create')),
    ).toEqual({
      scope: 'proof.commands.create',
      receiptVersion: 1,
      execution: 'http',
    });
    expect(
      Reflect.getMetadata(
        REQUIRE_IDEMPOTENCY,
        handlerOf(prototype, 'updateRecord'),
      ),
    ).toEqual({
      scope: 'proof.commands.update-record',
      receiptVersion: 1,
      execution: 'http',
    });
    expect(
      Reflect.getMetadata(
        REQUIRE_IDEMPOTENCY,
        handlerOf(prototype, 'callback'),
      ),
    ).toBeUndefined();
    expect(
      Reflect.getMetadata(REQUIRE_IDEMPOTENCY, handlerOf(prototype, 'manual')),
    ).toEqual({
      scope: 'proof.manual',
      receiptVersion: 3,
      execution: 'domain',
    });
  });
});
