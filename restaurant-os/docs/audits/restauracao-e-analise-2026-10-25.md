# MaWall — restauração local e análise técnica

Data: 25/10/2026. Base analisada: `86339baf` (main), com as correções locais de portabilidade descritas abaixo. Quatro agentes dividiram instalação, backend/segurança, frontend/desktop e operação.

## Resultado e alcance

O projeto tem uma base técnica substancial: isolamento de organizações, regras monetárias compartilhadas, comandos idempotentes, fila offline, workers, outbox, auditoria e testes de recuperação. O próximo ganho vem de corrigir inconsistências comprovadas, tornar o ambiente reproduzível e reduzir riscos operacionais; acrescentar funcionalidades antes disso ampliaria a superfície de manutenção.

Foi feita varredura da estrutura de todo o monorepo e revisão aprofundada dos caminhos críticos. Isso não equivale a revisão manual de cada linha, pentest, homologação fiscal, teste físico de impressoras ou certificação da produção. Nenhuma mudança foi publicada e nenhuma base de produção foi alterada.

```mermaid
flowchart LR
  Painel["Painel React / garçom PWA"] --> API["API NestJS"]
  Loja["Loja / portal do entregador"] --> API
  Desktop["Electron / impressão local"] --> Painel
  API --> PG["PostgreSQL / Prisma"]
  API --> Redis["Redis / filas / realtime"]
  Workers["Workers"] --> PG
  Workers --> Redis
  Workers --> Provedores["Pagamentos / fiscal / iFood / IA"]
  Workers -. "opcional no ambiente local" .-> Kafka["Kafka / outbox / inbox"]
```

Os cinco pacotes compartilhados são contratos, cliente de API, núcleo monetário, sincronização offline e catálogo de ajuda. Backup, monitor sintético, watchdog e publicação de mídia completam a operação.

## Ambiente restaurado

| Item | Estado nesta sessão |
| --- | --- |
| Node | 22.23.3, versão exigida pelo repositório |
| pnpm | 11.26.0, versão exigida pelo lockfile/gate |
| Workspace | 11 projetos; 1.559 pacotes reinstalados com `--frozen-lockfile`, reaproveitando cache |
| Electron | Runtime 44.4.4 instalado explicitamente para desenvolvimento desktop |
| Arte do mascote | Dependências de `art/sinapse-mascot` instaladas pelo lockfile |
| Docker | Desktop iniciado; Engine 29.5.2 |
| Banco e Redis | Volumes anteriores preservados; PostgreSQL 16 e Redis 7 locais |
| Banco existente | 10 organizações; seed não executado |
| Migrations | 11 pendentes aplicadas com sucesso, sem reset |
| Configuração | `.env` locais criados; API escuta em 127.0.0.1; URLs de banco/Redis locais |
| Chaves novas | JWT distintos, MFA e cofre gerados localmente; valores nunca impressos |
| Filas | Prefixo local `mawall-local-luiz`, separado das filas históricas |
| Papéis de processo | API em papel `api`; supervisor atribui papel `worker` ao worker |
| Web Push | Par VAPID local gerado; identidade de desenvolvimento |
| Git | Hook de proteção de push instalado neste clone |
| Ferramentas de gate | Actionlint nativo instalado; alternativa Docker 1.7.12 + ShellCheck 0.11.0 validada |

As variáveis opcionais vazias do exemplo precisaram ser omitidas no `.env`: vários schemas aceitam ausência, mas rejeitam string vazia. Um `.env` copiado literalmente do exemplo, mesmo com JWT preenchido, não era suficiente para iniciar os testes que carregam o AppModule. O doctor inicial passou sem detectar isso; ele precisa validar também o schema completo da API. Após a correção local, `validateEnv` passou.

Os arquivos locais e os logs de execução ficam fora do Git. As versões foram restauradas conforme o projeto; isso não significa que sejam as versões mais seguras disponíveis hoje.

Backup cifrado e verificado da configuração nova: `C:\Users\Luiz\backups-mawall\mawall-local-env-2026-10-25.dpapi.json`. Usa Windows DPAPI CurrentUser e contém os três `.env` locais. A recuperação depende da mesma conta/perfil Windows; não substitui backup portátil de um gestor de segredos e não recupera as chaves antigas perdidas. Nenhuma cópia nova em texto aberto foi criada fora dos `.env` locais.

