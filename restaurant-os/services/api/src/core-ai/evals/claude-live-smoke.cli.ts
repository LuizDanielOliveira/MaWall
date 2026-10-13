import { sanitizeAiPayload } from '../common/ai-privacy';
import { AI_CHAT_DEADLINE_MS } from '../chat/chat-execution.policy';
import {
  CHAT_STRUCTURED_OUTPUT,
  validateStructuredChatAnswer,
} from '../chat/chat-claims';
import {
  CHAT_CONCLUDE_INSTRUCTION,
  CHAT_PROMPT_VERSION,
  CHAT_SYSTEM_PROMPT,
} from '../chat/chat-prompt';
import { dailyNarrationInstructions } from '../daily/daily-summary';
import { guardStatements, type Evidence } from '../guard/truth-guard';
import type { AiProviderInputItem } from '../providers/ai-provider.port';
import {
  BRIEFING_INSTRUCTIONS,
  BRIEFING_OUTPUT,
  BRIEFING_PROVIDER_WAIT_MS,
  briefingUserMessage,
  evidenceForProvider,
  parseBriefingStatements,
  restoreProviderEvidenceRefs,
} from '../reasoning/briefing-prompt';

import type { AnthropicMessagesAdapter } from '../providers/anthropic/anthropic-messages.adapter';
import {
  CLAUDE_MODELS,
  hasNestedUnion,
  claudeSchemaPropertyCount,
  claudeTools,
  toClaudeJsonSchema,
} from '../providers/anthropic/anthropic-messages.adapter';
import {
  AI_CHAT_TOOL_CATALOG,
  aiChatToolsForQuestion,
} from '../tools/ai-tool.registry';
import {
  brl,
  describeFailure,
  liveClaudeAdapter,
  liveCostCap,
  liveModelCatalog,
  LiveCostMeter,
  type LiveCall,
} from './claude-live';
import {
  EXTENDED_SMOKE_SCENARIOS,
  extendedSmokeRequest,
  extendedWebFetchRequest,
  runExtendedSmoke,
} from './claude-live-scenarios';
import { calibrateMedia } from './claude-media-calibration';

/**
 * TESTE AO VIVO DO CLAUDE — os tres usos da Sinapse, com os prompts, esquemas
 * e ferramentas da producao, contra a API de verdade:
 *
 *   1. narracao do resumo do dia (texto, classe `fast`);
 *   2. briefing do turno (saida estruturada, passa pelo truth-guard);
 *   3. chat com ferramentas em duas rodadas (thinking reenviado, claims
 *      verificadas contra os dados).
 *
 * Uso: ANTHROPIC_API_KEY=... pnpm --filter api ai:claude:smoke
 * --dry-run: valida os novos formatos offline, sem chave ou rede.
 * --extended: inclui streaming/cache, cartao, resumo, imagem sintetica e web_fetch.
 * --calibrate-media: apenas dois count_tokens, imagem sintetica de 2048 px e PDF.
 * Custo tipico: poucos centavos; teto AI_LIVE_MAX_COST_CENTS (padrao R$ 5,00, que e o PIOR caso
 * reservado; o gasto real fica em centavos).
 * Dados 100% sinteticos — nenhum dado de restaurante real sai daqui.
 */

interface Check {
  name: string;
  ok: boolean;
  detail: string;
}

const checks: Check[] = [];

function record(name: string, ok: boolean, detail: string): void {
  checks.push({ name, ok, detail });
}

function line(call: LiveCall): string {
  const usage = call.response?.usage;
  const tokens = usage
    ? `in ${usage.inputTokens} (cache lido ${usage.cachedInputTokens}, escrito ${usage.cacheWriteInputTokens}) · out ${usage.outputTokens}`
    : describeFailure(call);
  return `${call.label}: ${call.latencyMs} ms · ${brl(call.costCents)} · ${call.response?.model ?? '-'} · ${tokens}`;
}

/**
 * Mesmo formato das ferramentas reais (`AssistantChatService.toolMenu`,
 * `readClosedProductSales` e `toolInventory`, embrulhadas por `withToolRef`):
 * o verificador de claims le JSON Pointers, entao o formato precisa ser o da
 * producao para o teste medir o que a tela vai mostrar.
 */
