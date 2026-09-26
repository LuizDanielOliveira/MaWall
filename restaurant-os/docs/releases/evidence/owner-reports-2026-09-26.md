# 26/09/2026: relato do dono sobre a Railway e o que ele muda

Registro para o Program Truth. A base é o `main`
`fd49a95dbce9517b82bed9abc471ca0844c75250`, o merge da #361. Continua o
[registro do dia](./publication-and-owner-reports-2026-09-25.md) e o
[registro da noite](./owner-reports-evening-2026-09-25.md) de 25/09.

**Fonte:** sessão local do dono em 26/09/2026, lendo o painel da Railway e o
repositório. **Não houve captura, não há hash e nada foi lido pela sessão do
MaWall** com acesso à Railway, ao banco de produção ou ao Mercado Pago. Tudo
abaixo é **relato**, e está marcado assim. Relato não fecha blocker: muda o
estado observado e diz o que ainda falta para fechar. Nenhum valor de segredo
foi transcrito; `SUPER_ADMIN_EMAILS` aparece só como o dono o relatou.

## O relato, item a item

| #   | Relato (Railway, 26/09)                                                                                                                       | O que fecha ou muda                                                                                                                                                                                                                                                                                                                         | O que ainda falta                                                                                                                                                                                                                                                                   |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | `IFOOD_PLATFORM_CLIENT_ID` (prefixo `a448a87e`) e `IFOOD_PLATFORM_CLIENT_SECRET` só na API.                                                   | Passo 1 do [roteiro de ativação](../../integrations/ifood-orders-production-activation.md) relatado como feito, no destino certo (só a API). O prefixo bate com o app aprovado em 25/09.                                                                                                                                                    | Inventário de nomes por serviço com data (Railway → Variables), confirmando ausência em web/menu/workers.                                                                                                                                                                           |
| 2   | `IFOOD_PRODUCTION_GRANT_KEY` idêntica, 32 bytes, nos cinco serviços de backend.                                                               | Passo 1 do roteiro, chave do grant, relatado como feito.                                                                                                                                                                                                                                                                                    | Leitura da identidade de capacidades da frota (fingerprint igual nos cinco), que é o que prova "a mesma chave".                                                                                                                                                                     |
| 3   | `IFOOD_ORDERS_ENABLED=true` e `INTEGRATION_SYNC_ENABLED=true` nos cinco.                                                                      | Passo 3 do roteiro (etapa B de 25/09), agora relatado nos cinco serviços; coerente com o manifesto beta (`IFOOD_ORDERS_ENABLED=true`). Sem grant, nada roda.                                                                                                                                                                                | Leitura da prontidão em produção com `productionOrdersCapabilityEnabled=true`; a última captura (25/09, 14:36 UTC) ainda mostrava `false`.                                                                                                                                          |
| 4   | `TENANT_GUARD_MODE=enforce` nos cinco.                                                                                                        | Mantém o observado em 23/09 (frota cea8e2c8, enforce em todos). `BLK-TENANT-ENFORCE-001` não muda de estado.                                                                                                                                                                                                                                | Leitura da frota no release publicado (8010f61a) e a matriz negativa de isolamento same-SHA.                                                                                                                                                                                        |
| 5   | `RETENTION_SWEEP_ENABLED=true` e `RETENTION_PURGE_ENABLED=true` nos cinco.                                                                    | Retenção ligada por relato; o [memorando de capacidade](../postgres-capacidade-decisao-pendente-2026-09-24.md) continua sem decisão de TTL.                                                                                                                                                                                                 | Leitura do log de varredura/purga (contagens por classe) e efeito no volume.                                                                                                                                                                                                        |
| 6   | `MAIL_ENABLED=true` com `MAIL_PROVIDER=resend` na API.                                                                                        | **Muda o estado observado.** O registro da noite de 25/09 e a observação de 25/09 em `BLK-EMAIL-001` tratavam o e-mail como **desligado** ("o titular não viu a variável"). Passa a **ligado por relato**. Convite, reset de senha e fatura por e-mail deixam de ser assumidos como `SKIPPED_DISABLED`. `BLK-EMAIL-001` não muda de estado. | Valor lido com data; presença de `MAIL_PROVIDER_SECRET_REF` e `MAIL_FROM_ADDRESS` (o preflight exige os dois com `resend`); um envio real com desfecho `SENT` no log; SPF/DKIM/DMARC. A evidência `EV-20260825-MAIL-001-005` citada no blocker continua sem arquivo no repositório. |
| 7   | Tokens do Mapbox presentes na API, no painel e na loja.                                                                                       | Confirma por relato a presença dos tokens já usados em 22/09 (mapa e pino conferidos no domínio público). `BLK-MAPBOX-001` não muda.                                                                                                                                                                                                        | Restrição de origem de cada token e nenhum `sk.*` no bundle; billing/política de geocoding.                                                                                                                                                                                         |
| 8   | Release `8010f61a` (tarefa 358) **SUCCESS** em API, painel e quatro workers desde 01:18 UTC de 26/09; `f3e488fe` **SKIPPED** por ser só docs. | Publicação do lote #354–#358 relatada. O `main` avançou depois para `fd49a95d` (#359–#361, 03:19 UTC), sem relato de publicação.                                                                                                                                                                                                            | `/version.json` do painel e `/api/health/ready` (leitura pública); commit da API na rota autenticada da frota. Sem promoção, `NO_GO` preservado.                                                                                                                                    |
| 9   | `PUBLIC_COUPON=true` e `PUBLIC_VOUCHER_ON_DELIVERY=true` nos cinco serviços.                                                                  | **Muda o estado observado.** `blockers.md` dizia que a retirada do hard-off "não ativa Railway ou filiais"; isso descrevia a entrega de 22/09, e o relato diz que as chaves estão ligadas. Coerente com o manifesto beta (`true` nas duas). `BLK-PUBLIC-LINK-001` não muda de estado.                                                       | Leitura dos valores; gate de navegador same-SHA com `--include-conditional-public-link` (`coupon-applied`, `coupon-refused`, `voucher-on-delivery`); adesão explícita de filial continua obrigatória.                                                                               |
| 10  | Backup diário **COMMITTED** em 23, 24 e 25/09 por volta de 06:15 UTC; watchdog **HEALTHY** às 01:46 UTC de 26/09; dump de 2,56 GB.            | Os "três backups atuais naturais pendentes" de `BLK-BACKUP-001` passam a **relatados**. `BLK-BACKUP-001` não muda de estado.                                                                                                                                                                                                                | IDs e hashes dos três backups (manifesto/log do serviço `db-backup`), a leitura do watchdog com data e um restore de um deles, como os [três de 20–22/09](./restore-three-natural-2026-09-23.md).                                                                                   |

