# Retomar o desempenho da Central V4

O usuário pediu explicitamente, em 29/09/2026, **concluir segurança, manter o desempenho como está e deixar a continuação documentada**. A frente de desempenho está encerrada nesta sessão. Em seguida, autorizou integrar o trabalho; o merge e eventuais automações de publicação têm comprovação própria. Este roteiro não é autorização para reiniciar automaticamente medições ou alterações. As lacunas abaixo continuam abertas; não há declaração de fluidez integral ou de aceite dos dois documentos.

## Checkpoint e ambiente

- Checkout: `C:\Users\Luiz\Documents\GitHub\MaWall`, branch `codex/portal-v4-20260929`. Executar os comandos abaixo a partir de `restaurant-os`.
- Última fonte/build de produto medido: **`3935f6a969f3df0a00d224a4bc8095d83e8a6c24`**. Commits posteriores de documentação não rebatizam esse build.
- O fechamento de segurança posterior atualiza dependências e os pins ativos do Node, além de corrigir três padrões em testes/helpers. Isso não constitui nova medição do mapa. Consulte [segurança final](evidencias/testes/security-final/README.md) e use os manifestos históricos para reproduzir exatamente cada ensaio; não atribua os resultados antigos ao runtime novo.
- Pin local imutável: `.tmp/central-v4-3935f6a9-dist`; [manifesto completo](evidencias/perf-depois/central-v4-3935f6a9-dist/artifact.json). SHA256 do índice: `f0a8ab2a89c6a65b29b7eb151ab791214e5950ed43a85654fbea5de488b67e5d`; inventário: `806d6a1e060e9f693acdc12140c43745c174495f01444eaf762b6c10111cf937`.
- Antes limpo: `ccd7f6d10762b8fa447a485fa88ac2891c94b6f4`, pin `.tmp/central-v4-before-dist`; índice `f2f9b14add1ee6154e18bfeab24c7bf31c311f7ba5169f952c3170f1552d934b`. Essa é a baseline histórica; conferir o SHA remoto ao retomar, pois a integração posterior avança a main.
- Node dos ensaios históricos: 22.23.2. Novos comandos devem usar o runtime corrigido `C:\Users\Luiz\.mawall-toolchain\node-v22.23.3-win-x64\node.exe`; acrescentar seu diretório ao `PATH` e registrar a nova identidade. pnpm local: `..\.tmp\tools\pnpm-11.26.0\package\bin\pnpm.cjs`.
- Windows: Ryzen 5700G, 16 GB, RTX 3070 Ti/ANGLE/D3D11, Chrome 154.0.8037.58. Monitor observado em 179 Hz; não chamar essa prova de referência física de 60 Hz.
- Linux: imagem Docker `mawall-browser-v4:20260929`, Node 22.23.2, Chrome 154.0.8037.57, software, quatro CPUs/afinidade 0–3, 4 GiB, shm 1 GiB, rede externa desligada. Compartilha o computador Windows; não é GPU integrada física nem host independente.

## O que já está preservado e não deve ser repetido sem motivo

O gate final do web passou **3.772/3.772 contratos**, typecheck, lint e demais verificações obrigatórias recompostas. Bundle **399,71/400 KiB**, 111 respostas; scanner de segredos passou. Ver [verificação dos gates](evidencias/testes/verificacao-gates.md). Não reconstruir só para trocar o nome do commit: um rebuild tem identidade própria e pode exigir novo orçamento.

A baseline Windows main, pico/estresse, já tem um aquecimento descartado e cinco medidas por célula, com o mesmo fixture/LoAF limitado. Está em `evidencias/perf-antes/windows-gpu-final/dock`. O estresse final 3935 também tem 1+5: [resultado](evidencias/perf-depois/windows-gpu-3935f6a9/dock/dock-estresse.json). Reutilizar a baseline somente se método, fixture, hardware e instrumento continuarem equivalentes.

Memória e foco têm prova composta explicitamente delimitada: hora de `1b0f1c53` (61 checkpoints, 12 renovações, 250 modelos/250 IDs/uma cópia), ciclos e aba oculta de `73bcc5fb`, mais os [20 ciclos do disclosure em 3935](evidencias/central-destinations-cycles-final/facts.json). Não chamar as horas antigas de uma hora do 3935. Os novos ciclos observaram 1.093 listeners constantes, DOM 8.621→8.623 e heap +156.168 B após GC; não provam ausência absoluta de vazamento.

