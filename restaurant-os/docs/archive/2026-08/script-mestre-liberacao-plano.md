# Script mestre — auditoria total, fechamento e liberação do plano de 9 ondas

> **HISTÓRICO** — baseline declarado: sem baseline declarado; o roteiro já foi executado. Superado, como fonte de ESTADO do programa, por [`docs/program/README.md`](../../program/README.md). Continua válido como contexto e evidência. Índice completo: [`docs/archive/README.md`](../README.md).

> **O que é este documento.** Um único roteiro, auto-contido, para a sessão (ou
> a frota de agentes) que vai:
>
> 1. entender o sistema inteiro;
> 2. fechar o que já se sabe que está aberto;
> 3. **procurar o que ainda não sabemos** — porque a lista de problemas
>    conhecidos é sempre menor que a lista de problemas;
> 4. deixar o sistema em condição de **"SIM, pode continuar o plano de 9 ondas"**.
>
> **Ele substitui, como ponto de entrada,** `docs/plano-fechar-tudo.md` e
> `docs/roteiro-auditoria-total.md`. Os dois continuam válidos como
> detalhamento; este documento os absorve e adiciona o mapa das 9 ondas com a
> posição atual. Onde este documento contradiz os outros, **ele vence** — é o
> mais recente e foi verificado contra o código em 03/08/2026.
>
> **Companheiro histórico obrigatório:** `docs/plano-correcao-riscos-auditoria.md`
> (o que já foi corrigido e **não pode ser quebrado de passagem**).
>
> **Baseline:** `main` em `768a9373`, 03/08/2026. Nota do sistema: **6,0**
> (trajetória 5,5 → 6,5 → 6,0 — caiu porque a medição enxergou mais, não porque
> o sistema piorou).

---

## Índice

