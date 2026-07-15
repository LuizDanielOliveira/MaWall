import { HttpException } from '@nestjs/common';
import {
  digestPartnerApiKey,
  generatePartnerApiKey,
  parsePartnerApiKey,
  signProviderWebhookPayload,
  signPartnerPayload,
  verifyPartnerApiKeyDigest,
  verifyPartnerPayloadSignature,
  verifyProviderWebhookPayloadSignature,
} from './partner-api.crypto';
import { decodePartnerCursor, encodePartnerCursor } from './partner-api.cursor';

describe('partner API cryptographic boundaries', () => {
  it('emite uma API key parseável e valida apenas o digest correto', () => {
    const generated = generatePartnerApiKey('test');
    const parsed = parsePartnerApiKey(generated.key);
    expect(parsed).toEqual({
      environment: 'test',
      prefix: generated.prefix,
      secret: generated.secret,
    });

    const digest = digestPartnerApiKey(generated.secret, 'p'.repeat(64));
    expect(
      verifyPartnerApiKeyDigest(generated.secret, 'p'.repeat(64), digest),
    ).toBe(true);
    expect(verifyPartnerApiKeyDigest('wrong', 'p'.repeat(64), digest)).toBe(
      false,
    );
    expect(parsePartnerApiKey('ros_test_bad')).toBeNull();
    for (let index = 0; index < 100; index += 1) {
      const candidate = generatePartnerApiKey('live');
      expect(candidate.prefix).toMatch(/^[a-f0-9]{10}$/);
      expect(parsePartnerApiKey(candidate.key)).not.toBeNull();
    }
  });

  it('assina timestamp + corpo e rejeita alteração, replay tardio e hex inválido', () => {
    const timestampSeconds = 2_000_000_000;
    const signature = signPartnerPayload(
      timestampSeconds,
      '{"ok":true}',
      'secret',
    );
    expect(
      verifyPartnerPayloadSignature({
        nowSeconds: timestampSeconds + 10,
        timestampSeconds,
        rawBody: '{"ok":true}',
        secret: 'secret',
        signature,
        toleranceSeconds: 300,
      }),
    ).toBe(true);
    expect(
      verifyPartnerPayloadSignature({
        nowSeconds: timestampSeconds + 301,
        timestampSeconds,
        rawBody: '{"ok":true}',
        secret: 'secret',
        signature,
        toleranceSeconds: 300,
      }),
    ).toBe(false);
    expect(
      verifyPartnerPayloadSignature({
        nowSeconds: timestampSeconds,
        timestampSeconds,
        rawBody: '{"ok":false}',
        secret: 'secret',
        signature,
        toleranceSeconds: 300,
      }),
    ).toBe(false);
    expect(
      verifyPartnerPayloadSignature({
        nowSeconds: timestampSeconds,
        timestampSeconds,
        rawBody: '{"ok":true}',
        secret: 'secret',
        signature: 'not-hex',
        toleranceSeconds: 300,
      }),
    ).toBe(false);
  });

  it('vincula assinatura inbound ao provider, conexão e event id', () => {
    const timestampSeconds = 2_000_000_000;
    const base = {
      timestampSeconds,
      provider: 'fixture-br-pos',
      publicId: 'connection-public-id',
      providerEventId: 'provider-event-1',
      rawBody: Buffer.from('{"order":"1"}'),
      secret: 'provider-webhook-secret',
    };
    const signature = signProviderWebhookPayload(base);
    expect(
      verifyProviderWebhookPayloadSignature({
        ...base,
        nowSeconds: timestampSeconds + 1,
        signature,
        toleranceSeconds: 300,
      }),
    ).toBe(true);
    expect(
      verifyProviderWebhookPayloadSignature({
        ...base,
        providerEventId: 'provider-event-2',
        nowSeconds: timestampSeconds + 1,
        signature,
        toleranceSeconds: 300,
      }),
    ).toBe(false);
  });

  it('protege paginação contra cursor adulterado', () => {
    const secret = 'cursor-secret';
    const scope = 'a'.repeat(64);
    const now = Date.parse('2026-07-14T10:00:00.000Z');
    const cursor = {
      version: 1 as const,
      createdAt: '2026-07-14T10:00:00.000Z',
      id: 'resource-id',
      scope,
      expiresAt: now + 60_000,
    };
    const encoded = encodePartnerCursor(cursor, secret);
    expect(decodePartnerCursor(encoded, secret, scope, now)).toEqual(cursor);
    try {
      decodePartnerCursor(`${encoded}x`, secret, scope, now);
      throw new Error('cursor adulterado foi aceito');
    } catch (error) {
      expectInvalidCursor(error);
    }
    for (const decode of [
      () => decodePartnerCursor(encoded, secret, 'b'.repeat(64), now),
      () => decodePartnerCursor(encoded, secret, scope, cursor.expiresAt),
    ]) {
      try {
        decode();
        throw new Error('cursor invalido foi aceito');
      } catch (error) {
        expectInvalidCursor(error);
      }
    }
  });
});

function expectInvalidCursor(error: unknown) {
  if (!(error instanceof HttpException)) throw error;
  expect(error.getResponse()).toMatchObject({ title: 'Cursor invalido' });
}
