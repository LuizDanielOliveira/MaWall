import type { ProviderCommandType } from '@prisma/client';
import type {
  CanonicalEntityType,
  CanonicalPage,
  CanonicalRecord,
} from '../../src/integrations/contracts/canonical-contract';
import type {
  AdapterContext,
  AdapterHealth,
  AdapterWebhookRequest,
  AdapterWebhookResult,
  IntegrationAdapter,
  PullRequest,
} from '../../src/integrations/contracts/integration-adapter';
import type { IntegrationProviderManifest } from '../../src/integrations/contracts/integration-provider-manifest';
import type { CommandOutcome } from '../../src/integrations/provider-command-journal';

/**
 * Adapter FAKE programavel do harness de provider (QA-PROVIDER-001).
 *
 * O `ScriptedTransport` fake o fio; este fake a PORTA. Serve para provar o que
 * um transporte roteirizado nao alcanca: que um servico nosso — o escoamento
 * do diario de comandos, por exemplo — conversa somente com a interface
 * `IntegrationAdapter`, e que cada chamada que ele faz ao provedor fica
 * registrada e contavel. Sem um fake que REGISTRA, "exatamente um efeito" e
 * uma afirmacao sem medida.
 *
 * Regras do roteiro (as MESMAS do ScriptedTransport, de proposito — um
 * vocabulario so para o harness inteiro):
 * - Uma fila por operacao (`testConnection`, `pull`, `webhook`, `command`).
 * - A fila anda com `shift` ate sobrar UMA entrada; a ultima repete para
 *   sempre. E o que permite replay (a mesma chamada N vezes) sem roteiro
 *   duplicado.
 * - Operacao sem roteiro rejeita com erro explicito: nenhum teste passa por
 *   acidente de ter chamado o que ninguem programou.
 * - TODA chamada entra em `calls` ANTES de o passo ser resolvido, inclusive as
 *   que terminam em falha — e assim que se prova que um comando de efeito
 *   desconhecido chegou ao provedor uma unica vez.
 *
 * O manifesto (provider, versao, streams, contratos de stream) e configuravel
 * porque a validacao de manifesto e ela propria objeto de prova: o registro
 * precisa RECUSAR um adapter mal declarado, e sem um fake capaz de se declarar
 * errado esse caminho nunca seria exercitado.
 */

/** Passo que faz a operacao REJEITAR, em vez de devolver valor. */
export type ScriptedAdapterFault = { kind: 'throw'; error: unknown };

export type ScriptedHealthStep = AdapterHealth | ScriptedAdapterFault;
export type ScriptedPullStep = CanonicalPage | ScriptedAdapterFault;
export type ScriptedWebhookStep =
  CanonicalRecord[] | AdapterWebhookResult | ScriptedAdapterFault;
export type ScriptedCommandStep = CommandOutcome | ScriptedAdapterFault;

export type ScriptedAdapterCall =
  | { kind: 'testConnection'; connectionId: string }
  | { kind: 'pull'; stream: string; cursor: string | null; limit: number }
  | { kind: 'webhook'; providerEventId: string }
  | {
      kind: 'command';
      type: string;
      externalId: string;
      idempotencyKey: string;
    };

export interface ScriptedAdapterScript {
  testConnection?: readonly ScriptedHealthStep[];
  pull?: readonly ScriptedPullStep[];
  webhook?: readonly ScriptedWebhookStep[];
  command?: readonly ScriptedCommandStep[];
}

export interface ScriptedAdapterOptions {
  provider?: string;
  contractVersion?: number;
  mode?: 'SHADOW_READ_ONLY' | 'READ_ONLY';
  streams?: readonly string[];
  baselineStreams?: readonly string[];
  streamContracts?: readonly {
    stream: string;
    mode: 'SNAPSHOT' | 'DELTA';
    entityTypes: readonly CanonicalEntityType[];
  }[];
  /** Tipos de comando que este fake declara saber executar. */
  supportedCommands?: readonly ProviderCommandType[];
  /**
   * Manifesto de apresentacao declarado pelo fake. Ausente = o registro cai na
   * tabela/apresentacao generica, como qualquer adapter que nao declara nada.
   * Presente e MAL FORMADO e o unico jeito de exercitar a recusa de boot por
   * capability desconhecida sem inventar um provider de mentira na tabela de
   * producao.
   */
  manifest?: IntegrationProviderManifest;
  script?: ScriptedAdapterScript;
}

