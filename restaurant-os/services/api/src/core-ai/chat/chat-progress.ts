/**
 * OS PASSOS DA SINAPSE, AO VIVO.
 *
 * Enquanto a pergunta e processada, a tela mostra o que a Sinapse esta
 * fazendo de verdade: pensando, lendo o cardapio, pesquisando na web,
 * escrevendo. Cada passo e uma chamada real (ferramenta ou provedor), nunca
 * uma animacao de espera. O registro fica na propria linha da pergunta
 * (metadata.progress), entao qualquer replica responde a consulta.
 *
 * Gravar e melhor esforco: falha ao gravar nunca derruba a resposta, e as
 * gravacoes sao serializadas e coalescidas (no maximo uma em voo; a ultima
 * fotografia sempre ganha).
 */

import { redactAiText } from '../common/ai-privacy';

export type ChatProgressState = 'running' | 'done' | 'failed';

export type ChatProgressStep = Readonly<{
  key: string;
  tool: string | null;
  state: ChatProgressState;
  detail: string | null;
}>;

export type ChatProgressSnapshot = Readonly<{
  version: 1;
  steps: readonly ChatProgressStep[];
}>;

export type ChatRequestPhase = 'running' | 'completed' | 'stopped' | 'unknown';

export const CHAT_PROGRESS_MAX_STEPS = 24;
const DETAIL_CHARS = 120;

export class ChatProgressTracker {
  private readonly steps: ChatProgressStep[] = [];
  private writing: Promise<void> | null = null;
  private dirty = false;
  private closed = false;
  private readonly listeners = new Set<
    (snapshot: ChatProgressSnapshot) => void
  >();

  constructor(
    private readonly persist: (
      snapshot: ChatProgressSnapshot,
    ) => Promise<unknown>,
  ) {}

  onSnapshot(listener: (snapshot: ChatProgressSnapshot) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  start(key: string, tool: string | null = null, detail: string | null = null) {
    this.upsert({ key, tool, state: 'running', detail: clip(detail) });
  }

  finish(
    key: string,
    state: Exclude<ChatProgressState, 'running'> = 'done',
    detail?: string | null,
  ) {
    const current = this.steps.find((step) => step.key === key);
    // So sai de "rodando": quem fechou o passo primeiro (com o detalhe certo,
    // ou como falha) nao e sobrescrito por um "feito" generico depois.
    if (!current || current.state !== 'running') return;
    this.upsert({
      ...current,
      state,
      detail: detail === undefined ? current.detail : clip(detail),
    });
  }

  snapshot(): ChatProgressSnapshot {
    return { version: 1, steps: this.steps.map((step) => ({ ...step })) };
  }

  /** Para de gravar; devolve a gravacao em voo para quem quiser esperar. */
  close(): Promise<void> {
    this.closed = true;
    this.listeners.clear();
    return this.writing ?? Promise.resolve();
  }

  private upsert(step: ChatProgressStep) {
    if (this.closed) return;
    const index = this.steps.findIndex((item) => item.key === step.key);
    if (index >= 0) {
      this.steps[index] = step;
    } else if (this.steps.length < CHAT_PROGRESS_MAX_STEPS) {
      this.steps.push(step);
    } else {
      return;
    }
    for (const listener of this.listeners) {
      try {
        listener(this.snapshot());
      } catch {
        /* A disconnected view cannot cancel work. */
      }
    }
    this.flush();
  }

  private flush() {
    if (this.closed) return;
    if (this.writing) {
      this.dirty = true;
      return;
    }
    this.writing = (async () => {
      do {
        this.dirty = false;
        try {
          await this.persist(this.snapshot());
        } catch {
          // Melhor esforco: o andamento some, a resposta nao.
        }
      } while (this.dirty && !this.closed);
      this.writing = null;
    })();
  }
}

function clip(value: string | null | undefined): string | null {
  if (!value) return null;
  const compact = redactAiText(value).replace(/\s+/g, ' ').trim();
  return compact ? compact.slice(0, DETAIL_CHARS) : null;
}

/** Le de volta o que foi gravado, aceitando so o formato conhecido. */
export function parseChatProgress(metadata: unknown): ChatProgressStep[] {
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) {
    return [];
  }
  const progress = (metadata as Record<string, unknown>).progress;
  if (!progress || typeof progress !== 'object' || Array.isArray(progress)) {
    return [];
  }
  const steps = (progress as Record<string, unknown>).steps;
  if (!Array.isArray(steps)) return [];
  return steps
    .slice(0, CHAT_PROGRESS_MAX_STEPS)
    .filter(
      (step): step is ChatProgressStep =>
        Boolean(step) &&
        typeof step === 'object' &&
        typeof (step as ChatProgressStep).key === 'string' &&
        ((step as ChatProgressStep).tool === null ||
          typeof (step as ChatProgressStep).tool === 'string') &&
        ['running', 'done', 'failed'].includes(
          (step as ChatProgressStep).state,
        ) &&
        ((step as ChatProgressStep).detail === null ||
          typeof (step as ChatProgressStep).detail === 'string'),
    )
    .map((step) => ({
      key: step.key.slice(0, 64),
      tool: step.tool ? step.tool.slice(0, 64) : null,
      state: step.state,
      detail: clip(step.detail),
    }));
}

export function chatRequestPhase(
  requestStatus: string | null | undefined,
): ChatRequestPhase {
  if (requestStatus === 'CLAIMED') return 'running';
  if (requestStatus === 'COMPLETED') return 'completed';
  if (requestStatus === 'CANCEL_REQUESTED' || requestStatus === 'ABORTED') {
    return 'stopped';
  }
  return 'unknown';
}
