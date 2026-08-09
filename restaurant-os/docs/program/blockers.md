# Paredes externas — 20 blockers, agrupados por quem age

```yaml
generated_at: 2026-08-09
blockers_total: 20
source: blockers.yml (control plane, somente leitura)
source_snapshot_sha: d303acceccaf5fd116e986909709a283d9aa2390
source_snapshot_drift: 33
```

> **Projeção, não fonte.** A fonte é `blockers.yml` do control plane
> (`\\wsl.localhost\Ubuntu\home\luiz\mawall-programa-mestre-v3\blockers.yml`),
> que é uma **lista plana ordenada por onda** — útil para o scheduler, inútil
> para uma pessoa que quer saber "o que eu preciso fazer". Aqui os mesmos 20
> blockers estão agrupados por **dono**, porque é o dono, e não a onda, que
> decide quando cada um cai.

**As duas datas do bloco acima não são a mesma coisa, e confundi-las é o erro
que este diretório existe para impedir.** `generated_at` é quando esta projeção
foi relida contra a fonte — é o que `pnpm check:program-truth` mede, com teto de
7 dias. `source_snapshot_sha` é o SHA que a **própria fonte** declara no topo
dela: `d303acce`, hoje 33 commits atrás do HEAD. O segundo número não melhora
regenerando este arquivo; ele só melhora quando alguém regravar `blockers.yml`
no control plane, que é escrita fora deste repositório. Enquanto isso, tudo aqui
deve ser lido como _"a fonte, ancorada em `d303acce`, dizia isto quando foi lida
em 08/08/2026"_.

Releitura de 08/08/2026, feita item a item contra `blockers.yml`: **20 ids**,
os mesmos 20 desta página, todos com `resolution_state: OPEN` e todos com o
mesmo `state` transcrito abaixo. Nenhuma divergência. O que **não** foi
reverificado nesta passada é o texto longo de cada campo (`next_human_action`,
`completion_evidence`) palavra por palavra — foram conferidos id, `state`,
`resolution_state` e `owner_role`.

Nenhum destes 20 fecha escrevendo código. Todos os 20 têm `resolution_state:
OPEN`. Enquanto abertos, eles bloqueiam apenas os **descendentes**: trabalho
independente continua permitido dentro do `independent_work` de cada um.

**Caminho crítico:** `BLK-GITHUB-GOV-001` primeiro (sem ele nada sobe de
`LOCALLY_PROVEN`), depois `BLK-ALERT-OWNER-001` (destrava, em cascata,
observabilidade em produção, drill de alerta e a janela de observação do tenant
guard), depois `BLK-BACKUP-001` e `BLK-DLQ-AUTH-001`.

