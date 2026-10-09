import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Evidence, Statement } from '../guard/truth-guard';
import { AiProviderGateway } from '../providers/ai-provider.gateway';
import {
  AiProviderError,
  type AiProviderErrorCode,
} from '../providers/ai-provider.errors';
import {
  BRIEFING_INSTRUCTIONS,
  BRIEFING_OUTPUT,
  BRIEFING_PROVIDER_WAIT_MS,
  briefingUserMessage,
  evidenceForProvider,
  parseBriefingStatements,
  restoreProviderEvidenceRefs,
} from './briefing-prompt';

export {
  BRIEFING_PROVIDER_WAIT_MS,
  evidenceForProvider,
  restoreProviderEvidenceRefs,
  type ProviderEvidenceBundle,
} from './briefing-prompt';

export interface ComposeContext {
  tenantId: string;
  branchId: string;
}

export function evidenceCacheKey(
  evidence: Evidence[],
  riskLevel: string,
  learningContext: string | null,
  scope = '',
): string {
  const payload =
    evidence
      .map((item) => `${item.ref}=${item.summary}`)
      .sort()
      .join('|') + `#${riskLevel}#${learningContext ?? ''}#${scope}`;
  let hash = 5381;
  for (let index = 0; index < payload.length; index += 1) {
    hash = ((hash << 5) + hash + payload.charCodeAt(index)) | 0;
  }
  return `${hash}:${evidence.length}`;
}

/** Por que a ultima composicao caiu para o determinístico, e quando. */
export interface ComposerFailure {
  code: AiProviderErrorCode;
  at: Date;
}

@Injectable()
export class ProviderComposer {
  private readonly logger = new Logger(ProviderComposer.name);
  private readonly cacheTtlMs: number;
  private readonly cache = new Map<
    string,
    { statements: Statement[]; expiresAt: number }
  >();
  /**
   * Composicoes em voo, por chave de evidencia. Quando o provedor passa do
   * prazo de espera, a chamada continua e grava o cache; a proxima leitura da
   * tela (refetch ou evento de tempo real) recebe a redacao do modelo sem
   * pagar uma segunda chamada pela mesma evidencia.
   */
  private readonly inflight = new Map<string, Promise<Statement[] | null>>();

  /**
   * A ULTIMA FALHA, POR FILIAL — para a tela poder dizer o motivo.
   *
   * Ate 10/08/2026 o motivo existia apenas no log do servidor: a interface
   * mostrava "Fallback determinístico" e ponto. Quem opera o restaurante nao
   * tem acesso ao log do Railway, entao a informacao que explicava tudo ficava
   * exatamente onde ninguem podia le-la. O painel afirmava um estado sem
   * nunca dizer a causa — e a unica saida do dono era adivinhar.
   *
   * Guardado por `tenant:branch` e nao num campo unico porque o processo
   * atende varias contas: um campo global faria a filial A ver o motivo da
   * filial B. So o CODIGO e a hora ficam aqui — nada de conteudo.
   */
  private readonly ultimaFalha = new Map<string, ComposerFailure>();

  constructor(
    private readonly gateway: AiProviderGateway,
    config: ConfigService,
  ) {
    this.cacheTtlMs = config.get<number>('EVIDENCE_CACHE_TTL_MS', 180_000);
  }

  get enabled(): boolean {
    return this.gateway.enabled;
  }

  /** O motivo da ultima queda desta filial, ou null se nunca caiu. */
  lastFailure(context: ComposeContext): ComposerFailure | null {
    return (
      this.ultimaFalha.get(`${context.tenantId}:${context.branchId}`) ?? null
    );
  }

  private registrarFalha(
    context: ComposeContext,
    code: AiProviderErrorCode,
  ): void {
    this.ultimaFalha.set(`${context.tenantId}:${context.branchId}`, {
      code,
      at: new Date(),
    });
    this.logger.warn(
      JSON.stringify({
        event: 'ai_briefing_provider_fallback',
        providerError: code,
      }),
    );
  }