const SYNTHETIC_TOOL_OUTPUTS: Readonly<Record<string, unknown>> = {
  get_menu: {
    totalActive: 3,
    products: [
      {
        ref: 'menu:p-picanha',
        name: 'Picanha na chapa',
        category: 'Grelhados',
        priceCents: 8900,
        costCents: 3400,
        costSource: 'recipe',
        marginPct: 62,
        available: true,
      },
      {
        ref: 'menu:p-risoto',
        name: 'Risoto de cogumelos',
        category: 'Massas e risotos',
        priceCents: 6200,
        costCents: 1500,
        costSource: 'recipe',
        marginPct: 76,
        available: true,
      },
      {
        ref: 'menu:p-salada',
        name: 'Salada da casa',
        category: 'Entradas',
        priceCents: 3200,
        costCents: 900,
        costSource: 'manual',
        marginPct: 72,
        available: true,
      },
    ],
    engineering: null,
  },
  get_sales: {
    ref: 'sales:branch-demo',
    windowDays: 30,
    totalUnits: 279,
    totalRevenueCents: 2_143_800,
    topSellers: [
      {
        name: 'Picanha na chapa',
        category: 'Grelhados',
        qty: 180,
        revenueCents: 1_602_000,
      },
      {
        name: 'Risoto de cogumelos',
        category: 'Massas e risotos',
        qty: 75,
        revenueCents: 465_000,
      },
      {
        name: 'Salada da casa',
        category: 'Entradas',
        qty: 24,
        revenueCents: 76_800,
      },
    ],
    neverSold: [],
    neverSoldCount: 0,
  },
  get_inventory: {
    ref: 'inventory:branch-demo',
    totalActive: 2,
    ingredients: [
      {
        name: 'Cogumelo paris',
        currentStock: 2,
        minimumStock: 5,
        unit: 'kg',
      },
      {
        name: 'Arroz arbóreo',
        currentStock: 18,
        minimumStock: 6,
        unit: 'kg',
      },
    ],
    risk: null,
  },
};

function collectEvidence(value: unknown, target: Map<string, unknown>): void {
  if (Array.isArray(value)) {
    value.forEach((item) => collectEvidence(item, target));
    return;
  }
  if (!value || typeof value !== 'object') return;
  const record = value as Record<string, unknown>;
  if (typeof record.ref === 'string') target.set(record.ref, record);
  Object.values(record).forEach((item) => collectEvidence(item, target));
}

async function dailyNarration(meter: LiveCostMeter): Promise<void> {
  const call = await meter.call('resumo do dia', {
    workload: 'daily',
    promptVersion: 'daily-v4',
    modelClass: 'fast',
    instructions: dailyNarrationInstructions('pt-BR'),
    input: [
      {
        type: 'message',
        role: 'user',
        content:
          'Dados: {"date":"2026-10-08","revenue":{"totalCents":1843000,"orders":212},' +
          '"operation":{"averageTicketCents":8693,"lateItems":3}}\n' +
          'Resumo base: Quinta com R$ 18.430,00 em 212 pedidos, ticket médio de ' +
          'R$ 86,93 e 3 itens atrasados na cozinha.',
      },
    ],
    maxOutputTokens: 2_000,
    reasoningEffort: 'low',
    toolChoice: 'none',
    safetyIdentifier: '',
  });
  const text = call.response?.text ?? '';
  record(
    'resumo do dia — texto devolvido',
    text.length > 20,
    call.error ? describeFailure(call) : text.slice(0, 160),
  );
}

async function briefing(meter: LiveCostMeter): Promise<void> {
  const evidence: Evidence[] = [
    {
      ref: 'deadline:ticket-42',
      kind: 'production_delay',
      summary: 'Ticket 42 (mesa 7) está 14 minutos acima do prazo na cozinha.',
    },
    {
      ref: 'load:kitchen-now',
      kind: 'kitchen_load',
      summary: 'Cozinha com 23 itens em preparo, acima do limite de 18.',
    },
    {
      ref: 'table:salon-12',
      kind: 'table_waiting',
      summary: 'Mesa 12 aguarda atendimento há 9 minutos.',
    },
  ];
  const providerEvidence = evidenceForProvider(evidence);
  const call = await meter.call('briefing do turno', {
    workload: 'briefing',
    promptVersion: 'briefing-v3',
    modelClass: 'default',
    instructions: BRIEFING_INSTRUCTIONS,
    input: [
      {
        type: 'message',
        role: 'user',
        content: briefingUserMessage(providerEvidence, 'ALTO', null),
      },
    ],
    maxOutputTokens: 4_000,
    reasoningEffort: 'low',
    output: BRIEFING_OUTPUT,
    safetyIdentifier: '',
  });
  const parsed = call.response
    ? parseBriefingStatements(call.response.text)
    : null;
  const statements = parsed
    ? restoreProviderEvidenceRefs(parsed, providerEvidence.originalRefByAlias)
    : [];
  const guarded = guardStatements(statements, evidence);
  record(
    'briefing — JSON no esquema',
    parsed !== null,
    call.error ? describeFailure(call) : `${statements.length} recomendações`,
  );
  record(
    'briefing — tudo fundamentado (truth-guard)',
    guarded.grounded.length > 0 && guarded.refused.length === 0,
    `${guarded.grounded.length} aceitas, ${guarded.refused.length} recusadas`,
  );
  record(
    `briefing — cabe na espera da tela (${BRIEFING_PROVIDER_WAIT_MS} ms)`,
    call.latencyMs <= BRIEFING_PROVIDER_WAIT_MS,
    `${call.latencyMs} ms (acima disso a tela mostra o determinístico e o Claude entra no cache)`,
  );
}

