# AI-01 — Certificação do modo read-only determinístico (2026-08-14)

Escopo deste destravamento: **`AI_MODE='read-only'` SOMENTE sobre o adapter
determinístico** (`AI_PROVIDER=deterministic`, o default do schema — nenhuma
chamada de rede). As paredes que continuam de pé:

- preflight recusa credencial/provider externo em produção
  (`AI_EXTERNAL_PROVIDER_NOT_CERTIFIED` / `AI_EXTERNAL_PROVIDER_KEY_NOT_CERTIFIED`,
  `config/production-deploy-preflight.ts:394-412`);
- `shadow` e `autonomous` seguem congelados
  (`BETA_BLOCKED_AI_MODES`, `config/release-capabilities.ts`);
- o resolver força `AI_MODE='off'` em produção se houver provider de rede,
  mesmo fora do preflight (fail-closed).

Rotas de escrita/autonomia continuam exigindo `autonomous`
(`core-ai/ai.controller.ts:138-191`); a superfície liberada é leitura
(`@RequireReleaseCapability('AI_MODE', ['read-only','autonomous'])`,
`core-ai/ai.controller.ts:43`).

Aceite: auditoria de 11/08/2026, §28.4 (itens aplicáveis sem provider de rede).
Caminhos relativos a `services/api/src` salvo indicação.

## Mapa aceite → teste

| Item do aceite (§28.4) | Evidência (arquivo:linha) |
| --- | --- |
| conversation/message com tenantId, branchId, createdByUserId, conversationId | `core-ai/chat/chat-conversation.service.spec.ts:77` (chave de dedupe com escopo completo), `:109`; Postgres real: `core-ai/chat/chat-conversation.integration.spec.ts:77`; modelo: `prisma/schema.prisma:3372-3429` |
| Histórico privado por padrão (mesma filial e dois tenants) | `core-ai/chat/chat-conversation.service.spec.ts:133,159,248`; `core-ai/chat/chat-conversation.integration.spec.ts:91` (colega da mesma filial: NotFound antes do share), `:219-235` (tenant B não vê nada), `:380` (fail-closed sem footprint) |
| Compartilhamento explícito e auditado | `core-ai/chat/chat-conversation.service.spec.ts:184,293,365,408`; audit `ai.chat.conversation.shared`/`share_revoked`: `core-ai/chat/chat-conversation.integration.spec.ts:198-216`; revogação imediata: `:238` |
| `get_pending_actions` substituído por `peekPending` puro | Probe puro sem `updateMany`/exposição: `core-ai/actions/action.v2-catalog.spec.ts:95`; binding do tool do chat ao probe (nunca à leitura que expira): `core-ai/chat/assistant-chat.deterministic.spec.ts` (novo em 14/08) |
| Expiração/exposição por job/evento correto | `core-ai/actions/action.v2-catalog.spec.ts:114` (a escrita mora só no job sob fence) |
| Tool read-only não escreve / catálogo fechado | `core-ai/tools/ai-tool.registry.spec.ts:7` (todo o catálogo `risk: 'read_only'`), `:19` (permissão antes de anunciar); `core-ai/chat/assistant-chat.security.spec.ts:197,216,308` (tool não autorizado nem é anunciado nem toca o banco) |
| Resposta determinística (sem provider) honesta e marcada | `core-ai/chat/assistant-chat.deterministic.spec.ts` (novo): `provider.enabled=false` → `source:'deterministic'`, resumo real das ferramentas, motivo explícito, zero chamadas de provider; seleção do modo: `core-ai/providers/provider-router.service.spec.ts:27`; default do env: `config/ai-provider.env.spec.ts:11` |
| Deadline total 20–25s | 24s em `core-ai/chat/chat-execution.policy.ts:1`; `core-ai/chat/chat-execution-governor.service.spec.ts:188` (provider que ignora AbortSignal), `:265` (fence antes do timeout); ponta a ponta com timers falsos: `core-ai/chat/assistant-chat.security.spec.ts:395` |
| Máximo duas rodadas | `core-ai/chat/assistant-chat.deterministic.spec.ts` (novo): 2ª rodada vai com `tools: []` e `toolChoice: 'none'`; insistência em ferramenta não roda 3ª rodada — cai no fallback determinístico |
| Timeout por tool | `core-ai/chat/chat-execution-governor.service.spec.ts:297` (tool lenta falha no próprio timeout, 408). Nota: até 26/09/2026 o `timeoutMs` declarado no registry (8s em 4 tools) não era lido (todas rodavam no default de 5s); desde então o governor honra o valor declarado, com fallback ao global (`aiToolTimeoutMs`, `:311` e `:320`) |
| Top-N/context budget | `core-ai/chat/assistant-chat.security.spec.ts:185` (largura/profundidade/24k serializados) |
| Rate por usuário e semáforo tenant | Processo: `core-ai/chat/chat-execution-governor.service.spec.ts:43,84`; entre réplicas: `core-ai/chat/chat-distributed-admission.service.spec.ts:23,49,79`; Postgres real: `core-ai/chat/chat-conversation.integration.spec.ts:772` |
| Cancelamento e idempotência | `core-ai/chat/chat-execution-governor.service.spec.ts:24,122,158,265`; `core-ai/chat/chat-conversation.service.spec.ts:454,508,542,577,607`; `core-ai/chat/chat-conversation.integration.spec.ts:430,498`; resposta pós-cancelamento não persiste: `core-ai/chat/assistant-chat.security.spec.ts:358`; `core-ai/providers/ai-provider.gateway.spec.ts:129` |
| Verdade/claims (suporte da tela read-only) | Validador determinístico contra o JSON das tools, claim sem suporte removida: `core-ai/chat/chat-claims.spec.ts:52-241` (em especial `:213`); truth guard nas linhas citadas: `core-ai/guard/truth-guard.spec.ts:15,98` e `core-ai/chat/assistant-chat.security.spec.ts:262,286`; fontes só de refs citadas: `core-ai/chat/chat-sources.spec.ts:16-40` |

