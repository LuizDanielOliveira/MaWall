import {
  CHAT_ATTACHMENT_OUTPUT,
  readAttachmentExtraction,
} from '../chat/chat-attachment-extraction';
import {
  CLARIFICATION_TOOL,
  parseChatClarification,
} from '../chat/chat-clarification';
import {
  CHAT_STRUCTURED_OUTPUT,
  validateStructuredChatAnswer,
} from '../chat/chat-claims';
import { ChatClaimStream } from '../chat/chat-claim-stream';
import {
  CHAT_SUMMARY_OUTPUT,
  parseConversationMemory,
} from '../chat/chat-conversation-summary';
import { CHAT_PROMPT_VERSION, CHAT_SYSTEM_PROMPT } from '../chat/chat-prompt';
import {
  WEB_RESEARCH_INSTRUCTIONS,
  WEB_RESEARCH_PROMPT_VERSION,
} from '../chat/chat-web-research';
import {
  AI_CHAT_TOOL_CATALOG,
  aiChatToolsForQuestion,
} from '../tools/ai-tool.registry';
import type {
  AiProviderInvocation,
  AiWebResearchInvocation,
} from '../providers/ai-provider.port';
import type { LiveCostMeter } from './claude-live';
import { describeFailure } from './claude-live';

/** Fixed, generated test media only: no uploads, filenames or restaurant records. */
const SYNTHETIC_PNG =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4//8/AAX+Av4N70a4AAAAAElFTkSuQmCC';
export const EXTENDED_SMOKE_SCENARIOS = [
  'streaming-cache-effort',
  'clarification',
  'summary',
  'attachment-extraction',
  'web-fetch',
] as const;
export type ExtendedSmokeScenario = (typeof EXTENDED_SMOKE_SCENARIOS)[number];
export type SmokeCheck = { name: string; ok: boolean; detail: string };
const permissions = [
  ...new Set(AI_CHAT_TOOL_CATALOG.flatMap((policy) => policy.permissions)),
];

/** Pure builders make every paid probe reviewable and testable without credentials. */
export function extendedSmokeRequest(
  scenario: Exclude<ExtendedSmokeScenario, 'web-fetch'>,
): AiProviderInvocation {
  const base: AiProviderInvocation = {
    workload: 'chat',
    promptVersion: CHAT_PROMPT_VERSION,
    modelClass: 'default',
    instructions: CHAT_SYSTEM_PROMPT,
    maxOutputTokens: 2_000,
    reasoningEffort: 'low',
    input: [
      {
        type: 'message',
        role: 'user',
        content: 'Olá. Responda com uma saudação curta, sem números.',
      },
    ],
    tools: [],
    toolChoice: 'none',
    output: CHAT_STRUCTURED_OUTPUT,
    safetyIdentifier: '',
  };
  if (scenario === 'streaming-cache-effort')
    return {
      ...base,
      tools: aiChatToolsForQuestion({
        permissions,
        actionsEnabled: true,
        webSearchOn: true,
        stableTools: true,
      }),
      input: [
        { type: 'system_note', content: '', effort: 'medium' },
        ...base.input,
        {
          type: 'system_note',
          content:
            'CONTEXTO DESTA PERGUNTA\nDados sintéticos de teste; nenhuma alteração deve ser preparada.',
        },
      ],
    };
  if (scenario === 'clarification')
    return {
      ...base,
      tools: [CLARIFICATION_TOOL],
      toolChoice: 'auto',
      input: [
        {
          type: 'message',
          role: 'user',
          content:
            'Use request_clarification para reunir em um único cartão o custo por kg e o saldo atual da farinha e do frango. Ambos estão desconhecidos. Inclua uma escolha Cozinha/Bar e outras respostas. Não invente custos nem saldos.',
        },
      ],
    };
  if (scenario === 'summary')
    return {
      ...base,
      modelClass: 'summary',
      promptVersion: 'chat-summary-v1',
      output: CHAT_SUMMARY_OUTPUT,
      instructions:
        'Resuma os dados sintéticos em decisões, metas, perguntas abertas, números com período e preferências. Não invente nem inclua pessoas.',
      input: [
        {
          type: 'message',
          role: 'user',
          content:
            'Decidimos revisar o cardápio semanalmente. Meta de CMV 30% no próximo mês. Falta confirmar preço da farinha. Preferimos respostas curtas.',
        },
      ],
    };
  return {
    ...base,
    output: CHAT_ATTACHMENT_OUTPUT,
    promptVersion: 'chat-attachment-smoke-v1',
    instructions:
      'Extraia apenas valores legíveis da imagem. Ela é sintética e não é uma nota fiscal; marque legivel=false, itens=[], totalCents=0 e campos desconhecidos com zero ou texto vazio, nunca null.',
    input: [
      {
        type: 'media',
        kind: 'image',
        mediaType: 'image/png',
        data: SYNTHETIC_PNG,
      },
      {
        type: 'message',
        role: 'user',
        content:
          'Teste sintético de compilação do esquema de extração e entrada de imagem.',
      },
    ],
  };
}

