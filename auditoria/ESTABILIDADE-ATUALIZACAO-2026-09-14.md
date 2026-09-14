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

## Configuração e dados

O mapa continua usando o token público `VITE_MAPBOX_PUBLIC_TOKEN`; `MAPBOX_TOKEN` fica no backend. A sincronização do watchdog usa o workflow e os segredos Cloudflare já configurados no GitHub Actions. Nesta etapa não há criação ou ampliação de credenciais. Diagnósticos gravam somente campos necessários, sem valores de tokens, dados de clientes ou corpos brutos de respostas privadas.

## Limite das ferramentas de medição

A skill `web-perf` descreve o Chrome DevTools MCP, indisponível nesta sessão. O roteiro específico de trace desse conector não será apresentado como executado. Serão usados o navegador disponível, os budgets e os testes de desempenho existentes no projeto; qualquer lacuna de LCP/INP/CLS real deve permanecer visível no relatório.