Paginação, busca universal, teto 25 visíveis/50 montados, rascunhos versionados, foco/cancelamento, geometria por referência, sessão e GPS têm contratos aprovados. Portal, PostgreSQL e segurança têm relatórios próprios; não refazer essas frentes para uma alteração restrita ao desempenho da Central.

## Resultado atual e lacunas concretas

| Célula | Resultado preservado | Limite |
|---|---|---|
| Estresse Windows, main → 3935, 40 teclas por lado | Proxy p95 742,38 → 88,305 ms; máximo final 92,4 ms | Proxy rAF/canal não é pintura |
| Pan no estresse 3935, cinco medidas | Máximas de LT 110/98/192/55/107 ms | Atribuição insuficiente para aprovar ausência de tarefa própria ≥100 ms |
| Frames desktop GPU pico, diagnóstico 1+1 | DrawFrame p95 9,251 ms; limite conservador de trabalho 4,848 ms | Não é amostra de cinco nem prova de custo próprio ≤4 ms; cadência ~180 Hz |
| Linux final, controle 1+1 mínimo/completo | DrawFrame p95 28,43/26,10 ms | O trace completo não explica sozinho o desvio; software não equivale ao desktop físico |
| Histórico frio, smoke final | DOM 222,3 ms; apresentação exata 241,655 ms; LT 133 ms | Reprovação medida em uma rodada, ainda sem p95 de cinco células |
| Sonda fria original → rAF limitado, controle 1+1 | Custo da sonda 226,8 → 103,2 ms; LT 110/111 ms; DOM 184,4/195,5 ms | O atraso persiste; não descontar custo do resultado anterior |
| Recibo frio | DOM 43,9 ms | Join de pointerdown incompleto; apresentação permanece desconhecida |
| Comandos canônicos, smoke A/B parado/movendo | IDs/corpos/hit-test/câmera passaram; provas visuais 1/6 antes e 2/6 depois | Não executar matriz longa com essa lacuna instrumental |
| Digitação com trace exato | 8/8 teclas na rodada de smoke | Prova o valor do input; não toda a lista filtrada nem cinco amostras por posição |
| Destinos textuais, primeira abertura com 1.000 paradas | 988 botões; DOM 39,4 ms; proxy 105,8 ms; LT 64 ms | Diagnóstico único, sem aceite de pintura |

As tarefas históricas de 163/103 ms continuam desconhecidas. Uma **outra** captura de 166 ms mostrou `WaitForGetOffset` de 165,244 ms dentro de `RasterImplementation::Finish` no mesmo evento. Isso não atribui retroativamente outras rodadas, não identifica driver/antivírus e não prova o chamador. Não usar wall time menos thread time: os relógios apresentaram inconsistências. Os recortes completos, sem top-N, estão arquivados.

## Prioridade ao retomar

