# Paredes externas — 25 blockers abertos

```yaml
generated_at: 2026-08-21
blockers_total: 25
source: blockers.yml (control plane, somente leitura)
source_snapshot_sha: 2864e6a8d1e93f0aad27672c94d3366317cbda55
source_snapshot_drift: 175
```

> **Projeção, não fonte.** Esta página foi relida item a item de
> `\\wsl.localhost\Ubuntu\home\luiz\mawall-programa-mestre-v3\blockers.yml`.
> Esse SHA é o snapshot histórico declarado por `blockers.yml`, não o baseline
> operacional corrente do pacote. Ele está 175 commits atrás do candidato Git
> `d495e0ec`, mas já contém os 25 blockers permanentes das frentes GPT/Sinapse,
> Help e Integration Hub.

Todos os 25 têm `resolution_state: OPEN`. Nenhum fecha apenas com código. O
scheduler bloqueia somente dependentes e preserva `independent_work`; portanto,
uma parede externa não autoriza promover a capability, mas também não proíbe
trabalho local default-off que não produza efeito externo.

| Grupo editorial                       | Quantidade |
| ------------------------------------- | ---------: |
| Governança e release scope            |          2 |
| Operação e infraestrutura             |          4 |
| Plataforma e integrações              |          5 |
| Pagamentos e regulação                |          5 |
| IA, Help e privacidade                |          5 |
| Negócio, hardware e segurança externa |          4 |
| **Total**                             |     **25** |

---

## A — Governança e release scope

### `BLK-GITHUB-GOV-001` · Proteção de branch e checks obrigatórios

- **Estado/dono:** `BLOCKED_AUTHORITY` · Repository Administrator
- **Destrava:** `CI-COVERAGE-001`, `PGM-GIT-GOV-001`, `REL-SHA-001`; gates G-1/G1.
- **Ação humana:** executar teste negativo e registrar o `gate-result`
  same-SHA no ledger. Decisão do dono em 21/08/2026: não haverá segunda
  identidade revisora nem aprovação independente — risco aceito declarado;
  o blocker permanece aberto até o control plane lavrar essa decisão.
- **Evidência que fecha:** export/screenshot sanitizado do ruleset e PR de teste efetivamente bloqueado.
- **Trabalho independente:** manter CODEOWNERS, release policy e workflows alinhados.
- **Estado observado no repositório:** PR #61 e o merge `e9597e2e` passaram os
  contextos `Static checks and test suites` e `Portable Semgrep SAST`; o
  ruleset ativo `main-required-gates` (`21083236`) exige ambos com
  `strict=true`, `integration_id=15368` e sem bypass. PR obrigatório, resolução
  de threads, `deletion` e `non_fast_forward` também estão ativos. A evidência
  é parcial: não há segunda identidade/aprovação independente nem teste
  negativo registrado no ledger. O blocker permanece aberto.

### `BLK-RELEASE-SCOPE-001` · Escopo W1 ainda é TEMPLATE

- **Estado/dono:** `BLOCKED_DECISION` · Founder/Business
- **Destrava:** nove capabilities W1; gate G2.
- **Ação humana:** preencher UF/regime/plano/filiais e `approved_by` em `SCOPE-W1-PREW2-001`, mudar para LIVE e recalcular o hash canônico.
- **Evidência que fecha:** evaluator carrega o scope LIVE sem erro de `record_kind`.
- **Trabalho independente:** corrigir tipos de prova, capturar artefatos vermelhos e reexecutar no candidato.

## B — Operação e infraestrutura

### `BLK-ALERT-OWNER-001` · Destino humano e escala on-call

- **Estado/dono:** `BLOCKED_DECISION` · Owner/SRE
- **Destrava:** `OPS-ALERT-001`, `COM-SUPPORT-001`, `INT-RUNTIME-OBS-001`; gates G1/G2/G3.
- **Ação humana:** escolher canal, destino, observer e janela do drill.
- **Evidência que fecha:** alerta sintético recebido, reconhecido e encerrado no SLA; dead-man switch validado.
- **Nota:** o escopo tenant corrigido no candidato não prova que um humano recebe o alerta.

