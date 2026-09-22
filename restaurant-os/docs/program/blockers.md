# Paredes externas — 30 blockers: 23 abertos, 7 `RESOLVED_PROVEN`

```yaml
baseline_sha: 3cfcb5cb5cde468dd7f2ebf1946ef68f83094788
generated_at: 2026-09-22
blockers_total: 30
source: legacy imported-state + conservative Git reanchor
source_snapshot_sha: 2864e6a8d1e93f0aad27672c94d3366317cbda55
source_snapshot_drift: 791
```

> **Projeção, não fonte.** Os 30 registros vieram do snapshot v3 e foram
> preservados aqui como legado. Não há fonte v4 disponível ou versionada. O v3
> externo existe sem Git, e seu `MANIFEST.sha256` cobre 105 dos 1.422 arquivos
> observados; por isso, nenhuma resolução histórica é promovida automaticamente.
> O snapshot está 791 commits atrás de `3cfcb5cb`.

As descrições de evaluator e `RESOLVED_PROVEN` abaixo registram a releitura
histórica de 29/08/2026. Nesta reancoragem elas são contexto, não prova same-SHA
do candidato. O lançamento continua `NO_GO` até cada parede relevante ganhar
evidência atual.

**O que mudou desde 21/08.** A projeção anterior dizia “todos os 25 têm
`resolution_state: OPEN`”. Isso deixou de ser verdade: na releitura de
29/08/2026 a fonte declara **18 `OPEN` e 7 `RESOLVED_PROVEN`**, e o evaluator
executado contra `fb55cc9a` confirma os mesmos 18 em
`program_complete.active_blocker_ids` e devolve `trusted_cleared: true` para os
7 restantes. Sete paredes caíram de verdade entre 21 e 25/08; copiar o número
velho teria escondido isso.

Nenhum blocker fecha apenas com código. O scheduler bloqueia somente dependentes
e preserva `independent_work`; portanto, uma parede externa não autoriza
promover a capability, mas também não proíbe trabalho local default-off que não
produza efeito externo. Simetricamente, uma parede derrubada **não** promove a
capability que ela travava: as capabilities com prova legada continuam
`UNPROVEN` neste candidato porque a prova é de outro SHA (ver `current-state.md`
§3).

| Grupo editorial                       |  Total | Abertos | `RESOLVED_PROVEN` |
| ------------------------------------- | -----: | ------: | ----------------: |
| Governança e release scope            |      4 |       2 |                 2 |
| Operação e infraestrutura             |      4 |       1 |                 3 |
| Plataforma e integrações              |      6 |       4 |                 2 |
| Pagamentos e regulação                |      5 |       5 |                 0 |
| IA, Help e privacidade                |      6 |       6 |                 0 |
| Negócio, hardware e segurança externa |      5 |       5 |                 0 |
| **Total**                             | **30** |  **23** |             **7** |

---

## A — Governança e release scope

### `BLK-GITHUB-GOV-001` · Proteção de branch e checks obrigatórios

- **Resolução:** `RESOLVED_PROVEN` — `trusted_cleared: true` no evaluator de
  29/08.
- **Estado/dono:** `BLOCKED_AUTHORITY` · Repository Administrator
- **Destrava:** `CI-COVERAGE-001`, `PGM-GIT-GOV-001`, `REL-SHA-001`; gates
  G-1/G1.
- **Evidência de resolução:** `EV-20260821-PGM-GIT-GOV-001-001`.
- **Evidência que fecha:** export/screenshot sanitizado do ruleset e PR de teste
  efetivamente bloqueado.
- **Trabalho independente:** manter CODEOWNERS, release policy e workflows
  alinhados.
- **Estado observado no repositório:** PR #61 e o merge `e9597e2e` passaram os
  contextos `Static checks and test suites` e `Portable Semgrep SAST`; o ruleset
  ativo `main-required-gates` (`21083236`) exige ambos com `strict=true`,
  `integration_id=15368` e sem bypass. PR obrigatório, resolução de threads,
  `deletion` e `non_fast_forward` também estão ativos. Em 21/08 o dono decidiu
  formalmente que não haverá segunda identidade revisora — risco aceito
  declarado. A fonte lavrou essa decisão e o blocker saiu de `OPEN`.
