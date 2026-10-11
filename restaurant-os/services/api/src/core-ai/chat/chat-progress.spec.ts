import {
  CHAT_PROGRESS_MAX_STEPS,
  ChatProgressTracker,
  chatRequestPhase,
  parseChatProgress,
  type ChatProgressSnapshot,
} from './chat-progress';

const tick = () => new Promise((resolve) => setImmediate(resolve));

describe('ChatProgressTracker: os passos da Sinapse ao vivo', () => {
  it('grava uma fotografia por vez e a ultima sempre ganha', async () => {
    const writes: ChatProgressSnapshot[] = [];
    let release: () => void = () => undefined;
    const persist = jest.fn(
      (snapshot: ChatProgressSnapshot) =>
        new Promise<void>((resolve) => {
          writes.push(snapshot);
          release = resolve;
        }),
    );
    const tracker = new ChatProgressTracker(persist);

    tracker.start('think');
    tracker.start('tool:get_menu', 'get_menu');
    tracker.finish('tool:get_menu');
    expect(persist).toHaveBeenCalledTimes(1);
    release();
    await tick();
    // As tres mudancas que chegaram durante a gravacao viram UMA gravacao.
    expect(persist).toHaveBeenCalledTimes(2);
    expect(writes[1].steps).toEqual([
      { key: 'think', tool: null, state: 'running', detail: null },
      { key: 'tool:get_menu', tool: 'get_menu', state: 'done', detail: null },
    ]);
    release();
    await tick();
  });

  it('o passo fechado primeiro (com detalhe ou falha) nao vira "feito" depois', async () => {
    const persist = jest.fn().mockResolvedValue(undefined);
    const tracker = new ChatProgressTracker(persist);
    tracker.start('tool:search_web', 'search_web', 'preço shitake');
    tracker.finish('tool:search_web', 'failed');
    tracker.finish('tool:search_web', 'done');
    expect(tracker.snapshot().steps).toEqual([
      {
        key: 'tool:search_web',
        tool: 'search_web',
        state: 'failed',
        detail: 'preço shitake',
      },
    ]);
    await tracker.close();
  });

  it('falha ao gravar nunca chega a quem pergunta, e depois de fechar nada grava', async () => {
    const persist = jest.fn().mockRejectedValue(new Error('db fora'));
    const tracker = new ChatProgressTracker(persist);
    tracker.start('think');
    await tracker.close();
    tracker.start('write');
    await tick();
    expect(persist).toHaveBeenCalledTimes(1);
  });

  it('limita a quantidade de passos e o tamanho do detalhe', () => {
    const tracker = new ChatProgressTracker(() => Promise.resolve());
    for (let index = 0; index < CHAT_PROGRESS_MAX_STEPS + 5; index += 1) {
      tracker.start(`tool:t${index}`, `t${index}`, 'x'.repeat(500));
    }
    const steps = tracker.snapshot().steps;
    expect(steps).toHaveLength(CHAT_PROGRESS_MAX_STEPS);
    expect(steps[0].detail).toHaveLength(120);
  });
});

describe('leitura do andamento', () => {
  it('aceita so o formato conhecido', () => {
    expect(
      parseChatProgress({
        progress: {
          version: 1,
          steps: [
            { key: 'think', tool: null, state: 'done', detail: null },
            { key: 'x', tool: 3, state: 'done', detail: null },
            { key: 'y', tool: null, state: 'weird', detail: null },
          ],
        },
      }),
    ).toEqual([{ key: 'think', tool: null, state: 'done', detail: null }]);
    expect(parseChatProgress(null)).toEqual([]);
    expect(parseChatProgress({ progress: [] })).toEqual([]);
  });

  it('traduz o estado da pergunta para a tela', () => {
    expect(chatRequestPhase('CLAIMED')).toBe('running');
    expect(chatRequestPhase('COMPLETED')).toBe('completed');
    expect(chatRequestPhase('ABORTED')).toBe('stopped');
    expect(chatRequestPhase('CANCEL_REQUESTED')).toBe('stopped');
    expect(chatRequestPhase(undefined)).toBe('unknown');
  });
});
