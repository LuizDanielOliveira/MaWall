# Estabilidade, atualização e desempenho do MaWall — 14/09/2026

## Pedido e ponto de partida

Concluir a correção do mapa público e seu merge; investigar os alertas de saúde/versão; auditar o sistema inteiro e implementar melhorias de funcionamento, atualização e desempenho com evidência verificável.

Checkout autorizado: `C:\Users\Luiz\Documents\GitHub\MaWall`. O PR #252 contém somente a correção do mapa, no commit `809b4fc2c80a34925bcd771cce8b6fcec015ba18`; a base é `05753ffae8e7dd4b26755f977740eaea2d1ff69c`. Os demais dez worktrees permanecem independentes. A auditoria começou na branch anunciada `codex/estabilidade-atualizacao-20260914`, a partir desse candidato. Antes de sua publicação, será reancorada no merge confirmado do PR #252.

## Evidência inicial e seus limites

| Frente | Confirmado | Ainda precisa ser demonstrado |
| --- | --- | --- |
| Mapa | Mesmo token público já configurado; Mapbox responde 403 sem Referer e 200 com origem. Correção + oito testes específicos; 591 testes do menu, typecheck e build locais passaram | CI obrigatório, merge, deploy e imagem/pino reais no navegador publicado |
| GitHub Actions | Primeiras execuções não iniciaram por cobrança/limite. A segunda tentativa do PR está executando; Semgrep aprovado | Resultado do gate obrigatório e suíte completa da nova tentativa |
| Produção antes do merge | Sete serviços Railway em 057; sete consultas públicas de versão/saúde passaram em 14/09 | Saúde interna autenticada de filas/replicas; estabilidade após deploy |
| Monitor de versões | Run de atualização de 057 falhou antes de iniciar; último roster completo encontrado era f98. Código já suporta SHA por serviço | Reexecução concluída e recuperação das sondas com estado recente |
| Dependências | Auditoria inicial do pnpm retornou zero advisories reportados | Confrontar versões instaladas, registry, compatibilidade e testes das atualizações |
| Desempenho | Há budgets de bundle e testes de navegador existentes | Medidas atuais por tela, gargalos confirmados e comparação antes/depois |

Uma resposta pública de saúde não certifica a fila interna. Um alerta de identidade com expectativa antiga não prova que o serviço publicado esteja atrasado. Zero advisories reportados não significa auditoria de segurança completa. Relatórios históricos do programa não substituem checks deste candidato.

## Sequência de execução

1. **Estabilizar e concluir a entrega em andamento.** Acompanhar CI do PR #252; executar merge normal; verificar SHA e saúde do storefront. Validar endereço e ajuste do pino em uma aba temporária, sem enviar pedido ou pagamento. Reexecutar o workflow existente do watchdog que ficou bloqueado e acompanhar a próxima atualização automática após o deploy.
2. **Fechar o diagnóstico operacional.** Ler o contrato e o estado recente de `api-fleet`, a origem do erro HTTP e a idade dos heartbeats. Conferir filas, consumidores, outbox, impressão e recuperação de conexão. Para cada alerta, registrar se há falha atual, transição de deploy ou expectativa desatualizada; corrigir a causa encontrada e confirmar recuperação.
3. **Estabelecer a matriz de funcionamento.** Mapear módulos e dependências, relacionar os testes já existentes aos fluxos abaixo e executar somente as verificações que acrescentem evidência ao candidato. Registrar falhas reproduzíveis, origem, correção e teste que detecta a regressão.
4. **Medir e corrigir desempenho.** Registrar peso de carregamento inicial e telas sob demanda, tempo de resposta, volume/frequência de consultas e comportamento de telas operacionais. Priorizar gargalos medidos: renderizações, assinaturas realtime, consultas duplicadas, imagens/vídeos e trabalho de banco/filas. Comparar os mesmos cenários antes e depois, sem elevar budgets para esconder regressões.
5. **Atualizar componentes com compatibilidade demonstrada.** Usar versões publicadas nas fontes oficiais. Aplicar grupos pequenos: correções compatíveis primeiro, ferramentas de build depois, migrações maiores como mudanças explícitas com guia oficial. Verificar engines, peer dependencies, lockfile, bundling e runtime. Não confundir `latest` no registry com uma migração já concluída.
6. **Publicar e verificar o resultado.** Commits por correção, revisão independente, CI do SHA final, PR e merge conforme autorização. Usar o roster por serviço para os deploys segmentados. Confirmar versão, saúde, comportamento real e estado do monitor; registrar limites externos em vez de declarar aprovação não demonstrada.