### Uso diário no Windows

O arquivo `C:\Users\Luiz\Documents\GitHub\MaWall\Iniciar MaWall Local.cmd` prepara os serviços e abre o editor/navegador. Pelo terminal:

```powershell
cd C:\Users\Luiz\Documents\GitHub\MaWall\restaurant-os
pnpm local:up       # inicia API, worker, painel e loja
pnpm local:status   # consulta a sessão
pnpm local:stop     # encerra aplicativos; preserva banco e Redis
pnpm infra:down     # opcional: para banco e Redis sem apagar os volumes
```

Painel: `http://localhost:5173`. Loja/portal: `http://localhost:5176` (rotas reais dependem de slug/link e flags). Readiness: `http://localhost:3333/api/health/ready`.

Para repetir o lint/gate no Windows, definir `$env:WORKFLOW_LINT_DOCKER='1'` no terminal evita o timeout nativo observado. O gate com banco também exige `TEST_DATABASE_URL` e `REDIS_URL` locais exportados; ele não deve receber URLs de produção. Não usar `pnpm dev` como substituto da sessão completa até corrigir o problema descrito adiante.

### Chaves do ambiente anterior

O banco contém dois registros MFA e duas referências `scoped:` de credenciais de integração. Em transação somente leitura no banco local, zero dos dois envelopes MFA e zero das duas credenciais autenticaram com as chaves novas. Os dois usuários estão ativos; uma integração está ativa e outra pausada. As chaves novas não recuperam esse material anterior. O resultado sanitizado está em `crypto-compatibility-check.json`, na pasta local da auditoria.

Foram procuradas cópias em Documents, Desktop, Downloads, pastas MaWall de backups/cópias/toolchain, diretórios de projetos, arquivos ZIP, Lixeira, histórico local do VS Code e ambiente de 16 containers. Encontramos dois snapshots do `.env` da API no histórico do VS Code, de junho, mas nenhum contém as chaves MFA/cofre. O histórico local do Codex contém apenas os quatro arquivos desta conversa; a busca sanitizada encontrou zero atribuições candidatas, e `archived_sessions` não existe neste perfil. Dumps SQL e uma chave `.agekey` de backup também existem; não são cópias dessas chaves de aplicação e seus conteúdos não foram expostos.

Pendência: recuperar uma cópia posterior das chaves, ou fazer recuperação/reconfiguração explícita das duas contas MFA e duas integrações locais. Nenhum MFA foi removido e nenhuma credencial foi sobrescrita no banco. Não importar um `.env` antigo inteiro sem conferir destinos: ele pode apontar para serviços remotos.

## Validação

Evidências detalhadas, ignoradas pelo Git: `restaurant-os/.local/dev/audit-2026-10-25/`.

| Verificação | Resultado |
| --- | --- |
| Instalação congelada | PASS |
| Bootstrap/migrations | PASS |
| `dev:doctor` | PASS: versões, dependências, chaves, Docker e conexões TCP locais |
| Estrutura de tenant | PASS: 216 modelos classificados, 133 relações críticas compostas, 260 constraints |
| Escopo de consultas | PASS conforme baseline: 3.533 consultas; 340 sem tenantId explícito em 69 arquivos |
| Registro de specs | PASS: 1.047 arquivos distribuídos em sete suítes |
| MFA runtime | PASS: geração, verificação, replay e URI |
| Unitários da API | PASS após corrigir `.env`: 864 suítes, 13.240 testes |
| Desktop corrigido | PASS: 225/225 testes |
| Rastreabilidade V3 corrigida | PASS: 11/11 testes; checkout com autocrlf preserva LF |
| Contratos do painel | Rodada inicial: 5.529/5.535; seis falhas CRLF corrigidas nos leitores dos testes; reteste normal dos seis arquivos: 37/37 |
| Contratos da loja | Rodada inicial: 1.562 aprovados e um arquivo abortado por CRLF; arquivo corrigido e retestado normalmente: 10/10 |
| Workflows | Nativo excedeu 120 s; nova execução Docker PASS nos quatro workflows |
| Auditoria de dependências | 17 entradas: 6 altas, 8 moderadas, 3 baixas; zero críticas |
| Gate completo de 53 etapas | Concluído em 51,4 min: 47 OK, cinco falhas e uma etapa inconclusiva por timeout; ver reconciliação abaixo |
| Conta nova com Postgres + Redis reais | PASS: 40 invariantes em 40 chamadas HTTP, conta criada completa em banco descartável; 21 chaves Redis de teste removidas |
| Integração com Postgres real | PASS no reteste normal isolado: 180 suítes, 1.759 testes, zero falhas/ignorados; 1.357,928 s; processo terminou com código 0 e removeu o banco descartável |
| Semgrep com regras locais | PASS: seis regras em 4.954 arquivos, zero achados e erros de parser; 29 arquivos >1 MB e 318 ignorados fora do scan |
| Jornada de navegador | PASS: Chrome real, pt-BR/claro, 12 passos de UI + cozinha simulada, quatro passos de estados vazios; backend dublê |
| Navegação no backend local restaurado | PASS em leitura: mapa do salão e visão geral carregaram dados e eventos pela API local, com sessão já existente no navegador; não prova novo login MFA nem execução de venda |
| Inicialização e HTTP locais | PASS: supervisor com API, worker, web e menu ativos; portas 3333/5173/5176 prontas e readiness HTTP 200 com banco/fila/alertas saudáveis |

