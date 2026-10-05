# Retomada em 05/10 UTC — medidas locais, ainda sem aceite de performance

Checkout de execução: PRIMARY `C:/Users/Luiz/Documents/GitHub/MaWall`, branch `codex/otimizacao-20261004`. Nenhum pnpm no perf3, nenhum GitHub Actions, nenhum pagamento/auth alterado nesta retomada. Os instaladores publicados continuam Windows beta.5 e Mac beta.6; estes experimentos web ainda não foram publicados.

## Evidência concluída nesta retomada

- Windows loading: novo recibo `desktop-release-results/windows-loading-v3-resume-run1/receipt.json`, completo/PASS, EXE beta.5 real, saída natural, códigos 0/0, nenhum processo residual ou encerramento forçado. Página de produção ainda loading nas duas observações imediatamente anteriores ao pedido de saída. Revisão e limites em `windows-loading-v3-real-result-review.md`. O erro ENAMETOOLONG do harness V2 continua FAIL preservado; V3 transmite somente identidades PID/CreationDate. Não certifica clique no menu, instalação NSIS nova ou Mac físico.
- Tema, escopo dos controles: 45/45 testes locais e revisão estática. A/B nativo V9/V10 de 24 amostras, full/lite, Início/Entregas, 1792×1120@2 e CPU4: todos os círculos observados mantêm configuração/lifecycle de 520ms, porém **0/8 grupos** passam no alvo estrito. Início full ready p95 268,9→194,8ms; Entregas full 253,9→245ms e lite 251,6→271,3ms. Resultado misto, não ganho universal. Recibos `theme-resume-v9-v10-ab-run1.json` e `theme-resume-v9-v10-ab-derived-run1.json`.
- V11 intenção de abrir Todos: 43/43 testes locais, revisão independente `navigation-v11-intent-independent-review.md`. Só importa código estático permitido de Pedidos/Mesas; não monta telas nem consulta APIs. Medição A/B `nav-v10-v11-baseline-ab-run1.json`: primeira abertura de Mesas 475→348ms, Pedidos 627→610ms; revisitas ainda excedem metas. V11 parado com seis telas guardadas: 0,7% de um núcleo, 0,4 quadro/s, RAF0, infinitas0; guardas visual/foco/Tab/AX aprovadas no proxy nativo.
- V11 geometria/opacidade, mesmo snapshot: `nav-v11-geometry-control-run1.json` tem 12 violações; `nav-v11-opacity-run1.json` tem 17 e repouso de 1,2% (teto1%). Opacidade não é candidata a padrão. Os budgets e oráculos originais não foram alterados.
- Mapbox SDK3.9 real do CDN, estilo/token sintéticos, WebGL real: `map-v11-v2-run1.json` FAIL preservado. Lite solicita/obtém AAfalse e high-performance, mas o Canvas continua2x apesar do getter DPR1,5: defeito real a corrigir. Full: AAfalse/2x/globe, nenhum vidro sobre mapa, repouso0fps/0RAF/0,4269%main, arrasto com135 quadros/134 renders. Cleanup inconclusivo porque o harness tentou clicar antes do commit do menu; V3 adiciona espera limitada pelo controle real, sem mudar as janelas/budgets. Não é prova de Radeon física ou basemap Standard.
- Experimento de tema V12: opt-in `data-ros-theme-freeze-experiment=finish`; caminho padrão preservado, acabamento de novas transições CSS limitado a propriedades de pintura e glyph conhecido. 56/56 testes locais. `flushSync` e origem de transições novas exigem prova; não habilitar por padrão só por teste unitário.

## Builds imutáveis

| Snapshot | HEAD | index SHA256 | Resultado |
| --- | --- | --- | --- |
| dist-resume-v10-frozen | 5ed04b3fb217116f1a7b2e5f4371e02926423d2e | c89957947279779e9b22a3bf4f2d5d931139a27d6e9793610e165868ea733db4 | build limpo/0 |
| dist-resume-v11-intent | c9d5ddac2836c211bf41f81f28d39ef2f7f78451 | b0c613810747fd4fb39307a29278efa244a986bf23c62581d633d7fdfa498f78 | build limpo/0 |
| dist-resume-v12-finish | f4abb50732233b578071b815e7b7a28ddd1f07ad | deaef93c631eb5dd9898b3528d187c0ccd5241df26c744d39bf118aec1437978 | build limpo/0 |