  async compose(
    evidence: Evidence[],
    riskLevel: string,
    learningContext: string | null = null,
    context: ComposeContext | null = null,
  ): Promise<Statement[] | null> {
    if (!this.enabled || !context) return null;
    try {
      // The tenant kill switch also gates provider-derived cache. Otherwise a
      // disabled tenant could keep seeing old LLM content for the TTL even
      // though no new network call or cost occurred.
      await this.gateway.assertEnabled(context);
    } catch (error) {
      this.registrarFalha(
        context,
        error instanceof AiProviderError ? error.code : 'upstream_failure',
      );
      return null;
    }
    const cacheKey = evidenceCacheKey(
      evidence,
      riskLevel,
      learningContext,
      `${context.tenantId}:${context.branchId}`,
    );
    const cached = this.cache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) return cached.statements;

    let pending = this.inflight.get(cacheKey);
    if (!pending) {
      pending = this.requestStatements(
        context,
        cacheKey,
        evidence,
        riskLevel,
        learningContext,
      ).finally(() => this.inflight.delete(cacheKey));
      this.inflight.set(cacheKey, pending);
    }
    const outcome = await waitAtMost(pending, BRIEFING_PROVIDER_WAIT_MS);
    if (outcome === PENDING) {
      // Nao e falha: o modelo ainda esta escrevendo e o resultado vai para o
      // cache. Registrar motivo aqui acusaria uma queda que nao aconteceu.
      this.logger.log(
        JSON.stringify({ event: 'ai_briefing_provider_pending' }),
      );
      return null;
    }
    return outcome;
  }

  private async requestStatements(
    context: ComposeContext,
    cacheKey: string,
    evidence: Evidence[],
    riskLevel: string,
    learningContext: string | null,
  ): Promise<Statement[] | null> {
    const providerEvidence = evidenceForProvider(evidence);
    const user = briefingUserMessage(
      providerEvidence,
      riskLevel,
      learningContext,
    );

    try {
      const response = await this.gateway.run(context, {
        workload: 'briefing',
        promptVersion: 'briefing-v3',
        modelClass: 'default',
        instructions: BRIEFING_INSTRUCTIONS,
        input: [{ type: 'message', role: 'user', content: user }],
        // Cobre o raciocinio (sempre ligado) e a lista em JSON; esforco baixo
        // para caber na espera do GET.
        maxOutputTokens: 4_000,
        reasoningEffort: 'low',
        output: BRIEFING_OUTPUT,
      });
      const statements = parseBriefingStatements(response.text);
      if (!statements || statements.length === 0) {
        this.registrarFalha(context, 'invalid_response');
        return null;
      }
      const restored = restoreProviderEvidenceRefs(
        statements,
        providerEvidence.originalRefByAlias,
      );
      this.cache.set(cacheKey, {
        statements: restored,
        expiresAt: Date.now() + this.cacheTtlMs,
      });
      // Deu certo: o motivo antigo deixa de valer, senao a tela continua
      // acusando uma queda que ja passou.
      this.ultimaFalha.delete(`${context.tenantId}:${context.branchId}`);
      return restored;
    } catch (error) {
      this.registrarFalha(
        context,
        error instanceof AiProviderError ? error.code : 'upstream_failure',
      );
      return null;
    }
  }
}

const PENDING = Symbol('pending');

function waitAtMost<T>(
  promise: Promise<T>,
  timeoutMs: number,
): Promise<T | typeof PENDING> {
  let timer: NodeJS.Timeout | undefined;
  const deadline = new Promise<typeof PENDING>((resolve) => {
    timer = setTimeout(() => resolve(PENDING), timeoutMs);
    timer.unref?.();
  });
  return Promise.race([promise, deadline]).finally(() => clearTimeout(timer));
}