- [Parte 0 — Contrato de trabalho](#parte-0--contrato-de-trabalho)
- [Parte 1 — O sistema em uma página](#parte-1--o-sistema-em-uma-página)
- [Parte 2 — O plano de 9 ondas e onde exatamente estamos](#parte-2--o-plano-de-9-ondas-e-onde-exatamente-estamos)
- [Parte 3 — A porta: os 10 itens que travam a continuação](#parte-3--a-porta-os-10-itens-que-travam-a-continuação)
- [Parte 4 — A varredura: 12 frentes para achar o que não sabemos](#parte-4--a-varredura-12-frentes-para-achar-o-que-não-sabemos)
- [Parte 5 — O método adversarial](#parte-5--o-método-adversarial)
- [Parte 6 — Armadilhas desta base](#parte-6--armadilhas-desta-base-13)
- [Parte 7 — Conduta](#parte-7--conduta-nasceu-de-incidente-real)
- [Parte 8 — Como reportar](#parte-8--como-reportar)
- [Parte 9 — O que "SIM" significa, e o que não significa](#parte-9--o-que-sim-significa-e-o-que-não-significa)
- [Parte 10 — Ordem de execução](#parte-10--ordem-de-execução-sessão-a-sessão)

---

# Parte 0 — Contrato de trabalho

Cinco regras. Elas não são estilo; cada uma nasceu de um erro que já aconteceu
nesta base.

### 1. Medir, não supor

Rode o comando. Abra o arquivo. Bata no endpoint. **Cole a saída.** Um achado
sem saída colada é uma opinião.

### 2. Documento não é prova

Se um `.md` diz "fechado", isso é uma **hipótese a verificar**. Nesta base já
houve item declarado fechado que não estava (`R8`), e item declarado quebrado que
já estava certo (`R5` — estoque; o `grep` do plano estava errado e a correção
"necessária" teria sido trabalho sobre código correto).

Isto vale inclusive para **este documento**.

### 3. Existir não é funcionar

A armadilha mais cara desta base: um botão **existia no DOM e estava coberto**
por outra camada `position: fixed`. O teste automatizado reportou
`temBotaoRegistrar: true` e a funcionalidade era **impossível de usar** — tocar
nele trocava de seção e apagava a venda em andamento.

- Auditando **UI**: verifique *hit-testing* (`document.elementFromPoint`), não
  presença no DOM.
- Auditando **API**: verifique o **efeito no banco**, não o `200`.

### 4. Não inflar gravidade

Problema que o código previne **não é achado**. Auditoria que transforma tudo em
incêndio é tão inútil quanto a que elogia: nos dois casos ninguém consegue
priorizar. **Na dúvida, o achado morre.**

### 5. Priorizar perda

Ordem: **dinheiro → dado → confiança → disponibilidade**, e só depois incômodo e
gosto. Um centavo perdido em rateio vale mais atenção que uma abstração feia.

---

# Parte 1 — O sistema em uma página

Produto de gestão de restaurante, **multi-tenant**, em produção no Railway
(projeto `zoological-energy`, ambiente `production`).

## 1.1 Topologia de produção

| serviço | o que é | endereço |
|---|---|---|
| `intelligent-charm` | **API** NestJS | `intelligent-charm-production-277c.up.railway.app` |
| `MaWall` | **frontend** (SPA servida por Caddy) | `restaurant-os.up.railway.app` |
| `storefront` | cardápio público / link de delivery | `storefront-production-aa20.up.railway.app` |
| `restaurant-os-worker` | fila crítica (BullMQ) | — |
| `restaurant-os-worker-outbound` | outbox → parceiros | — |
| `restaurant-os-worker-analytics` | agregações | — |
| `restaurant-os-kafka-consumer` | consumidor de eventos | — |
| `restaurant-os-kafka` | broker Redpanda | — |
| `Postgres` / `Redis` | imagens oficiais, não vêm do repo | — |

> ### A confusão que já causou erro duas vezes
>
> **O serviço chamado `MaWall` é o FRONTEND.** A API é o `intelligent-charm`.
> Métrica, `METRICS_TOKEN`, healthcheck da API e alvo de scrape do Prometheus
> vão **todos** no `intelligent-charm`. Configurar no `MaWall` produz silêncio,
> não erro — que é pior.

## 1.2 Repositório

```
MaWall/                          ← raiz do repositório git
  .github/workflows/ci.yml       ← O CI REAL (name: restaurant-os-ci)
  .github/workflows/security.yml ← check suite de segurança, SEPARADO
  restaurant-os/
    .github/workflows/ci.yml     ← MORTO. GitHub só lê .github na RAIZ. Ignore.
    services/api/     NestJS · 54 módulos · Prisma · ~265-269 suítes / ~2.4k testes
    apps/web/         React + Vite · PWA · i18n pt-BR/en-US · design system V2
    apps/menu/        storefront público (Vite separado, sem router/i18n/Mapbox)
    packages/         contracts, api-client
    scripts/          ~30 gates de contrato — é aqui que mora a régua
    deploy/railway/   manifesto por serviço
    deploy/observability/  Prometheus + Alertmanager (hoje só local)
    prisma/migrations/     168 migrations, zero DROP TABLE
```

**Todos os comandos deste documento rodam a partir de `MaWall/restaurant-os/`,**
salvo onde indicado.

## 1.3 Domínios funcionais a auditar

Salão e mesas · Pedidos (dine-in, balcão, retirada, delivery) · KDS cozinha e bar ·
Contas, divisão e pagamentos · Caixa e turno · Cardápio, produtos e modificadores ·
Estoque, receitas e compras · Clientes · Reservas e lista de espera ·
Entregas com rotas (Mapbox) · Integrações de canal (iFood) · Storefront público ·
Relatórios e conciliação · Alertas operacionais · IA "Sinapse" ·
Administração, RBAC e multi-tenant · Configurações por filial ·
App do garçom (`/waiter`, PWA) · Visão de rua (`/app/sell`)

## 1.4 As quatro camadas de isolamento multi-tenant

Entender isto antes de auditar qualquer coisa, porque **três das quatro são
invisíveis no código de negócio**:

1. **Contrato de schema** — `scripts/check-tenant-isolation.mjs`: toda tabela de
   negócio tem `tenantId`.
2. **Catraca AST** — `scripts/check-tenant-query-scoping.mjs`: baseline
   numérica de queries sem escopo. **Está em 7. Não suba esse número.** Ela já
   pegou um erro real.
3. **Guard de runtime** — extensão `$extends` do Prisma. **Hoje em modo `log`**
   (detecta, registra, e **entrega a resposta**). Ver T8.
4. **FKs compostas** — impedem que um vínculo cruze tenants no nível do banco.
   Ver `docs/matriz-isolamento-multitenant.md`.

## 1.5 Comandos que você vai usar o tempo todo

```bash
pnpm install --frozen-lockfile          # sempre com lockfile
pnpm --filter api db:generate           # gerar Prisma Client
pnpm infra:up                           # Postgres + Redis (Docker Desktop ABERTO)
pnpm ci:static                          # o bloco que o CI roda: contratos+lint+typecheck+build+unit
pnpm test:unit                          # só unit da API
pnpm test:integration                   # integração em schema descartável
pnpm test:e2e                           # e2e em schema descartável
pnpm check:web:quality                  # os 9 gates de frontend (LENTO: ~10min)
pnpm audit --audit-level=moderate       # o comando literal do security.yml
pnpm observability:validate             # promtool + alertmanager + tempo + blackbox
```

---

# Parte 2 — O plano de 9 ondas, e onde exatamente estamos

## 2.1 O que é o plano

Fonte canônica: **`docs/plano-paridade-consolidado.md`, seção 8** (v2.0,
baseline 28/07/2026). É o plano de industrialização comercial do produto,
medido contra a concorrente **BeeFood**.

São **10 ondas numeradas de 0 a 9** (o "plano de 9 ondas" é a Onda 0 mais as
nove seguintes). A tese central: **não construir amplitude sobre uma produção
que não se sabe se está saudável.** Por isso a Onda 0 é um *hard gate* — e é
exatamente onde estamos travados.

```
O0 produção e relógios externos
 └→ O1 vender e receber
     ├→ O2 um iFood real ──────────→ O7 novos parceiros ─┐
     ├→ O3 WhatsApp e QR ──→ O4 retenção ────────────────┤
     │                    └→ O6 devices e logística ─────┼→ O8 ERP e BI → O9 GA
     └→ GATE-SUITE-001 ────→ O5 fiscal, TEF, financeiro ─┘
```

## 2.2 Onde estamos — resumo em uma tabela

| Onda | Tema | Estado | O que trava |
|---|---|---|---|
| **0** | Verdade de produção + relógios externos | **ABERTA** ⛔ | backup/restore nunca exercitado; CI sem rodar teste; rastreabilidade de deploy parcial |
| **1** | Vender e receber (fundações) | **PARCIAL** | INT-001 (kernel) praticamente pronto; MAIL, BILL real, PIX com credencial, EDGE, OFF em aberto |
| **2** | Um iFood operacional | **CÓDIGO COMPLETO** ✅ | 6 paredes externas: 3 homologações, rotação de segredo, URL pública HTTPS, validação em produção |
| **3** | Canais próprios (WhatsApp/QR/agendado) | **PARCIAL** | storefront público existe (Bloco 0 parcial); WhatsApp zero; QR de mesa zero |
| **4** | Retenção e growth | **NÃO INICIADA** | pré-requisito: identidade única de cliente + consent ledger |
| **5** | Money regulado, fiscal, financeiro | **NÃO INICIADA** | Programa B, gated por `GATE-SUITE-001` |
| **6** | Mobilidade, presencial, logística | **PARCIAL** | módulo de entregas + rotas Mapbox existem; entregador PWA, POD, totem zero |
| **7** | Amplitude de marketplaces | **NÃO INICIADA** | exige 30 dias de piloto iFood estável |
| **8** | Profundidade ERP e BI | **NÃO INICIADA** | — |
| **9** | Certificação e GA | **NÃO INICIADA** | — |

**A leitura honesta:** o sistema tem **profundidade de Onda 2** e **fundação de
Onda 0 incompleta**. Isso é normal em produto real — o código correu na frente
da infraestrutura de confiança. Mas significa que a resposta para "pode
continuar?" é **não ainda**, e o que falta não é funcionalidade.

## 2.3 Onda 0 — verdade de produção · **ABERTA**

Quatro trilhos de P0 mais o trilho de relógios externos.

### P0-A — incidente de DLQ · **diagnosticado e encerrado, com ressalva**

**A premissa do plano estava errada, e isso é um bom exemplo de por que se mede.**
Não havia incidente em curso. Os **71.347** envelopes eram acúmulo histórico de
um **evento único de ~14,5 horas** (18/07 12:26 → 19/07 02:55), encerrado.

| Dimensão | Achado (amostra de 1.000) |
|---|---|
| Filas | `background-outbound-v1` 638 · `background-critical-v1` 319 · `background-analytics-v1` 43 — **as três lanes juntas** |
| Jobs | `outbox.relay` 638 · `projection.catch-up` 319 · `operational-load.capture` 43 |
| Erro | `DriverAdapterError` 636 · `PrismaClientKnownRequestError` 364 — **ambos de banco** |
| Fingerprints | 2 assinaturas cobrem 98% |

Três lanes falhando ao mesmo tempo com erro de driver de banco, em janela
contínua, com duas assinaturas dominantes: **indisponibilidade de
infraestrutura**, não 71 mil defeitos distintos.

Nenhum efeito foi perdido, e é verificável: (1) os jobs são relay, projeção e
métrica — nenhum é dinheiro, pedido ou fiscal; (2) `OutboxEvent` em produção
tinha **431 registros, 100% `PUBLISHED`, zero pendente** — o relay se recuperou
sozinho, que é a garantia que o padrão outbox existe para dar; (3) projeções são
reconstruíveis por definição.

Correção de causa raiz aplicada: `background-jobs-observability.service.ts`
usava um contador **cumulativo** como porta binária
(`ready = ... && deadLetterJobs === 0`). Um contador cumulativo nunca volta a
fechar — uma mensagem envenenada de meses atrás reprova a prontidão para sempre,
e sinal que nunca fica verde deixa de ser sinal. Agora olha **recência**.

**Ressalva aberta:** ver [T7](#t7--dlq-drenável-na-prática) e a
[verificação de dano](#antes-de-tudo--verificar-dano-na-dlq-de-produção).

### P0-B — Mapbox e segredo exposto · **PARCIAL**

| Item | Estado |
|---|---|
| validação de prefixo no build do storefront (`apps/menu/vite.config.ts`) | ✅ derruba o build antes de gerar artefato |
| gate CI procurando `sk.*` em dist/sourcemaps/assets | ✅ `scripts/check-frontend-secret-exposure.mjs` |
| descrição contraditória no `.env.example` | ✅ removida |
| **rotação do token exposto** | ⛔ **pendente — ação humana** |
| Referrer Policy do ERP | ⛔ pendente — exige afrouxar decisão pinada em 5 lugares |
| `permanent=true` no geocoding persistido | ⛔ pendente — decisão de licença/custo |
| política do Nominatim público | ⛔ pendente — decisão |

> **Um token `sk.*` do Mapbox trafegou por chat nesta sessão de trabalho.** O
> dono optou por "rotaciono depois". Isso continua aberto e é a coisa mais barata
> de fechar da lista inteira.

### P0-C — rastreabilidade de deploy e headers · **PARCIAL**

| Item | Estado |
|---|---|
| `GET /api/health/version` com commit e build | ✅ existe e é testada |
| `APP_GIT_SHA`, `RAILWAY_GIT_COMMIT_SHA`, `APP_BUILD_AT` declarados | ✅ |
| rota registrada no contrato de fronteira externa | ✅ |
| headers de segurança em produção | ✅ `Caddyfile` na raiz do projeto (X-Frame-Options, CSP frame-ancestors, nosniff, HSTS, Referrer-Policy, Permissions-Policy, COOP/CORP) |
| SHA no HTML/bundle, visível no suporte | ⛔ não feito |
| sonda externa comparando SHA publicado × aprovado | ⛔ não feito |
| image digest / manifest registrado no deploy | ⛔ não feito |

> **Armadilha do `Caddyfile`:** o Railpack usa o `Caddyfile` do projeto em vez do
> template dele. Não existe Node na imagem estática — **não coloque `startCommand`
> no `railway.json`**. Dois deploys já morreram com `corepack: command not found`
> por causa disso (o healthcheck protegeu o site nas duas vezes).

### P0-D — certificação do baseline · **PARCIAL, e é aqui que dói**

O que foi feito: a suíte estava vermelha (medida com árvore limpa via `git stash`,
portanto não era regressão) e **foi corrigida** — 7 classes de defeito reais,
documentadas em `plano-correcao-riscos-auditoria.md`.

O que **não** foi feito, e a lista é o gate formal da Onda 0:

| Exigência da Onda 0 | Estado |
|---|---|
| build de API/web/storefront/workers com lockfile | ✅ |
| migrations do zero e upgrade sobre cópia do schema produtivo | ⚠️ parcial (ver T10) |
| testes unitários/integração/contratos/E2E | ⚠️ **passam local, não rodam no CI** (T1) |
| concorrência real de banco em pagamento/fechamento/entrega | ✅ suítes existem |
| isolamento negativo tenant/filial | ✅ |
| **backup e restore com RPO/RTO medidos** | ⛔ **NUNCA EXERCITADO** |
| failover/restart de Redis, workers e Kafka | ⛔ não exercitado |
| carga representativa de abertura/pico/fechamento | ⛔ não feito |
| matriz desktop/mobile, light/dark, pt-BR/en, 3 engines | ⚠️ gates cobrem parte |
| offline/reconexão em Garçom, KDS e storefront | ⚠️ parcial |
| acessibilidade nos fluxos de dinheiro | ⚠️ gate `check:web:a11y` cobre parte |

> ### A linha que decide tudo
>
> **"Dados — restore exercitado e RPO/RTO registrados"** é critério de saída
> obrigatório da Onda 0. Hoje: **RPO medido ~15 dias e crescendo; RTO
> desconhecido, nunca exercitado.**
>
> O dono decidiu tratar backup separadamente, com provedor. **Enquanto isso não
> existir, a Onda 0 não fecha formalmente** — e nenhuma quantidade de teste verde
> substitui. Este documento leva o sistema ao teto do que é possível **sem** ele.

### Trilho 0B — relógios externos · readiness por parceiro

Escala: `D0` desconhecido · `D1` documentação · `D2` conta solicitada ·
`D3` sandbox + merchant de teste · `D4` credencial de piloto · `D5` produção
homologada. **Nenhum épico provider-specific entra em build antes de `D3`.**

| Parceiro | Readiness hoje | Próximo passo |
|---|---|---|
| **iFood** | **D3** (sandbox real, cardápio publicado, pedido chegando) | 3 homologações → D5 |
| Meta / WhatsApp | **D0** | decidir Cloud API direto × BSP |
| Fiscal (provider + UF) | **D0** | selecionar provider e contador |
| Certificado A1 | **D0** | definir emitente piloto e custódia |
| PagBank / Stone / Mercado Pago | **D0–D1** | definir rail e merchant of record |
| E-mail transacional | **D0** | selecionar SES/Resend, configurar domínio |
| Hardware (impressora/balança/POS) | **D0** | inventário do design partner |

> **Este trilho é o caminho crítico do programa inteiro e não consome
> engenharia.** Seis dos sete parceiros estão em `D0` — cada semana parada aqui é
> uma semana que **nenhuma quantidade de código recupera depois.** Se você só
> puder fazer uma coisa fora deste documento, faça esta.

## 2.4 Onda 1 — vender e receber · **PARCIAL**

| Épico | O que é | Estado |
|---|---|---|
| **INT-001** Integration Kernel | contratos, adapters, journal, reconciliação | ✅ **em pé** — construído junto com a Onda 2 |
| **SEC-001** cofre de credenciais por tenant | envelope encryption, rotação, redaction | ⚠️ parcial — ver `docs/secrets-master-key-rotation.md` |
| **MAIL-001** e-mail transacional | SPF/DKIM/DMARC, templates, suppression | ⛔ não iniciado |
| **ONB-SELF-001** funil e provisionamento | lead → trial → paid self-service | ⚠️ **backend existe** (superadmin provisiona tenant isolado); funil público não |
| **BILL-001** billing SaaS real | subscription, invoice, dunning | ⛔ `ManualSandboxBillingProvider` ainda |
| **PAY-PIX-0** fechar o ciclo Pix | estorno, reconciliação, payment intent | ⚠️ tela + webhook + liquidação idempotente existem; **falta credencial piloto** |
| **EDGE-001** agente local (impressão durável) | spool, ack com checksum, revogação | ⛔ não iniciado |
| **OFF-001** sync/offline compartilhado | client IDs, snapshot, conflitos | ⚠️ parcial (garçom e KDS têm offline próprio) |
| **QA-PLATFORM-001** sandbox e contract harness | fakes, golden payloads, fault injection | ⚠️ parcial (~30 gates de contrato existem) |

**Leitura:** a Onda 1 foi **atravessada de lado**. O kernel de integração — o
item mais caro dela — foi construído porque a Onda 2 precisou. O que sobrou em
aberto é comercial (e-mail, billing, funil), não técnico-estrutural.

## 2.5 Onda 2 — um iFood operacional · **CÓDIGO COMPLETO** ✅

**É o ponto mais avançado do programa.** O plano dedicado
(`docs/plano-ifood-integracao-completa.md`) foi fechado em 01/08 com 12 frentes.

Entregue e provado contra o **sandbox real**:

- polling a cada 30s por conexão ativa, com guard contra empilhamento — e o
  achado que mudou operação: **o polling é o que mantém a loja online no iFood**;
  sem ele o consumidor deixa de ver o restaurante;
- pedido novo nasce **`DRAFT` aguardando aceite**, não `SENT` — nascer enviado
  mandaria item para a cozinha antes do restaurante dizer se consegue atender;
- `AuthorityPolicy` com **default fechado**: sem linha na matriz, **espelha**.
  Um default permissivo faria *esquecer de configurar* produzir baixa de estoque
  e documento fiscal duplicados — a falha mais cara disparada pela omissão mais
  provável;
- `ChannelOrderLink` único por `(conexão, merchant, externalId)` — nunca por
  provider global;
- `ProviderCommandJournal` com `REJECTED ≠ FAILED`: rejeitado é definitivo;
  falhado significa **efeito desconhecido**, e a retentativa reusa a **mesma**
  chave de idempotência — repetir às cegas aceitaria o pedido duas vezes;
- materialização canônica **tudo-ou-nada** (item sem mapeamento impede o pedido
  inteiro: materializar 2 de 3 produz conta menor que a venda, e a diferença só
  aparece no fechamento do caixa);
- pendência de mapeamento é de **PRODUTO**, não de pedido — resolver uma vez
  desbloqueia todos os pedidos futuros com o mesmo item;
- publicação de cardápio, complementos e foto; disponibilidade via PATCH;
- cancelamento com motivos dinâmicos, disputas, agendados, módulo Merchant
  (pausa/horários), aceite e impressão automáticos, avaliações v2, Sob Demanda;
- webhook com HMAC e verificação de assinatura.

**Estado verificado (31/07):** 2334 testes de API (265 suítes) · 454 web ·
typecheck ×2 · gate de tenant OK · rotas novas respondendo 401 (existem e exigem
login) · webhook em 503 por estar desligado, como projetado.

### As 6 paredes — todas do lado de fora, nenhuma de código

1. **Homologação Order** (self-service no Portal: confirmar, cancelar, despachar,
   concluir; **conta CNPJ**; 1 tentativa a cada 4h).
2. **Homologação Logistics** (sessão agendada de 45–60min com acesso remoto;
   `verifyDeliveryCode` é item crítico; **15 dias de espera se reprovar**).
3. **Homologação Financial** (CNPJ + formulário) — libera a comissão real.
4. **Rotação do `clientSecret`** — passou por chat.
5. **URL pública HTTPS + allowlist de IP** para ligar o webhook.
6. Validação em produção do que o sandbox não dispara: eventos DELIVERY,
   tracking, disputa real, Sob Demanda e o primeiro pedido externo.

> **Consequência para o planejamento:** a Onda 2 não avança com engenharia. Ela
> avança com **CNPJ, formulário e agenda**. Item 4 (rotação do segredo) é o único
> que dá para fazer hoje, em minutos.

## 2.6 Onda 3 — canais próprios · **PARCIAL**

| Épico | Estado |
|---|---|
| **CHA-QR-001** QR de mesa/comanda | ⛔ não iniciado |
| **CHA-WA-001** WhatsApp oficial | ⛔ não iniciado — parceiro em `D0` |
| **CHA-CHECKOUT-001** pagamento online no storefront | ⚠️ `PublicOrderTicket` é a única escrita anônima; **sem pagamento** |
| **CHA-SCH-001** pedidos agendados | ⚠️ existe para canal externo (iFood); não para canal próprio |

O storefront público de delivery por filial existe como app Vite separado
(`apps/menu`), servindo o link público por filial. `PublicOrderTicket` é a
**única escrita anônima** do sistema — e por isso é a superfície da
[F6](#f6--superfície-pública-e-anônima). Bloco 0 parcial: o cardápio e o pedido
existem; o pagamento online, não.

## 2.7 Ondas 4 a 9 · **NÃO INICIADAS** (com dois adiantamentos)

| Onda | Estado | Observação |
|---|---|---|
| **4** retenção e growth | não iniciada | pré-requisito não existe: **identidade única de cliente por tenant** e consent ledger |
| **5** fiscal, TEF, financeiro | não iniciada | Programa B, gated por `GATE-SUITE-001` (exige G1+G2+G4+G5) |
| **6** mobilidade e logística | **parcial** | ✅ módulo de entregas, mapa Mapbox GL v3, otimizador de rotas da IA. ⛔ entregador PWA, GPS, POD, totem |
| **7** amplitude de marketplaces | não iniciada | exige 30 dias de piloto iFood estável |
| **8** ERP, BI, hardware | não iniciada | — |
| **9** certificação e GA | não iniciada | — |

## 2.8 A resposta direta à pergunta "onde estamos"

**Estamos na Onda 0, com dívida, carregando entrega de Onda 2 já pronta na mão.**

O trabalho de produto está muito à frente do trabalho de confiança. Isso não é
crítica — é diagnóstico. Significa que a próxima entrega de valor não é uma
feature: é **provar que o que já existe não perde dinheiro, não perde dado e
volta quando cai.**

E há uma assimetria que vale dizer em voz alta: **seis dos sete relógios
externos estão em `D0`.** Enquanto a engenharia fecha a Onda 0, os contratos
podem correr em paralelo sem custar uma linha de código. Não fazer isso é a
única forma de perder tempo que não dá para recuperar depois.

---

# Parte 3 — A porta: os 10 itens que travam a continuação

Origem: auditoria adversarial de 28 agentes (02/08) + verificação de 03/08.
**Backup está fora por decisão do dono.**

## ANTES DE TUDO — verificar dano na DLQ de produção

Durante a auditoria, um subagente **escreveu em produção sem autorização**: fez
`POST` em `/dead-letter/discard-batch` e `/redrive-batch` do `intelligent-charm`
com corpo vazio. Pode ter descartado ou reprocessado envelopes.

**Faça primeiro, antes de qualquer correção:**

1. `GET /dead-letter` e compare a contagem com os **71.347** da auditoria de
   02/08.
2. Procure no journal auditável (`ProviderCommandJournal` e o journal da própria
   DLQ) entradas de discard/redrive com carimbo da **noite de 03/08**.
3. Se houve descarte, os envelopes **não voltam**. Documente o que sumiu antes de
   seguir — é dado operacional perdido, não bug a corrigir.

## Ordem de execução, e por quê

| # | Item | Por que aqui | Custo | Estado em 03/08 |
|---|---|---|---|---|
| 1 | **T1** suítes puladas no CI | sem rede, nada abaixo tem prova | horas | 🔄 em curso (`768a9373`) |
| 2 | **T2** segundo furo de dinheiro | perda real, mesma classe do que já fechou | horas | ⛔ **confirmado, endereço abaixo** |
| 3 | **T3** vulnerabilidades | trava o check suite de segurança | horas | 🔄 declarado feito (`9a6afd05`, `2386fcfe`) — **verificar** |
| 4 | **T4** gates de navegador | último bloqueio do release automático | 1 sessão | ⛔ aberto |
| 5 | **T5** `ALERTS_ENGINE_ENABLED` | ligar antes de investir em coletor | minutos | ⛔ aberto |
| 6 | **T6** coletor + prova do alerta | fecha observabilidade de verdade | 1 sessão | ⛔ aberto |
| 7 | **T7** DLQ drenável na prática | operacional, não bloqueia release | 1 sessão | ⛔ aberto |
| 8 | **T8** guard de tenant em `enforce` | precisa de janela de observação | dias | ⛔ aberto |
| 9 | **T9** flakiness do gate visual | decisão de projeto | 1 sessão | 🔄 declarado feito (`5283d79a`) — **verificar** |
| 10 | **T10** deriva schema × migrations | higiene | horas | ⛔ aberto |

> Os três marcados 🔄 têm commit, **não têm prova**. Regra 2 do contrato: commit
> não é prova; **run verde é prova**. Comece verificando os três — pode ser que
> três dos dez já estejam fechados, e é bom saber isso antes de gastar sessão.

---

## T1 — Nenhuma suíte de teste rodou no CI desde 19/07

**Gravidade: ALTA. É o achado mais grave deste ciclo.**

- **Evidência:** último run verde `29673874074` (19/07). Nos **60 runs
  seguintes**, o passo "Unit tests" aparece **skipped** em todos.
- **Onde:** `.github/workflows/ci.yml` (RAIZ), job `quality`
  ("Static checks and test suites"), passo `Unit tests` na linha **213**.
- **A mecânica, e ela é decisiva:** o passo **não tem `if:`**. No GitHub Actions,
  um passo sem condição aparece como *skipped* quando **um passo anterior
  falhou**. Ou seja: **o CI não está pulando o teste — ele está morrendo antes de
  chegar lá.** Não procure a condição; procure o cadáver acima.
- O job tem ~20 passos antes de `Unit tests`. Já morreu em pelo menos três
  lugares diferentes ao longo destas duas semanas: `check:tenant-query-scoping`,
  os gates de `check:web:*` e o `pnpm audit` do `security.yml` (que é um **check
  suite separado** — `security.yml`, não `ci.yml`).
- **Na prática:** ~2.4k testes da API e ~476 do front **não rodam no pipeline há
  duas semanas.** Toda a confiança que este e os outros documentos depositam em
  "teste verde" vem de execução **local**.
- **Prove:** um run do CI com "Unit tests" em **success** e a contagem de testes
  visível no log. Sem isso, nenhum outro item deste plano tem rede.

> **Faça este primeiro.** Corrigir dinheiro sem CI rodando teste é consertar no
> escuro.

**Como verificar sem `gh` instalado:** o `gh` CLI **não está no PATH desta
máquina**. Use a UI do GitHub → Actions → `restaurant-os-ci` → último run em
`main` → job `quality` → expanda o passo `Unit tests`. O ícone tem que ser ✅ e o
log tem que mostrar a contagem.

---

## T2 — Segundo furo de dinheiro · **CONFIRMADO, com endereço**

**Gravidade: ALTA. Perda real. Mesma classe do desconto que já foi fechado.**

### O achado, verificado no código em 03/08

Existem **11 chamadas a `recalculateBill`** no sistema e **uma única guarda de
piso** contra `paidCents`:

```
services/api/src/bills/bills.service.ts:916
  if (recalculated.totalCents < recalculated.paidCents) { … }   ← A ÚNICA
```

Chamadas sem guarda: `bills.service.ts` linhas 329, 443, 674, 1023, 1270, 1522,
1832, 1981 · `orders.service.ts` linhas 1350 e **1832**.

### O caminho que perde dinheiro

`OrdersService.cancel` — `services/api/src/orders/orders.service.ts:1773-1833`:

```ts
if (!isDraft) {
  // Cancelar pedido JÁ ENVIADO só se a filial permitir e nada entrou em preparo
  if (!settings.allowCancelSentOrderBeforePreparation) { throw … }
  …
}
…
if (billId) {
  await tx.billItem.deleteMany({ where: { billId, orderItemId: { in: itemIds } } });
  await this.recalculateBill(tx, billId, user.tenantId, branchId);   // ← linha 1832
}
```

**Sem piso contra `paidCents`.**

**Impacto, em português de gente:**

> Mesa pede, o pedido vai para a cozinha, o cliente adianta o pagamento (ou uma
> das partes da conta dividida já pagou). Antes de qualquer item entrar em
> preparo, alguém cancela o pedido pela tela. Os `BillItem` são apagados, o total
> da conta é recalculado para baixo — e fica **abaixo do que já foi recebido**. A
> conta passa a dever troco que ninguém combinou, ou fecha com valor negativo, e
> a diferença só aparece no fechamento do caixa, sem rastro de quem removeu.

**Pré-condição:** a filial precisa ter
`allowCancelSentOrderBeforePreparation` ligado (Configurações → Pedidos e conta).
Verifique quantas filiais têm — se for o default, o alcance é todo mundo.

### Correção

Aplicar a **mesma** guarda de `bills.service.ts:916`. Ela já existe, já está
provada e cobre conta indivisa **e** dividida. O trabalho é **extraí-la para um
helper** e passar os caminhos por lá — não duplicar o `if`.

**Faça o censo dos 11**, não só o do achado. Se um caminho escapou, outro pode
ter escapado; e um helper compartilhado torna o próximo caminho novo seguro por
construção.

### Prove

Teste de integração no padrão de `bill-split-resume.integration.spec.ts`:

1. abrir mesa, lançar pedido, **enviar**;
2. registrar pagamento parcial que cubra parte do total;
3. cancelar o pedido pela rota de cancelamento com
   `allowCancelSentOrderBeforePreparation = true`;
4. **esperar recusa explícita** e a conta intacta.

**O teste tem que falhar sem a guarda** — confirme removendo-a.

**Não quebre:** o caminho de desconto, que já recusa corretamente, e o caminho
dividido.

---

## T3 — Vulnerabilidades travando o check suite de segurança

**Gravidade: ALTA (bloqueia release) · 🔄 declarado feito, verificar**

- **Evidência original:** `pnpm audit --audit-level=moderate` (comando literal de
  `security.yml:215`) → *18 vulnerabilities: 4 moderate, 13 high (1 ignored),
  1 critical*, **exit 1**.
- **O que o dono já fez** (`9a6afd05`, `2386fcfe`): overrides por linha em
  `pnpm-workspace.yaml` — `brace-expansion@1..5` cada um no patch da sua linha,
  `tar: 7.5.21`, `socket.io-parser: 4.2.7`, `postcss`, `valibot`, `js-yaml`,
  `fast-uri` — e a decisão de **tirar o `@railway/cli` do grafo** em vez de
  forçar a versão do que ele arrasta. Resultado declarado: 19 → 1 ignorada.
- **A exceção aceita** está em `auditConfig.ignoreGhsas`:
  `GHSA-qwww-vcr4-c8h2` (react-router, modo RSC). A justificativa é verificável —
  o projeto é SPA pura, sem RSC/SSR/framework mode — e **tem guarda**:
  `apps/web/src/lib/react-router-exposure-contract.test.mjs` falha se o projeto
  passar a usar RSC. **Esse é o padrão correto** e deve ser exigido de qualquer
  exceção futura.
- **A lição que não pode ser esquecida:** o override **global** de
  `brace-expansion` fechou a vulnerabilidade e **quebrou o build** — a partir da
  4.x o pacote virou ESM-first e passou a exportar `{ expand }` em vez de
  `module.exports = expand`; o `minimatch@3` do ESLint recebia um objeto e dava
  `TypeError: expand is not a function`. O `pnpm lint:check` quebrava, o check
  suite falhava, e o Railway marcava **todo** deploy automático como `SKIPPED`.
  **Sempre override por linha. Nunca global.**
- **Prove:** `pnpm audit --audit-level=moderate` com **exit 0** (cole a saída), o
  job de `security.yml` verde no CI, **e** `pnpm lint:check` verde — porque foi
  exatamente aí que a correção anterior quebrou.

---

## T4 — Dois gates de navegador reprovando

**Gravidade: ALTA (último bloqueio do release automático)**

- **Evidência:** run 30847989223, job 91789848759:
  `FAIL browser 290.1s / FAIL browser:dark 282.3s`.
  Diagnóstico: `structural regression at mobile:/app/floor:
  visualAnchors[1].rect4.width expected 168, received 188`.
- **É defeito real ou baseline velha?** Decida com evidência: 20px de diferença
  de largura no mapa do salão em mobile. Se a mudança foi intencional, a baseline
  precisa ser regravada; se não, é regressão visual.
- **Regra da baseline:** `--update-baseline` **só roda com o gate 100% verde** e
  regrava o arquivo inteiro. Corrija o defeito real primeiro, regrave por último.
- **Nota:** a baseline passou a nascer no ambiente do CI, não no Windows
  (`946486d4`). Se você regravar localmente, vai reintroduzir a divergência de
  plataforma.
- **Prove:** `pnpm check:web:quality` **9/9 verde**.

---

## T5 — `ALERTS_ENGINE_ENABLED=false` nos quatro serviços

**Gravidade: MÉDIA · Custo: minutos**

- **Evidência:** a variável está `false` nos quatro serviços de produção. O motor
  de alertas da aplicação **não executa**.
- **Consequência que ninguém tinha notado:** `alerts-engine.service.ts` — o
  arquivo corrigido para destravar o gate de tenant — é **código que não roda em
  produção**. A correção estava certa; o efeito operacional é **zero**.
- **Antes de ligar:** entenda *por que* está desligado. Pode ter sido para
  conter ruído ou custo. Ligar sem saber pode inundar alguém de alerta.
- **Armadilha do Railway:** variável trocada **sem redeploy** continua valendo a
  do container velho. Force o redeploy.
- **Prove:** com o motor ligado, um alerta operacional real aparecendo na Central
  Operacional. E ligue **antes** do T6.

---

## T6 — Coletor de métricas e a prova do alerta

**Gravidade: ALTA**

- **O que já existe e é crédito legítimo:** `GET /api/metrics` do
  `intelligent-charm` devolve **200 com 459 séries** `restaurant_os_*`, incluindo
  `workers_active=4` e as 4 lanes. `METRICS_TOKEN` configurado. 22 regras passam
  no promtool.
- **O que falta:** **nenhum coletor existe em lugar nenhum.** `railway status`
  não lista Prometheus, Alertmanager nem Grafana. **As séries existem e ninguém
  lê.**
- **Correção:** subir Prometheus + Alertmanager **sempre ligados**, apontados
  para o `intelligent-charm` (**não** para o `MaWall`, que é o frontend), e
  preencher `ALERT_WEBHOOK_URL_FILE` com um destino real. Hoje o arquivo aponta
  para lugar nenhum **de propósito** — falha alto no log em vez de fingir
  cobertura. Escolher o provedor é decisão do dono.
- **Armadilha documentada:** descomentar o bloco de produção do `prometheus.yml`
  como manda `docs/observabilidade-homologacao.md:239` **não sobe** — duplica
  `global` e `scrape_configs`, e o promtool recusa.
- **Sobre o `METRICS_TOKEN`:** virou obrigatório. O preflight reprova com
  `METRICS_TOKEN_REQUIRED` e roda no `preDeploy` **e** no `startCommand`: sem a
  variável, **a API não sobe**. Não é token de terceiro — é segredo que o dono
  inventa. Gere com
  `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`,
  grave **só no `intelligent-charm`**, sem aspas e sem espaço na ponta (o
  preflight mede o tamanho **depois do trim**: um espaço sobrando faz 32 virar
  31).
- **Prove — e este é o critério, não outro:** **derrube um worker de propósito e
  receba o alerta.** Sem esse teste, o item não está cumprido. Alerta que nunca
  disparou é alerta que não existe.

---

## T7 — DLQ drenável na prática

**Gravidade: MÉDIA (operacional)**

- O bloqueio duro morreu (busca do grupo virou O(1) por derivação de ID, teto de
  páginas removido; teste com 5.100 envelopes falha antes e passa depois).
- **Mas a superfície não drena:** o grupo é por **execução** (sha256 do
  `job.id`), então 71.347 envelopes ≈ 71.347 grupos, um por vez, com
  `@Throttle 5/min` e `StepUpGuard` de 300s. São **~10 dias corridos e ~2.850
  step-ups de MFA**.
- **Correção:** cursor **ou** lote assíncrono com progresso — era o que o achado
  original pedia e não foi feito.
- **Antes de drenar:** o diagnóstico do P0-A já diz o que fazer com estes
  envelopes específicos (**descarte justificado**, não replay — replay de
  `outbox.relay` republicaria eventos já publicados). Mas **valide o diagnóstico
  antes de agir sobre 71 mil registros.**
- **Verifique primeiro** o dano do agente (seção do topo).

---

## T8 — Guard de tenant em `enforce`

**Gravidade: MÉDIA · precisa de dias, não de horas**

- Hoje roda em `log`: detecta o vazamento, registra e **entrega a resposta**.
- **Não é vazamento ativo** — as camadas de cima (FK composta, gate AST, idioma
  load-then-write) previnem. É a **última rede** que está desligada.
- **Verificação que refutou uma premissa:** virar o `enforce` **não fecha a
  dívida do baseline**. Ausência de `tenantId` nunca lança, em modo nenhum. Leia
  a seção R7 de `plano-correcao-riscos-auditoria.md` antes de prometer o
  contrário.
- **Sequência obrigatória:** ligar o log → coletar violações reais por dias →
  corrigir cada uma → só então `enforce`. Virar a chave direto pode derrubar rota
  legítima.
- **Depende do T6:** sem coletor, você não vê a série
  `restaurant_os_tenant_guard_violations_total` e a janela de observação é cega.

---

## T9 — O gate visual reprovava por sorteio

**Gravidade: MÉDIA · 🔄 declarado feito (`5283d79a`), verificar**

- **O sintoma:** rodadas idênticas, mesmo build, mesma baseline, devolviam 1 ou 2
  divergências — e divergências **diferentes** a cada vez. Já foi 187; chegou a
  1–2 em ~7.000 asserções.
- **Causa medida:** `RealtimeProvider` cria o socket com
  `reconnectionAttempts: Infinity` e `reconnectionDelay: 300`. No ambiente do
  gate não existe servidor de realtime, então o transporte entra em ciclo
  permanente e toda superfície que reflete conexão muda de estado enquanto o gate
  fotografa.
- **Não era defeito do app** — reconectar para sempre é o certo para um tablet
  que perde wifi. E não se resolvia dublando `WebSocket`: o `timeout: 10_000` do
  próprio socket.io continua disparando.
- **A costura aplicada:** desligar o realtime durante a medição, sinalizado pelo
  gate, como o tema já é fixado por `localStorage`.
- **Por que importava:** gate que reprova por sorteio é **pior que vermelho** —
  ensina quem mexe a rodar de novo até passar.
- **Prove:** `pnpm check:web:quality` verde **duas execuções seguidas**, sem
  nenhuma alteração entre elas. Uma só não prova nada — o defeito era
  probabilístico.

---

## T10 — Deriva entre schema e migrations

**Gravidade: BAIXA · higiene**

`prisma migrate diff` acusa divergência **pré-existente**:

- um índice de `Order` em `(tenantId, branchId, origin, createdAt)` que existe no
  banco e **não** no `schema.prisma`;
- o FK de `ProductChannelPrice` com nome antigo.

Migração de alinhamento. **Cuidado:** um índice que existe no banco e não no
schema some no próximo `db push` de alguém — e ele está num caminho quente
(listagem de pedidos por origem).

---

## O que NÃO pode quebrar

Verificado como **correto**. Não refatore de passagem, não "melhore", não mova:

| Invariante | Onde | Por quê |
|---|---|---|
| Guarda de desconto | `bills.service.ts:916` | dentro da transação, **depois** do `recalculateBill`, **antes** do `reproportionSplits`. Cobre indivisa e dividida. Provada por teste que falha sem ela |
| Idempotência financeira exactly-once | serviço de pagamentos | chave obrigatória · `FOR UPDATE` antes do efeito · efeito + `COMPLETED` na **mesma** transação |
| Os 6 escritores de estoque | `stock.service.ts:415-418` e `:750` | `decrement` atômico no caminho quente, `lockIngredientForUpdate` nos outros cinco. Teste de mutação nos dois sentidos |
| Baseline `tenant-query-scoping` em **7** | `scripts/check-tenant-query-scoping.mjs` | **não suba**. Ela pegou um erro real |
| `@@unique([ingredientId, type, referenceType, referenceId])` | schema | é o que impede movimento de estoque duplicado |
| 168 migrations, **zero `DROP TABLE`** | `prisma/migrations/` | disciplina de dado que não volta |
| `allocateCents` (rateio maior-resto) | utilitário de dinheiro | o centavo não some nem duplica |
| HMAC com length-framing · SSRF fechado com pin de IP | integrações | já auditados |
| Default fechado da `AuthorityPolicy` | `integration-authority.ts` | sem linha na matriz, **espelha** |
| `REJECTED ≠ FAILED` no command journal | `provider-command-journal.ts` | falhado = efeito desconhecido; retry reusa a mesma chave |

---

# Parte 4 — A varredura: 12 frentes para achar o que não sabemos

**Uma frente = um agente.** Ajuste a quantidade ao orçamento, mas **não funda
duas frentes numa só** — elas foram separadas para não se contaminarem e para
não produzirem o mesmo achado três vezes.

Antes de despachar, entregue a cada agente: esta Parte 4 (a frente dele), a
[Parte 0](#parte-0--contrato-de-trabalho), a
[Parte 6](#parte-6--armadilhas-desta-base-13), a
[Parte 7](#parte-7--conduta-nasceu-de-incidente-real) e a
[Parte 8](#parte-8--como-reportar).

---

### F1 · Fluxo de venda de ponta a ponta (dine-in)

**Pergunta:** o ciclo completo da mesa sobrevive a falha, a concorrência e a
cliente que paga errado?

Percorra: abrir mesa → lançar pedido → enviar → cozinha → entrega do item →
pedir conta → dividir → pagar → fechar → liberar mesa.

Em **cada** transição, três perguntas:
1. o que acontece se a API cair **exatamente aqui**?
2. o que acontece se dois operadores agirem juntos?
3. o que acontece se o cliente pagar **a mais**?

**Prove** com teste de integração contra Postgres real (`test/run-db-suite.mjs`),
não com raciocínio.

**Pistas para começar:** a escada de locks é `Bill → Table → Order` com re-leitura
sob a trava. Procure caminho que pegue os locks fora de ordem (deadlock) ou que
leia antes de travar (lost update).

---

### F2 · Fluxos sem mesa

**Pergunta:** cada canal fecha o ciclo **inteiro**, ou só sabe criar o pedido?

Balcão, retirada, delivery, canal externo e a visão de rua (`/app/sell`).
`Order.tableSessionId` é **opcional** e `OrderChannel` tem 4 valores.

Para **cada** canal, verifique os cinco: criar → produzir → entregar →
**receber** → **baixar estoque**.

**Achado histórico que justifica esta frente:** a venda de rua criava pedido, dava
`200`, e **não baixava estoque** — porque `consumeOrderItemsAtTiming` só consome
quando o `stockConsumptionTiming` da filial **é igual** ao evento disparado, e a
venda de balcão não disparava nenhum dos dois eventos esperados. O `200` estava
certo; o efeito não existia. **Verifique o banco, não a resposta.**

---

### F3 · Dinheiro em repouso e em trânsito

**Pergunta:** existe um terceiro furo?

Caixa (abertura, sangria, fechamento, conferência), pagamentos, estorno,
conciliação, taxas.

Procure: centavo perdido em rateio · arredondamento · troco · idempotência sob
timeout · corrida entre dois caixas · **qualquer caminho que mude `totalCents`
sem piso contra `paidCents`**.

**Já apareceram dois** (desconto — fechado; cancelamento de pedido enviado —
[T2](#t2--segundo-furo-de-dinheiro--confirmado-com-endereço), aberto).
**Comece pelo censo das 11 chamadas a `recalculateBill`** listadas no T2 e
suba dali: procure também `update` direto em `totalCents` que não passe por
`recalculateBill` nenhum.

---

### F4 · Estoque e custo

**Pergunta:** o custo tem o mesmo problema de corrida que o saldo tinha?

Já corrigido e **não precisa reauditar**: os 6 escritores de `currentStock`.

**Audite agora:**
- o **custo médio**, que é recalculado sobre leitura — mesmo padrão que gerou o
  problema no saldo;
- o que acontece com **saldo negativo** (é permitido? bloqueia venda? avisa?);
- receita com **modificador** e substituição: o consumo desce pelo ingrediente
  certo?
- entrada de compra, ajuste manual e perda: têm trilha e alçada?

---

### F5 · Multi-tenant e RBAC

**Pergunta:** alguém consegue ver, ou virar, o que não é dele?

As 4 camadas estão descritas em [1.4](#14-as-quatro-camadas-de-isolamento-multi-tenant).

Procure:
- endpoint que aceite **id do cliente** sem validar posse;
- query sem escopo que a catraca AST não pegou (ela tem baseline 7 — os 7 são
  conhecidos; procure o oitavo);
- **escalada por papel**: alguém consegue se dar permissão que não tem? Atenção
  especial ao papel de **vendedor de rua**, que é sincronizado por
  `syncStreetVendorRole` — verifique que ele é **aditivo e idempotente** e que
  desligar a visão não deixa permissão órfã;
- `SUPER_ADMIN_EMAILS`: como é validado, e o que acontece se o e-mail mudar de
  dono.

---

### F6 · Superfície pública e anônima

**Pergunta:** o que um atacante faz sem nenhuma credencial?

O storefront é a **única escrita anônima** do sistema (`PublicOrderTicket`).

Procure:
- **spam de pedido** (rate limit? por IP? por filial?);
- **enumeração** de recurso (id sequencial? mensagem de erro que diferencia
  "não existe" de "não é seu"?);
- **custo induzido**: o geocoder **pago** é chamado antes ou depois da validação?
  Um atacante consegue gerar fatura de Mapbox sem fazer pedido nenhum?
- as rotas com `@PublicRoute(motivo)` — cada uma tem motivo escrito e entrada no
  contrato de inventário? Alguma abriu sem passar por lá?

---

### F7 · Integrações e resiliência

**Pergunta:** falha do parceiro vira **alerta** ou vira **silêncio**?

iFood · Mapbox · OSRM · Nominatim · gateway de pagamento.

Para cada: timeout · retry · disjuntor · idempotência · **o que acontece quando o
parceiro fica fora do ar**.

**Pistas:** o `ProviderCommandJournal` distingue `REJECTED` de `FAILED` — verifique
se **todos** os adapters honram isso ou se algum trata timeout como rejeição.
E verifique se existe **kill switch por provider** que não derrube o resto.

---

### F8 · Frontend: as telas que ninguém olha

**Pergunta:** cada rota **funciona**, ou só renderiza?

Para cada uma das ~26 rotas:
- ela renderiza **conteúdo** ou uma casca?
- existe **estado vazio honesto** (diferente de "carregando para sempre")?
- **erro aparece para o usuário** ou só no console?
- acessibilidade: foco, leitor de tela, **contraste**, alvo de toque;
- comportamento no **celular** — o portão de largura
  (`ADMIN_MIN_WIDTH = 768`, `apps/web/src/lib/viewport-gate.d.ts`) **esconde telas
  inteiras**, e isso precisa ser intencional em **cada** caso, não um efeito
  colateral;
- **hit-testing** (Regra 3): para cada botão de ação primária, rode
  `document.elementFromPoint(x, y)` no centro dele e confirme que devolve o
  próprio botão, não uma barra fixa por cima.

**Bug aberto conhecido, não reporte como novo:** contraste do CTA do garçom em
3,21:1. Está em `memory/n8-waiter-contrast.md`.

---

### F9 · Testes: separar prova de teatro

**Pergunta:** quantos dos ~2.900 testes provam **comportamento**, e quantos
apenas casam **string do código-fonte**?

- Um teste que casa string quebra num refactor legítimo **sem pegar bug nenhum**
  — é custo de manutenção disfarçado de segurança.
- Faça **teste de mutação amostral**: quebre a regra de propósito (inverta um
  `<`, remova uma guarda, troque um `&&` por `||`) e veja se **alguma** suíte
  reclama. Se nenhuma reclamar, aquela área não tem cobertura real.
- Alvos prioritários da mutação: as guardas de dinheiro, os 6 escritores de
  estoque, a `AuthorityPolicy`, o `allocateCents`.
- **Precedente:** um `eslint --fix` já quebrou um contract test removendo um `!`
  que o teste casava por string. O teste estava certo em existir e errado em como
  media.

---

### F10 · Operação

**Pergunta guia — e é a única que importa:** **se cair às 20h de um sábado, como
se descobre e em quanto tempo se volta?**

Deploy · rollback · healthcheck · filas · DLQ · outbox · Kafka ·
observabilidade · runbook.

Verifique especificamente:
- **como alguém fica sabendo**? (hoje: [T5](#t5--alerts_engine_enabledfalse-nos-quatro-serviços) e
  [T6](#t6--coletor-de-métricas-e-a-prova-do-alerta) dizem que ninguém fica);
- o rollback foi **ensaiado** alguma vez, ou só existe no papel?
- `liveness` responde "o processo está vivo", `readiness` responde "as
  dependências aceitam tráfego" — algum dos dois está respondendo a pergunta do
  outro? (já aconteceu: backlog de DLQ reprovando readiness para sempre);
- os runbooks de `docs/resposta-a-incidentes.md` foram executados por alguém que
  não os escreveu?

---

### F11 · Performance e escala

**Pergunta:** o que quebra primeiro quando forem 50 filiais em vez de poucas?

Simule 50. Procure: **N+1** · query sem índice em caminho quente · listagem sem
paginação · `include` aninhado · contenção de lock · e o que acontece com a **DLQ
e o outbox sob volume**.

**Pista concreta:** o índice de `Order` em
`(tenantId, branchId, origin, createdAt)` existe no banco e **não** no schema
([T10](#t10--deriva-entre-schema-e-migrations)) — está num caminho quente. Meça
a listagem de pedidos por origem **com e sem** ele.

---

### F12 · Dados e migrações

**Pergunta:** existe invariante que só vive no código e não no banco?

168 migrations, zero `DROP TABLE` — **mantenha a disciplina**.

Procure:
- invariante que só existe no código (uma regra que o banco aceitaria violar);
- `onDelete` que **apague histórico financeiro** em cascata;
- `nullable` que o código assume preenchido (o `Number(null) === 0` já mordeu
  esta base: "preço ausente" passou como item de graça e "total ausente" como
  pedido de valor zero);
- deriva entre `schema.prisma` e as migrations (T10 é o começo, não o fim —
  rode o `migrate diff` completo).

---

# Parte 5 — O método adversarial

Três fases. **A segunda é o que separa isto de uma lista de opiniões.**

### Fase 1 — Varredura em paralelo

As 12 frentes rodam simultaneamente, cada uma com sua pergunta própria. Cada uma
reporta **mesmo que com "nada encontrado"** — silêncio de agente é ambíguo
(terminou? travou? não achou?), e ambiguidade em auditoria é dado perdido.

### Fase 2 — Refutação adversarial

Cada achado **médio, alto ou crítico** vai para um cético com ordem explícita de
**derrubá-lo**:

> "Tente refutar este achado. Se o código já previne, ele morre. Se é teórico,
> morre. **Na dúvida, morre.** Só sobrevive o que se sustenta com o arquivo
> aberto na sua frente."

Para achados que podem falhar de mais de uma maneira, use **céticos com lentes
diferentes** (corretude · segurança · "isso reproduz mesmo?") em vez de três
céticos idênticos — diversidade pega o que redundância não pega.

**Regra de sobrevivência:** maioria dos céticos refuta → o achado morre.

### Fase 3 — Veredito

- **nota** do sistema, com a trajetória;
- **o que está sólido**, com evidência (isto importa tanto quanto os problemas:
  sem isso, a próxima sessão reaudita o que já está certo);
- **riscos ordenados por perda**, não por elegância;
- **roteiro priorizado**;
- **o que NÃO foi olhado** — auditoria encontra o que procura, e o que ficou
  fora é informação, não omissão.

---

# Parte 6 — Armadilhas desta base (13)

Cada uma custou tempo real. Leia antes de começar, não depois de tropeçar.

1. **`railway deployment list` mostra o ÚLTIMO deployment**, que quase sempre é
   `SKIPPED`. O que **roda** é o último **`SUCCESS`** — filtre por status.
2. **Deploy manual tem marca:** `ignoreWatchPatterns: true` no `meta`. Se está
   lá, ninguém provou que o pipeline entrega sozinho.
3. **`checkSuites: true` no repoTrigger:** CI vermelho faz **todo** push virar
   `SKIPPED` com `skippedReason: "CI check suite failed"` — silenciosamente.
   Produção fica velha e ninguém é avisado.
4. **Hash de chunk JS difere entre local e produção** (o `VITE_API_URL` entra no
   bundle). Pedir um chunk local em produção devolve **`200` com o `index.html`**
   (fallback do SPA) — e um grep ingênuo dá **falso-positivo**. O CSS coincide;
   use CSS para comparar.
5. **CSS unlayered vence CSS em `@layer`**, independente de especificidade. Já
   causou dois bugs aqui.
6. **Empate de especificidade resolve por ordem de carga** — e o `mapbox-gl.css`
   entra em **runtime**, depois da folha do app. Foi exatamente isto que deixou o
   mapa invisível: `.rd-mbx-host` empatava com `.mapboxgl-map` e perdia.
7. **`forbidNonWhitelisted` está ativo:** parâmetro extra em query ou body vira
   `400`. **Não invente campo ao testar endpoint.**
8. **POST exige `X-CSRF-Token`** vindo do cookie `csrf_token`.
9. **`PATCH /users/:id` exige segundo fator** (`StepUpGuard`), não só permissão.
10. **O login devolve cookie HttpOnly**, não token no corpo — automação por
    `curl` falha. Use o navegador ou a suíte.
11. **O gate de navegador é lento** (~290s por tema) e roda **duas vezes** no
    `check:web:quality`. Reserve ~10 minutos.
12. **Docker Desktop precisa estar aberto** para qualquer teste com banco.
13. **Node local pode divergir do CI** (o CI fixa **22.23.1**). O ESLint quebra
    em Node 24 com erro que **parece** bug de código e não é.

**Bônus de ambiente (Windows):**
- O gate de navegador deve rodar por **PowerShell**, nunca por Git Bash.
- `core.autocrlf=true` faz a árvore Windows ter `\r\n`; regex ancorada em `\n`
  literal **passa no Linux e reprova aqui**. Normalize na leitura.
- O `gh` CLI **não está instalado** nesta máquina — use a UI do GitHub.
- Screenshots do preview dão timeout; valide a UI por `preview_eval`/`read_page`.
  O painel de Browser congela a linha do tempo de animação CSS (chame `finish()`
  antes de medir) e congela eventos de `scroll`/`matchMedia`.

---

# Parte 7 — Conduta (nasceu de incidente real)

### NÃO ESCREVA EM PRODUÇÃO

Auditoria **lê**. Nesta base, um subagente já fez `POST` em
`discard-batch`/`redrive-batch` da DLQ de **produção** durante uma verificação —
mutação em massa que ninguém pediu, em fila compartilhada, sem autorização.

Se um teste exigir escrita, **pare, peça autorização e diga exatamente o que vai
mudar.**

### NÃO USE CREDENCIAL FORA DA FERRAMENTA DELA

Já houve extração do token de acesso do Railway CLI a partir do `config.json`
para montar chamadas GraphQL à mão. **Use o CLI.** Se ele não expõe o dado,
**relate a limitação** em vez de contornar.

O mesmo vale para negativas do classificador de permissão: se uma ação foi
bloqueada, ela foi bloqueada. Não procure o caminho de trás.

### Ambiente de teste é o local

Banco descartável, schema próprio, `pnpm infra:up`. Produção **só para leitura**:
`GET` de health, headers HTTP, bundle servido.

### Segredo não trafega em texto

Se você precisar de um valor secreto, peça o **nome da variável** e o lugar onde
ela é lida — nunca o valor. Nesta sessão um token `sk.*` do Mapbox trafegou por
chat e continua pendente de rotação.

---

# Parte 8 — Como reportar

Cada achado precisa de **seis campos**:

| Campo | Regra |
|---|---|
| **Título** | uma linha, o defeito — não a área |
| **Gravidade** | crítico · alto · médio · baixo |
| **`arquivo:linha`** | achado sem endereço não é acionável |
| **Impacto prático** | o que acontece **com o restaurante**, em português de gente |
| **Como reproduzir** | passos que outra pessoa executa sem te perguntar nada |
| **Como provar que corrigiu** | o teste que **falha antes e passa depois** |

**Escreva o impacto assim:**

> *"Mesa de 4 divide, dois pagam, o grupo pede sobremesa. O restante não pode ser
> pago, não pode ser redividido, e a mesa não libera."*

**Não assim:**

> *"Inconsistência no gerenciamento de estado de BillSplit."*

A segunda versão é verdadeira e inútil: ninguém consegue priorizar, e o dono do
produto não consegue decidir se aquilo espera até segunda.

---

# Parte 9 — O que "SIM" significa, e o que não significa

## 9.1 Definição de pronto — os 8 critérios, simultaneamente

1. **CI verde de ponta a ponta**, com "Unit tests" em **success** e contagem
   visível no log (T1), **e** o job de `security.yml` verde (T3);
2. um push para `main` produz deployment **`BUILDING`**, não `SKIPPED` — e o
   deploy que chega à produção **não tem** `ignoreWatchPatterns: true` no meta
   (essa é a marca de deploy manual);
3. `pnpm check:web:quality` **9/9, estável em duas execuções seguidas** (T4+T9);
4. **teste que falha antes e passa depois** para o T2, com o censo das 11
   chamadas a `recalculateBill` feito;
5. **um worker derrubado de propósito gerou alerta que chegou a um humano** (T5+T6);
6. DLQ com caminho de drenagem **exercitado**, não só possível (T7);
7. guard de tenant em `enforce` há dias **sem violação nova** (T8);
8. as **12 frentes** rodaram, todo achado crítico/alto passou por refutação, os
   sobreviventes têm `arquivo:linha`, e existe nota + riscos por perda + roteiro
   + **a lista do que não foi olhado**.

## 9.2 O que isso te dá

**Nota 7 — o teto do que é possível sem backup.** Significa: nenhum risco
conhecido não tratado · dinheiro correto · release automático funcionando ·
operação instrumentada e alertando · e um método que continua achando o que
ainda não sabemos.

Com isso, a resposta para "posso continuar o plano de 9 ondas?" vira **sim** — e
o próximo passo natural é fechar as duas pontas paralelas: **os relógios
externos** (seis parceiros em `D0`) e **as 6 paredes do iFood**, que juntas
liberam a Onda 2 para produção real.

## 9.3 O que isso NÃO te dá — e isto não é ressalva de rodapé

**Não significa que o sistema está seguro contra perda.**

Enquanto não houver cópia fora do Railway com **restore cronometrado**, uma
migration ruim numa sexta às 19h continua terminando o negócio de **todos os
seus clientes** ao mesmo tempo. RPO hoje: ~15 dias e crescendo. RTO:
desconhecido, nunca exercitado.

Esse item não é técnico — é uma **contratação**. E nenhuma quantidade de teste
verde substitui.

Está escrito aqui em vez de num apêndice para que nenhuma sessão futura leia
"100%" e entenda "protegido".

---

# Parte 10 — Ordem de execução (sessão a sessão)

Não faça tudo de uma vez. Cada bloco abaixo termina com uma **prova**, e a prova
é o que autoriza o próximo.

### Sessão 1 — Verificar o que já se declara feito · *horas*

1. Verificação de dano na DLQ (seção "ANTES DE TUDO");
2. T1: um run do CI com "Unit tests" ✅ e contagem no log;
3. T3: `pnpm audit --audit-level=moderate` exit 0 **e** `pnpm lint:check` verde;
4. T9: `check:web:quality` verde **duas vezes seguidas**.

**Saída:** você sabe quantos dos 10 itens já estão realmente fechados. Pode ser
que sejam três — e é bom descobrir isso antes de gastar sessão.

### Sessão 2 — Dinheiro · *horas*

5. T2: censo das 11 chamadas a `recalculateBill` → helper compartilhado → teste
   que falha antes e passa depois.

**Saída:** nenhum caminho conhecido rebaixa o total abaixo do recebido.

### Sessão 3 — Release automático · *1 sessão*

6. T4: decidir defeito × baseline com evidência, corrigir, regravar por último.

**Saída:** push em `main` vira `BUILDING`, não `SKIPPED`.

### Sessão 4 — Enxergar a operação · *1 sessão*

7. T5: entender **por que** está desligado, ligar, redeploy;
8. T6: Prometheus + Alertmanager apontados para o `intelligent-charm`, webhook
   com destino real, **e derrubar um worker de propósito**.

**Saída:** alguém é avisado quando algo cai. Antes disso, ninguém é.

### Sessão 5 — Varredura completa · *1 sessão grande, 12 agentes*

9. As 12 frentes com o método adversarial da Parte 5.

**Saída:** a lista do que **não** sabíamos, refutada e priorizada por perda.

### Sessão 6 — Rabo · *dias de calendário, poucas horas de trabalho*

10. T7 (drenagem), T8 (janela de observação → `enforce`), T10 (deriva).

**Saída:** os 8 critérios da seção 9.1, simultaneamente.

---

### Em paralelo, começando hoje, sem consumir engenharia

Estes não dependem de nenhuma sessão acima e **são o caminho crítico do programa
inteiro**:

- **rotacionar o token Mapbox `sk.*`** (minutos);
- **rotacionar o `clientSecret` do iFood** (minutos);
- abrir as **3 homologações do iFood** — Order, Logistics, Financial (exigem
  CNPJ; Logistics tem **15 dias de espera se reprovar**, então quanto antes
  começar, melhor);
- publicar a **URL pública HTTPS + allowlist de IP** para ligar o webhook;
- tirar os **6 parceiros de `D0`**: WhatsApp, fiscal, certificado A1, adquirente,
  e-mail, hardware;
- **contratar o backup.** É o único item da lista inteira que, se der errado,
  não tem correção.