### `BLK-TENANT-ENFORCE-001` · Sair de `TENANT_GUARD_MODE=log`

- **Estado/dono:** `BLOCKED_AUTHORITY` · Security/SRE/Owner
- **Destrava:** `TEN-GUARD-001`; gate G1.
- **Ação humana:** revisar violações, aprovar canary por tenant/filial e change JIT.
- **Evidência que fecha:** zero leaks, falso positivo sob limite, enforce em coorte e rollback exercitado.
- **Trabalho independente:** testes negativos, métricas, flag gradual e runbook.

### `BLK-DLQ-AUTH-001` · Drenagem autorizada da DLQ produtiva

- **Estado/dono:** `BLOCKED_AUTHORITY` · Incident Commander/Owner
- **Destrava:** `OPS-DLQ-001`; gate G1.
- **Ação humana:** aprovar change record por classe/lote após diagnóstico read-only.
- **Evidência que fecha:** disposition por classe, canary reconciliado, `critical aged=0` e 24 h sob SLO.
- **Trabalho independente:** inventário read-only, fake de replay e reconciliação.

### `BLK-BACKUP-001` · Backup externo/PITR e janela de restore

- **Estado/dono:** `BLOCKED_BACKUP_OWNER` · Owner/Infrastructure Provider
- **Destrava:** `OPS-BACKUP-001`, `REL-ROLLBACK-001`, `PILOT-JOURNEY-001`, `CERT-RELIABILITY-001`; gates G1/G2/G6.
- **Ação humana:** selecionar provider, retenção/custódia, autorizar drill isolado e nomear observer.
- **Evidência que fecha:** backup identificado, restore íntegro, RPO/RTO medidos e reconciliação assinada.
- **Trabalho independente:** contratos/scripts, checklist e observabilidade sanitizada.

## C — Plataforma e integrações

### `BLK-IFOOD-001` · Homologação e merchant real do iFood

- **Estado/dono:** `BLOCKED_EXTERNAL_HOMOLOGATION` · Integrations/Business Owner · readiness `D3_PARTIAL`
- **Destrava:** dez capabilities, incluindo Integration Hub/QA de escala; gates G2/G5.
- **Ação humana:** concluir Order/Logistics/Financial, fornecer IDs/escopos no cofre e habilitar merchant piloto.
- **Evidência que fecha:** capability matrix aprovada, pedido real controlado, write-back e settlement reconciliados.
- **Trabalho independente:** fault matrix, journal, UI de reconciliação e flags default-off.

### `BLK-MAPBOX-001` · Tokens restritos e política de geocoding

- **Estado/dono:** `BLOCKED_EXTERNAL_TOKEN` · Owner/Platform
- **Destrava:** `SEC-MAPBOX-001`, `DEL-DISPATCH-001`, `DEL-GPS-001`; gates G1/G2.
- **Ação humana:** criar/rotacionar tokens no provider e decidir persistência/licença.
- **Evidência que fecha:** nenhum `sk.*` em bundle/log, mapas/fallbacks 200 e billing aprovado.
- **Trabalho independente:** secret scanning e testes de fallback/abuso.

### `BLK-EMAIL-001` · Provider de e-mail e DNS

- **Estado/dono:** `BLOCKED_EXTERNAL_CONTRACT` · Owner/Platform
- **Destrava:** `MAIL-001`; gates G2/G3.
- **Ação humana:** selecionar provider e autorizar DNS/remetente/retention.
- **Evidência que fecha:** SPF/DKIM/DMARC, bounce, complaint e suppression testados.
- **Trabalho independente:** templates, adapter e sandbox inbox.

### `BLK-META-001` · WhatsApp oficial