## Matriz funcional a auditar

| Área | Fluxos e invariantes principais | Evidência apropriada |
| --- | --- | --- |
| Autenticação e permissões | Sessão, refresh, logout, troca de filial, escopo tenant, RBAC/MFA | Contratos, testes de API, navegador com sessão autorizada |
| Pedidos e salão | Criar/editar/cancelar, estados, filtros, identificação, atualização realtime | Testes de serviço/transação e navegador com fixtures |
| Cozinha e bar | Grade, fluxo, foco, passe, saída animada, entrega parcial, reconexão | Testes de domínio + estados e interação no navegador |
| Garçom | Prioridades, mesa, rascunho, envio, pronto, conta, transferência, offline | Testes de idempotência/concorrência + cenários responsivos |
| Conta, caixa e pagamentos | Totais, desconto, troco, divisão, duplicação, webhook, fechamento | Banco de teste e integrações de teste; leitura de produção |
| Link público | Catálogo, mídia/galeria, sacola, cupom, entrega, mapa, agenda, pagamento e acompanhamento | Contratos públicos, navegador e fixtures de pagamento |
| Estoque e cardápio | Disponibilidade, categorias, modificadores, preços, consistência após edição | Testes de API, escopo tenant e invalidação de cache |
| Delivery e integrações | Aceite, estados, retries, assinaturas, eventuais duplicações | Testes de contrato/idempotência e estado operacional recente |
| Filas, eventos e impressão | Heartbeat, job atrasado, replay, consumidor, lease, confirmação | Integração PostgreSQL/Redpanda, fleet e métricas autorizadas |
| Relatórios e IA | Paginação, agregações, geração explícita, permissões e limites | Testes de API/carga controlada e contratos |
| Banco e recuperação | Índices, locks, migrations, backups, evidência de restauração | Plano de consulta/testes e evidências existentes; sem restauração destrutiva em produção |
| Build, deploy e monitor | Runtime, lockfile, versões por serviço, alertas, checks estáveis | Build/CI, inventário publicado e estado do watchdog |

## Critério para considerar uma melhoria concluída

- Problema e cenário de reprodução identificados, com impacto concreto.
- Mudança implementada e revisada no checkout anunciado.
- Teste necessário cobre o comportamento; resultados e SHA registrados.
- Se publicada, versão e resultado confirmados no ambiente alvo.
- Desempenho apresentado com medida antes/depois e contexto da execução; métricas não coletadas ficam explicitamente indisponíveis.

## Execução e descobertas confirmadas

### Alertas de produção

O workflow `watchdog-release-tag` do release `05753ffa` falhou antes de iniciar por cobrança/limite do GitHub. O monitor permaneceu com a expectativa anterior `f98aa7e5`. Após a liberação dos Actions, sua segunda tentativa terminou com sucesso. A leitura independente do Cloudflare confirmou a versão ativa `2675a0d3-2fb1-448a-9c40-c63c8669ccef`, tráfego de 100%, tag `05753ffae8e7dd4b26755f977740eaea2d1ff69c` e roster API/web/menu correspondente.