- **O que isto NÃO fecha:** `PGM-GIT-GOV-001` continua `UNPROVEN` no candidato.
  A parede caiu; a prova same-SHA da capability, não.
- **Observação de 22/09/2026:** A resolução acima é histórica. A consulta da
  main anterior à #311 retornou protected=false e as PRs #304/#306/#307 estavam
  sem status checks. O titular autorizou merge; isso não restabelece proteção de
  branch nem equivale a CI verde.

### `BLK-RELEASE-SCOPE-001` · Escopo W1 ainda é TEMPLATE

- **Resolução:** `RESOLVED_PROVEN` — `trusted_cleared: true` no evaluator de
  29/08.
- **Estado/dono:** `BLOCKED_DECISION` · Founder/Business
- **Destrava:** nove capabilities W1; gate G2.
- **Evidência de resolução:** `EV-20260825-PGM-GIT-GOV-001-002`.
- **Evidência que fecha:** evaluator carrega o scope LIVE sem erro de
  `record_kind`.
- **Trabalho independente:** corrigir tipos de prova, capturar artefatos
  vermelhos e reexecutar no candidato.
- **CONTRADIÇÃO MEDIDA, ainda aberta.** A fonte declara este blocker resolvido,
  mas o evaluator executado contra `fb55cc9a` devolve `release_scope_id: null` e
  reprova seis capabilities com
  `scoped capability requires a loaded LIVE release scope` (`INT-KERNEL-001`,
  `SEC-VAULT-001`, `QA-PROVIDER-001`, `OFF-SYNC-001`, `INT-CURSOR-001`,
  `INT-PROVIDER-MANIFEST-001`). Ou seja: o scope LIVE não é observável na
  avaliação deste candidato. Enquanto isso não for reconciliado no control
  plane, trate a resolução como **declarada, não observada** — a evidência que
  este documento tem contradiz a que a fonte declara.

### `BLK-SUPPORT-ACCESS-001` · Acesso de suporte agindo como o cliente

- **Estado/dono:** `BLOCKED_DECISION` · Founder/Security/Legal — **dono a
  nomear**
- **Destrava:** `IMPERSONATION_ENABLED`.
- **Ação humana:** aprovar a política de quem pode agir em nome de um usuário do
  cliente, com consentimento, escopo, prazo e registro auditável — e a base
  legal disso perante a LGPD.
- **Evidência que fecha:** **não definida.** Proposta a aprovar: política
  escrita e aprovada, trilha de auditoria provada same-SHA (quem agiu, quem
  autorizou, o que fez, por quanto tempo) e revisão independente.
- **Estado medido:** trava `SUP_01_NOT_CERTIFIED` em `release-capabilities.ts`,
  sem registro aqui até 03/09/2026. Agir como outra pessoa dentro do sistema de
  um cliente é decisão de política e de base legal, não de código.

### `BLK-ACTIONS-DISABLED-001` · GitHub Actions sem execução de jobs — causa administrativa ainda não comprovada

- **Estado/dono:** `BLOCKED_AUTHORITY` · Repository Administrator/Owner. O
  identificador histórico foi preservado, mas a leitura de 21/09 confirma
  enabled=true e workflows active; não se afirma desligamento atual.
- **Destrava:** `CI-COVERAGE-001`, `REL-SHA-001`, `PGM-GIT-GOV-001` e prova do
  SHA exigida pelo merge; gates G-1/G1. Run criado sem jobs não certifica os
  testes.
- **Ação humana:** conferir a mensagem administrativa da execução,
  uso/faturamento e políticas da conta; solicitar suporte ao GitHub se
  necessário. Não afrouxar o ruleset nem atribuir a falha ao budget antigo sem
  evidência atual.
- **Evidência que fecha:** um run de `ci.yml` e um de `security.yml` com jobs e
  checks concluídos no SHA do candidato. Qualquer substituição de autoridade de
  release exige decisão separada; não é realizada por esta auditoria.
