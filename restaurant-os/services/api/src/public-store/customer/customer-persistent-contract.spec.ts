import { validate } from 'class-validator';
import {
  CustomerPasswordLoginDto,
  CustomerPasswordRegisterDto,
  CustomerPasswordResetDto,
  CustomerRecoveryEmailDto,
} from './dto/store-customer-password.dto';
import { reorderLinesOf } from './store-customer-orders.service';
import { StoreCustomerDeviceSessionService } from './store-customer-device-session.service';
import type { ConfigService } from '@nestjs/config';

describe('persistent customer boundaries', () => {
  describe.each([
    {
      name: 'login',
      create: () =>
        Object.assign(new CustomerPasswordLoginDto(), { phone: '11999990000' }),
    },
    {
      name: 'register',
      create: () =>
        Object.assign(new CustomerPasswordRegisterDto(), {
          phone: '11999990000',
          privacyNoticePresentedVersion: '2026-10-01',
        }),
    },
    {
      name: 'reset',
      create: () =>
        Object.assign(new CustomerPasswordResetDto(), {
          token: 'a'.repeat(43),
        }),
    },
    {
      name: 'recovery email proof',
      create: () =>
        Object.assign(new CustomerRecoveryEmailDto(), {
          email: 'customer@example.test',
        }),
    },
  ])('$name password boundaries', ({ create }) => {
    it.each([
      'abcde',
      '12345',
      'aaaaa',
      ' abc ',
      'x'.repeat(128),
      String.fromCodePoint(0x1f600).repeat(5),
      String.fromCodePoint(0x1f600).repeat(128),
      (String.fromCodePoint(0x2665) + String.fromCodePoint(0xfe0f)).repeat(3),
      (String.fromCodePoint(0x2665) + String.fromCodePoint(0xfe0f)).repeat(64),
    ])(
      'accepts a 5-to-128-character password without composition or transformation: %p',
      async (password) => {
        const dto = Object.assign(create(), { password });
        expect(await validate(dto)).toEqual([]);
        expect(dto.password).toBe(password);
      },
    );
    it.each([
      '',
      'abcd',
      'x'.repeat(129),
      String.fromCodePoint(0x1f600).repeat(4),
      String.fromCodePoint(0x1f600).repeat(129),
      (String.fromCodePoint(0x2665) + String.fromCodePoint(0xfe0f)).repeat(128),
      12345,
      null,
      undefined,
    ])(
      'rejects an invalid password at the request boundary: %p',
      async (password) => {
        const dto = Object.assign(create(), { password });
        expect(await validate(dto)).toEqual(
          expect.arrayContaining([
            expect.objectContaining({ property: 'password' }),
          ]),
        );
      },
    );
  });
  it('accepts phone/password and informational notice without name, email or manufactured consent', async () => {
    const dto = Object.assign(new CustomerPasswordRegisterDto(), {
      phone: '11999990000',
      password: 'A strong test password',
      privacyNoticePresentedVersion: '2026-10-01',
    });
    expect(await validate(dto)).toEqual([]);
    expect(dto.name).toBeUndefined();
    expect(dto.email).toBeUndefined();
    expect(dto.privacyNoticeVersion).toBeUndefined();
  });
  it.each([
    {},
    { privacyNoticePresentedVersion: null },
    { privacyNoticePresentedVersion: 'bad' },
    { privacyNoticePresentedVersion: 123 },
  ])('requires a real notice version: %j', async (notice) => {
    const dto = Object.assign(new CustomerPasswordRegisterDto(), {
      phone: '11999990000',
      password: 'A strong test password',
      ...notice,
    });
    expect((await validate(dto)).length).toBeGreaterThan(0);
  });
  it('keeps legacy explicit-acceptance shape valid', async () => {
    const dto = Object.assign(new CustomerPasswordRegisterDto(), {
      phone: '11999990000',
      password: 'A strong test password',
      name: 'Ana',
      email: 'ana@example.test',
      privacyNoticeVersion: '2026-09-02',
    });
    expect(await validate(dto)).toEqual([]);
  });
  it('projects canonical reorder choices without historical prices or extra PII', () => {
    expect(
      reorderLinesOf([
        {
          productId: 'product',
          name: 'Pizza',
          quantity: 2,
          note: 'Sem cebola',
          unitPriceCents: 123,
          internalSecret: 'omit',
          modifiers: [
            { modifierId: 'large', quantity: 1, priceCents: 456, name: 'G' },
          ],
        },
      ]),
    ).toEqual([
      {
        productId: 'product',
        name: 'Pizza',
        quantity: 2,
        note: 'Sem cebola',
        modifiers: [{ modifierId: 'large', quantity: 1 }],
      },
    ]);
  });
  it.each([
    null,
    [],
    [{ name: 'legacy', quantity: 1 }],
    [{ productId: 'x', name: 'X', quantity: 21 }],
    [
      {
        productId: 'x',
        name: 'X',
        quantity: 1,
        modifiers: [{ modifierId: 'a', quantity: 11 }],
      },
    ],
  ])('refuses unreconstructable snapshots: %j', (snapshot) => {
    expect(reorderLinesOf(snapshot)).toBeNull();
  });
  it('bounds only a long presentation name while preserving canonical choices', () => {
    expect(
      reorderLinesOf([
        { productId: 'p', name: 'x'.repeat(300), quantity: 1 },
      ])?.[0].name,
    ).toHaveLength(240);
  });
  const config = {
    get: (key: string) =>
      key === 'PUBLIC_STORE_ORIGIN' ? 'https://shop.example.test' : '',
  } as ConfigService;
  const service = new StoreCustomerDeviceSessionService(
    {} as never,
    config,
    {} as never,
  );
  it('requires exact public origin and explicit transport', () => {
    expect(() =>
      service.assertTransport({
        headers: {
          origin: 'https://shop.example.test',
          'x-customer-session-transport': 'cookie-v1',
          'sec-fetch-site': 'same-origin',
        },
      }),
    ).not.toThrow();
  });
  it.each([
    {
      origin: 'https://evil.example.test',
      'x-customer-session-transport': 'cookie-v1',
    },
    {
      origin: 'https://shop.example.test',
      'x-customer-session-transport': 'cookie-v1',
      'sec-fetch-site': 'cross-site',
    },
    { origin: 'https://shop.example.test' },
    { 'x-customer-session-transport': 'cookie-v1' },
  ])(
    'refuses ambient cookie transport outside exact first-party flow',
    (headers) => {
      expect(() => service.assertTransport({ headers })).toThrow();
    },
  );
});
