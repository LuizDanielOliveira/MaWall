import { BadRequestException, ValidationPipe } from '@nestjs/common';
import { StoresPauseDto } from './stores.dto';

/**
 * O CORPO DO "PAUSAR TODAS" pelo mesmo pipe de `api.bootstrap.ts`
 * (`whitelist`, `forbidNonWhitelisted`, `transform`): o campo `partner` precisa
 * estar no DTO com validador, senao o pipe recusa o corpo com 400 antes de o
 * servico ver o pedido (D1: "Loja online" sem fechar o iFood).
 */
const pipe = new ValidationPipe({
  whitelist: true,
  forbidNonWhitelisted: true,
  transform: true,
});
const metadata = {
  type: 'body' as const,
  metatype: StoresPauseDto,
  data: '',
};
const validar = (corpo: unknown) => pipe.transform(corpo, metadata);

describe('o corpo de POST stores/pause', () => {
  it('aceita partner false e true; sem partner continua valendo', async () => {
    await expect(
      validar({ minutes: 30, target: 'main', partner: false }),
    ).resolves.toMatchObject({ minutes: 30, target: 'main', partner: false });
    await expect(validar({ minutes: 0, partner: true })).resolves.toMatchObject(
      { minutes: 0, partner: true },
    );
    const semCampo = (await validar({ minutes: 15 })) as StoresPauseDto;
    expect(semCampo.partner).toBeUndefined();
  });

  it('partner que nao e booleano e recusado; campo desconhecido tambem', async () => {
    for (const partner of ['false', 0, 'nao']) {
      await expect(validar({ minutes: 15, partner })).rejects.toBeInstanceOf(
        BadRequestException,
      );
    }
    await expect(
      validar({ minutes: 15, onlyOnline: true }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});