async function chatWithTools(meter: LiveCostMeter): Promise<void> {
  const tools = AI_CHAT_TOOL_CATALOG.map((policy) => policy.definition).filter(
    (tool) => tool.name in SYNTHETIC_TOOL_OUTPUTS,
  );
  const input: AiProviderInputItem[] = [
    {
      type: 'message',
      role: 'user',
      content:
        'Quais pratos vendem mais, qual tem a melhor margem e falta algum insumo ' +
        'para eles?',
    },
  ];
  const base = {
    workload: 'chat' as const,
    promptVersion: CHAT_PROMPT_VERSION,
    modelClass: 'default' as const,
    instructions: CHAT_SYSTEM_PROMPT,
    tools,
    maxOutputTokens: 8_000,
    reasoningEffort: 'low' as const,
    output: CHAT_STRUCTURED_OUTPUT,
    safetyIdentifier: '',
  };

  const first = await meter.call('chat — rodada 1 (ferramentas)', {
    ...base,
    input,
    toolChoice: 'auto',
  });
  const toolCalls = first.response?.toolCalls ?? [];
  record(
    'chat — pede as ferramentas numa rodada só',
    toolCalls.length >= 2 && toolCalls.length <= 4,
    first.error
      ? describeFailure(first)
      : toolCalls.map((call) => call.name).join(', ') || 'nenhuma',
  );
  if (!first.response || toolCalls.length === 0) return;

  const evidenceByRef = new Map<string, unknown>();
  input.push(...first.response.items);
  for (const toolCall of toolCalls) {
    const output = sanitizeAiPayload(
      SYNTHETIC_TOOL_OUTPUTS[toolCall.name] ?? {
        error: 'ferramenta desconhecida',
      },
    );
    collectEvidence(output, evidenceByRef);
    input.push({
      type: 'tool_result',
      callId: toolCall.callId,
      name: toolCall.name,
      output: JSON.stringify(output),
    });
  }
  input.push({
    type: 'message',
    role: 'user',
    content: CHAT_CONCLUDE_INSTRUCTION,
  });

  const second = await meter.call('chat — rodada 2 (resposta)', {
    ...base,
    input,
    toolChoice: 'none',
  });
  const validated = second.response
    ? validateStructuredChatAnswer(second.response.text, evidenceByRef)
    : null;
  record(
    'chat — thinking reenviado aceito pela API',
    second.response !== null,
    second.error ? describeFailure(second) : 'ok',
  );
  record(
    'chat — claims verificadas contra os dados',
    (validated?.claims.length ?? 0) > 0,
    validated
      ? `${validated.claims.length} aceitas, ${validated.refused} recusadas`
      : 'sem resposta',
  );
  const total = first.latencyMs + second.latencyMs;
  record(
    `chat — dentro do prazo (${AI_CHAT_DEADLINE_MS} ms)`,
    total <= AI_CHAT_DEADLINE_MS,
    `${total} ms nas duas rodadas (sem contar as ferramentas)`,
  );
  if (validated && validated.claims.length > 0) {
    process.stdout.write(
      `\n  Resposta do chat:\n${indent(validated.answer)}\n`,
    );
  }
}

/**
 * O pedido do dono como a producao monta: TODAS as ferramentas que as
 * permissoes liberam, no modo confirm e com a web ligada. O modo estrito
 * tem um teto interno que so a API conhece ("Schema is too complex for
 * compilation"); foi por ele que a previa de prato derrubou toda pergunta do
 * dono sem que nenhum teste local notasse.
 */
