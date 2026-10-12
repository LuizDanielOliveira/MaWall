import { EventEmitter } from 'node:events';
import { ForbiddenException } from '@nestjs/common';
import type { Response } from 'express';
import { ChatSseWriter } from './chat-sse';

function harness() {
  const response = Object.assign(new EventEmitter(), {
    setHeader: jest.fn(),
    flushHeaders: jest.fn(),
    write: jest.fn(),
    flush: jest.fn(),
    end: jest.fn(),
    destroyed: false,
    writableEnded: false,
  });
  return {
    response,
    writer: new ChatSseWriter(response as unknown as Response),
  };
}

describe('chat SSE transport', () => {
  afterEach(() => jest.useRealTimers());
  it('defers headers so early errors keep their HTTP status', () => {
    const h = harness();
    const error = new ForbiddenException('Sem acesso.');
    expect(() => h.writer.fail(error)).toThrow(error);
    expect(h.response.setHeader).not.toHaveBeenCalled();
    expect(h.response.listenerCount('close')).toBe(0);
  });
  it('flushes each event and sends a heartbeat after ten seconds', () => {
    jest.useFakeTimers();
    const h = harness();
    h.writer.send('ready', { requestId: 'request' });
    expect(h.response.setHeader).toHaveBeenCalledWith(
      'Content-Type',
      'text/event-stream; charset=utf-8',
    );
    expect(h.response.setHeader).toHaveBeenCalledWith(
      'X-Accel-Buffering',
      'no',
    );
    expect(h.response.flushHeaders).toHaveBeenCalledTimes(1);
    h.writer.send('claim', { text: 'Linha\nseguinte' });
    expect(h.response.write).toHaveBeenLastCalledWith(
      'event: claim\ndata: {"text":"Linha\\nseguinte"}\n\n',
    );
    jest.advanceTimersByTime(10_000);
    expect(h.response.write).toHaveBeenLastCalledWith(': ping\n\n');
    expect(h.response.flush).toHaveBeenCalledTimes(3);
    h.writer.end();
    expect(jest.getTimerCount()).toBe(0);
  });
  it('disconnect stops writes without cancelling the underlying work', () => {
    jest.useFakeTimers();
    const h = harness();
    h.writer.send('ready', {});
    h.response.emit('close');
    h.writer.send('done', { answer: 'Concluída' });
    jest.advanceTimersByTime(30_000);
    expect(h.response.write).toHaveBeenCalledTimes(1);
    expect(h.response.end).not.toHaveBeenCalled();
    expect(jest.getTimerCount()).toBe(0);
  });
  it('late failures are typed events and never expose provider error details', () => {
    const h = harness();
    h.writer.send('ready', {});
    h.writer.fail(new Error('private-token-and-provider-payload'));
    expect(h.response.write).toHaveBeenLastCalledWith(
      expect.stringContaining('AI_CHAT_STREAM_FAILED'),
    );
    expect(JSON.stringify(h.response.write.mock.calls)).not.toContain(
      'private-token',
    );
    expect(h.response.end).toHaveBeenCalledTimes(1);
  });
});