- **Trabalho independente:** preparar e validar o candidato localmente,
  preservando resultados, falhas e identidade do artefato. Os testes locais não
  autorizam sozinhos merge, alteração do ruleset ou publicação do vigia.
- **Estado medido:** API GitHub em 21/09/2026: enabled=true,
  sha_pinning_required=true, cinco workflows active e referências uses fixadas
  em SHA. Run 35609745643, evento schedule, SHA e86a777b, path BuildFailed,
  conclusion startup_failure; total_count de jobs=0 e nenhum check-run na suíte.
  Isso não revela o motivo administrativo exato. A hipótese de vigia com roster
  antigo exige leitura do Worker instalado; SHAs diferentes entre API, web e
  menu são esperados quando os watchPatterns diferem.

## B — Operação e infraestrutura

### `BLK-ALERT-OWNER-001` · Destino humano e escala on-call

- **Resolução:** `RESOLVED_PROVEN` — `trusted_cleared: true` no evaluator de
  29/08.
- **Estado/dono:** `BLOCKED_DECISION` · Owner/SRE
- **Destrava:** `OPS-ALERT-001`, `COM-SUPPORT-001`, `INT-RUNTIME-OBS-001`; gates
  G1/G2/G3.
- **Evidência de resolução:** `EV-20260823-OPS-ALERT-001-001`,
  `EV-20260824-OPS-ALERT-001-003`, `EV-20260825-OPS-ALERT-001-005`.
- **Evidência que fecha:** alerta sintético recebido, reconhecido e encerrado no
  SLA; dead-man switch validado.
- **O que isto NÃO fecha:** `OPS-ALERT-001` continua `UNPROVEN` no candidato — a
  prova ativa está em `c1ccaabd`, 214 commits atrás.
- **Observação 22/09:** Monitor sintético recuperado com duas execuções naturais
  completas no SHA 7be9f5b2. No roster atual API/painel d003aede e cardápio
  3cfcb5cb, menu-health/menu-version recuperaram naturalmente às 22:45 UTC;
  [observação](../releases/evidence/watchdog-3cfcb5cb-observe-2026-09-22T22-45-08-258Z.json).
  Oito estados healthy e seis identidades correspondentes, mas só os dois checks
  do menu têm timestamp novo; identidades API/painel permanecem de 22:00 e
  live/ready de 21:45. Tolerância de 20 minutos ainda não expirada; prova
  posterior à tolerância e reconhecimento humano pendentes.

### `BLK-TENANT-ENFORCE-001` · Sair de `TENANT_GUARD_MODE=log`

- **Resolução:** `RESOLVED_PROVEN` — `trusted_cleared: true` no evaluator de
  29/08.
- **Estado/dono:** `BLOCKED_AUTHORITY` · Security/SRE/Owner
- **Destrava:** `TEN-GUARD-001`; gate G1.
- **Evidência de resolução:** `EV-20260823-TEN-GUARD-001-003`,
  `EV-20260824-TEN-GUARD-001-005`, `EV-20260825-TEN-GUARD-001-007`.
- **Evidência que fecha:** zero leaks, falso positivo sob limite, enforce em
  coorte e rollback exercitado.
- **O que isto NÃO fecha:** `TEN-GUARD-001` continua `UNPROVEN` no candidato.
- **Observação 22/09:** API e quatro workers em d003aede declararam
  TENANT_GUARD_MODE=enforce no snapshot autenticado de 22:35 UTC do candidato
  3cfcb5cb. Configuração e identidade por serviço não substituem a prova
  integral de isolamento/rollback do gate.

### `BLK-DLQ-AUTH-001` · Drenagem autorizada da DLQ produtiva

- **Estado/dono:** `BLOCKED_AUTHORITY` · Incident Commander/Owner
- **Destrava:** `OPS-DLQ-001`; gate G1.
- **Ação humana:** aprovar change record por classe/lote após diagnóstico
  read-only.