function isFault(step: unknown): step is ScriptedAdapterFault {
  return (
    typeof step === 'object' &&
    step !== null &&
    !Array.isArray(step) &&
    (step as { kind?: unknown }).kind === 'throw'
  );
}

export class ScriptedAdapter implements IntegrationAdapter {
  /** Toda chamada recebida, na ordem, inclusive as que terminam em falha. */
  readonly calls: ScriptedAdapterCall[] = [];

  readonly provider: string;
  readonly contractVersion: number;
  readonly mode: 'SHADOW_READ_ONLY' | 'READ_ONLY';
  readonly streams: readonly string[];
  readonly baselineStreams: readonly string[];
  readonly streamContracts: readonly {
    stream: string;
    mode: 'SNAPSHOT' | 'DELTA';
    entityTypes: readonly CanonicalEntityType[];
  }[];
  readonly supportedCommands: readonly ProviderCommandType[];
  readonly manifest?: IntegrationProviderManifest;

  private readonly script: {
    testConnection: ScriptedHealthStep[];
    pull: ScriptedPullStep[];
    webhook: ScriptedWebhookStep[];
    command: ScriptedCommandStep[];
  };

  constructor(options: ScriptedAdapterOptions = {}) {
    this.provider = options.provider ?? 'harness-fake-pos';
    this.contractVersion = options.contractVersion ?? 1;
    this.mode = options.mode ?? 'SHADOW_READ_ONLY';
    this.streams = options.streams ?? ['products'];
    this.baselineStreams = options.baselineStreams ?? ['products'];
    this.streamContracts = options.streamContracts ?? [
      { stream: 'products', mode: 'SNAPSHOT', entityTypes: ['PRODUCT'] },
    ];
    this.supportedCommands = options.supportedCommands ?? [];
    if (options.manifest) this.manifest = options.manifest;
    this.script = {
      testConnection: [...(options.script?.testConnection ?? [])],
      pull: [...(options.script?.pull ?? [])],
      webhook: [...(options.script?.webhook ?? [])],
      command: [...(options.script?.command ?? [])],
    };
  }

  testConnection(context: AdapterContext): Promise<AdapterHealth> {
    this.calls.push({
      kind: 'testConnection',
      connectionId: context.connectionId,
    });
    return this.resolve('testConnection');
  }

  pull(_context: AdapterContext, request: PullRequest): Promise<CanonicalPage> {
    this.calls.push({
      kind: 'pull',
      stream: request.stream,
      cursor: request.cursor,
      limit: request.limit,
    });
    return this.resolve('pull');
  }

  handleWebhook(
    _context: AdapterContext,
    request: AdapterWebhookRequest,
  ): Promise<CanonicalRecord[] | AdapterWebhookResult> {
    this.calls.push({
      kind: 'webhook',
      providerEventId: request.providerEventId,
    });
    return this.resolve('webhook');
  }

  sendCommand(
    _context: AdapterContext,
    command: {
      type: ProviderCommandType;
      externalId: string;
      idempotencyKey: string;
      payload?: Record<string, unknown>;
    },
  ): Promise<CommandOutcome> {
    this.calls.push({
      kind: 'command',
      type: String(command.type),
      externalId: command.externalId,
      idempotencyKey: command.idempotencyKey,
    });
    return this.resolve('command');
  }

  /** Chamadas de um tipo — para asserts de contagem de efeito. */
  callsOf<K extends ScriptedAdapterCall['kind']>(
    kind: K,
  ): Extract<ScriptedAdapterCall, { kind: K }>[] {
    return this.calls.filter(
      (call): call is Extract<ScriptedAdapterCall, { kind: K }> =>
        call.kind === kind,
    );
  }

  private resolve<T>(operation: keyof ScriptedAdapterScript): Promise<T> {
    const queue = this.script[operation];
    if (queue.length === 0) {
      return Promise.reject(
        new Error(
          `ScriptedAdapter(${this.provider}): sem roteiro para ${operation}.`,
        ),
      );
    }
    const next = queue.length > 1 ? queue.shift()! : queue[0];
    if (isFault(next)) {
      return Promise.reject(
        next.error instanceof Error
          ? next.error
          : new Error(String(next.error)),
      );
    }
    return Promise.resolve(next as T);
  }
}
