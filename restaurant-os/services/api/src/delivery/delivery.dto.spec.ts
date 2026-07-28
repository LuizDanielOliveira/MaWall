import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import {
  CompleteDeliveryDto,
  ConfirmCourierReturnDto,
  CreateDeliveryDto,
  DeliveryConfigDto,
  DispatchDeliveryDto,
} from './delivery.dto';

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

  /**
   * O pino do mapa devolve o float inteiro do motor (13+ casas). Uma versão
   * anterior deste DTO limitava a 7 casas decimais e recusava esse valor com
   * "lat must be a number conforming to the specified constraints" — derrubando
   * justamente a saída que existe para quando o geocoder erra a porta.
   */
  it('aceita a coordenada com a precisao que o mapa devolve', async () => {
    const dto = plainToInstance(CreateDeliveryDto, {
      customerName: 'Marina Alves',
      address: 'Rua Augusta 900',
      lat: -23.5559123456789,
      lng: -46.6612987654321,
      items: [{ productId: 'product-1', qty: 1 }],
    });

    await expect(validate(dto)).resolves.toHaveLength(0);
  });

  it('recusa coordenada fora do planeta', async () => {
    const dto = plainToInstance(CreateDeliveryDto, {
      customerName: 'Marina Alves',
      address: 'Rua Augusta 900',
      lat: -120,
      lng: -46.66,
      items: [{ productId: 'product-1', qty: 1 }],
    });

    expect(await validate(dto)).not.toHaveLength(0);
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

  it('aceita somente uma das três rotas calculadas no despacho', async () => {
    const valid = plainToInstance(DispatchDeliveryDto, { routeIndex: 2 });
    const invalid = plainToInstance(DispatchDeliveryDto, { routeIndex: 7 });
    await expect(validate(valid)).resolves.toHaveLength(0);
    expect(await validate(invalid)).not.toHaveLength(0);
  });

  it('valida a baixa financeira feita na chegada ao cliente', async () => {
    const valid = plainToInstance(CompleteDeliveryDto, {
      paymentMethod: 'CASH',
      tenderedCents: 10000,
      proofNote: 'Recebido por Ana',
    });
    const invalidMethod = plainToInstance(CompleteDeliveryDto, {
      paymentMethod: 'PENDING',
      tenderedCents: 10000,
    });
    await expect(validate(valid)).resolves.toHaveLength(0);
    expect(await validate(invalidMethod)).not.toHaveLength(0);
  });

  it('impede quilometragem de retorno negativa', async () => {
    const valid = plainToInstance(ConfirmCourierReturnDto, {
      actualReturnMeters: 8400,
    });
    const invalid = plainToInstance(ConfirmCourierReturnDto, {
      actualReturnMeters: -1,
    });
    await expect(validate(valid)).resolves.toHaveLength(0);
    expect(await validate(invalid)).not.toHaveLength(0);
  });
});