- **Evidência que fecha:** disposition por classe, canary reconciliado,
  `critical aged=0` e 24 h sob SLO.
- **Trabalho independente:** inventário read-only, fake de replay e
  reconciliação.

### `BLK-BACKUP-001` · Backup externo/PITR e janela de restore

- **Resolução:** `RESOLVED_PROVEN` — `trusted_cleared: true` no evaluator de
  29/08.
- **Estado/dono:** `BLOCKED_BACKUP_OWNER` · Owner/Infrastructure Provider
- **Destrava:** `OPS-BACKUP-001`, `REL-ROLLBACK-001`, `PILOT-JOURNEY-001`,
  `CERT-RELIABILITY-001`; gates G1/G2/G6.
- **Evidência de resolução:** `EV-20260823-OPS-BACKUP-001-001`,
  `EV-20260824-OPS-BACKUP-001-003`, `EV-20260824-OPS-BACKUP-001-004`,
  `EV-20260825-OPS-BACKUP-001-006`.
- **Evidência que fecha:** backup identificado, restore íntegro, RPO/RTO medidos
  e reconciliação assinada.
- **O que isto NÃO fecha:** `OPS-BACKUP-001`, `REL-ROLLBACK-001`,
  `PILOT-JOURNEY-001` e `CERT-RELIABILITY-001` seguem `UNPROVEN` no candidato.
- **Observação 22/09:** Backup oficial extraordinário já no schema 254
  restaurado com API d003aede local, 439 indicadores, zero migrations e seis
  leituras HTTP aprovadas;
  [prova nativa 254](../releases/evidence/backup-native254-and-api-d003aede-2026-09-22.md).
  141,93 s locais não são RTO Railway; failover, jobs/chaves e rollback
  continuam sem prova integral.

## C — Plataforma e integrações

### `BLK-IFOOD-001` · Homologação e merchant real do iFood

- **Estado/dono:** `BLOCKED_EXTERNAL_HOMOLOGATION` · Integrations/Business Owner
  · readiness `D3_PARTIAL`
- **Destrava:** dez capabilities, incluindo Integration Hub/QA de escala; gates
  G2/G5.
- **Ação humana:** conferir módulos e credenciais do aplicativo aprovado e
  autorizar merchant piloto. A rodada Order/Events por polling apresentada em
  22/09 concluiu 60/60; Logistics/Financial só são necessários quando fizerem
  parte do escopo a ativar.
- **Evidência que fecha:** capability matrix por módulo, autorização do merchant
  e operação publicada comprovada no escopo aprovado. A definição histórica
  ampla também requer write-back e settlement reconciliados; o resultado
  Order/Events sozinho não fecha todos os módulos do pacote.
- **Trabalho independente:** preparar ativação delimitada por módulo, registrar
  a homologação e corrigir prontidão que hoje força ACTION_REQUIRED; preservar
  journal, isolamento e flags desligadas até código/configuração coerentes.
- **Observação 22/09:** Relatório do titular: CONCLUDED, 60/60 em
  pedidos/eventos por polling;
  [avaliação iFood](../releases/evidence/ifood-homologation-assessment-2026-09-22.md).
  API d003aede às 22:35 UTC: IFOOD_ENABLED=false e
  INTEGRATION_WRITES_ENABLED=false. A parede INT_01_NOT_CERTIFIED permanece; a
  checagem autenticada do app aguarda login. A homologação é reconhecida, mas
  não demonstra ativação produtiva no MaWall.

### `BLK-MAPBOX-001` · Tokens restritos e política de geocoding

- **Resolução:** `RESOLVED_PROVEN` — `trusted_cleared: true` no evaluator de
  29/08.
- **Estado/dono:** `BLOCKED_EXTERNAL_TOKEN` · Owner/Platform
- **Destrava:** `SEC-MAPBOX-001`, `DEL-DISPATCH-001`, `DEL-GPS-001`; gates
  G1/G2.
- **Evidência de resolução:** `EV-20260823-SEC-MAPBOX-001-001`,
  `EV-20260824-SEC-MAPBOX-001-003`, `EV-20260825-SEC-MAPBOX-001-005`.
