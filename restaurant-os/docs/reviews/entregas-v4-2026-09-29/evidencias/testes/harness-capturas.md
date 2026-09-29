# Validação da harness de capturas

2026-09-29, Node 22.23.2, Chromium local, somente dados sintéticos. Build do portal `8f5335342b9578e2d0218f7cbf91374f0859622a`; HTML SHA-256 `6f7fc0bbea1f900e0d8445db58dd44dfa306e108991198103ffa3b26b54e871f`.

| Ensaio | Comando/variação | Resultado observado |
| --- | --- | --- |
| Positivo | `node scripts/capture-courier-portal.mjs --only=codigo-v4 --widths=390 --themes=light --out=.tmp/capture-harness-positive` | Exit 0; uma captura; zero erros de cleanup; manifest de todos os bytes copiados e build incluídos. |
| Estado obrigatório ausente | Mesmo caso com `--api-prefix=/public/v1 --out=.tmp/capture-harness-negative` contra build que usa `/api/public/v1` | Exit 1, `REQUIRED_UI_STATE_TIMEOUT: [data-phase="ready"] .crun-main`; caso registrado como falha sem imagem aprovada; JSON, índice e manifest preservados. |
| Erro de cleanup injetado | Mesmo caso positivo com `--import ../.tmp/capture-cleanup-fault.mjs --out=.tmp/capture-harness-cleanup-fault` | Exit 1; captura válida preservada; `cleanupErrors[0].stage=profile`; erro injetado registrado no JSON e índice. |

O preloader de fault injection chama o `rm` real e **depois** lança `INJECTED_CLEANUP_FAILURE_AFTER_REAL_REMOVAL` uma vez, evitando deixar um perfil artificialmente abandonado. Esse caso prova que uma falha da limpeza não vira sucesso nem apaga o relatório; não simula um handle real bloqueado pelo Windows. Na execução normal, a remoção valida o caminho absoluto sob o temporário e o prefixo criado pela harness, e tenta novamente até dez vezes com intervalo de 250 ms.

O manifesto fixa SHA-256 por arquivo, tamanho em bytes e um digest de caminhos relativos ordenados + hashes. A própria cópia é servida durante toda a execução. O digest do ensaio positivo foi `4b788e7b520532484aca10f874d8204abcc70e7349eb472716e869bc6920fc64`. Os três relatórios e logs brutos de teste permanecem nas respectivas pastas `.tmp`; não atualizam baseline, matriz de aceitação ou status de produção.

## Prontidão e encerramento dos outros ensaios

O commit `a7257414` também faz as esperas obrigatórias de prontidão, próxima
parada, histórico e retomada falharem no benchmark do portal. A função opcional
`waitCount` continua retornando booleano; `requireCount` recusa timeout. Os três
testes em `browser-required-state.tap` verificam espera real pela contagem,
ausência de estado obrigatório e exceção de avaliação do navegador.

`../menu-courier-required-state-quality.json` registra aprovação do roteiro nos
dois temas e da animação CSS compilada, com encerramento confirmado e nenhuma
falha de limpeza. O wrapper conserva o relatório e retorna erro se browser,
servidor ou diretório temporário não puderem ser encerrados/removidos.

`../portal-harness-readiness-smoke/resultados.json` exercitou o benchmark
corrigido: uma verificação de código, uma entrega, próxima parada efetivamente
ativa e zero erros. É verificação funcional de uma rodada, executada junto da
integração de banco; os tempos dessa amostra não aprovam orçamento de latência.
O agregado de Event Timing permanece nulo se algum gesto não emitir medida.
