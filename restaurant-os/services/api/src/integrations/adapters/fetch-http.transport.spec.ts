import { FetchHttpTransport } from './fetch-http.transport';

describe('FetchHttpTransport dispatch clock', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('carimba na borda imediatamente antes do fetch real', async () => {
    const order: string[] = [];
    let dispatchedAt: Date | null = null;
    jest.spyOn(globalThis, 'fetch').mockImplementation(async () => {
      order.push('fetch');
      return new Response(null, { status: 204 });
    });

    const transport = new FetchHttpTransport();
    await transport.request({
      method: 'GET',
      url: 'https://merchant-api.ifood.com.br/events/v1.0/events:polling',
      onDispatch: (instant) => {
        order.push('dispatch');
        dispatchedAt = instant;
      },
    });

    expect(order).toEqual(['dispatch', 'fetch']);
    expect(dispatchedAt).toBeInstanceOf(Date);
  });

  it('nao carimba quando o prazo vence antes de qualquer envio', async () => {
    const onDispatch = jest.fn();
    const transport = new FetchHttpTransport();

    await expect(
      transport.request({
        method: 'GET',
        url: 'https://merchant-api.ifood.com.br/events/v1.0/events:polling',
        deadlineAt: new Date(Date.now() - 1),
        onDispatch,
      }),
    ).rejects.toMatchObject({
      code: 'INTEGRATION_HTTP_DEADLINE_EXCEEDED',
      neverDispatched: true,
    });
    expect(onDispatch).not.toHaveBeenCalled();
  });
});