## Explicitamente FORA — aguarda chave + crédito (certificação com provider real)

- **Capability contract dos adapters com tráfego real**: os specs existem com
  SDK stubado (`core-ai/providers/ai-provider.gateway.spec.ts:128,171`,
  `openai/openai-responses.adapter.spec.ts:85+`,
  `anthropic/anthropic-rollback.adapter.spec.ts:29`), mas não há suite
  compartilhada rodando contra os dois adapters reais, nem homologação com
  chave viva.
- **Anthropic bloqueado para output estruturado sem paridade**: provado com
  stub (`ai-provider.gateway.spec.ts:146`); revalidar no rollout real.
- **Provider lento/falha/retry contra a rede real** (os cenários com stub
  estão em `ai-provider.gateway.spec.ts:218,239,271,343`).
- **`subjectId` server-owned enviado ao provider** e o par
  `AI_SAFETY_IDENTIFIER_SECRET`/`AI_DAILY_COST_CAP_CENTS`: só têm efeito com
  provider de rede (`config/env.schema.ts:1032-1076`).
- **`AI_MODE=shadow` e `autonomous`**: continuam em
  `BETA_BLOCKED_AI_MODES` até AI-01 completo com provider real e AI-02.

## Catálogo

- `config/release-capabilities.ts`: `read-only` deixa de exigir provider de
  rede (o adapter determinístico é o caminho certificado); em produção o teto
  é `read-only` E provider determinístico — qualquer provider externo resolve
  `off` e o preflight recusa a credencial.
- Preflight aceita `AI_MODE='read-only'` + `AI_PROVIDER='deterministic'`:
  `config/production-deploy-preflight.spec.ts` ("aceita entregas admin e IA
  read-only deterministica no contrato de producao").
- Perfil do candidato: `scripts/lib/release-candidate.mjs` (`BETA_PROFILE`) e
  `docs/releases/rel-00-beta-candidate.json` com `AI_MODE: "read-only"`.
- Frontend já reage sozinho: seção `ai` exige
  `AI_MODE ∈ {read-only, autonomous}` (`apps/web/src/lib/section-access.js:348-362`);
  flags de tenant seguem o mesmo teto (`feature-flags/feature-flags.service.ts:57-68`).