- **Estado/dono:** `BLOCKED_EXTERNAL_HOMOLOGATION` · Owner/Marketing/Privacy · readiness `D0_UNKNOWN`
- **Destrava:** `WA-OFFICIAL-001`, `WA-AI-001`, `GROW-META-001`; gates G3/G5.
- **Ação humana:** escolher Cloud API/BSP, iniciar verificação e aprovar finalidade/consentimento.
- **Evidência que fecha:** webhook/template homologados, opt-out funcional e DPA.
- **Trabalho independente:** domain, fake, handoff e testes de consentimento.

### `BLK-MARKETPLACE-002` · Segundo marketplace

- **Estado/dono:** `BLOCKED_EXTERNAL_CONTRACT` · Business/Integrations
- **Destrava:** `MKT-SELECT-001`, `MKT-SECOND-001`, `MKT-PORTFOLIO-001`; gate G5.
- **Ação humana:** somente após iFood estável, escolher provider e obter readiness D3.
- **Evidência que fecha:** capability matrix, homologação e piloto individual.
- **Trabalho independente:** SDK neutro e harness de contrato.

## D — Pagamentos e regulação

### `BLK-PIX-001` · Provider Pix, merchant e KYC

- **Estado/dono:** `BLOCKED_EXTERNAL_TOKEN` · Owner/Finance/Payments
- **Destrava:** `PAY-PIX-PILOT-001`, `CHK-PIX-001`, `PAY-PIX-PROD-001`; gates G2/G5.
- **Ação humana:** confirmar provider/rail, concluir KYC e colocar a credencial no cofre.
- **Evidência que fecha:** charge limitada, callback perdido, refund e reconciliação D+1.
- **Trabalho independente:** fake/contract/fault e PaymentIntent server-authoritative.

### `BLK-BILLING-001` · Packaging e cobrança SaaS

- **Estado/dono:** `BLOCKED_DECISION` · Business/Finance
- **Destrava:** `BILL-SAAS-001`, `ONB-SELF-001`; gates G2/G3.
- **Ação humana:** aprovar provider, planos, limites, dunning, nota e suspensão com Finance/Legal.
- **Evidência que fecha:** subscription, invoice, webhook e reconciliação em sandbox/piloto.
- **Trabalho independente:** adapter/fake e separação do ledger do restaurante.

### `BLK-FISCAL-001` · Provider fiscal, UF e regime

- **Estado/dono:** `BLOCKED_EXTERNAL_CONTRACT` · Owner/Accountant/Fiscal Specialist
- **Destrava:** cinco capabilities fiscais; gate G6.
- **Ação humana:** selecionar provider/especialista, UF/regime e ambiente de homologação.
- **Evidência que fecha:** matriz assinada, rejeições/contingência/numeração homologadas e XML reconciliado.
- **Trabalho independente:** modelo, fake, schemas e state machine.

### `BLK-TEF-001` · Rail e kit físico de TEF

- **Estado/dono:** `BLOCKED_HARDWARE` · Owner/Payments/Hardware Partner
- **Destrava:** `PAY-TEF-001`, `KIOSK-001`; gate G6.
- **Ação humana:** selecionar rail/provider e disponibilizar device/lab.
- **Evidência que fecha:** venda, cancelamento, queda, retomada e settlement em hardware real.
- **Trabalho independente:** protocolo tipado e terminal fake.

### `BLK-CARD-001` · Provider de cartão e escopo PCI