Cada pasta está em `.tmp/otimizacao-20261004/` no PRIMARY e tem recibo/log de mesmo prefixo nesta pasta. O primeiro build `resume-v10-scope-nav` foi executado com fonte ainda suja por erro de orquestração e está EXCLUÍDO de toda prova (`resume-v10-scope-nav-build-excluded.md`). O helper de snapshot agora exige tracked tree limpo e nenhuma fonte de produto não rastreada antes/depois.

## Limites e continuidade

Os números são Chrome/Windows com pistas MacIntel e CPU4; não certificam o MacBook i9/Radeon/UHD/Brave do dono. Ainda não há candidato de performance aprovado para gate/merge. Próximas provas usam o mesmo oráculo, recibos novos e trava canônica exclusiva. Após fechar funcionalidade e metas, exige-se gate completo53 do candidato exato, revisão independente, merge e observação Railway/roster.

Produção relida nesta retomada às00:38UTC: sete últimos registros SKIPPED8ccb, sete deploys efetivos SUCCESSd706, nenhum inflight, Actions desativadas e API readinessok. Não houve deploy dos experimentos desta nota.

## Atualização às 01:22 UTC

- Releitura de produção às 01:07 UTC: sete serviços permanecem SKIPPED8ccb / efetivos SUCCESSd706, sem inflight; API readiness PRONTO com banco/producer ativos, Actions desativadas. Novo canário HEALTHY de 01:02 UTC.
- Correção DPR `41f271d4`: resize público do Mapbox3.9 ignora uma mudança só de DPR; o adapter agora refaz canvas e painter juntos quando necessário, com versão/capacidades/visibilidade guardadas e sem laço de redesenho. 26/26 testes focados passaram. Prova nativa V4 em execução, não aprovada por esses testes.
- Geometria Pedidos `26c7c494`: leituras de retângulo/padding precedem escritas; valores CSS iguais não são escritos novamente. 32/32 testes focados passaram; ganho de latência ainda não afirmado.
- V12 finish foi medido e rejeitado para padrão: Início ready p95 252,3→266ms e Entregas 270,5→312,4ms, com 0/2 grupos estritos nos dois braços. Recibos default/finish completos preservados.
- V14 none `3bd1fec5`: 64/64 testes; desvia inventário de transições/flushSync/freeze. Seis amostras nativas completas, 0/2 grupos estritos, círculo520 preservado. Início stamp165/88,2/75,3ms e LoAF3/2/3; Entregas147,6/117,5/118,3ms e LoAF4/4/4. Não promover como melhoria provada. Recibo SHA `a616121404b366aef86a7acf934759ad03058da0c6403d254b94785c363dbaa0`.
- Rastreamento de navegação V13 run1 não salvou os rastros porque a pasta não existia; esse ensaio não sustenta atribuição de causa. Run2 repetiu com pasta criada e preservou os sete rastros. Instrumentação de seletores eleva fortemente os tempos: não usar como aceite de latência.
- Parser de diagnóstico passou 12/12 testes. Run2 contém pilhas, seletores e invalidações reais. Em Pedidos e Mesas a grande atualização de estilo síncrona começa no `mainRef.current.focus` do AppShell após selecionar em Todos. Isso demonstra um ponto de flush compartilhado, mas não prova sozinho a ordem em relação à limpeza dos frames Activity nem o ganho de adiar o foco. Correção e medição normal são necessárias.
- Parser de tema vinculado ao relógio raw mostrou 80,462ms de UpdateLayoutTree no primeiro LoAF99ms (antes do callback) e 69,079ms no teardown. O campo styleLayout7ms do observer não descreve todo esse trabalho. A presença estática do seletor typed ainda será isolada; não atribuir causa apenas por hipótese.

Builds adicionais limpos/exit0: V13 `dist-resume-v13-map-orders` em `26c7c494fed8ba93678fe9da723b965f18d91cfb`, index `71f8a83ee2a7d418d48929cad74d90c077ce6e04dd364232889d0a4707203113`; V14 `dist-resume-v14-none` em `3bd1fec57a2089eba8fe9ff63c97bf6653d9c39b`, index `3f9dbcf68d69d5d079c0f4588b43539cabef2f49617a5a764332e0b21d1efeeb`.

