import { BadRequestException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { DeliveryAddressDto, CreateDeliveryDto } from './delivery.dto';
import { DeliveryController } from './delivery.controller';
import { DeliveryService } from './delivery.service';
import { DEFAULT_DELIVERY_CONFIG } from './delivery-zones';

const PIN = { lat: -23.5011, lng: -47.4577 };
const ADDRESS = 'Rua da Prova, 123B, casa 2 — Sorocaba/SP';

function setup() {
  const branch = {
    latitude: null,
    longitude: null,
    deliveryConfig: DEFAULT_DELIVERY_CONFIG,
  };
  const update = jest.fn().mockResolvedValue({});
  const geocode = jest.fn().mockResolvedValue({
    lat: -23.51,
    lng: -47.45,
    label: 'Rua da Prova',
    city: 'Sorocaba',
    state: 'SP',
    precisionMeters: 150,
  });
  const createDelivery = jest.fn(
    (input: {
      data: { addressLine: string; latitude: number; longitude: number };
    }) => Promise.resolve(input.data),
  );
  const createOrder = jest.fn(
    async (
      _actor: unknown,
      _input: unknown,
      extend: (tx: never, order: never) => Promise<unknown>,
    ) => ({
      extension: await extend(
        { deliveryOrder: { create: createDelivery } } as never,
        {
          orderId: 'o',
          code: 'D1',
          totalCents: 100,
          lines: [{ name: 'Produto', quantity: 1 }],
        } as never,
      ),
    }),
  );
  const service = new DeliveryService(
    {
      branch: { findFirst: jest.fn().mockResolvedValue(branch), update },
    } as never,
    {} as never,
    { geocode } as never,
    {} as never,
    { create: createOrder } as never,
    {} as never,
    {} as never,
    {} as never,
  );
  return { service, update, geocode, createDelivery };
}

describe('street, house number and confirmed point survive the backend', () => {
  it('the location controller forwards the point already accepted by its DTO', async () => {
    const setLocation = jest.fn().mockResolvedValue({});
    const controller = new DeliveryController({ setLocation } as never);
    await controller.setLocation({ tenantId: 't', branchId: 'b' } as never, {
      address: ADDRESS,
      ...PIN,
    });
    expect(setLocation).toHaveBeenCalledWith('t', 'b', ADDRESS, PIN);
  });

  it('the store pin wins over a geocoder result and preserves the typed house number', async () => {
    const { service, update } = setup();
    const saved = await service.setLocation('t', 'b', ADDRESS, PIN);
    expect(saved).toMatchObject({ ...PIN, addressLabel: ADDRESS });
    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          latitude: PIN.lat,
          longitude: PIN.lng,
          addressLabel: ADDRESS,
        }) as unknown,
      }),
    );
  });

  it('a confirmed store point survives a geocoder outage', async () => {
    const { service, geocode } = setup();
    geocode.mockRejectedValue(new Error('network timeout'));
    await expect(
      service.setLocation('t', 'b', ADDRESS, PIN),
    ).resolves.toMatchObject({ ...PIN, addressLabel: ADDRESS });
  });

  it('automatic quote location cannot replace the customer address with a street label', async () => {
    const { service } = setup();
    await expect(service.quote('t', 'b', ADDRESS)).resolves.toMatchObject({
      label: ADDRESS,
      precisionMeters: 150,
    });
  });

  it('quoting a supplied point neither moves it nor geocodes it again', async () => {
    const { service, geocode } = setup();
    await expect(service.quote('t', 'b', ADDRESS, PIN)).resolves.toMatchObject({
      ...PIN,
      label: ADDRESS,
      precisionMeters: null,
    });
    expect(geocode).not.toHaveBeenCalled();
  });

  it.each([null, PIN])(
    'persists the typed house number and selected coordinates in the order (%p)',
    async (point) => {
      const { service, createDelivery } = setup();
      await service.create({ tenantId: 't', branchId: 'b' } as never, {
        customerName: 'Cliente',
        address: ADDRESS,
        ...(point ?? {}),
        items: [{ productId: 'p', qty: 1 }],
      });
      expect(createDelivery).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            addressLine: ADDRESS,
            latitude: point?.lat ?? -23.51,
            longitude: point?.lng ?? -47.45,
          }) as unknown,
        }),
      );
    },
  );

  it.each([DeliveryAddressDto, CreateDeliveryDto])(
    'rejects incomplete coordinate pairs in %p before controller fallback',
    async (Dto) => {
      for (const partial of [
        { lat: PIN.lat },
        { lng: PIN.lng },
        { lat: PIN.lat, lng: null },
      ]) {
        const dto = plainToInstance(Dto, {
          address: ADDRESS,
          customerName: 'Cliente',
          items: [{ productId: 'p', qty: 1 }],
          ...partial,
        });
        const errors = await validate(dto);
        expect(
          errors.some(
            (error) => error.property === 'lat' || error.property === 'lng',
          ),
        ).toBe(true);
      }
    },
  );

  it('invalid points are rejected before they are written', async () => {
    const { service, update } = setup();
    await expect(
      service.setLocation('t', 'b', ADDRESS, { lat: 91, lng: 0 }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(update).not.toHaveBeenCalled();
  });
});