- **Evidência que fecha:** nenhum `sk.*` em bundle/log, mapas/fallbacks 200 e
  billing aprovado.
- **O que isto NÃO fecha:** `SEC-MAPBOX-001` continua `UNPROVEN` no candidato.
- **Observação de 22/09/2026:** A restrição que omitia pedir.mawall.com.br foi
  corrigida no fluxo oficial após autenticação do titular; mapa e ajuste do pino
  foram conferidos no domínio público. A #311 validou Mapbox real nas origens
  locais já permitidas, sem ampliar restrições. Permanece a conciliação da
  política de armazenamento permanente do geocoding com a conta/contrato; não se
  declara licença ou billing aprovados.

### `BLK-EMAIL-001` · Provider de e-mail e DNS

- **Resolução:** `RESOLVED_PROVEN` — `trusted_cleared: true` no evaluator de
  29/08.
- **Estado/dono:** `BLOCKED_EXTERNAL_CONTRACT` · Owner/Platform
- **Destrava:** `MAIL-001`; gates G2/G3.
- **Evidência de resolução:** `EV-20260825-MAIL-001-005`.
- **Evidência que fecha:** SPF/DKIM/DMARC, bounce, complaint e suppression
  testados.
- **Nota:** `MAIL-001` é a única capability do registry com maturidade declarada
  `PRODUCTION_PROVEN`. Isso é o **baseline declarado** pela fonte, não o
  resultado do evaluator, que a devolve `UNPROVEN` neste candidato.

### `BLK-META-001` · WhatsApp oficial

- **Estado/dono:** `BLOCKED_EXTERNAL_HOMOLOGATION` · Owner/Marketing/Privacy ·
  readiness `D0_UNKNOWN`
- **Destrava:** `WA-OFFICIAL-001`, `WA-AI-001`, `GROW-META-001`; gates G3/G5.
- **Ação humana:** escolher Cloud API/BSP, iniciar verificação e aprovar
  finalidade/consentimento.
- **Evidência que fecha:** webhook/template homologados, opt-out funcional e
  DPA.
- **Trabalho independente:** domain, fake, handoff e testes de consentimento.

### `BLK-MARKETPLACE-002` · Segundo marketplace

- **Estado/dono:** `BLOCKED_EXTERNAL_CONTRACT` · Business/Integrations
- **Destrava:** `MKT-SELECT-001`, `MKT-SECOND-001`, `MKT-PORTFOLIO-001`; gate
  G5.
- **Ação humana:** somente após iFood estável, escolher provider e obter
  readiness D3.
- **Evidência que fecha:** capability matrix, homologação e piloto individual.
- **Trabalho independente:** SDK neutro e harness de contrato.

### `BLK-PUBLIC-LINK-001` · Revalidação do link público para cupom e vale

- **Estado/dono:** `AWAITING_PUBLICATION_VALIDATION` · Luiz / responsável pela
  integração. Merge autorizado em 22/09; capacidade habilitável em código, com
  ativação e prova publicada ainda pendentes. CI remoto indisponível não foi
  marcado como aprovado.
- **Destrava:** `PUBLIC_COUPON`, `PUBLIC_VOUCHER_ON_DELIVERY`.
- **Ação humana:** Autorização registrada em 14/09/2026 a partir do pedido do
  usuário nesta conversa: implementar descontos e mais formas de pagamento e
  concluir PR, merge e produção. A autorização cobre o escopo e sua publicação;
  não declara credenciamento de operadora de vale, pagamento real nem criação de
  campanhas comerciais. Defaults globais false e adesão explícita da filial
  permanecem.
- **Evidência que fecha:** Gate de navegador same-SHA com
  `--include-conditional-public-link`: `coupon-applied`, `coupon-refused` e
  `voucher-on-delivery` verdes nos dois viewports, registrados em
  `capabilityProfiles.publicLink`. O CI executa esse perfil junto de
  `--include-conditional-online-payment`, com `sourceSha` e artifact vinculados
  ao candidato. Acrescentar os resultados das integrações PostgreSQL de cupom e
  vale, dos contratos de produção global/filial e da publicação antes de
  encerrar a pendência. A execução com HTTP controlado não prova liquidação de
  pagamento externo.