O gate original permanece registrado como **FALHA**, sem reescrever sua evidência: workflows excederam o timeout nativo, três grupos tiveram diferenças CRLF e os unitários da API encontraram variáveis opcionais vazias. As cinco causas foram corrigidas ou contornadas pela alternativa oficial Docker e retestadas, conforme a tabela. A sexta ocorrência foi o limite de 15 minutos da integração: um resultado inconclusivo, não uma reprovação de assert. Sua reexecução normal, sem esse limite externo e sem mudar asserts ou forçar saída, aprovou os 1.759 testes em aproximadamente 22 min 38 s. A composição desses retestes não é uma nova execução integral 53/53 nem uma atestação de release.

O número de testes não prova ausência de defeitos. Duas inconsistências no CRM e duas limitações no cliente foram reproduzidas separadamente apesar da cobertura extensa existente.

Na partida com o banco preservado, a readiness respondeu 503 porque o marcador durável do job diário `store-order-review.redact` estava atrasado desde 19/10. Havia um worker saudável e nenhuma falha na fila. Antes de agir, confirmamos zero avaliações totais e elegíveis. Uma única execução normal, com horário atual e pelo worker existente, concluiu com zero redações e recuperou HTTP 200; contagem novamente zero após a execução. Não houve alteração direta do marcador nem da regra de saúde. Evidência: `retention-recovery.json`.

O endpoint `/api/health/fleet` é uma verificação diferente: espera o elenco de produção (workers separados, Kafka e identidades de build/schema) e continua reprovando esse perfil local. Não foi flexibilizado para apresentar uma certificação de produção artificial.

## Correções feitas para este clone Windows

1. **Inventário desktop:** o comparador confundia README CRLF com versão desatualizada. Agora confere e escreve mantendo os finais de linha existentes. Foram adicionadas regressões CLI para LF e CRLF, inclusive rejeição de uma versão realmente desatualizada. Arquivos: `apps/desktop/scripts/distribution-inventory.mjs` e `apps/desktop/test/release-policy.test.cjs`.
2. **Rastreabilidade de entregas:** `.gitattributes` agora fixa LF no documento gerado `docs/reviews/entregas-v3-2026-09-27/rastreabilidade.md`. A comparação exata do teste foi preservada; apenas os finais de linha locais foram normalizados.
3. **Contratos textuais de interface:** sete arquivos de teste normalizam CRLF para LF ao ler fontes, antes das comparações e recortes. Nenhum assert foi removido ou relaxado e nenhum CSS/componente de runtime foi alterado. As falhas aparentes de texto, foco, cor e layout desapareceram no reteste sem preload. Logs: `web-eol-retest.log` e `menu-eol-retest.log`.

Não foram modificadas regras financeiras, credenciais de produção, versões de dependências ou funcionalidades de negócio durante esta análise.

## Melhorias prioritárias

### 1. Atualização coordenada de segurança — prioridade alta

O audit tem 17 entradas, mas 15 advisories distintos: dois avisos aparecem nas duas linhas do Undici. São alertas de dependência, não 17 explorações demonstradas.