async function chatFullToolList(
  meter: LiveCostMeter,
  adapter: AnthropicMessagesAdapter,
): Promise<void> {
  const permissions = [
    ...new Set(AI_CHAT_TOOL_CATALOG.flatMap((policy) => policy.permissions)),
  ];
  const tools = aiChatToolsForQuestion({
    permissions,
    actionsEnabled: true,
    webSearchOn: true,
    stableTools: true,
  });
  const output = toClaudeJsonSchema(CHAT_STRUCTURED_OUTPUT.schema);
  const offered = claudeTools(tools, output);
  const strict = offered.filter((tool) => tool.strict);
  const properties = strict.reduce(
    (total, tool) => total + claudeSchemaPropertyCount(tool.input_schema),
    claudeSchemaPropertyCount(output),
  );
  process.stdout.write(
    `\n  Catálogo do dono: ${offered.length} ferramentas; ${strict.length} com strict no provedor; ` +
      `${properties} propriedades na gramática; todas validadas localmente antes de executar.\n` +
      `  Validação local sem strict do provedor: ${offered
        .filter((tool) => !tool.strict)
        .map((tool) => tool.name)
        .join(', ')}\n`,
  );
  const call = await meter.call('chat — lista inteira de ferramentas do dono', {
    workload: 'chat',
    promptVersion: CHAT_PROMPT_VERSION,
    modelClass: 'default',
    instructions: CHAT_SYSTEM_PROMPT,
    input: [
      {
        type: 'message',
        role: 'user',
        content:
          'Em uma frase: o que você consegue fazer por este restaurante?',
      },
    ],
    tools,
    toolChoice: 'auto',
    maxOutputTokens: 4_000,
    reasoningEffort: 'low',
    output: CHAT_STRUCTURED_OUTPUT,
    safetyIdentifier: '',
  });
  record(
    'chat — a API aceita a lista inteira de ferramentas do dono',
    call.response !== null,
    call.error ? describeFailure(call) : 'ok',
  );
  const refused = adapter.toolSetsTooComplex;
  record(
    'chat — o esquema estrito compila sem a reserva sem strict',
    refused.length === 0,
    refused.length === 0
      ? 'ok'
      : `a API recusou por complexidade: ${refused.join(' | ')}`,
  );
}

function indent(text: string): string {
  return text
    .split('\n')
    .map((value) => `    ${value}`)
    .join('\n');
}

