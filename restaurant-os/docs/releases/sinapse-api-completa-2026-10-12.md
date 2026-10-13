# Sinapse — entrega D: memória do restaurante

Esta entrega acrescenta notas operacionais lembradas entre conversas. A
pessoa pode salvar uma proposta da Sinapse ou consultar e apagar notas no
painel “Memória da Sinapse”. Salvar e apagar exigem `settings.manage`;
consultar exige `report.view`. A IA apenas propõe o conteúdo: nenhuma nota
é gravada sem o clique da pessoa.

A branch `codex/sinapse-memoria-do-restaurante` contém a fundação cumulativa
das entregas A, B e C: streaming, histórico com resumo, esforço adaptativo,
pesquisa com leitura de páginas e calculadora. A base local conferida é
`ce452ad0` (#436), depois de #434 e #435. Esta árvore não inclui a entrega E:
não oferece upload nem extração de fotos/PDFs, não tem sua tabela, quota,
rotas ou textos LGPD. Os tipos genéricos de mídia do porto do provedor
permanecem como fundação da entrega A, sem entrada de anexos pelo chat.

## Comportamento e contratos

Uma nota pode ter até 280 caracteres, escopo `BRANCH` por padrão ou
`TENANT`, e tipo `META`, `REGRA`, `PREFERENCIA` ou `FATO`. Até 40 notas ficam
visíveis por filial, incluindo as notas compartilhadas pelo restaurante.
O limite usa lock transacional e é verificado novamente sob concorrência.

A ferramenta `propose_memory` devolve o cartão “Lembrar isto?”. As notas
salvas entram no contexto como dados e podem ser citadas por `memory:<id>`.
A indisponibilidade da leitura de memória não interrompe a pergunta.

| Rota | Permissão | Escrita |
| --- | --- | --- |
| `GET /assistant/memory` | `report.view` | Nenhuma |
| `POST /assistant/memory` | `settings.manage` | Idempotente, por clique |
| `DELETE /assistant/memory/:id` | `settings.manage` | Exclusão definitiva, idempotente |

A memória também pode ser salva no modo somente leitura da IA, pois é uma
ação explícita da pessoa autorizada. O modo de ações da Sinapse continua
`confirm`; esta entrega não libera `shadow` ou `autonomous`.

O portão de privacidade recusa notas alteradas pela redação de dados
pessoais e rótulos reconhecidos de pessoas, endereço e identificadores.
Texto humano permanece classificado como potencialmente pessoal. Auditoria
e recibos não guardam o conteúdo da nota. Repetir uma criação já apagada
não recria a memória.

## Configuração e dados

`AI_CHAT_MEMORY=on` é o padrão. Desligar a configuração impede novas
propostas e o uso das notas como contexto; as rotas aplicam a configuração
no servidor. A interface segue as capabilities, sem poder liberar o
recurso por conta própria.

A migration desta entrega é
`20261012133000_ai_restaurant_memory`. A migration de resumo da entrega B
(`20261012130100_ai_chat_conversation_summary`) é uma dependência cumulativa.
O modelo `AiRestaurantMemory` consta no contrato de isolamento como
`branchOptional`, com relações compostas de tenant/filial/autor.

A política de retenção `2026-10-12.v18` mantém notas até exclusão explícita.
O encerramento do tenant remove as notas e coordena o mesmo lock usado para
salvar, impedindo recriação durante o encerramento. Inventários de rotas,
idempotência, dados pessoais e ajuda acompanham o recurso.

## Verificação e prontidão

Resultados medidos nesta árvore D:

| Verificação | Resultado |
| --- | --- |
| Core de IA, memória, retenção, lifecycle, inventários de rotas/idempotência e build identity | Recorte inicial: 132 suítes / 1383 testes PASS |
| Core de IA com relógio em 20/11/2026, após regressões de citação da memória e ordem causal | 126 suítes / 1251 testes PASS |
| Core de IA com relógio em 01/06/2027, após as mesmas regressões | 126 suítes / 1251 testes PASS |
| Memória em PostgreSQL descartável, com as migrations desta árvore | 4/4 PASS: isolamento, compartilhamento, exclusão/recibos e concorrência |
| Typecheck API e web | PASS |
| ESLint nos arquivos API alterados | 69 arquivos PASS |
| Lint web | PASS; `react-hooks/exhaustive-deps` em 39/39 |
| Web: memória, cartão de perguntas, SSE, UX e contrato de rotas | 5 arquivos de testes PASS |
| Interrupção e retomada: testes de UX e SSE | 2 arquivos / 24 testes PASS; frases validadas e conversa inicial preservadas ao parar |
| Isolamento de tenant | PASS: 194 modelos, 100 relações críticas e 193 constraints |
| Consulta com tenant explícito | PASS: nenhuma consulta nova sem `tenantId` |
| Catálogo de ajuda | Rotas, superfícies e ações em 100%; 13 contratos de interface PASS |
| Linguagem científica, design e tokens | PASS: 19 contratos de design; sem regressão de tokens |
| Build web e orçamento do pacote | PASS: entrada JS 164,59/165 KiB; CSS global 64,74/70 KiB; rota IA 359,75/400 KiB |

A primeira rodada do catálogo de ajuda encontrou `spawnSync EPERM` no
sandbox. A repetição com a permissão do ambiente passou nos 15 testes da
suíte e na rodada completa de 132 suítes, sem modificar ou pular testes.
O catálogo continua com conteúdo `STRUCTURAL_ONLY`, aguardando a revisão
humana dos procedimentos; cobertura estrutural não aprova conteúdo.

A credencial já foi disponibilizada pelo dono, mas não foi injetada neste
ambiente de execução. Não houve chamada à Anthropic nesta validação.
O smoke do catálogo completo do dono, a avaliação de custo/cache/latência
e o gate de release seguem pendentes. A meta de p95 abaixo de 24 segundos
não foi alterada nem considerada medida por testes locais.

Não há atestado PASS desta branch, push, merge ou publicação. O aceite
exige árvore limpa e atestada, validações ao vivo e OK explícito do dono no
PR, conforme [CONTRIBUTING](../../../CONTRIBUTING.md).

## Diferenças de implementação

O cartão e o painel usam `SinapseMemory.tsx`, separado dos cartões de
confirmação de ações. A API usa controller próprio para manter as mesmas
rotas e permissões. A fundação mantém ferramentas estáveis; recursos
indisponíveis retornam erro explicativo em vez de usar o beta de
`tool_removal`, alternativa prevista no documento.

A pesquisa herdada de C pede `max_content_tokens: 20000`, que o SDK define
como aproximado e não aplicável a PDFs da web. A reserva não deve ser
interpretada como teto rígido de conteúdo binário. Esse limite externo e
as métricas do provedor precisam de calibração ao vivo antes da certificação
de custo de produção.