- **Estado medido:** Nesta entrega o hard-off de `PUBLIC_COUPON` e
  `PUBLIC_VOUCHER_ON_DELIVERY` foi retirado, preservando safeDefault false,
  dependência de storefront e política local de vale. Isso permite o opt-in e
  não ativa Railway ou filiais. Aguardando provas do SHA final, CI e publicação;
  não é `RESOLVED_PROVEN`. O bloqueio original foi instalado em `a4867302`
  (20/08/2026) e registrado em 03/09/2026. Nenhuma outra pendência é promovida
  por esta alteração.

## D — Pagamentos e regulação

### `BLK-PIX-001` · Provider Pix, merchant e KYC

- **Estado/dono:** `BLOCKED_EXTERNAL_TOKEN` · Owner/Finance/Payments
- **Destrava:** `PAY-PIX-PILOT-001`, `CHK-PIX-001`, `PAY-PIX-PROD-001`; gates
  G2/G5.
- **Ação humana:** confirmar provider/rail, concluir KYC e colocar a credencial
  no cofre.
- **Evidência que fecha:** charge limitada, callback perdido, refund e
  reconciliação D+1.
- **Trabalho independente:** fake/contract/fault e PaymentIntent
  server-authoritative.
- **Observação de 22/09/2026:** A #305 registra consultas a Pix reais existentes
  no PSP. Portanto, ausência geral de credencial ou de pagamento funcional não
  descreve o estado atual. O ciclo de callback perdido, refund e reconciliação
  D+1 continua sem certificação integral nesta projeção.

### `BLK-BILLING-001` · Packaging e cobrança SaaS

- **Estado/dono:** `BLOCKED_DECISION` · Business/Finance
- **Destrava:** `BILL-SAAS-001`, `ONB-SELF-001`; gates G2/G3.
- **Ação humana:** aprovar provider, planos, limites, dunning, nota e suspensão
  com Finance/Legal.
- **Evidência que fecha:** subscription, invoice, webhook e reconciliação em
  sandbox/piloto.
- **Trabalho independente:** adapter/fake e separação do ledger do restaurante.

### `BLK-FISCAL-001` · Provider fiscal, UF e regime

- **Estado/dono:** `BLOCKED_EXTERNAL_CONTRACT` · Owner/Accountant/Fiscal
  Specialist
- **Destrava:** cinco capabilities fiscais; gate G6.
- **Ação humana:** selecionar provider/especialista, UF/regime e ambiente de
  homologação.
- **Evidência que fecha:** matriz assinada, rejeições/contingência/numeração
  homologadas e XML reconciliado.
- **Trabalho independente:** modelo, fake, schemas e state machine.

### `BLK-TEF-001` · Rail e kit físico de TEF

- **Estado/dono:** `BLOCKED_HARDWARE` · Owner/Payments/Hardware Partner
- **Destrava:** `PAY-TEF-001`, `KIOSK-001`; gate G6.
- **Ação humana:** selecionar rail/provider e disponibilizar device/lab.
- **Evidência que fecha:** venda, cancelamento, queda, retomada e settlement em
  hardware real.
- **Trabalho independente:** protocolo tipado e terminal fake.

### `BLK-CARD-001` · Provider de cartão e escopo PCI

- **Estado/dono:** `BLOCKED_EXTERNAL_CONTRACT` · Owner/Payments/Legal
- **Destrava:** `PAY-CARD-001`, `CHK-CARD-001`; gate G6.
- **Ação humana:** aprovar provider/modelo, KYC, 3DS, antifraude e escopo PCI.
- **Evidência que fecha:** auth/capture/3DS/refund/chargeback/settlement
  homologados.