| Componente | Instalado → correção mínima identificada | Relevância |
| --- | --- | --- |
| Node | 22.23.3 → 22.23.4 | O runtime embute Undici 6.28.1; atualizar só a dependência npm não corrige `fetch` global. Atualizar pins, imagens/digests, launcher e validações juntos. |
| body-parser | 2.3.0 → 2.4.0 | Caminho real Nest/Express da API. Advisory descreve encerramento do processo por requisição comprimida malformada antes da autenticação. |
| Electron | 44.4.4 → 44.9.1 | É runtime entregue ao usuário, embora apareça como devDependency. Correção de confiança TLS exige redistribuir o aplicativo. |
| Zod | 4.6.4/4.4.3 → 4.6.6 | Valida elementos de coleção antes de rejeitar tamanho excessivo. Mecanismo reproduzido; indisponibilidade pública não foi demonstrada. |
| Undici | 7.29.1 → 7.30.1; 6.28.1 → 6.29.1 | Risco depende do consumidor e de resposta malformada/maliciosa. Distinguir SDK, downloader e ferramentas. |
| Multer | 2.4.0 → 2.5.0 | Runtime da API, mas o gatilho documentado de fileFilter assíncrono não foi encontrado no interceptor local. |
| Vitest/mocker | 4.1.11 → 4.1.12 | Dependência de teste; uso dos handlers vulneráveis não foi encontrado na configuração/código locais. |
| fast-uri | 3.1.8 → 3.1.9 | Principalmente CLI/build; `dev:false` pode vir do Prisma CLI declarado em dependencies. |
| serialize-javascript | 7.0.5 → 7.1.3 | Caminho de build do Workbox/Terser. |

