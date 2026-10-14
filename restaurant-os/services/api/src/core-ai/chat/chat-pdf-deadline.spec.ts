import { EventEmitter } from 'node:events';
import { parseChatPdfPages, PDF_PARSE_DEADLINE_MS } from './chat-pdf-budget';
import { Worker } from 'node:worker_threads';

jest.mock('node:worker_threads', () => ({ Worker: jest.fn() }));

describe('PDF deadline when the parser cannot make progress', () => {
  afterEach(() => jest.useRealTimers());
  it('returns a bounded error, terminates the stalled worker and frees capacity', async () => {
    jest.useFakeTimers();
    const terminate = jest.fn().mockResolvedValue(1);
    jest
      .mocked(Worker)
      .mockImplementation(
        () =>
          Object.assign(new EventEmitter(), { terminate }) as unknown as Worker,
      );
    for (let attempt = 0; attempt < 3; attempt++) {
      const running = parseChatPdfPages(Buffer.from('%PDF-1.7'));
      const rejected = expect(running).rejects.toMatchObject({
        status: 422,
        response: { code: 'AI_CHAT_PDF_PARSE_BUDGET' },
      });
      await jest.advanceTimersByTimeAsync(PDF_PARSE_DEADLINE_MS);
      await rejected;
    }
    expect(terminate).toHaveBeenCalledTimes(3);
  });
});