Em 14/09, às 18:00:48 UTC, a consulta autenticada de `GET /api/health/fleet` respondeu 200, `ok: true`, registro configurado, sem erro de registro e sem problemas. Os cinco componentes esperados estavam presentes, com o mesmo commit 057 e heartbeats inferiores a 22 segundos. O tempo observado de resposta foi 721 ms; essa única amostra não representa benchmark ou percentil de latência.

Às 18:05:50 UTC, a leitura do estado das seis sondas citadas nos alertas confirmou `healthy`, `OK` e zero falhas consecutivas: `api-fleet`, `api-version`, `admin-health`, `admin-version`, `menu-health`, `menu-version`. A última observação registrada era 18:00:14 UTC. O monitor evita regravar estados saudáveis idênticos durante até uma hora; não se deve interpretar essa economia de escrita como ausência de execução. A consulta ao estado não comprova entrega de uma mensagem específica no Discord.

O erro HTTP anterior da frota não foi atribuído a uma biblioteca: não se reproduziu na consulta atual. A divergência de versões tinha causa confirmada no monitor desatualizado, e não exigiu reverter a aplicação.

### Mapa público

O PR #252 foi mergeado às 18:07:10 UTC, no commit `d2a8049804959f47c4b79d3043da7daa216695aa`, após aprovação dos dois checks obrigatórios. A árvore resultante é idêntica à do candidato 809. Sua segunda tentativa de CI terminou com sucesso: API 7.254 testes, PostgreSQL 737, E2E 13, Kafka 6, menu 588 aprovados e três pulados. Os oito testes de mapa passaram. A matriz adicional de 356 casos Chromium ficou pulada nesse candidato; não é apresentada como executada.

Às 18:15:36 UTC, o inventário confirmou somente o menu atualizado para d2a, com os seis demais serviços preservados em 057; sete GETs públicos de versão, saúde e configuração passaram. O navegador real carregou a imagem Mapbox com `strict-origin` e calculou R$ 5,00 para o endereço público da loja (CEP 18070-230, nº 111). Foram verificadas larguras 1280 e 390; nenhum pedido/pagamento foi enviado, e o item temporário foi retirado. O monitor também convergiu automaticamente para o roster correto (menu d2a, API/web 057), confirmado pela versão Cloudflare ativa `16d8ac29-410e-4c01-80d0-3162c989f52c` com 100% do tráfego.

Durante a verificação móvel apareceu um segundo defeito: a regra global `max-inline-size: 100%` limitava a largura da imagem que o ajuste amplia para 130%, deslocando o centro e a escala do pino. A exceção agora se aplica somente à imagem ampliada, mantendo o recorte do mapa e a proteção de overflow dos demais elementos. A prova visual final dessa alteração pertence ao próximo candidato.

### Recusa incorreta de endereço, informada durante a auditoria

O usuário confirmou o mesmo CEP/número e mostrou uma resposta de fora da área sem mapa. A fonte da API revelou um caminho concreto: `PublicGeocodingService.forward` retorna `null` em falha HTTP/rede/timeout de quatro segundos ou ausência de resultado. `DeliveryQuoteService` convertia esse caso em `withinRange: false`, embora nenhuma distância tivesse sido calculada, e ainda emitia token válido por 30 minutos. A tentativa do navegador acima deu certo; não há trace da requisição específica do usuário para atribuir a ela um timeout particular.

A API agora responde `503 DELIVERY_LOCATION_UNAVAILABLE` nesse caso, sem token de recusa geográfica. O reaproveitamento descarta somente negativos legados sem coordenadas; endereços comprovadamente fora do raio continuam bloqueados. A tela oferece tentativa manual com os mesmos campos, sem loop automático. A cotação aguarda CEP e número completos, o blur não duplica o debounce e editar o destino invalida respostas anteriores antes que elas reapareçam. O CEP restaurado é normalizado. Doze testes DOM e 48 testes de API direcionados passaram; revisão independente sem P1/P2 restante. GPS/PIN, quotas e limite de entrega permanecem no contrato existente.

### Atualização do runtime