| Grupo                                 | Dono                         | Blockers |
| ------------------------------------- | ---------------------------- | -------- |
| [A](#a--administrador-do-repositório) | Administrador do repositório | 1        |
| [B](#b--operação-e-infraestrutura)    | Operação e infraestrutura    | 4        |
| [C](#c--plataforma-e-integrações)     | Plataforma e integrações     | 5        |
| [D](#d--financeiro-e-pagamentos)      | Financeiro e pagamentos      | 4        |
| [E](#e--fiscal-e-contábil)            | Fiscal e contábil            | 1        |
| [F](#f--jurídico-e-privacidade)       | Jurídico e privacidade       | 1        |
| [G](#g--negócio-e-comercial)          | Negócio e comercial          | 2        |
| [H](#h--hardware-e-device-lab)        | Hardware e device lab        | 1        |
| [I](#i--segurança-externa)            | Segurança externa            | 1        |

---

## A — Administrador do repositório

### `BLK-GITHUB-GOV-001` · Proteção de branch em `main`

- **Estado:** `BLOCKED_AUTHORITY` · Onda W0
- **Destrava:** `PGM-GIT-GOV-001`, `CI-COVERAGE-001`, `REL-SHA-001` — e, por
  consequência, **toda promoção acima de `LOCALLY_PROVEN`**, porque a prova
  exigida vem do CI rodando no SHA candidato sob revisão imposta.
- **Gates:** `G-1` (`C05`), `G1` (`C08`)
- **Ação humana exata:** GitHub → _Settings_ → _Branches/Rulesets/Actions_.
  Habilitar proteção de `main`, definir required checks (`CI`, `Security`) e
  exigir revisão independente. Conceder ao auditor permissão de ler os checks.
  Pré-requisito descoberto em 06/08/2026: exige **plano pago** (GitHub Pro,
  ~US$ 4/mês) ou repositório público — ver
  [`../programa-mestre/protecao-de-branch.md`](../programa-mestre/protecao-de-branch.md).
- **Por que código não fecha:** `CODEOWNERS` é um arquivo e já existe; settings
  e _enforcement_ pertencem ao administrador. Sem o ruleset, `CODEOWNERS` é
  **advisory** — sugere revisor, não impede merge.
- **Evidência que fecha:** export/screenshot sanitizado do ruleset **mais** um
  PR de teste efetivamente bloqueado por falta de reviewer/checks.
- **Trabalho independente enquanto isso:** manter `CODEOWNERS` e a política de
  release alinhados aos workflows.

---

## B — Operação e infraestrutura

### `BLK-ALERT-OWNER-001` · Destino humano de alerta e escala on-call

- **Estado:** `BLOCKED_DECISION` · Onda W0
- **Destrava:** `OPS-ALERT-001`, `COM-SUPPORT-001`. **Efeito dominó:** libera o
  collector em produção → destino humano → drill de alerta → janela de
  observação que `BLK-TENANT-ENFORCE-001` exige.
- **Gates:** `G1`, `G2`, `G3`
- **Ação humana exata:** escolher canal/destino, escala on-call, severidades,
  horários e política de escalonamento; nomear observer e aprovar a janela do
  drill. Configuração entra no Alertmanager/collector **depois** do JIT.
- **Por que código não fecha:** regra e UI não provam que um humano recebe e
  responde. Hoje `deploy-railway.md` manda subir com `OTEL_ENABLED=false`.
- **Evidência que fecha:** alerta sintético recebido, reconhecido e encerrado
  dentro do SLA, com o dead-man switch validado.
- **Já pronto do lado do código:** sub-rotas por `severity` e `Watchdog`
  existem desde `6db1ce5e`; falta apenas para onde apontar.

### `BLK-TENANT-ENFORCE-001` · Sair de `TENANT_GUARD_MODE=log`

- **Estado:** `BLOCKED_AUTHORITY` · Onda W0
- **Destrava:** `TEN-GUARD-001` — o único P0 de W0 que ainda está
  `IMPLEMENTING` no ledger.
- **Gates:** `G1` (`C05`)
- **Ação humana exata:** revisar as violações observadas, aprovar canary por
  tenant/filial, definir critérios de abort e emitir o change JIT que muda
  `log → enforce` na configuração produtiva.
- **Por que código não fecha:** ativar em produção pode bloquear tráfego
  legítimo; exige observação e rollback ensaiado.
- **Evidência que fecha:** zero leaks, falso positivo abaixo do limite, enforce
  em canary/coorte e rollback exercitado.
- **Trabalho independente:** testes negativos, métricas, flag gradual, runbook.

### `BLK-DLQ-AUTH-001` · Janela autorizada de drenagem da DLQ produtiva

- **Estado:** `BLOCKED_AUTHORITY` · Onda W0
- **Destrava:** `OPS-DLQ-001`
- **Gates:** `G1` (`C04`)
- **Ação humana exata:** aprovar change record por classe/lote **após** o
  diagnóstico read-only; reservar 30–60 min, snapshot/backup e um comandante do
  incidente; fornecer os hosts efetivos de Redis e Postgres de produção.
- **Por que código não fecha:** DLQ produtiva pode representar efeito
  financeiro externo; retry cego é destrutivo.
- **Evidência que fecha:** disposição por classe, lote canary reconciliado,
  `critical aged = 0` e 24 h abaixo do SLO.
- **Já pronto do lado do código:** ferramenta completa com fencing por Redis
  CAS, journal e resume, provada no CI contra DLQ falsa.

### `BLK-BACKUP-001` · Backup externo/PITR e janela de restore

- **Estado:** `BLOCKED_BACKUP_OWNER` · Onda W0
- **Destrava:** `OPS-BACKUP-001`, `REL-ROLLBACK-001`, `PILOT-JOURNEY-001`,
  `CERT-RELIABILITY-001`
- **Gates:** `G1` (`C06` — **_hard stop_**), `G2`, `G6`
- **Ação humana exata:** selecionar/confirmar o provider (plano Pro da Railway
  ou externo), definir retenção e custódia das credenciais, autorizar o drill em
  ambiente isolado e nomear o observer. **Nunca** incluir segredo no ledger.
- **Por que código não fecha:** teste local e script que recusa banco remoto não
  provam cópia externa nem restore produtivo.
- **Evidência que fecha:** backup identificado, restore íntegro, RPO/RTO
  medidos, hash/contagem reconciliados e runbook assinado.
- **Urgência medida:** RPO de hoje é de ~15 dias e crescendo; RTO nunca foi
  exercitado contra produção.

> **Ação de dono que não é blocker do control plane — segregação de função no
> caixa em conta ANTIGA.** Ela não entra na contagem de 20 porque não existe em
> `blockers.yml`: nenhuma capability está travada por ela e nenhum gate a
> espera. Ainda assim é a única linha desta seção em que o trabalho de
> engenharia já acabou e só falta alguém dizer sim. A migração que partiu
> `cash_register.manage` em três chaves concedeu `withdraw` e `adjust` a quem já
> tinha `manage`, para não interromper turno no deploy — logo **conta criada
> hoje nasce segregada e conta que já existia, não**. Quem perde qual poder é
> decisão do dono de cada conta, uma a uma. O diagnóstico é leitura e pode ser
> rodado agora (`pnpm --filter api rbac:segregate-cash`); a escrita exige
> `--execute --tenant=<slug> --actor --reason`. Texto pronto do pedido, matriz
> de exemplo e passo a passo em
> [`../segregacao-caixa-migracao-de-papeis.md`](../segregacao-caixa-migracao-de-papeis.md).

> **Ação de dono, descoberta em 09/08/2026 — o storefront público sobe SEM
> esperar o CI.** Não é blocker do control plane e não muda a contagem de 20;
> está aqui porque é configuração de painel da Railway, que só o administrador
> do projeto altera.
>
> **Medido, não inferido.** No commit `0e360c4c`: o deploy do serviço
> `storefront` foi criado às `05:25:10Z` e o `restaurant-os-ci` concluiu como
> **failure** às `05:43:13Z` — dezoito minutos depois. No MESMO commit, API,
> workers e web não subiram: ficaram para trás, corretamente barrados pelo check
> suite vermelho. Só o storefront passou, o que indica que `checkSuites` está
> desligado nesse serviço.
>
> **Por que este é o pior lugar para essa lacuna existir:** o storefront é a
> **única superfície de escrita anônima** do sistema (a loja pública onde o
> cliente final faz pedido, cuja única escrita anônima é o `PublicOrderTicket`). É
> exatamente onde um deploy ruim atinge gente de fora do restaurante — e é o
> único dos oito serviços sem a trava.
>
> **Ação humana exata:** no painel da Railway, serviço `storefront`, ligar a
> espera por check suite (o mesmo ajuste que os outros seis já têm). **Evidência
> que fecha:** um commit com CI vermelho que resulte em deploy `SKIPPED` no
> storefront, como já acontece nos demais.
>
> Nota de honestidade sobre o registro anterior: este diretório vinha tratando
> "dois serviços fora do gate" como consequência de `watchPatterns`, o que é
> outra coisa. A causa aqui é a configuração de espera por CI, e a distinção
> importa porque `watchPatterns` mora no repositório (e é testado por
> `check-deploy-contract.mjs`) enquanto esta não.

---

## C — Plataforma e integrações

### `BLK-MAPBOX-001` · Tokens Mapbox restritos e licença de geocoding

- **Estado:** `BLOCKED_EXTERNAL_TOKEN` · Ondas W0/W6
- **Destrava:** `SEC-MAPBOX-001`, `DEL-DISPATCH-001`, `DEL-GPS-001`
- **Gates:** `G1`, `G2`
- **Ação humana exata:** criar/rotacionar tokens `pk.*` separados com restrição
  de URL no dashboard Mapbox; decidir a política de _permanent geocoding_ e o
  budget. O frontend recebe **somente** token público restrito.
- **Por que código não fecha:** licença, custo e token real pertencem à conta do
  dono.
- **Evidência que fecha:** nenhum `sk.*` em bundle ou log, mapas e fallbacks em
  200, billing/licença aprovados.

### `BLK-EMAIL-001` · Provider de e-mail e DNS

- **Estado:** `BLOCKED_EXTERNAL_CONTRACT` · Onda W1
- **Destrava:** `MAIL-001` (hoje `CI_PROVEN`, `default-off`)
- **Gates:** `G2`, `G3`
- **Ação humana exata:** selecionar SES/Resend/equivalente, definir domínio e
  remetente, autorizar os registros DNS e a política de retenção/suppression.
- **Por que código não fecha:** SPF/DKIM/DMARC e reputação exigem domínio e
  provider reais.
- **Evidência que fecha:** SPF/DKIM/DMARC válidos; bounce, complaint e
  suppression testados.
- **Custo de continuar bloqueado:** convite e reset de senha seguem entregues à
  mão pelo super-admin.

### `BLK-IFOOD-001` · Homologações e merchant real do iFood

- **Estado:** `BLOCKED_EXTERNAL_HOMOLOGATION` (`external_readiness: D3_PARTIAL`) · Onda W2
- **Destrava:** 9 capabilities — `IFD-CONNECTION-001`, `IFD-CATALOG-001`,
  `IFD-ORDER-001`, `IFD-COMMAND-001`, `IFD-LOGISTICS-001`, `IFD-FINANCE-001`,
  `IFD-PILOT-001`, `DEL-PARTNER-001`, `MKT-IFD-STABILITY-001`
- **Gates:** `G2`, `G5`
- **Ação humana exata:** abrir/continuar o processo no Portal Developer iFood;
  concluir as homologações Order, Logistics e Financial; fornecer IDs e escopos
  **diretamente no cofre**; expor endpoint HTTPS com allowlist; habilitar um
  merchant e um pedido piloto.
- **Por que código não fecha:** sandbox e testes não substituem homologação nem
  merchant real.
- **Evidência que fecha:** capability matrix aprovada, pedidos reais
  controlados, write-back e settlement reconciliados.

### `BLK-META-001` · Rota WhatsApp (Cloud API ou BSP)

- **Estado:** `BLOCKED_EXTERNAL_HOMOLOGATION` (`external_readiness: D0_UNKNOWN`) · Ondas W3/W8
- **Destrava:** `WA-OFFICIAL-001`, `WA-AI-001`, `GROW-META-001`
- **Gates:** `G3`, `G5`
- **Ação humana exata:** escolher entre Cloud API e BSP, iniciar a Business
  Verification, obter número e templates, assinar o DPA e decidir sobre
  Pixel/CAPI. Depende também de `BLK-PRIVACY-001` para finalidade e
  consentimento.
- **Por que código não fecha:** templates, número e verificação pertencem à
  Meta/BSP e ao dono.
- **Evidência que fecha:** webhook e template homologados, opt-out funcional e
  DPA assinado.

### `BLK-MARKETPLACE-002` · Segundo marketplace (Keeta/99Food/outro)

- **Estado:** `BLOCKED_EXTERNAL_CONTRACT` · Onda W7
- **Destrava:** `MKT-SELECT-001`, `MKT-SECOND-001`, `MKT-PORTFOLIO-001`
- **Gates:** `G5`
- **Ação humana exata:** **não iniciar antes de o iFood estar estável.** Depois:
  escolher um provider com base em volume/business case, obter contrato, acesso
  à API, sandbox e contato — readiness D3 — e só então autorizar o adapter.
- **Por que código não fecha:** APIs e capabilities não devem ser presumidas; a
  ordem depende de demanda e acesso.
- **Evidência que fecha:** capability matrix, homologação e piloto individual.

---

## D — Financeiro e pagamentos

### `BLK-PIX-001` · Provider Pix, merchant e KYC

- **Estado:** `BLOCKED_EXTERNAL_TOKEN` · Ondas W1/W3/W5
- **Destrava:** `PAY-PIX-PILOT-001` (hoje `CI_PROVEN`), `CHK-PIX-001`,
  `PAY-PIX-PROD-001`
- **Gates:** `G2`, `G5`
- **Ação humana exata:** confirmar provider e rail, concluir KYC, configurar a
  credencial no cofre do serviço de API e definir política de tarifa, limite e
  refund.
- **Por que código não fecha:** cobrança e refund reais dependem de merchant e
  provider.
- **Evidência que fecha:** charge real limitada, callback perdido, refund e
  reconciliação D+1.

### `BLK-BILLING-001` · Packaging e provider de cobrança SaaS

- **Estado:** `BLOCKED_DECISION` · Onda W1
- **Destrava:** `BILL-SAAS-001` (hoje `CI_PROVEN`), `ONB-SELF-001`
- **Gates:** `G2`, `G3`
- **Ação humana exata:** aprovar provider de cobrança, planos, trial, preço,
  dunning, nota de serviço e política de suspensão, num documento comercial
  versionado; alinhar contador e jurídico. Segredos entram no cofre depois.
- **Por que código não fecha:** as regras alteram contrato, receita e
  experiência do cliente.
- **Evidência que fecha:** subscription, invoice, webhook e reconciliação em
  sandbox e depois em piloto.

### `BLK-CARD-001` · Provider de cartão e escopo PCI

- **Estado:** `BLOCKED_EXTERNAL_CONTRACT` · Onda W5
- **Destrava:** `PAY-CARD-001`, `CHK-CARD-001`
- **Gates:** `G6`
- **Ação humana exata:** aprovar provider e o modelo (hosted checkout ou
  fields), definir merchant of record, concluir KYC e registrar 3DS,
  antifraude, chargeback, tarifas e escopo PCI.
- **Por que código não fecha:** responsabilidade financeira/PCI e credenciais
  pertencem ao provider e ao dono.
- **Evidência que fecha:** auth, capture, 3DS, refund, chargeback e settlement
  homologados.

### `BLK-TEF-001` · Rail de TEF e kit de homologação

- **Estado:** `BLOCKED_HARDWARE` · Ondas W5/W6
- **Destrava:** `PAY-TEF-001`, `KIOSK-001`
- **Gates:** `G6`
- **Ação humana exata:** decidir entre Stone, SiTef e PayGo; obter SDK, caminho
  de certificação, device/pinpad, merchant e lab.
- **Por que código não fecha:** venda, cancelamento, NSU e recovery precisam de
  hardware e certificação do adquirente.
- **Evidência que fecha:** matriz física de venda, cancelamento, queda, retomada
  e settlement.

---

## E — Fiscal e contábil

### `BLK-FISCAL-001` · Provider fiscal, primeira UF e regime

- **Estado:** `BLOCKED_EXTERNAL_CONTRACT` · Onda W5
- **Destrava:** `FISC-DISCOVERY-001`, `FISC-CORE-001`, `FISC-PROVIDER-001`,
  `FISC-TAX-REFORM-001`, `INV-PROCUREMENT-001`
- **Gates:** `G6` (com o _hard stop_ `uncontrolled fiscal numbering`)
- **Ação humana exata:** selecionar provider e especialista, definir a primeira
  UF e o regime, fornecer CNPJ/emitente, CRT, CSC e a matriz tributária, e
  habilitar o ambiente de homologação. **Certificado A1 somente em custódia
  segura** — nunca no repositório nem no ledger.
- **Por que código não fecha:** regra e homologação variam por UF, regime e
  documento, e exigem responsabilidade profissional.
- **Evidência que fecha:** matriz assinada; rejeições, contingência e numeração
  homologadas; XML reconciliado.
- **Restrição de escopo:** enquanto `GATE-SUITE-001` estiver `CLOSED`, só
  _discovery_ é permitido — build fiscal amplo é proibido por contrato.

---

## F — Jurídico e privacidade

### `BLK-PRIVACY-001` · Responsável, bases legais e matriz de tratamento

- **Estado:** `BLOCKED_DECISION` · Ondas W3/W4/W6/W8/W9
- **Destrava:** 15 capabilities, entre elas `PRIV-DPA-001` (exigida por `G2` e
  `G3`), `GROW-CONSENT-001`, `CUSTOMER-IDENTITY-001`, `DEL-GPS-001`,
  `DEL-POD-001`, `ONB-SELF-001`, `CERT-SECURITY-001`
- **Gates:** `G3`, `G6` — e, via `PRIV-DPA-001`, também `G2` (`C06`)
- **Ação humana exata:** nomear o responsável e aprovar a matriz de tratamento
  por dado e finalidade: bases legais, retenção, DPA e suboperadores, RIPD
  quando aplicável e o fluxo de exercício de direitos.
- **Por que código não fecha:** política e responsabilidade legal exigem decisão
  humana.
- **Evidência que fecha:** delete, export e retention testados, com os
  documentos aprovados.
- **Nota:** este é o blocker de maior alcance depois de `BLK-GITHUB-GOV-001` e o
  único cuja ausência aparece já no `G2`.

---

## G — Negócio e comercial

### `BLK-DESIGN-PARTNERS-001` · 3–5 restaurantes e uma unidade piloto

- **Estado:** `BLOCKED_DECISION` · Ondas W2/W3/W4/W6
- **Destrava:** 15 capabilities, incluindo `PILOT-JOURNEY-001`,
  `ONB-ASSISTED-001`, `IFD-PILOT-001`, `BIZ-ROI-001`, `QR-TABLE-001` e toda a
  família `GROW-*`. É a parede das **10 capabilities `CI_PROVEN` de W1**, cujo
  alvo é `PILOT_PROVEN`.
- **Gates:** `G2`, `G3`, `G4`
- **Ação humana exata:** recrutar um grupo regional de 3 a 5 restaurantes
  qualificados, garantir acesso a baseline e sponsor, e assinar o desenho de
  piloto e medição.
- **Por que código não fecha:** fit, ROI, suporte e fluxo real exigem operador e
  cliente.
- **Evidência que fecha:** baseline, piloto pago ou assistido, métricas
  antes/depois e revisão.
- **Trabalho independente:** scripts de piloto e tenant de demonstração.

### `BLK-PRICING-001` · Oferta, mensalidade, limites e suporte

- **Estado:** `BLOCKED_DECISION` · Ondas W1/W4/W9
- **Destrava:** 11 capabilities, incluindo `COM-PACKAGE-001` e
  `COM-SUPPORT-001` (ambas exigidas por `G3`), `BILL-SAAS-001`,
  `BIZ-UNIT-ECONOMICS-001`, `FIN-APAR-001`
- **Gates:** `G3`, `G4`
- **Ação humana exata:** aprovar, numa _packaging sheet_ versionada, as
  hipóteses de oferta (Design Partner, Ops Visibility, Sinapse Assist,
  Multiunit Govern): implantação, mensalidade, limites, _pass-through_ e
  suporte.
- **Por que código não fecha:** preço e risco comercial são decisão de negócio.
- **Evidência que fecha:** propostas e pilotos, CAC/payback, margem e suporte
  medidos.

---

## H — Hardware e device lab

### `BLK-HARDWARE-LAB-001` · Matriz mínima de dispositivos reais

- **Estado:** `BLOCKED_HARDWARE` · Ondas W6/W8/W9
- **Destrava:** `EDGE-PRINT-FOUNDATION-001` e `OFF-SYNC-001` (ambas hoje
  `CI_PROVEN`), `EDGE-PRINT-001`, `EDGE-AGENT-001`, `APP-WAITER-001`,
  `HW-SCALE-001`, `KIOSK-001`, `PAY-TEF-001`
- **Gates:** `G5`, `G6`
- **Ação humana exata:** definir a matriz mínima a partir dos design partners
  (modelos e SO reais de impressora, scanner, balança, tablet, celular e
  terminal) e montar um lab inventariado.
- **Por que código não fecha:** emulação não prova driver, papel, corte,
  reconexão nem acessibilidade física.
- **Evidência que fecha:** certificação física por modelo, SO e tipo de conexão.

---

## I — Segurança externa

### `BLK-PENTEST-001` · Pentest autenticado independente

- **Estado:** `BLOCKED_EXTERNAL_CONTRACT` · Onda W9
- **Destrava:** `CERT-SECURITY-001`
- **Gates:** `G6` (`C03`)
- **Ação humana exata:** contratar o auditor e aprovar escopo, janela, _rules of
  engagement_ e budget; disponibilizar o ambiente.
- **Por que código não fecha:** scanner interno não substitui pentest
  autenticado independente.
- **Evidência que fecha:** relatório, reteste e zero crítico/alto não aceito.

---

## Como regenerar esta projeção

```powershell
$blockers = '//wsl.localhost/Ubuntu/home/luiz/mawall-programa-mestre-v3/blockers.yml'
Select-String -Path $blockers -Pattern 'id:|owner_role:|state:|affected_gates:|next_human_action:'
```

O agrupamento em nove grupos é **editorial**: `blockers.yml` traz 19 valores
distintos de `owner_role` para 20 blockers, granularidade que não corresponde a
nenhuma pessoa real. Ao reagrupar, mantenha `BLK-GITHUB-GOV-001` sozinho no topo
— ele é o único que bloqueia a régua de maturidade inteira.
