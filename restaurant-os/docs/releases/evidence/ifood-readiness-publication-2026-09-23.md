# Publicação do diagnóstico iFood e limites da ativação

A PR [316](https://github.com/LuizDanielOliveira/MaWall/pull/316) foi mergeada em `6880332b83d9a5a27986ec07458860518c02e76d` em 23/09/2026, 04:08:31 UTC. Ela preserva conexões iFood não verificadas em rascunho e permite consultar o diagnóstico sem habilitar escrita.

## Verificações observadas

- API: 38/38 testes focados, TypeScript e ESLint dos arquivos alterados passaram.
- Web: 113/113 testes focados, TypeScript e ESLint dos arquivos alterados passaram. O build completo, a verificação de segredos no frontend e os limites de tamanho dos bundles também passaram.
- Railway autenticada, 04:19:48 UTC: painel `MaWall`, API `intelligent-charm`, worker principal, outbound, analytics e Kafka consumer estavam `SUCCESS` no SHA `6880332b`. O cardápio público não teve alteração de entrada neste merge.
- Monitor externo: roster `6880332b` publicado e identidade confirmada em 04:19:00 UTC, preservando os bindings existentes. Nenhum disparo manual de cron/alerta ou escrita manual no KV foi feito. A confirmação da configuração não equivale a observação natural após a janela de tolerância.
- Navegador autenticado na filial Design: `/app/integrations` abriu o diagnóstico produtivo após a atualização do aplicativo em cache, sem o antigo 403 e sem controles de gestão. Não foi necessário apagar armazenamento nem autenticar novamente.
- O painel mostrou `productionRuntimeEnabled: false`, aprovação do aplicativo não identificada para a conexão da filial e autorização do merchant não comprovada. Nenhuma dessas condições foi convertida em aprovação.
- A lista geral tinha 19 itens, incluindo módulos adicionais. Não se deve interpretar esse número como requisito de homologar todos os módulos para operar Order/Events. O vínculo documental desta conexão com o aplicativo do relatório 60/60 ainda não está identificado.
- GitHub Actions do merge terminou em `startup_failure` (execuções 35817123435, 35817121641 e 35817117340). CI oficial continua pendente, sem waiver.

## Ajuste de apresentação

O modo de consulta passa a explicar que a lista pode incluir módulos opcionais e que o escopo depende do aplicativo vinculado à conexão. Textos que apontavam para configuração ou ações ausentes são substituídos por descrições de consulta. A alteração preserva itens, contagens, status, responsáveis, detalhes específicos e evidências; não modifica a decisão da API.

O ajuste passou em 30/30 testes focados, TypeScript e lint. Os casos renderizados em PT/EN verificam a conservação dos 19 itens e da contagem, a precedência de `detailCode` conhecido/desconhecido e a ausência de declaração de GO mesmo quando todas as verificações recebidas estão `READY`.

## Trabalho de produção ainda necessário

A aprovação final externa e a autorização de uma loja real ainda precisam ser comprovadas. Também falta implementar a liberação interna limitada a Order/Events; estas correções de diagnóstico não a implementam.

A revisão identificou caminhos concretos que a futura política deve cobrir: resolução/preflight de capacidades, controllers por operação, eleição e execução das filas, ACK após persistência, drain de comandos e transporte do adapter. O sync também chama módulos Financial, Review, Logistics e Catalog. A sonda de conexão consulta Catalog; preview de importação e propagação de estoque/produtos podem acessar o adapter fora do painel de gestão. Portanto remover o bloqueio genérico não constitui uma liberação restrita ao escopo homologado.

Há estruturas existentes úteis (`executionRevision`, segredo com escopo de tenant/filial e claim de merchant), mas ainda não existe autorização persistida vinculada à identidade efetiva do aplicativo. Um registro de autorização por conexão e vínculo de geração nos comandos são opções de implementação a avaliar; não são exigências documentais atribuídas ao iFood. A identidade deve vir da credencial efetivamente usada, pois o conteúdo selado pode prevalecer sobre `config.clientId`.

Nenhum pedido real de iFood foi processado como parte destas verificações. O comentário para o suporte permanece preparado e não enviado, aguardando autorização do titular; também foi solicitada a identificação da primeira loja real e da filial correspondente.