- **Trabalho independente:** adapter token-only e fake.
- **Observação de 22/09/2026:** A #305 comprovou uma compra real de cartão de R$
  1,00 capturada e liquidada, com recebedor e referência corretos. O estorno
  sandbox que inicialmente respondeu HTTP 500 foi confirmado pelo PSP em 22/09 e
  a recuperação local produziu uma única reversão. Isso não certifica estorno
  com dinheiro real, endpoint/worker/webhook produtivos, 3DS ou chargeback; as
  provas originais e seus SHAs permanecem separadas.

## E — IA, Help e privacidade

### `BLK-PRIVACY-001` · Matriz de tratamento e responsável

- **Estado/dono:** `BLOCKED_DECISION` · Owner/Legal/Privacy
- **Destrava:** 21 capabilities, agora incluindo conversas, provider/tools de IA
  e Help; gates G3/G5/G6.
- **Ação humana:** aprovar finalidade/base legal, retenção, DPA/suboperadores,
  direitos e responsável.
- **Evidência que fecha:** delete/export/retention testados e documentos
  aprovados.
- **Trabalho independente:** inventário, consent ledger e enforcement tests.

### `BLK-OPENAI-001` · Contrato, segredo, custo e canary OpenAI

- **Estado/dono:** `BLOCKED_EXTERNAL_TOKEN` · Owner/AI Platform/Privacy/FinOps ·
  readiness `D2_DISCOVERED`
- **Destrava:** `AI-PROVIDER-001`, `AI-COST-001`, `AI-EVAL-001`; gates G5/G6.
- **Ação humana:** aprovar DPA, budget e model allowlist; colocar
  `OPENAI_API_KEY` no secret store da API.
- **Evidência que fecha:** preflight sanitizado, sandbox autorizado,
  custo/latência e canary tenant-scoped sob scope LIVE.
- **Trabalho independente:** porta/adapter/fake, quota concorrente e eval
  offline default-off.

### `BLK-AI-RETIRE-001` · Retirada controlada do Anthropic

- **Estado/dono:** `BLOCKED_DECISION` · Owner/AI Platform/Security/Release
- **Destrava:** `AI-ANTHROPIC-RETIRE-001`; gate G6.
- **Ação humana:** após janela aprovada, assinar decisão de remoção e nomear
  observer do rollback por artefato.
- **Evidência que fecha:** janela sem incidente, rollback por digest ensaiado e
  aprovação independente.
- **Trabalho independente:** scan de imports e runbook de rollback.

### `BLK-HELP-CONTENT-001` · Conteúdo da ajuda sem revisão de domínio

- **Estado/dono:** `BLOCKED_DECISION` · Product/Customer Operations/Domain
  Owners
- **Destrava:** `HELP-CATALOG-001`, `HELP-CENTER-001`, `AI-HELP-TOOLS-001`; gate
  G5.
- **Ação humana:** nomear owners e revisar conteúdo/risco por domínio.
- **Evidência que fecha:** artifact same-SHA com 100% de cobertura e aprovações
  independentes.
- **Estado medido:** catálogo estrutural existe, mas conteúdo revisado permanece
  0/30.

### `BLK-HELP-SCOPE-001` · Scope LIVE próprio para Help/AI

- **Estado/dono:** `BLOCKED_DECISION` · Founder/Product/Business/Security
- **Destrava:** `HELP-CATALOG-001`, `HELP-CENTER-001`, `AI-HELP-TOOLS-001`; gate
  G5.
- **Ação humana:** criar/aprovar scope LIVE específico; não reutilizar o
  TEMPLATE W1.
- **Evidência que fecha:** evaluator carrega scope same-SHA contendo exatamente
  Help/AI e público aprovado.
- **Trabalho independente:** implementação/testes locais sob flags desligadas e
  conteúdo sanitizado.

### `BLK-AI-MODES-001` · Modos shadow e autonomous da IA

- **Estado/dono:** `BLOCKED_DECISION` · Owner/AI Platform/Security — **dono a
  nomear**
- **Destrava:** `AI_MODE=shadow`, `AI_MODE=autonomous` (teto atual:
  `read-only`).