1. **Confirmar o checkpoint e o novo escopo com o usuário.** Conferir branch/HEAD/status e hashes dos pins. Preservar alterações locais. Não iniciar outro lote só porque há um job pronto.
2. **Resolver a prova de apresentação antes da matriz longa.** O helper congelado `f2f652002882627c95272d09bffa78758c41f48dd501a9de3d767d2ef28b76f5` não foi alterado. O Chrome exportou alguns grupos `EventsInAnimationFrame` com início, mas sem fim, apesar de `EventProcessing`, `EventEndTime` e `EventPresentation` no mesmo track. Não emprestar encerramento de outro grupo. A proposta de contrato complementar e de marcador UserTiming dentro do rAF observado **não foi implementada nem validada**. O primeiro paint do clique pode anteceder o conteúdo visível da animação.
3. **Investigar o MouseDown amplo.** No Histórico, o mesmo evento contém React 33 ms, recálculo de estilo 51 ms/3.285 elementos e layout 37 ms/2.647 objetos sujos; no controle de sonda, o bloqueio permanece ~111 ms. `RoutesDeliveries.tsx` mantém `pointerActive` no pai, consumido apenas por `anchorFrozen` de `DeliveryLists`. Localizar esse estado no filho é uma **hipótese não aplicada e sem comparação causal de produto**. Preservar congelamento imediato, release global, ordenação, foco e refetch. Não trocar por ref sem render de release.
4. **Medir o efeito de qualquer correção focal antes de ampliar a bateria.** Manter os resultados anteriores, novo pin/manifesto, testes afetados e orçamento real. Não refazer provas independentes já válidas. Os limites são feedback p95 ≤100 ms, interação ≤200 ms, trabalho próprio p95 ≤4 ms no desktop declarado, investigar LT ≥50 ms, nenhuma própria ≥100 ms, nenhuma pausa de mapa/SDK ≥250 ms; não substituir p95 por média nem diluir tarefas longas entre oportunidades de frame.
5. **Completar somente as células restantes.** Comandos A/B 1+5 × latências 0/800/3000 × parado/movendo; primeiras superfícies/teclas exatas/localidade; pico/qualidade/controle LoAF/geometria no desktop final; perfis Linux 0/10/60/250/1000 A/B e qualidade/frames finais. Reavaliar equivalência após qualquer mudança. As células prontas ainda não executadas são preparação, não resultado.

## Comandos e instrumentos existentes

Os helpers estão arquivados em [evidencias/tools/central-v4](evidencias/tools/central-v4/README.md). Restaurar as cópias para `restaurant-os/.tmp` com o mesmo nome, pois imports relativos pressupõem esse local. Pins, heaps e traces brutos são locais/ignorados; os manifestos e resumos sanitizados são versionáveis. Não apagar os pins nem reusar diretórios de saída de uma tentativa anterior.

Exemplos existentes, **para revisar e adaptar a uma nova saída após autorização**, não para disparar tudo em sequência:

```powershell
$env:PATH='C:\Users\Luiz\.mawall-toolchain\node-v22.23.3-win-x64;'+$env:PATH
node .tmp/run-central-batch.mjs .tmp/central-3935f6a9-commands-smoke-jobs.json
node .tmp/run-central-batch.mjs .tmp/central-3935f6a9-presentations-smoke-jobs.json
node .tmp/run-central-batch.mjs .tmp/central-3935f6a9-pico-jobs.json
node .tmp/central-linux-3935f6a9.mjs dock central-v4-3935f6a9-dist
node .tmp/central-linux-frames-3935f6a9.mjs central-v4-3935f6a9-dist
```

Os dois primeiros são os instrumentos com limitações acima; corrigir em **novos arquivos**, com contratos negativos e novo smoke, antes de utilizar para aceite. Jobs adicionais arquivados: `commands`, `surfaces`, `presentations`, `quality`, `control`, `geometry`; a geração guarda os hashes. `supervise-central-formal.mjs` mantém PID/heartbeat/exit e log. Processos auxiliares devem ser ocultos no Windows; evitar benchmarks simultâneos no host compartilhado.

Leituras de referência úteis, sem precisar repetir captura: `performance-central.md`, `evidencias/metodo-central-final.md`, `perf-depois/windows-gpu-3935f6a9/frame-diagnostic/{frames,explanation}.json`, `presentation-smoke/history-attribution.json` e `cold-probe-control/raf60/history-attribution.json`. Proposta de join: `.tmp/central-command-track-enclosure-review.json`; fonte Chromium da revisão `a654841425914cbb703a2931e07b70a83aedbafd`, arquivos locais `.tmp/chromium-a654841-{window_performance,animation_frame_timing_monitor}.cc`. Essa leitura sustenta investigação, não um instrumento aprovado.

## Encerramento

Todas as coletas desta frente terminaram; a [checagem de processos](evidencias/testes/central-performance-deferred-cleanup.json) encontrou **zero processos próprios**. Nada foi encerrado por nome genérico, nenhum perfil do usuário foi alterado e nenhum novo ensaio de desempenho foi disparado após a mudança de escopo. As verificações de segurança posteriores têm registros separados. A matriz fica em **123 passed, 7 pending, 3 failed e 11 blocked**; desempenho adiado não transforma falhas ou pendências em aprovação. Os bloqueios físicos/Mapbox/parceiro continuam separados do trabalho local.