Node 22.23.2 é um [patch oficial de segurança da série LTS utilizada](https://nodejs.org/en/blog/release/v22.23.2). Os pinos ativos de runtime, workflows, imagens e contratos foram atualizados coordenadamente. O ZIP Windows e o digest multiarch da imagem oficial foram verificados; o runtime antigo foi preservado localmente. Os testes direcionados somaram 127 aprovações; contratos de deploy e lint dos workflows também passaram. Ainda é necessária a validação integral do candidato e do runtime publicado.

### Compatibilidade de dependências

A auditoria inicial do grafo retornou zero advisories conhecidos e 71 dependências diretas com versões mais recentes. O lote aplicado alterou 42 resoluções diretas, com pnpm 11.26.0, Prisma 7.10.0, BullMQ 5.81.5, Vite 8.3.0 e outras atualizações compatíveis. Instalação imutável, peers, geração Prisma, typechecks API/web e auditoria final (zero advisories reportados, 1.570 dependências) passaram. A [matriz de versões e decisões](DEPENDENCIAS-2026-09-14.md) registra todas as resoluções, fontes e limites.

React 19.3 conflita com o peer do Fiber; TypeScript 7 com lint/testes; Vitest 5 com o pool Cloudflare. Essas migrações não foram forçadas. Turbo 2.10.13, Wrangler 4.131.2 e Zod 4.6.5 ainda não cumpriam a janela existente de 24 horas: foram adotadas as últimas versões maduras compatíveis. O pnpm novo tentou acrescentar exceções automaticamente; elas foram removidas e a política ficou explícita e estrita. O tipo de PostgreSQL 8.23.1 causou conflito demonstrado com a resolução do adaptador; foi mantido em 8.20.0, sem casts para mascarar o erro.

Uma consulta somente de leitura identificou `RAILPACK_NODE_VERSION=22.23.1` na API e nos quatro workers. Essas cinco variáveis precisam acompanhar 22.23.2 no rollout final; web/menu não possuem override. O valor antigo está registrado para reversão e não foi alterado antes da validação do candidato.

### Desempenho: melhorias implementadas

O resumo geral de pedidos já agrupa por status e origem na API. Preservar a interseção dos pedidos ativos nessa mesma resposta permite eliminar as três consultas adicionais por origem. Na cadência configurada de 30 segundos, são seis GETs e doze operações Prisma a menos por minuto por tela aberta, além de evitar repetições por invalidação realtime. Essa conta vem da estrutura de chamadas; não é uma medição de latência em produção. O caminho antigo é preservado durante um rollout com API anterior.

O relógio de agregados da cozinha recalculava snapshots em intervalos de até dez segundos mesmo em abas ocultas. A alteração pausa esse trabalho em abas ocultas com som desabilitado ou mute permanente, sincronizando o horário imediatamente ao retornar. Quando os avisos sonoros estão ativos, a agenda anterior continua para preservar os alertas de prazo, inclusive durante silêncio temporário. Os cronômetros visuais existentes continuam separados. Os testes direcionados passaram: 18 frontend e 26 API; revisão de comportamento incluiu API anterior, rollback, invalidações e áudio em background.

## Configuração e dados

O mapa continua usando o token público `VITE_MAPBOX_PUBLIC_TOKEN`; `MAPBOX_TOKEN` fica no backend. A sincronização do watchdog usa o workflow e os segredos Cloudflare já configurados no GitHub Actions. Nesta etapa não há criação ou ampliação de credenciais. Diagnósticos gravam somente campos necessários, sem valores de tokens, dados de clientes ou corpos brutos de respostas privadas.

## Limite das ferramentas de medição

A skill `web-perf` descreve o Chrome DevTools MCP, indisponível nesta sessão. O roteiro específico de trace desse conector não será apresentado como executado. Serão usados o navegador disponível, os budgets e os testes de desempenho existentes no projeto; qualquer lacuna de LCP/INP/CLS real deve permanecer visível no relatório.
