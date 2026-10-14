import { parseChatPdfPages } from './chat-pdf-budget';
import { pdfBudgetCorpus } from './test-support/pdf-budget-corpus';

describe('PDF worker resource boundary', () => {
  jest.setTimeout(20_000);
  it('parses benign complex/object-stream fixtures and rejects malformed input', async () => {
    for (const fixture of await pdfBudgetCorpus()) {
      expect(fixture.bytes.length).toBeLessThan(10 * 1024 * 1024);
      if (fixture.pages === null)
        await expect(parseChatPdfPages(fixture.bytes)).rejects.toThrow(
          'válido',
        );
      else expect(await parseChatPdfPages(fixture.bytes)).toBe(fixture.pages);
    }
  });
  it('refuses excess global work, kills cancelled workers and recovers capacity', async () => {
    const fixture = (await pdfBudgetCorpus())[0];
    const cancelled = new AbortController();
    const first = parseChatPdfPages(fixture.bytes, cancelled.signal);
    const second = parseChatPdfPages(fixture.bytes);
    const firstRejected = expect(first).rejects.toThrow('cancel-test');
    await expect(parseChatPdfPages(fixture.bytes)).rejects.toMatchObject({
      status: 429,
      response: { code: 'AI_CHAT_PDF_BUSY' },
    });
    cancelled.abort(new Error('cancel-test'));
    await firstRejected;
    expect(await second).toBe(30);
    expect(await parseChatPdfPages(fixture.bytes)).toBe(30);
  });
});