## Achados do dono

1. **`SUPER_ADMIN_EMAILS=admin@demo.com` na API de produção.** É a lista de
   quem pode emitir e revogar o grant de produção do iFood (passo 5 do
   [roteiro](../../integrations/ifood-orders-production-activation.md)) e
   quem tem poder de plataforma. É uma identidade de demonstração. **Ação do
   dono:** trocar por uma conta real, com MFA, e conferir que a conta de
   demonstração não existe (ou está desativada) no banco de produção. Nenhum
   grant deve ser emitido antes disso.
2. **`PUBLIC_*` divergentes entre a API e os quatro workers, e contra o
   manifesto beta.** Relato: `PUBLIC_DELIVERY`, `PUBLIC_ADDRESS_MAP`,
   `PUBLIC_CARD_ONLINE` e `PUBLIC_PIX_ONLINE` valem `true` na API e `false`
   nos quatro workers. O manifesto
   [rel-00-beta-candidate.json](../rel-00-beta-candidate.json) diz `false`
   para `PUBLIC_DELIVERY` e `PUBLIC_ADDRESS_MAP` (a divergência da API com o
   manifesto já era conhecida desde 22/09) e **`true`** para
   `PUBLIC_CARD_ONLINE` e `PUBLIC_PIX_ONLINE`; nesses dois, são os workers que
   divergem. Como a identidade de capacidades da frota compara as flags dos
   cinco serviços, a divergência tende a aparecer na leitura da frota. **Ação
   do dono:** alinhar os quatro workers ao manifesto, ou o manifesto ao que se
   quer, e só então ler a frota.
3. **Volume `postgres-volume-gYAq` desanexado, 4,9 GB, sobrando no projeto.**
   Não é o volume ativo (a captura 4 de 25/09 mostra `postgres-volume` a 77%
   de 5,00 GB) e não é backup. **Ação do dono:** confirmar que não é referido
   por nenhum serviço e apagar, ou justificar por escrito por que fica.
4. **Alerta `CHANNEL_ORDER_HELD` precisa de um aparelho inscrito em Web Push.**
   A entrega vai a usuários ativos com `alert.manage`
   (`services/api/src/operational-alerts/alert-delivery.service.ts`); sem uma
   inscrição de push de um desses usuários, o alerta fica só no painel. Não
   verificável sem ler o banco. **Ação do dono:** inscrever o aparelho de
   quem vai cuidar do piloto e disparar um alerta de teste.
5. **Registros do repositório tratavam o e-mail como desligado.** Corrigido
   neste registro e em `BLK-EMAIL-001` (item 6 acima).

## Portão na máquina Windows do dono

- **Etapa 11** (`scripts/check-workflow-lint.mjs`) procura `ACTIONLINT_BIN` /
  `SHELLCHECK_BIN` e depois o PATH; só sem nada disso baixa
  `actionlint_<versão>_linux_amd64.tar.gz`, que não roda no Windows. Na
  máquina do dono ela falha só enquanto nenhuma dessas variáveis (ou o PATH)
  apontar para um actionlint na versão pinada em `ci.yml` e um shellcheck
  locais, do mesmo modo que a etapa 40 com `CHROME_BIN`.