- **Ação humana:** aprovar AI-01 completo com provedor real e AI-02 — é o que a
  própria trava declara esperar.
- **Evidência que fecha:** **não definida.** Depende de `BLK-OPENAI-001`: sem
  provedor real não existe AI-01 completo. `read-only` foi certificado em
  14/08/2026 somente sobre o adapter determinístico
  (`docs/releases/ai01-readonly-certification-2026-08-14.md`).
- **Estado medido:** trava `AI_01_AI_02_NOT_CERTIFIED` em
  `release-capabilities.ts:256-260`. É um mecanismo separado do mapa condicional
  (`BETA_BLOCKED_AI_MODES`), por isso escapou da primeira varredura de
  03/09/2026 — sem registro aqui até a reanálise do mesmo dia.

## F — Negócio, hardware e segurança externa

### `BLK-DESIGN-PARTNERS-001` · Restaurantes e unidade piloto

- **Estado/dono:** `BLOCKED_DECISION` · Founder/Product/Sales
- **Destrava:** 15 capabilities e gates G2/G3/G4.
- **Ação humana:** recrutar 3–5 restaurantes, uma unidade e sponsor; assinar
  desenho de piloto/medição.
- **Evidência que fecha:** baseline, piloto pago/assistido, métricas
  antes/depois e revisão.
- **Trabalho independente:** scripts de piloto e demo tenant.

### `BLK-PRICING-001` · Oferta, limites e suporte

- **Estado/dono:** `BLOCKED_DECISION` · Founder/Business
- **Destrava:** 11 capabilities; gates G3/G4.
- **Ação humana:** aprovar packaging versionado, preço, limites, pass-through e
  suporte.
- **Evidência que fecha:** propostas/pilotos, CAC/payback, margem e suporte
  medidos.
- **Trabalho independente:** entitlement model e metering fake.

### `BLK-HARDWARE-LAB-001` · Matriz mínima de dispositivos

- **Estado/dono:** `BLOCKED_HARDWARE` · Owner/Customer Operations
- **Destrava:** sete capabilities de print/offline/waiter/kiosk/TEF; gates
  G5/G6.
- **Ação humana:** definir matriz com design partners e montar lab inventariado.
- **Evidência que fecha:** certificação física por modelo, OS e conexão.
- **Trabalho independente:** profiles, parsers, fakes e diagnostics.

### `BLK-PENTEST-001` · Pentest autenticado independente

- **Estado/dono:** `BLOCKED_EXTERNAL_CONTRACT` · Owner/Security
- **Destrava:** `CERT-SECURITY-001`; gate G6.
- **Ação humana:** contratar auditor e aprovar ambiente, escopo, janela e
  budget.
- **Evidência que fecha:** relatório, reteste e zero crítico/alto não aceito.
- **Trabalho independente:** threat models e scans automatizados.

### `BLK-SELF-SERVICE-001` · Entrada por autoatendimento

- **Estado/dono:** `BLOCKED_DECISION` · Founder/Business — **dono a nomear**
- **Destrava:** `SELF_SERVICE_ONBOARDING`.
- **Ação humana:** decidir se um restaurante entra sozinho, sem contato humano,
  e com qual oferta, limite, suporte e verificação de identidade.
- **Evidência que fecha:** **não definida.** Depende de `BLK-PRICING-001`
  (oferta e limites) e de uma decisão de risco sobre entrada sem verificação;
  sem as duas não há o que provar.
- **Estado medido:** trava `SELF_SERVICE_ONBOARDING_NOT_CERTIFIED` em
  `release-capabilities.ts`, sem registro aqui até 03/09/2026.

---

## Como regenerar esta projeção

```bash
node scripts/project-program-truth.mjs
node scripts/check-program-truth.mjs
```

Os blocos acima vêm de `program-truth.source.json`: edite ids, estados, donos,
capabilities e gates lá, nunca aqui. `source_snapshot_sha` continua
identificando o legado; uma evidência nova deve ser acrescentada a uma fonte
append-only disponível e versionada, nunca sobrescrever o snapshot.