## Retomada apos interrupcao — 05/10, a partir de 00:30 BRT

O usuario retirou o limite de tempo e reforcou qualidade, inclusive dos tres pacotes publicados. PRIMARY continuava em `9c41a1212bb49cda6149ca1ad3f8051b32ee980f`, com somente o V16 em dois arquivos pendentes; a trava estava ausente e nenhum benchmark/Chrome permanecia ativo. Fetch confirmou `origin/main` em `8ccb11950948ded585c6463a39f7394ba26ed386`.

- Tema V14/V15, recibo `theme-v14-v15-default-full-run1.json`, SHA `1dd82fbb0f36e81d87d2b30efb3a1589131939b38c30da5b8a545ee4b5bbc31a`: 12 amostras completas, circulo520/origem/cleanup preservados, **0/4 grupos estritos**. Ready p95 Inicio246,8→231,1ms e Entregas295,2→243,4ms; LoAF Inicio3/2/2→3/3/3, Entregas4/3/3→3/3/3. Manter class-only como candidato nao certifica ausencia de travamentos. Derivado SHA `6bc66deafec2cbfa2ce3bf4afe39f9accc03c9bf4dd7cb47a16af751406c1810`.
- V15 inclui a limpeza do body lock de Todos em layout, antes do foco de destino, e `set: undefined` explicito na instalacao do getter DPR. O probe nativo comprovou que redefinir somente get preservava o setter Chrome original, impedindo a restauracao do DPR. Foram 96 testes focados de tema/navegacao e 28 de DPR/refit aprovados. Repeticao nativa da sequencia full/lite/full ainda necessaria.
- V16 insertion+layout: 49/49 focados, revisao independente sem bloqueio funcional, commit `8dae849627d855f515ace3c1a846276a2f6763a1`. Build limpo imutavel `dist-resume-v16-insertion`, index `ee431f7ebdeca7d4e5d2770e5abea6f90374d30b55ca072f2f9b135785ab2ac7`.
- **V16 REJEITADO e revertido em `55113b9a`** depois do A/B novo `nav-v15-v16-normal-resume-run1.json`: V15 13 violacoes, V16 14. Revisita Pedidos343→524ms (outra revisita236→312), Inicio263→514; demais telas mistas. Ambos idle0,8%main/0,4fps/RAF0/infinitas0; ocultacao/foco/Tab/AX passaram. A hipotese de ordem de estilo nao produziu melhoria suficiente. Recibos e testes da tentativa permanecem recuperaveis no commit, sem alterar oraculos.
- Limpeza `2eed4424`: removeu flags/implementacoes finish, none e opacity/geometry reprovadas e apenas seus testes exclusivos. Default class-freeze, circulo520, fallback/epoch e guardas preservados; revisao independente em `rejected-experiments-cleanup-independent-review-20261005-0036.md`.
- V17 em preparacao: dono estavel `data-section-key` para estilos internos de telas retidas, mais filtros redundantes de especificidade zero em sete regras CSS para reduzir candidatos de matching. 89/89 testes de tema/controles/owner/guardas/scroll/intent passaram; performance ainda nao medida. Nao altera main/app-content dinamicos, numeros de geometria, pagamento/auth ou substrato/baselines.
- Producao relida 00:32 BRT: sete latest SKIPPED8ccb/effective SUCCESSD706, sem inflight; painel/loja200D706, API200/PRONTO, novo canario HEALTHY03:32:10UTC; Actions desativadas/filas0 nos dois repos. Vigia40116c37 ativo100%, tag8ccb e roster canonicoD706. Manifesto publico200 anuncia Winbeta5/Macbeta6. Recibo `production-watch-resume-20261005-0032.md`, SHA `4ff60605e45825ec7e59519440d81ac157e3d8020f438b5efa1ed732906856aa`.

Nenhuma otimizacao desta retomada foi publicada. Benchmarks continuam Windows/headless/MacIntel/CPU4, nao Mac/Brave/Radeon fisicos. A nova auditoria integral dos instaladores foi autorizada, sem instalar NSIS na conta principal ou sobrescrever pacotes publicados.
