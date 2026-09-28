import { io, type Socket } from 'socket.io-client';

/**
 * UM PAINEL CONECTADO AO TEMPO REAL, SEM O PAINEL (Entregas V3, incremento 9).
 *
 * O mesmo transporte do `RealtimeProvider` da web (`socket.io-client`,
 * namespace `/realtime`, so websocket), autenticado com o access token que
 * `AuthService.login` emitiu para aquele usuario — o gateway resolve as salas
 * pelas permissoes REAIS dele. Guarda cada evento recebido, com o envelope
 * inteiro, para o teste afirmar o que chegou, o que nao chegou e o que o
 * corpo carregava.
 */
export type ReceivedEvent = {
  event: string;
  envelope: {
    event?: string;
    tenantId?: string;
    branchId?: string;
    data?: Record<string, unknown> | null;
  };
};

export class RealtimeProbe {
  readonly events: ReceivedEvent[] = [];
  private socket: Socket | null = null;

  private constructor(
    private readonly url: string,
    private readonly token: string,
  ) {}

  static async connect(serverBase: string, token: string) {
    const probe = new RealtimeProbe(`${serverBase}/realtime`, token);
    await probe.open();
    return probe;
  }

  /** Abre (ou reabre) a conexao e espera o `realtime.connected` do gateway. */
  async open(): Promise<void> {
    const socket = io(this.url, {
      transports: ['websocket'],
      upgrade: false,
      reconnection: false,
      forceNew: true,
      auth: { token: this.token },
      timeout: 10_000,
    });
    this.socket = socket;
    socket.onAny((event: string, envelope: ReceivedEvent['envelope']) => {
      this.events.push({ event, envelope });
    });
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error('realtime.connected nao chegou')),
        10_000,
      );
      socket.once('realtime.connected', () => {
        clearTimeout(timer);
        resolve();
      });
      socket.once('realtime.error', (payload: unknown) => {
        clearTimeout(timer);
        reject(new Error(`realtime.error: ${JSON.stringify(payload)}`));
      });
      socket.once('connect_error', (error: Error) => {
        clearTimeout(timer);
        reject(error);
      });
    });
  }

  /** O transporte cai (aba dormindo, rede, deploy): nada chega ate reabrir. */
  close(): void {
    this.socket?.disconnect();
    this.socket = null;
  }

  named(event: string): ReceivedEvent[] {
    return this.events.filter((entry) => entry.event === event);
  }

  /** Eventos de negocio: tudo menos o aperto de mao do gateway. */
  business(): ReceivedEvent[] {
    return this.events.filter(
      (entry) =>
        entry.event !== 'realtime.connected' &&
        entry.event !== 'realtime.error',
    );
  }

  /** Espera ate o predicado valer (ou o prazo passar) e devolve se valeu. */
  async waitFor(
    predicate: (events: ReceivedEvent[]) => boolean,
    timeoutMs = 5_000,
  ): Promise<boolean> {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (predicate(this.events)) return true;
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    return predicate(this.events);
  }
}