async function main(): Promise<void> {
  const args = new Set(process.argv.slice(2));
  for (const arg of args) {
    if (
      ![
        '--',
        '--help',
        '--dry-run',
        '--extended',
        '--calibrate-media',
      ].includes(arg)
    )
      throw new Error(
        `Opção desconhecida: ${arg}. Use --help; nenhuma chamada foi feita.`,
      );
  }
  if (args.has('--help')) {
    process.stdout.write(
      'Smoke Claude: sem opção roda os cenários básicos ao vivo; --extended adiciona os novos recursos; --dry-run confere os formatos sem chave/rede; --calibrate-media faz somente dois count_tokens de mídia sintética (aceita --dry-run); AI_LIVE_MAX_COST_CENTS limita a geração.\n',
    );
    return;
  }
  if (args.has('--calibrate-media')) {
    if (args.has('--extended'))
      throw new Error(
        '--calibrate-media é isolado; remova --extended. Nenhuma chamada foi feita.',
      );
    const dryRun = args.has('--dry-run');
    const results = await calibrateMedia({ dryRun });
    for (const result of results) {
      process.stdout.write(
        `${dryRun ? 'OFFLINE' : result.ok ? 'PASS' : 'FAIL'} ${result.name}: modelo=${result.model}; ${result.dimensions}; reserva=${result.reservedTokens}; count_tokens=${result.countedTokens ?? 'não medido'}; margem=${result.marginTokens ?? 'não medida'}\n`,
      );
    }
    process.stdout.write(
      dryRun
        ? 'Nenhuma chamada de rede; fixtures sintéticas validadas. Calibração real pendente.\n'
        : 'Somente count_tokens, sem geração. Amostras sintéticas; não certificam fotos reais nem todos os PDFs.\n',
    );
    if (results.some((result) => !result.ok)) process.exitCode = 1;
    return;
  }
  if (args.has('--dry-run')) {
    for (const scenario of EXTENDED_SMOKE_SCENARIOS) {
      if (scenario === 'web-fetch') {
        const request = extendedWebFetchRequest();
        process.stdout.write(
          `OFFLINE ${scenario}: ${request.maxSearches} busca, ${request.maxFetches} leitura; somente example.com\n`,
        );
        continue;
      }
      const request = extendedSmokeRequest(scenario);
      if (
        scenario !== 'streaming-cache-effort' &&
        scenario !== 'clarification' &&
        request.output &&
        hasNestedUnion(toClaudeJsonSchema(request.output.schema))
      )
        throw new Error(`Esquema de ${scenario} contém união aninhada.`);
      process.stdout.write(
        `OFFLINE ${scenario}: modelo=${request.modelClass}, formato=${request.output?.name ?? 'texto'}, ferramentas=${request.tools?.length ?? 0}\n`,
      );
    }
    process.stdout.write(
      'Nenhuma chamada de rede; nenhum token consumido. Use --extended com a chave para certificar estes formatos na API.\n',
    );
    return;
  }
  const adapter = liveClaudeAdapter();
  const meter = new LiveCostMeter(adapter, liveCostCap());
  process.stdout.write(
    `Teste ao vivo do Claude — modelos: default=${adapter.modelFor('default')} ` +
      `fast=${adapter.modelFor('fast')} · teto ${brl(meter.capCents)}\n\n`,
  );

  async function fullToolList(scenarioMeter: LiveCostMeter): Promise<void> {
    await chatFullToolList(scenarioMeter, adapter);
  }
  for (const scenario of [
    dailyNarration,
    briefing,
    chatWithTools,
    fullToolList,
  ]) {
    try {
      await scenario(meter);
    } catch (error) {
      record(
        scenario.name,
        false,
        error instanceof Error ? error.message : String(error),
      );
      if (error instanceof Error && error.message.startsWith('Teto')) break;
    }
  }

  if (args.has('--extended')) {
    try {
      const catalog = await liveModelCatalog();
      const primary = catalog.find(
        (model) => model.id === adapter.modelFor('default'),
      );
      const summary = catalog.find(
        (model) => model.id === adapter.modelFor('summary'),
      );
      record(
        'modelos — principal aceita saída estruturada, thinking e anexos',
        Boolean(
          primary?.structuredOutput &&
          primary.adaptiveThinking &&
          primary.imageInput &&
          primary.pdfInput,
        ),
        primary?.id ?? 'modelo ausente',
      );
      record(
        'modelos — resumo aceita saída estruturada',
        summary?.structuredOutput === true,
        summary?.id ?? 'modelo ausente',
      );
      record(
        'modelos — candidatos de fallback publicados',
        Array.isArray(primary?.allowedFallbackModels),
        primary?.allowedFallbackModels?.join(', ') ||
          'lista não publicada ou vazia',
      );
      // Models metadata does not expose mid-conversation capabilities. Exercise
      // every advertised supported candidate with the actual request layout.
      for (const candidate of primary?.allowedFallbackModels ?? []) {
        if (!(CLAUDE_MODELS as readonly string[]).includes(candidate)) {
          record(
            `fallback — ${candidate}`,
            false,
            'Modelo fora da tabela configurada; probe e preço precisam de revisão.',
          );
          continue;
        }
        const fallbackAdapter = liveClaudeAdapter({
          ...process.env,
          ANTHROPIC_DEFAULT_MODEL: candidate,
          ANTHROPIC_REFUSAL_FALLBACK: 'off',
        });
        const call = await meter.call(
          `fallback — layout em ${candidate}`,
          extendedSmokeRequest('streaming-cache-effort'),
          { adapter: fallbackAdapter },
        );
        record(
          `fallback — sistema e esforço por mensagem em ${candidate}`,
          call.response !== null,
          call.error
            ? describeFailure(call)
            : 'aceito pelo caminho de produção, incluindo reserva de esforço',
        );
      }
    } catch (error) {
      record(
        'modelos — capacidades e fallbacks',
        false,
        error instanceof Error ? error.message : 'consulta falhou',
      );
    }
    try {
      await runExtendedSmoke(meter, (check) => checks.push(check));
    } catch (error) {
      record(
        'cenários estendidos',
        false,
        error instanceof Error ? error.message : 'execução interrompida',
      );
    }
    record(
      'esquemas estendidos — sem reserva por complexidade',
      adapter.toolSetsTooComplex.length === 0,
      adapter.toolSetsTooComplex.join(', ') || 'ok',
    );
  }

  process.stdout.write('\nChamadas:\n');
  for (const call of meter.calls) process.stdout.write(`  ${line(call)}\n`);
  process.stdout.write('\nVerificações:\n');
  for (const check of checks) {
    process.stdout.write(
      `  ${check.ok ? 'OK  ' : 'FALHA'} ${check.name} — ${check.detail}\n`,
    );
  }
  const failed = checks.filter((check) => !check.ok).length;
  process.stdout.write(
    `\nTotal gasto: ${brl(meter.spentCents)} · ${checks.length - failed}/${checks.length} verificações OK\n`,
  );
  if (failed > 0) process.exitCode = 1;
}

void main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(`Teste ao vivo não executado: ${message}\n`);
  process.exitCode = 1;
});