- **Estado/dono:** `BLOCKED_EXTERNAL_CONTRACT` · Owner/Payments/Legal
- **Destrava:** `PAY-CARD-001`, `CHK-CARD-001`; gate G6.
- **Ação humana:** aprovar provider/modelo, KYC, 3DS, antifraude e escopo PCI.
  **Decisão do dono em 26/08/2026: aprovada**, registrada em
  `docs/releases/cartao-online-decisao-do-dono-2026-08-26.md`. Duas coisas
  barateiam o que foi decidido: o trilho deixou de ser PagBank (habilitação de
  cartão por fila externa) e passou a ser Mercado Pago por OAuth de filial, cujo
  Checkout API não tem esse portão; e com Secure Fields o PAN não passa pelo
  servidor nem pelo nosso JavaScript, o que põe a operação no regime PCI mais
  leve que existe — e "escopo PCI" era o item mais caro da lista. O risco
  aceito está nomeado na decisão: cartão não presente tem chargeback, ele cai na
  conta Mercado Pago da filial que recebeu, o antifraude é o do provedor e não
  há 3DS obrigatório.
- **Evidência que fecha:** auth/capture/3DS/refund/chargeback/settlement homologados.
- **Trabalho independente:** adapter token-only e fake.
- **Estado observado no repositório:** a decisão do dono removeu
  `PUBLIC_CARD_ONLINE` de `BETA_BLOCKED_CONDITIONAL_CAPABILITIES` em
  `services/api/src/config/release-capabilities.ts`, e o perfil beta
  (`docs/releases/rel-00-beta-candidate.json`) passou a declarar `"true"`. A
  evidência de homologação acima **não** foi produzida — o blocker permanece
  aberto até o control plane lavrar a decisão, pela mesma razão de
  `BLK-GITHUB-GOV-001`: aprovar não é homologar. Três pendências estão
  declaradas na decisão e continuam abertas: o POST do desafio 3DS não está
  implementado (a loja recusa com 402 próprio e manda usar outra forma — venda
  perdida, nunca desfecho errado); nada foi medido contra conta real com cartão
  habilitado; e `application_fee` não é preenchida, então cada venda credita a
  filial integralmente. O critério de reversão foi escrito antes e está na
  decisão; o kill-switch rápido é `PUBLIC_CARD_ONLINE=false` na env, que por
  desenho não invalida a evidência de release.

## E — IA, Help e privacidade

### `BLK-PRIVACY-001` · Matriz de tratamento e responsável

- **Estado/dono:** `BLOCKED_DECISION` · Owner/Legal/Privacy
- **Destrava:** 21 capabilities, agora incluindo conversas, provider/tools de IA e Help; gates G3/G5/G6.
- **Ação humana:** aprovar finalidade/base legal, retenção, DPA/suboperadores, direitos e responsável.
- **Evidência que fecha:** delete/export/retention testados e documentos aprovados.
- **Trabalho independente:** inventário, consent ledger e enforcement tests.

### `BLK-OPENAI-001` · Contrato, segredo, custo e canary OpenAI

- **Estado/dono:** `BLOCKED_EXTERNAL_TOKEN` · Owner/AI Platform/Privacy/FinOps · readiness `D2_DISCOVERED`
- **Destrava:** `AI-PROVIDER-001`, `AI-COST-001`, `AI-EVAL-001`; gates G5/G6.
- **Ação humana:** aprovar DPA, budget e model allowlist; colocar `OPENAI_API_KEY` no secret store da API.
- **Evidência que fecha:** preflight sanitizado, sandbox autorizado, custo/latência e canary tenant-scoped sob scope LIVE.
- **Trabalho independente:** porta/adapter/fake, quota concorrente e eval offline default-off.

### `BLK-AI-RETIRE-001` · Retirada controlada do Anthropic

- **Estado/dono:** `BLOCKED_DECISION` · Owner/AI Platform/Security/Release
- **Destrava:** `AI-ANTHROPIC-RETIRE-001`; gate G6.
- **Ação humana:** após janela aprovada, assinar decisão de remoção e nomear observer do rollback por artefato.
- **Evidência que fecha:** janela sem incidente, rollback por digest ensaiado e aprovação independente.
- **Trabalho independente:** scan de imports e runbook de rollback.

### `BLK-HELP-CONTENT-001` · Conteúdo da ajuda sem revisão de domínio

