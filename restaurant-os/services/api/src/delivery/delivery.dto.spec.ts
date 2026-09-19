import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { ValidationPipe } from '@nestjs/common';
import {
  CompleteDeliveryDto,
  ConfirmCourierReturnDto,
  CreateDeliveryDto,
  DeliveryAddressDto,
  DeliveryConfigDto,
  DeliveryQuoteDto,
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

  /**
   * O ENSAIO DE ROTA GANHOU UM CAMPO, E A TELA DO ENDERECO DA LOJA NAO.
   *
   * `DeliveryAddressDto` e o corpo de DUAS rotas: a cotacao e `POST
   * /delivery/location`, que grava o endereco da propria filial. O pipe global
   * roda com `whitelist` e `forbidNonWhitelisted`: o que a classe declara
   * passa, o que ela nao declara e RECUSADO com 400.
   *
   * Se `courierId` tivesse sido acrescentado na classe compartilhada — o
   * atalho obvio, de uma linha — `/delivery/location` passaria a aceitar em
   * silencio um campo que ele nao le e nunca vai ler. Este teste roda o pipe
   * com a MESMA configuracao do servidor de verdade e prova que a recusa
   * continua de pe do outro lado.
   */
  it('so o ensaio aceita o entregador; o endereco da loja continua recusando', async () => {
    const pipe = new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    });
    const corpo = {
      address: 'Rua das Flores, 123',
      lat: -23.5015,
      lng: -47.4526,
      courierId: 'courier-1',
    };

    await expect(
      pipe.transform(corpo, {
        type: 'body',
        metatype: DeliveryAddressDto,
      }),
    ).rejects.toThrow();

    const aceito = (await pipe.transform(corpo, {
      type: 'body',
      metatype: DeliveryQuoteDto,
    })) as DeliveryQuoteDto;
    expect(aceito.courierId).toBe('courier-1');
    // E o que a classe de cima ja fazia continua chegando inteiro.
    expect(aceito.lat).toBe(-23.5015);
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