Fontes consultadas: [Node 22.23.4](https://nodejs.org/en/blog/release/v22.23.4), [body-parser](https://github.com/expressjs/body-parser/security/advisories/GHSA-27r3-jxmh-p828), [Electron](https://github.com/electron/electron/security/advisories/GHSA-jr5w-w6x2-84p9), [Undici](https://github.com/nodejs/undici/security/advisories/GHSA-xjj6-f33q-929c), [Multer](https://github.com/expressjs/multer/security/advisories/GHSA-q7qp-rjg7-q26m).

Aceite: lockfile revisado, instalação reproduzível, auditoria atualizada, gates relevantes aprovados e instalador desktop reconstruído/homologado. Atualizar todas as bibliotecas para a última major indiscriminadamente não é necessário.

### 2. Corrigir os totais do CRM — defeitos reproduzidos

- `services/api/src/customers/customers.service.ts:111` e `:344`: `paidCents || totalCents` transforma zero legítimo em total da conta. Conta fechada de R$100 totalmente estornada ainda aparece como R$100 de gasto/ticket no CRM. Usar definição canônica do recebido líquido e preservar zero.
- No mesmo serviço, `:334` busca somente dez reservas; `:366–373` usa esse recorte como total e contagem de faltas/cancelamentos. Reprodução: 12 reservas, duas faltas antigas → resposta com 10 reservas e zero faltas. Agregar contadores separadamente; limitar apenas a lista recente.

Aceite: regressões para estorno total/parcial, cliente sem pagamentos e mais de dez reservas. Os achados são de apresentação do CRM; não foi demonstrada movimentação financeira indevida.

### 3. Recuperação automática da fila offline

`packages/offline-sync/src/index.ts:676` e `:1394–1396` agendam retry para 408/425/429, mas não 502/503/504. Em `apps/web/src/waiter/WaiterShell.tsx:141`, a retomada depende de mudança de conectividade, identidade ou quantidade pendente.

Reprodução do kernel em Node com transporte simulado: 429 provocou segunda tentativa e esvaziou a fila; 503 manteve o item pendente após recuperar o transporte, sem evento online. Não foi um ensaio de queda de backend em navegador real. Existe retry manual, portanto não foi comprovada perda de pedido.

Melhoria: backoff limitado com jitter para falhas transitórias, mantendo a mesma identidade/idempotência, visibilidade de pendências e limite de tentativas. Não generalizar repetição automática para operações de impressão com resultado incerto.

### 4. Prazo efetivo para dados de clientes no navegador

`apps/menu/src/state/customer.ts:172` trata expiresAt ausente/ilegível como não vencido; `:275` lê sem iniciar migração de prazo. Um envelope legado continuou retornando nome/telefone com relógio em 2099. Os testes atuais preservam esse comportamento.

Melhoria: migrar o legado com prazo finito já na leitura, remover registros inválidos e cobrir relógio/expiração. É uma limitação técnica de retenção; esta revisão não é parecer jurídico.

Reproduções verificáveis e sanitizadas: `.local/dev/audit-2026-10-25/crm-reproduction.{mjs,json}` e `client-limit-reproductions.{mjs,json}`. Usam o código real com banco/transporte/storage simulados, sem efeitos externos ou dados de clientes reais.

### 5. Setup de um comando e funcionamento de `pnpm dev`

`package.json:45` chama bootstrap + `turbo dev`, mas a API só declara `start:dev`. O dry-run do Turbo confirmou `api#dev = <NONEXISTENT>`: só web/menu iniciam.

Hoje, usar `pnpm local:up`. Para melhorar, criar `setup:local` idempotente que confira versões, configure apenas destinos locais, gere JWT/AES distintos, omita opcionais vazios, instale hooks e rode doctor/bootstrap/build. Depois, fazer o comando padrão iniciar todo o ambiente, com papéis API/worker coordenados. Provar com clone novo em Windows e Linux.

O supervisor atual também reconstrói pacotes e API a cada partida. Um cache validado por fontes, lockfile e toolchain pode reduzir o tempo de abertura sem reaproveitar compilação desatualizada.

O gate impõe 15 minutos por etapa, insuficientes para os 180 arquivos da suíte de integração nesta máquina. Calibrar esse limite com medições ou dividir a execução em grupos com bancos descartáveis independentes; não paralelizar testes sobre o mesmo banco nem remover verificações para obter um resultado verde.

### 6. Relatórios proporcionais ao período consultado

`services/api/src/reports/operational-consistency.service.ts:131`, `:188` e `:219` carregam contas/estornos, caixas/movimentos e baixas de estoque de todo o histórico da filial em memória. O risco cresce com a base; não foi feito benchmark de produção.

Melhoria: agregação SQL, limites de período, paginação e reconciliação incremental/assíncrona. Aceite: medir tempo, memória e quantidade de linhas em bases de tamanhos crescentes, mantendo equivalência dos saldos.

### 7. Reduzir complexidade sem reescrever o sistema

Exemplos medidos: `delivery.service.ts` 8.905 linhas, `ifood.adapter.ts` 8.884, `integration-sync.service.ts` 7.787, `payment-charges.service.ts` 7.359; no frontend, `api.ts` 15.602 e `RoutesDeliveries.tsx` 7.009.

Separar casos de uso, adapters e regras puras por domínio, começando por pagamentos/reconciliação. Preservar locks, transações, idempotência e provas de concorrência. Reduzir gradualmente budgets de `no-unsafe-*` e queries sem tenant explícito; a existência de baseline não prova vazamento.

O lint da API executado nesta sessão passou conforme os orçamentos, mas registrou **766 diagnósticos de dívida aceita**. Passar na catraca significa não exceder os limites atuais; não significa zero problemas de lint.

O cliente central encaminha um schema opcional, mas as chamadas tipadas geralmente não o fornecem. Priorizar validação runtime das respostas financeiras e operacionais; TypeScript sozinho não verifica payload recebido.

### 8. Acessibilidade e qualidade da loja

O gate de navegador do menu declara `axe.status = not-run`. A cobertura atual vem de verificações próprias de DOM, árvore de acessibilidade, foco, teclado e contraste; a ausência de axe, sozinha, não demonstra violação de acessibilidade. O pacote menu também não declara lint.

Adicionar lint de hooks e regras de acessibilidade aos fluxos reais, com ensaio de teclado, zoom e NVDA/VoiceOver. A [W3C orienta combinar automação e avaliação humana](https://www.w3.org/WAI/WCAG22/Understanding/conformance); nenhum check isolado certifica acessibilidade. A ajuda tem cobertura estrutural de 100%, mas `reviewed=0%`/`CONTENT_BLOCKED`: precisa revisão editorial e teste de utilidade com operadores.

### 9. Desktop e publicação confiável

O desktop é piloto online: carrega interface remota, não oferece operação integral offline nem atualização automática. No Mac, `identity:null`, `hardenedRuntime:false` e `gatekeeperAssess:false` documentam a cadeia de distribuição ainda incompleta.

Próximos passos: assinatura/notarização, atualização assinada, homologação física de impressão e recuperação de rede. Manter sandbox, contextIsolation, Node desativado e IPC restrito; esses controles já existem. [Orientação oficial do Electron](https://www.electronjs.org/docs/latest/tutorial/security).

O protocolo da main exige atestação e o hook protege pushes locais, mas pode ser contornado; isso não comprova bloqueio da publicação na Railway quando falta atestação. Respeitando a decisão de não usar Actions, evoluir para uma barreira de publicação com evidência verificada fora do computador do autor. A revisão local não alterou essa decisão.

## Espaço em disco

Inventário anterior às novas ferramentas:

- Arquivos rastreados: aproximadamente 636,7 MiB; `auditoria/` 295,6 MiB e `restaurant-os/docs/` 232,1 MiB. Documentação/evidências representam cerca de 83% dos bytes rastreados.
- Histórico `.git`: 333,1 MiB. Cache `.pnpm-store/v11/index.db` de 16 MiB está rastreado apesar do ignore.
- Docker: imagens 9,145 GB; volumes 19,64 GB; cache de build 8,55 GB, dos quais 6,665 GB eram recuperáveis na medição.
- Um volume de ensaio nomeado ocupa 6,267 GB e está ligado a um container parado. Existem volumes anônimos grandes; ausência de container não prova que o conteúdo é dispensável.
- O supervisor grava logs em append sem rotação (`scripts/local-workspace.mjs:151` e `:487`).

Ordem recomendada: revisar cache de build regenerável; estabelecer retenção de ensaios/logs; retirar cache do índice Git; separar evidências pesadas do checkout com manifestos/hashes. Não reescrever histórico nem apagar volumes automaticamente. A [documentação do Docker](https://docs.docker.com/reference/cli/docker/system/prune/) distingue limpeza de cache de remoção de containers/imagens/volumes. Nenhum volume ou backup antigo foi removido. Apenas o banco descartável de aproximadamente 54 MB criado pela etapa interrompida foi removido por nome exato, com zero conexões e sem FORCE; recibo em `orphan-cleanup.json`. O disco C tinha aproximadamente 72 GiB livres após a instalação.

## O que ainda depende de configuração externa

O núcleo local precisa de banco, Redis, chaves e conta. Loja/retirada/entrega/QR podem ser ensaiados com flags, HMAC/origens locais e pagamento manual. Isso é configuração funcional, não pacote faltando.

IA real, e-mail, mapas avançados, armazenamento R2, Pix/cartões, iFood e fiscal dependem de credenciais e/ou homologação. Não foram habilitados indiscriminadamente. Instalar SDKs não torna essas integrações operacionais.

## Ordem de execução sugerida

1. Fechar restauração das chaves antigas ou recuperação explícita dos quatro registros afetados; padronizar setup Windows.
2. Atualizar segurança em mudança coordenada e validar API/desktop.
3. Corrigir CRM, retomada offline e retenção com regressões comportamentais.
4. Medir e melhorar consultas históricas e desempenho das jornadas; ampliar acessibilidade.
5. Reduzir módulos críticos gradualmente; reforçar distribuição, observabilidade e recuperação física.

Para aceitar uma nova versão, exercitar: venda/caixa/estoque sem duplicação; estorno parcial e total; pedido offline com API 503 e reconexão; entrega física distinta da financeira; fiscal com status real de homologação e emissão idempotente. A documentação atual do programa mantém limites de prontidão; build local aprovado não é autorização automática de lançamento.

Rotas para o ensaio local: PDV `/app/cash` → `/app/sell` → `/app/billing`; estorno no detalhe da conta; garçom `/waiter/tables/{id}/order` → cozinha `/app/kitchen` → `/waiter/tables/{id}/checkout`; entrega `/app/orders` → `/app/delivery`, com link gerado para o portal; fiscal `/app/settings/fiscal` → `/app/billing`. Sem provedor de homologação, validar bloqueio/prontidão e manter emissão externa como pendente.
