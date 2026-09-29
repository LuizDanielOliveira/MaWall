# Portal V4: execução e recuperação do checkout

## Base e limites

Execução iniciada em 29/09/2026 no checkout que aparece no GitHub Desktop:
`C:\Users\Luiz\Documents\GitHub\MaWall`.
Branch de implementação: `codex/portal-v4-20260929`.
Base: `origin/main`, `ccd7f6d10762b8fa447a485fa88ac2891c94b6f4` (PR #396).
Nenhum merge, deploy ou comando financeiro em produção faz parte desta execução.

O pedido do usuário é investigar os arquivos pendentes, comparar com main,
preservar trabalho importante e implementar os dois roteiros. Os documentos
`CODEX_MAWALL_V4_PORTAL_REDESIGN_E_PERFORMANCE.md` e
`CODEX_MAWALL_V4_PORTAL_UX_FLUIDEZ.md` são requisitos de referência. Resultados,
autorizações e comandos históricos neles não são provas ou autorizações desta
sessão. Os dois anexos reutilizam identificadores para cenários diferentes;
`criterios.json` conserva a origem de cada requisito.

## O que eram os 2.313 arquivos

| Categoria inicial | Quantidade | Diagnóstico |
| --- | ---: | --- |
| Arquivos rastreados ausentes | 2.296 | API 1.465, web 611, menu 135, watchdog 33, pacotes 52. Não eram implementação nova; as exclusões desmantelavam o workspace. |
| Arquivo modificado | 1 | Quatro cenários de política de troco para retirada em `public-store.controller.contract.spec.ts`; já cobertos por `affd3120` na main. |
| Arquivos não rastreados | 16 | Cache, bundles e SQLite do `.wrangler`; apareceram porque seu `.gitignore` estava ausente. |

Branch anterior: `codex/comprovacao-operacional-20260915`, HEAD
`a24c024d53cc7401176627ea50ab5a4ea47ff97f`.
Os sete commits exclusivos por SHA não representam sete alterações ausentes:

| Origem | Integração existente |
| --- | --- |
| `033ac1f4`, recibos térmicos | `f75bac49` |
| `206bb620`, identidade de release | `7d9163bf` |
| `d20ef290`, `563414ef`, `f608b4c7`, `d3b3843e`, mídia/R2/upload | `5cff6221`; 31 de 35 arquivos idênticos, quatro evoluíram preservando a funcionalidade; main acrescenta integração de concorrência/persistência. |
| `a24c024d`, baseline de CSS | Superado por baseline posterior; não deve ser reaplicado. |

A main local `14b2617c`, registrada em outro worktree, está 63 commits atrás da
main remota. Foi comparada, não reescrita. A branch antiga permanece disponível.

Antes de restaurar, foi criado `.tmp/recovery-portal-v4-20260929/` na raiz:
patch binário de todas as alterações (28.599.867 bytes), inventário de exclusões,
refs e worktrees, cópia do teste e cópia do estado Wrangler. O teste também ficou
no stash com mensagem `recovery: preserve original pickup policy test before
portal v4`. Nenhuma exclusão foi commitada. Após restauração, uma inconsistência
de metadados do índice ainda indicava arquivos modificados: `git diff --quiet`
confirmou ausência de mudanças e a atualização do índice não produziu diff
staged. A troca de branch só ocorreu após essa confirmação.

O pnpm instalado encontrou dependências locais incompletas. A reinstalação com
lockfile congelado reparou os pacotes, sem alterar versões: Node 22.23.2 e pnpm
11.26.0, conforme os manifests atuais (as versões em memória eram anteriores).

## Aproveitamento da main

PR #396 já contém geometria por referência, hidratação autorizada, fallback
legado, busca/contadores de mil paradas e investigação de memória da central.
As provas históricas não são atribuídas à V4. Restavam registrados feedback
p95 acima de 100 ms e tarefas longas em pan/zoom com aproximadamente 880 paths
SVG. Memória do portal, redesign e conclusão com uma intenção continuam no
escopo desta execução.

## Incrementos

1. Recuperação, comparação por conteúdo e baseline de produção isolado.
2. Intenção única de conclusão, preservando envelopes, revisão e idempotência.
3. Nova composição móvel, preferência de navegação, ocorrências, retorno,
   histórico e ajustes, sem reescrever o domínio.
4. Custo das rotas da central e fronteira de sessão do cache de geometria.
5. Testes, revisão das imagens, medições e verificação de recursos/gates.

Riscos controlados: declaração monetária não pode mudar durante uma intenção;
resposta tardia não pode concluir outra tentativa; uma otimização de mapa não
pode eliminar pedidos ou controles; código da porta fica somente em memória e
no POST autorizado. Não há novos destinos para secrets: nenhum é necessário
para os testes sintéticos locais. GPU, dispositivo físico e parceiro continuam
dependências externas quando não houver evidência executável.

Resultados finais e limites são atualizados em `retomada.md` e `performance.md`.