- **Estado/dono:** `BLOCKED_DECISION` · Product/Customer Operations/Domain Owners
- **Destrava:** `HELP-CATALOG-001`, `HELP-CENTER-001`, `AI-HELP-TOOLS-001`; gate G5.
- **Ação humana:** nomear owners e revisar conteúdo/risco por domínio.
- **Evidência que fecha:** artifact same-SHA com 100% de cobertura e aprovações independentes.
- **Estado medido:** catálogo estrutural existe, mas conteúdo revisado permanece 0/30.

### `BLK-HELP-SCOPE-001` · Scope LIVE próprio para Help/AI

- **Estado/dono:** `BLOCKED_DECISION` · Founder/Product/Business/Security
- **Destrava:** `HELP-CATALOG-001`, `HELP-CENTER-001`, `AI-HELP-TOOLS-001`; gate G5.
- **Ação humana:** criar/aprovar scope LIVE específico; não reutilizar o TEMPLATE W1.
- **Evidência que fecha:** evaluator carrega scope same-SHA contendo exatamente Help/AI e público aprovado.
- **Trabalho independente:** implementação/testes locais sob flags desligadas e conteúdo sanitizado.

## F — Negócio, hardware e segurança externa

### `BLK-DESIGN-PARTNERS-001` · Restaurantes e unidade piloto

- **Estado/dono:** `BLOCKED_DECISION` · Founder/Product/Sales
- **Destrava:** 15 capabilities e gates G2/G3/G4.
- **Ação humana:** recrutar 3–5 restaurantes, uma unidade e sponsor; assinar desenho de piloto/medição.
- **Evidência que fecha:** baseline, piloto pago/assistido, métricas antes/depois e revisão.
- **Trabalho independente:** scripts de piloto e demo tenant.

### `BLK-PRICING-001` · Oferta, limites e suporte

- **Estado/dono:** `BLOCKED_DECISION` · Founder/Business
- **Destrava:** 11 capabilities; gates G3/G4.
- **Ação humana:** aprovar packaging versionado, preço, limites, pass-through e suporte.
- **Evidência que fecha:** propostas/pilotos, CAC/payback, margem e suporte medidos.
- **Trabalho independente:** entitlement model e metering fake.

### `BLK-HARDWARE-LAB-001` · Matriz mínima de dispositivos

- **Estado/dono:** `BLOCKED_HARDWARE` · Owner/Customer Operations
- **Destrava:** sete capabilities de print/offline/waiter/kiosk/TEF; gates G5/G6.
- **Ação humana:** definir matriz com design partners e montar lab inventariado.
- **Evidência que fecha:** certificação física por modelo, OS e conexão.
- **Trabalho independente:** profiles, parsers, fakes e diagnostics.

### `BLK-PENTEST-001` · Pentest autenticado independente

- **Estado/dono:** `BLOCKED_EXTERNAL_CONTRACT` · Owner/Security
- **Destrava:** `CERT-SECURITY-001`; gate G6.
- **Ação humana:** contratar auditor e aprovar ambiente, escopo, janela e budget.
- **Evidência que fecha:** relatório, reteste e zero crítico/alto não aceito.
- **Trabalho independente:** threat models e scans automatizados.

---

## Como regenerar esta projeção

```powershell
$programBlockers = '//wsl.localhost/Ubuntu/home/luiz/mawall-programa-mestre-v3/blockers.yml'
Select-String -Path $programBlockers -Pattern 'snapshot_sha:|^  - id:|owner_role:|state:|resolution_state:|next_human_action:|completion_evidence:'
node --version # deve imprimir v22.23.1
node .\scripts\check-program-truth.mjs
```

Ao regenerar, confira todos os IDs, `state`, `resolution_state`, `owner_role`,
capabilities e gates. `generated_at` é a data da releitura; `source_snapshot_sha`
é a âncora declarada pela fonte; `source_snapshot_drift` é a distância dessa
âncora ao candidato Git.
