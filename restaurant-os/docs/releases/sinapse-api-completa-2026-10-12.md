# Sinapse — entrega B: conversas longas e esforço — 12/10/2026

Esta árvore reúne a fundação e a interface da entrega A com a entrega B de
`codex-sinapse-api-completa.md`. A base original conferida é `ce452ad0`
(#436); a branch de entrega é `codex/sinapse-memoria-de-conversa`.
O PR B depende da entrada de A e deve receber a `main` atualizada antes da
atestação final. Este relatório não substitui o atestado do gate.

## Resultado

Conversas longas mantêm o contexto inicial através de um resumo redigido,
criado depois do commit da resposta. Os últimos oito turnos continuam
literais. Até atingir o orçamento de contexto, as mensagens originais
seguem completas. A resposta gravada também preserva integralmente os
claims validados, inclusive quando o texto excede oito mil caracteres.

A pessoa pode consultar o resumo no menu da conversa. Esse painel é
somente leitura e seu cache inclui a identidade de autorização da sessão.
O resumo mantém decisões, metas, perguntas abertas, preferências e números
com período; ele não constitui evidência de fatos atuais.

O esforço varia entre low, medium e high, com limites de 16/24/32 mil
tokens de saída e 3/4/5 rodadas de ferramentas. A escalada é acrescentada
ao contexto; não altera o prefixo já enviado. O modo profundo tem prazo
separado, aplicado ao governador e ao lease persistido.

A fundação A permanece: streaming de claims validados, retorno idempotente
ao JSON, recuperação de conexão com a mesma chave, diagnóstico de cache,
cartões de esclarecimento, histórico melhorado, movimentos e personagem
apenas na sidebar e no centro. As entregas C, D e E são posteriores.

## Persistência e isolamento

A migration `20261012130100_ai_chat_conversation_summary` acrescenta
`summary`, `summaryThroughMessageId` e `summaryUpdatedAt` a
`AiChatConversation`. Não há novo modelo com tenant nesta entrega.

O resumo usa somente mensagens anteriores ao corte que preserva os oito
turnos. A atualização verifica cursor anterior e permissões; trabalhos
concorrentes ou atrasados não podem fazer o cursor regredir. Falhas de
resumo não bloqueiam a resposta e não avançam o cursor. O consumo passa
pelo gateway de custo existente. Contexto, consulta ao resumo e replay
revalidam o escopo e as permissões atuais.

A nova rota é `GET /assistant/chat/conversations/:id/summary`, protegida
por `report.view` e pelas permissões cumulativas da conversa.

## Configuração

| Variável                   | Padrão             |
| -------------------------- | ------------------ |
| `AI_CHAT_STREAMING`        | `on`               |
| `AI_CHAT_HISTORY_TOKENS`   | `40000`            |
| `AI_CHAT_SUMMARY_MODEL`    | `claude-haiku-5-5` |
| `AI_CHAT_DEEP_DEADLINE_MS` | `120000`           |

Os prazos comum e estendido continuam em 40 e 75 segundos. O prazo profundo
é independente. O limite diário de custo, o modo confirm e a busca na web
já aprovada permanecem sob os controles existentes.

## Verificação desta árvore

- Comportamento web: 31 testes passaram, incluindo leitura do resumo,
  isolamento do cache entre filiais, cartões e recuperação SSE.
- Pacotes internos e geração do Prisma: concluídos com a migration B.
- API: 125 suítes exercitadas; as duas falhas de projeção foram corrigidas
  e os casos afetados passaram na reexecução focada (4 suítes, 28 testes).
- Recuperação com o governador real: 9 testes; repetição do payload na
  interface: 8 testes. Ambos passaram.
- Typechecks API/web, ESLint dos arquivos alterados, inventários HTTP,
  geração de ajuda e verificação dos artefatos passaram.
- PostgreSQL local descartável: 9 testes de integração de conversa
  passaram, com aplicação real das migrations e descarte da base.
- Relógio futuro: core-ai passou com 122 suítes e 1173 testes em cada
  data, `2026-11-20` e `2027-06-01`, usando Node 22.23.3 e pnpm 11.26.0.
- Smoke real da Anthropic, comparação de esforço, cache e resumo Haiku:
  pendentes nesta instância, que ainda não recebeu o vínculo das
  credenciais já publicadas pelo dono.
- `gate:attest`, `gate:verify-attestation` e publicação: não certificados
  por este relatório. O merge exige o gate PASS da árvore exata e o OK
  explícito do dono, conforme o documento e o CONTRIBUTING.

Não há medição real de p95, taxa de cache ou economia de tokens nesta
árvore. Os testes locais não substituem essas medições de aceite.
