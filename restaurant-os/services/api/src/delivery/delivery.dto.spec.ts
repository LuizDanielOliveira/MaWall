import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CreateDeliveryDto, DeliveryConfigDto } from './delivery.dto';

describe('Delivery DTOs', () => {
  it('aceita um pedido válido e transforma os itens aninhados', async () => {
    const dto = plainToInstance(CreateDeliveryDto, {
      customerName: 'Marina Alves',
      phone: '11999999999',
      address: 'Rua das Flores, 123',
      items: [{ productId: 'product-1', qty: 2 }],
    });

    await expect(validate(dto)).resolves.toHaveLength(0);
  });

  it('rejeita quantidades abusivas ou não inteiras', async () => {
    const dto = plainToInstance(CreateDeliveryDto, {
      customerName: 'Marina Alves',
      address: 'Rua das Flores, 123',
      items: [{ productId: 'product-1', qty: 1000.5 }],
    });

    expect(await validate(dto)).not.toHaveLength(0);
  });

  it('limita a configuração de zonas a valores operacionais seguros', async () => {
    const dto = plainToInstance(DeliveryConfigDto, {
      maxKm: 10,
      zones: [{ maxKm: 3, feeCents: -1 }],
    });

    expect(await validate(dto)).not.toHaveLength(0);
  });
});