- **Etapa 40** (`scripts/check-salon-studio-console.mjs`) procura o navegador
  em `CHROME_BIN` ou em caminhos Linux/macOS. Com o Chrome local apontado por
  `CHROME_BIN`, a etapa 40 passou na máquina do dono, por relato.

Nenhuma das duas é falha do candidato; o portão completo continua sendo rodado
em Linux.

## Guia e runbook: o que a tela diz de verdade

- A tela de Pedidos mostra **"Chegou do iFood. Aceitar confirma no aplicativo
  e abre a comanda."**, o botão **"Aceitar pedido"** e o cronômetro **"Aceitar
  em {{time}}"** (`apps/web/src/i18n/locales/pt-BR.ts`, `review` e
  `channelSla`). O cronômetro fica no cartão da lista
  (`components/orders/OrderCard.tsx`); a frase e o botão ficam no painel de
  detalhe do pedido (`OrderDetailPanel.tsx`). **"Aguardando aceite"** é o
  resumo do cartão da conexão em Integrações (`parts/pt-BR.integrations.ts`),
  não a tela de Pedidos.
- A Central de Pedidos não tem aba "Aguardando": desde o redesenho da #246
  (12/09) ela agrupa por decisão (`orders.groups` em `pt-BR.ts`, lido por
  `OrdersList.tsx`), e o pedido que espera aceite (DRAFT) cai em **"Decidir
  agora"** (`orders-next-action.ts`). O roteiro e o runbook diziam "aba
  Aguardando" (o runbook desde a tentativa de 11/09, anterior à #246); os dois
  foram corrigidos nesta entrega.
- **"Vence em breve: {{date}}. Renove antes."** só existe no console da
  plataforma (`parts/pt-BR.platform.ts`), aparece a partir de 5 dias antes do
  fim do grant (`GRANT_WARNING_DAYS = 5` em
  `apps/web/src/lib/ifood-production-grant-ui.js`) e só se alguém abrir o
  console. Não há aviso por alerta ou e-mail.
- A opção da tela é **"Usar credenciais de um aplicativo próprio"**
  (`parts/pt-BR.integrations.ts`), não "Usar aplicativo próprio". O
  [roteiro de ativação](../../integrations/ifood-orders-production-activation.md)
  foi corrigido nesta entrega; o
  [runbook de homologação](../../ifood-homologacao-runbook.md) não usava a
  frase errada e ganhou as frases reais da tela na etapa 2.

## O que fecharia cada pendência

| Pendência                   | Leitura que fecha                                                                                                                 |
| --------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| Variáveis relatadas (1–7,9) | inventário de nomes e valores não secretos por serviço, com data, ou a leitura da frota no release publicado                      |
| Release 8010f61a publicado  | `/version.json` do painel e `/api/health/ready` (leitura pública); commit da API na rota autenticada                              |
| Backups de 23–25/09         | IDs/hashes dos três backups e a leitura do watchdog com data; restore de um deles                                                 |
| E-mail ligado               | `MAIL_PROVIDER_SECRET_REF` e `MAIL_FROM_ADDRESS` presentes; um envio real `SENT`; SPF/DKIM/DMARC                                  |
| Super-admin de demonstração | valor de `SUPER_ADMIN_EMAILS` trocado por conta real com MFA, lido com data; conta de demonstração ausente ou desativada no banco |
| Divergência `PUBLIC_*`      | workers alinhados ao manifesto (ou manifesto revisado por decisão do dono) e a leitura da frota sem divergência                   |
| Volume desanexado           | volume apagado, ou justificativa escrita                                                                                          |
| Push do alerta              | uma inscrição de Web Push de usuário com `alert.manage` e um alerta de teste recebido no aparelho                                 |

## D1 — conciliação D+1 do relatório de liberações do Mercado Pago (código, 26/09)

- Entrou o importador do relatório de liberações (`POST /payments/settlements/mercadopago/imports`,
  `settings.manage` + segundo fator + recibo), o casador linha a linha contra
  `PaymentCharge`/`RefundIntent` e a leitura por dia (`GET .../days`, `settings.view`)
  na aba Recebimento de Configurações.
- Provado contra Postgres com o CSV sanitizado de setembro (as 14 linhas transcritas em
  25/09): 3 pagamentos casados, 3 estornos casados, 6 reservas, 2 linhas de saldo,
  saldo 0,32 → 0,32, e 1 cobrança sem liberação semeada de propósito. Evidência em
  [`mercadopago-released-money-reconciliation-2026-09-26.json`](./mercadopago-released-money-reconciliation-2026-09-26.json).
- Sem dado pessoal por construção (parser por lista fechada de 15 colunas; ver LGPD D-13).
- **Pendente do dono (B4):** o CSV real de setembro, para provar o cabeçalho verdadeiro.
