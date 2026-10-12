import { HttpException } from '@nestjs/common';
import type { Response } from 'express';

export type ChatStreamEvent =
  'ready' | 'progress' | 'claim' | 'reset' | 'done' | 'error';
export type ChatStreamListener = (
  event: ChatStreamEvent,
  data: unknown,
) => void;

/** Headers stay untouched until real work emits an event, preserving early HTTP errors. */
export class ChatSseWriter {
  private started = false;
  private closed = false;
  private ping: ReturnType<typeof setInterval> | null = null;
  private readonly onClose = () => this.dispose();

  constructor(private readonly response: Response) {
    response.once('close', this.onClose);
  }

  send: ChatStreamListener = (event, data) => {
    if (this.closed || this.response.destroyed || this.response.writableEnded)
      return;
    if (!this.started) {
      this.response.setHeader(
        'Content-Type',
        'text/event-stream; charset=utf-8',
      );
      this.response.setHeader('Cache-Control', 'no-cache, no-transform');
      this.response.setHeader('X-Accel-Buffering', 'no');
      this.response.setHeader('Connection', 'keep-alive');
      this.response.flushHeaders();
      this.started = true;
      this.ping = setInterval(() => {
        if (!this.closed) {
          this.response.write(': ping\n\n');
          this.response.flush?.();
        }
      }, 10_000);
      this.ping.unref?.();
    }
    this.response.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    this.response.flush?.();
  };

  fail(error: unknown): void {
    if (this.closed) return;
    if (!this.started) {
      this.dispose();
      throw error;
    }
    const body = error instanceof HttpException ? error.getResponse() : null;
    const record =
      body && typeof body === 'object' ? (body as Record<string, unknown>) : {};
    this.send('error', {
      code:
        typeof record.code === 'string' ? record.code : 'AI_CHAT_STREAM_FAILED',
      message:
        error instanceof HttpException
          ? error.message
          : 'Não foi possível concluir a resposta agora.',
    });
    this.end();
  }

  end(): void {
    if (
      !this.closed &&
      !this.response.writableEnded &&
      !this.response.destroyed
    )
      this.response.end();
    this.dispose();
  }

  private dispose(): void {
    this.closed = true;
    if (this.ping) clearInterval(this.ping);
    this.response.removeListener('close', this.onClose);
  }
}
