import { PDFDocument } from 'pdf-lib';
import {
  calibrateMedia,
  calibrationRequest,
  mediaCalibrationFixtures,
  type MediaCalibrationFixture,
} from './claude-media-calibration';

describe('bounded media count_tokens calibration', () => {
  let fixtures: MediaCalibrationFixture[];

  beforeAll(async () => {
    fixtures = await mediaCalibrationFixtures();
  });

  it('builds the browser maximum-area 2048 px image and one real PDF page', async () => {
    expect(fixtures).toHaveLength(2);
    const image = Buffer.from(fixtures[0].media.data, 'base64');
    expect(image.subarray(0, 8)).toEqual(
      Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    );
    expect(image.readUInt32BE(16)).toBe(2048);
    expect(image.readUInt32BE(20)).toBe(1831);
    expect(image.readUInt32BE(16) * image.readUInt32BE(20)).toBeLessThanOrEqual(
      3_750_000,
    );
    expect(2048 * (image.readUInt32BE(20) + 1)).toBeGreaterThan(3_750_000);
    const pdf = await PDFDocument.load(
      Buffer.from(fixtures[1].media.data, 'base64'),
    );
    expect(pdf.getPageCount()).toBe(1);
    expect(fixtures[1].media.pageCount).toBe(1);
    for (const fixture of fixtures) {
      expect(Buffer.from(fixture.media.data, 'base64').length).toBeLessThan(
        10 * 1024 * 1024,
      );
    }
  });

  it('sends the production image downsizing policy and no generation options', () => {
    const request = calibrationRequest(fixtures[0], 'claude-opus-5-5');
    expect(request).not.toHaveProperty('max_tokens');
    expect(request).not.toHaveProperty('tools');
    expect(request.messages[0].content).toEqual([
      { type: 'text', text: 'Leia este documento sintetico de teste.' },
      {
        type: 'image',
        source: {
          type: 'base64',
          media_type: 'image/png',
          data: fixtures[0].media.data,
        },
        transformations: { oversized_image: 'downsize' },
      },
    ]);
  });

  it('dry-run requires no credential and never invokes the supplied client', async () => {
    const countTokens = jest.fn();
    const result = await calibrateMedia({ dryRun: true, env: {}, countTokens });
    expect(countTokens).not.toHaveBeenCalled();
    expect(result.map((item) => item.countedTokens)).toEqual([null, null]);
    expect(result[0].reservedTokens).toBeGreaterThan(4784);
    expect(result[0].reservedTokens).toBeLessThan(5200);
    expect(result[1].reservedTokens).toBeGreaterThan(7784);
    expect(result[1].reservedTokens).toBeLessThan(8200);
  });

  it('limits calibration to two counted requests and reports the measured margin', async () => {
    const countTokens = jest
      .fn<
        Promise<{ input_tokens: number }>,
        [ReturnType<typeof calibrationRequest>, { signal: AbortSignal }]
      >()
      .mockResolvedValueOnce({ input_tokens: 4600 })
      .mockResolvedValueOnce({ input_tokens: 7500 });
    const result = await calibrateMedia({
      env: { ANTHROPIC_API_KEY: 'synthetic-test-key' },
      countTokens,
    });
    expect(countTokens).toHaveBeenCalledTimes(2);
    expect(countTokens.mock.calls[0][1].signal).toBeInstanceOf(AbortSignal);
    expect(result.every((item) => item.ok)).toBe(true);
    expect(result[0].marginTokens).toBe(result[0].reservedTokens - 4600);
    expect(JSON.stringify(result)).not.toContain('synthetic-test-key');
    expect(JSON.stringify(result)).not.toContain(
      fixtures[0].media.data.slice(0, 50),
    );
  });

  it('fails the gate when observed input exceeds the reservation', async () => {
    const countTokens = jest.fn().mockResolvedValue({ input_tokens: 9000 });
    const result = await calibrateMedia({
      env: { ANTHROPIC_API_KEY: 'test' },
      countTokens,
    });
    expect(result.every((item) => !item.ok && item.marginTokens! < 0)).toBe(
      true,
    );
  });

  it('requires a key and an allowlisted model before any network or fixture work', async () => {
    const countTokens = jest.fn();
    await expect(calibrateMedia({ env: {}, countTokens })).rejects.toThrow(
      'ANTHROPIC_API_KEY',
    );
    await expect(
      calibrateMedia({
        dryRun: true,
        env: { ANTHROPIC_DEFAULT_MODEL: 'unknown' },
        countTokens,
      }),
    ).rejects.toThrow('lista permitida');
    expect(countTokens).not.toHaveBeenCalled();
  });

  it('stops on the first upstream failure without leaking its response or retrying', async () => {
    const countTokens = jest
      .fn()
      .mockRejectedValue(new Error('secret response with image data'));
    await expect(
      calibrateMedia({ env: { ANTHROPIC_API_KEY: 'test' }, countTokens }),
    ).rejects.toThrow('count_tokens falhou para synthetic-image-2048');
    expect(countTokens).toHaveBeenCalledTimes(1);
  });
});