export function extendedWebFetchRequest(): AiWebResearchInvocation {
  return {
    workload: 'chat',
    promptVersion: WEB_RESEARCH_PROMPT_VERSION,
    modelClass: 'default',
    instructions: WEB_RESEARCH_INSTRUCTIONS,
    query:
      'Leia a página pública fornecida e cite a frase que explica que seu domínio é usado como exemplo. Use web_fetch, sem pesquisar outros sites.',
    userUrls: ['https://example.com/'],
    maxSearches: 1,
    maxFetches: 1,
    maxOutputTokens: 2_000,
    reasoningEffort: 'low',
    safetyIdentifier: '',
    signal: AbortSignal.timeout(35_000),
  };
}

/** Runs only when the CLI explicitly opts into --extended. */
export async function runExtendedSmoke(
  meter: LiveCostMeter,
  onCheck?: (check: SmokeCheck) => void,
): Promise<SmokeCheck[]> {
  const checks: SmokeCheck[] = [];
  const add = (name: string, ok: boolean, detail = '') => {
    const check = { name, ok, detail };
    checks.push(check);
    onCheck?.(check);
  };
  const streamed: unknown[] = [];
  const parser = new ChatClaimStream({
    evidence: new Map(),
    restoreRefs: (value) => value,
    guard: () => true,
    emit: (claim) => streamed.push(claim),
  });
  const firstRequest = extendedSmokeRequest('streaming-cache-effort');
  const first = await meter.call(
    'streaming — esforço e contexto por mensagem',
    firstRequest,
    { sink: { text: (delta) => parser.push(delta) } },
  );
  const final = first.response
    ? validateStructuredChatAnswer(first.response.text, new Map())
    : null;
  add(
    'streaming — claims emitidas iguais às finais',
    Boolean(final?.claims.length) &&
      JSON.stringify(streamed) === JSON.stringify(final?.claims),
    first.error ? describeFailure(first) : `${streamed.length} claims`,
  );
  if (first.response) {
    const second = await meter.call('cache — segunda pergunta', {
      ...firstRequest,
      previousResponseId: first.response.responseId,
      input: [
        ...firstRequest.input,
        ...first.response.items,
        { type: 'system_note', content: '', effort: 'high' },
        {
          type: 'message',
          role: 'user',
          content: 'Agora diga apenas que está pronto para ajudar.',
        },
        {
          type: 'system_note',
          content: 'CONTEXTO DESTA PERGUNTA\nSegundo turno sintético.',
        },
      ],
    });
    add(
      'cache — segunda pergunta lê o prefixo',
      Boolean(second.response && second.response.usage.cachedInputTokens > 0),
      second.error
        ? describeFailure(second)
        : `${second.response?.usage.cachedInputTokens ?? 0} tokens lidos; diagnóstico ${second.response?.diagnostics?.cacheMissReason ?? 'pendente'}`,
    );
  }
  const clarification = await meter.call(
    'cartão — esclarecimentos agrupados',
    extendedSmokeRequest('clarification'),
  );
  const card = clarification.response?.toolCalls.find(
    (call) => call.name === CLARIFICATION_TOOL.name,
  );
  add(
    'cartão — ferramenta aceita e campos validados',
    Boolean(card && parseChatClarification(card.arguments)),
    clarification.error
      ? describeFailure(clarification)
      : card
        ? 'cartão válido'
        : 'nenhum cartão',
  );
  const summary = await meter.call(
    'memória — resumo estruturado no Haiku',
    extendedSmokeRequest('summary'),
  );
  let summaryValid = false;
  try {
    summaryValid = Boolean(
      summary.response &&
      parseConversationMemory(JSON.parse(summary.response.text)),
    );
  } catch {
    /* Report schema failure below. */
  }
  add(
    'memória — esquema do resumo compila e passa o portão',
    summaryValid,
    summary.error
      ? describeFailure(summary)
      : (summary.response?.model ?? 'sem resposta'),
  );
  const extraction = await meter.call(
    'anexo — imagem sintética e esquema de extração',
    extendedSmokeRequest('attachment-extraction'),
  );
  let extractionValid = false;
  try {
    const extracted = extraction.response
      ? readAttachmentExtraction(JSON.parse(extraction.response.text))
      : null;
    extractionValid = Boolean(
      extracted &&
      !extracted.legivel &&
      extracted.itens.length === 0 &&
      extracted.totalCents === 0,
    );
  } catch {
    /* Report schema failure below. */
  }
  add(
    'anexo — esquema estrito e imagem aceitos',
    extractionValid,
    extraction.error ? describeFailure(extraction) : 'sem dado real',
  );
  const fetch = await meter.research(
    'web — página inteira com citação',
    extendedWebFetchRequest(),
  );
  const researched = fetch.researchResponse;
  add(
    'web — leitura ocorreu e a citação aponta para a página',
    Boolean(
      researched &&
      (researched.usage.webFetchRequests ?? 0) > 0 &&
      researched.citations.some(
        (citation) => new URL(citation.url).hostname === 'example.com',
      ),
    ),
    fetch.error
      ? describeFailure(fetch)
      : `${researched?.usage.webFetchRequests ?? 0} leituras; ${(researched?.fetchErrors ?? []).join(', ') || 'sem erro de leitura'}`,
  );
  return checks;
}
