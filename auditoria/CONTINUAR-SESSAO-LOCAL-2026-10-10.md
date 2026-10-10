# Continuar na sessão local — itens 2 a 12 do GO (09–10/10/2026)

Este documento é para quem continua o trabalho **na máquina do dono** (Luiz ou uma
sessão do Claude Code local). A sessão na nuvem fez tudo o que dava para fazer
sem Railway, Mercado Pago, R2, Docker e banco de produção. O que sobrou exige
essas credenciais e está num roteiro único:

```bash
cd restaurant-os
node scripts/sessao-local-go.mjs            # lista as etapas e o estado
node scripts/sessao-local-go.mjs --fase=A   # roda uma fase inteira
node scripts/sessao-local-go.mjs --etapa=<id>
node scripts/sessao-local-go.mjs --resumo   # gera o arquivo para mandar de volta
```

- **Branch:** `permis/great-pasteur-ktpk60`
- **PR:** #422 (rascunho, sem CI: o projeto opera sem GitHub Actions)
- **Base:** `origin/main` `17796c58`

## 1. Regras (valem para qualquer sessão)

1. **Sem GitHub Actions.** A prova de merge é o `pnpm gate:attest` (gate 53/53 +
   segurança local no commit exato), conforme
   `restaurant-os/docs/releases/ci-local-decisao-do-dono-2026-10-09.md`.
   Instale o hook uma vez: `pnpm hooks:install`. Nada vai para a `main` sem
   atestação, e nunca há push direto na `main`.
2. **Nunca altere oráculos, orçamentos, baselines ou pinos para fazer algo
   passar.** Um pino (por exemplo o da trava de pagamento) só muda com
   aprovação escrita do dono citada ao lado dele. Foi o que aconteceu em
   10/10; veja `payment-rail-freeze.spec.ts`.
3. **Estorno morto nunca é reenviado ("redrive") às cegas.** Use a ferramenta
   de disposição: ela lê o PSP só com GET, e grava só com `--apply`
   confirmado.
4. **Segredos nunca vão para o chat nem para log.** Defina-os no terminal. O
   roteiro lê o ambiente e não imprime valores.
5. Mensagens ao cliente têm no máximo duas linhas. A transição circular de
   tema de 520 ms fica intocada.
6. Toda prova de produção vira arquivo datado em
   `restaurant-os/docs/releases/evidence/`, seguindo cada runbook.

## 2. O que foi feito, item por item

| Item | Feito na nuvem | Prova principal |
|---|---|---|
| **2 Estornos** | Perícia dos 10 estornos mortos. Nenhum é dinheiro devido: 2 Pix nunca pagos (provado no PSP), 2 cartões que o PSP não acha, 6 cartões cuja credencial original sumiu. Fechados 4 caminhos reais de estorno em dobro. O worker passou a consultar o PSP e o caixa antes de qualquer devolução e se recupera de queda pela própria chave. Novas ferramentas: disposição auditada (`refunds:dead-letter-disposition`), encerramento pela declaração do titular para os 6 (`OWNER_ATTESTED_NO_CHARGE`) e verificação só leitura de um pagamento (`--verify-payment`). | `docs/runbooks/refund-dead-letter-disposition.md`. Specs `estorno-sem-segunda-devolucao` e `estorno-morto-sem-leitura-do-psp`: 92/92, e 20 de 52 reprovam com as correções desfeitas. Integração: 50/50. |
| **3 "Nada foi cobrado"** | A frase só aparece quando é verdade. O bloco de pagamento fica coerente em todo desfecho × situação do pagamento. Um pedido encerrado nunca mostra Pix pagável. Contestação e chargeback não viram mais "nada foi cobrado" (API). | Menu: 1.506/1.506. 10 testes reprovam no código antigo. `public-order-tracking.spec`: 76/76. |
| **4 Flags `PUBLIC_*`** | Mapeado quem lê cada flag. A divergência API × workers tinha efeito real: um pedido de entrega pago e liberado pela varredura caía na fila manual. Manifesto alinhado às decisões do dono. `/health/fleet` acusa `capability-drift`, e o watchdog avisa. | `docs/releases/evidence/capacidades-publicas-divergencia-frota-2026-10-09.md` |
| **5 CI sem Actions** | `gate:attest`, `gate:verify-attestation`, `gate:audit-main`, `security:local` (Semgrep + TruffleHog; CodeQL não tem equivalente local, e isso está declarado) e hook de pre-push. | `CONTRIBUTING.md`, `docs/releases/ci-local-decisao-do-dono-2026-10-09.md` |
| **6 Gate 53/53** | Rodado na nuvem sobre a branch integrada (resultado na §4). A atestação formal exige Docker: é a etapa `gate` do roteiro. | `artifacts/gate-attest/` na sua máquina |
| **7 Manifesto e migrations** | Manifesto 296 gerado pela ferramenta. As 18 migrations provadas com dados (18/18 aplicadas, reexecução sem efeito). Corrigido um bug do gate de migrations que lia SQL truncado e deixava achados passarem. As 3 escritas de dados foram registradas como exceções com a aprovação do dono. Alvo de rollback e base da política passaram a `d7063263`, o que a produção serve, com prova de convergência 7/7 e trava contra mudança arbitrária. | `docs/releases/evidence/migration-loja-v5-*`, `migration-convergence-d7063263-*`, `release-preflight-verify-2026-10-10.md` |
| **8 Backups** | Ferramentas de restore destravadas do schema 256. Ensaio local no schema 296 VERIFIED: backup, restore, leitura da API e rollback por restore. Catálogo financeiro **v2** na fingerprint, cobrindo pontos e avaliações; backups v1 continuam válidos. O watchdog externo aceita v1 e v2. | `docs/releases/evidence/recovery-schema296-local-2026-10-10.md`, `docs/runbooks/blk-backup-001-fechamento.md` |
| **9 D+1** | Corrigidos: liberação em 14/30 dias acusada como divergência falsa e fuso UTC. Valor ilegível agora recusa o arquivo. Líquido comparado. Chargeback e saque entram no saldo. Recasamento idempotente. Filiais com a mesma conta do Mercado Pago passam a se reconhecer. | `mercadopago-settlement-reconciliation-local-2026-10-10.json`, `docs/runbooks/conciliacao-d1-mercadopago.md` |
| **10 Inventário** | Coletor corrigido (pnpm 11 repassava o `--`). Serviço da API apontava para o painel. Runbook com a sequência do dono e o fechamento de cada finding. | `docs/runbooks/railway-inventory.md` |
| **11 Entregas** | Pacote de 409.509 para 404.167 B (limite 409.600), sem mudar o limite. | `node scripts/check-web-bundle-budget.mjs` |
| **12 Testes** | Análise de 1.751 arquivos com cobertura V8, histórico do git e 35 mutantes, e execução das fases 0, 1, 2, 3 e 5 (resultado na §4). | `auditoria/testes-valor-2026-10-10/` |
| **Extra: main vermelha** | A main `17796c58` reprovava o gate (beta.8 e Login V5 entraram sem gate). Corrigidos: CSS legado de volta à baseline sem mudar a cascata (≈1 M valores computados idênticos), 14 contratos do painel, i18n, design do login, lint, orçamento do cardápio (−2,1 KB) e um teste de Entregas que falhava entre 00:00 e 00:15. | — |

### Decisões do dono registradas nesta sessão

- **`COURIER_LINK` ligado** (09/10): `docs/releases/courier-link-decisao-do-dono-2026-10-09.md`.
- **Exceções das 3 escritas de dados das migrations** (09/10): no registro de
  exceções, com o hash da prova.
- **Repino da trava do trilho de pagamento** (10/10): citação e diff revisado
  ao lado do pino em `payment-rail-freeze.spec.ts`.
- **Operar sem GitHub Actions** (09/10).
- **Véu em degradê do Login V5 mantido** como exceção única no contrato de
  design. Se o dono preferir tom chapado, troque e remova a exceção.
- **Fechar estorno "ficando com o dinheiro" NÃO foi construído:** seria um
  registro falso e passaria por cima da confirmação da tela. Se um dia
  precisar, deve ser uma ação na tela, com step-up e lançamento no caixa.

## 3. Ordem da sessão local

**Pré-requisitos:**
- Node 22.23.3, pnpm 11.26.0 e Docker vivo;
- Postgres e Redis locais para o gate (`TEST_DATABASE_URL`, `REDIS_URL`);
- `railway` CLI logada e linkada (projeto `e479532f-…`, `production`);
- `METRICS_TOKEN`;
- para estornos: `DATABASE_URL` pública de produção, `SECRETS_MASTER_KEY` e
  `SECRETS_MASTER_KEY_VERSION`, só no terminal.

**Fase A — local**
1. `preparar`
2. `gate` (com `--commitar-atestacao` quando passar)

**Fase B — leituras antes de promover**

Nada muda em produção nesta fase.

1. `producao-identidade` e `producao-migrations`. Se não der 296 e
   `d7063263`, **pare**.
2. `estornos-leitura`, depois `estornos-pix-real`.
3. `backups-manifestos`, `backups-check` e `backups-restore` (manual, pelo
   runbook). Os 3 backups naturais no schema 296 dependem do cron diário.
4. `volume-desanexado`: decida antes de capturar o inventário.
5. `inventario`: **antes** de publicar. Depois disso, commit.
6. `program-truth` e commit.
7. `preflight`.

**Fase C — escritas suas, com confirmação**
- `estornos-conciliar-psp`, se houver itens conciliáveis.
- `estornos-declaracao --declaracao=<arquivo> --ator="<nome>"` para os 6
  cartões. O modelo da declaração está no runbook de estornos.
- `liberacoes-previa --csv=<arquivo>`, depois importação pelo painel.

**Fase D — publicar**
1. Etapa `publicar`: merge da PR só com atestação PASS.
2. Ordem de deploy dos leitores do manifesto **antes** do `mawall-backup`:
   watchdog externo (`wrangler deploy`) e `db-backup-watchdog`.
3. Na mesma janela, as 4 flags `PUBLIC_*` = `true` nos 4 workers. Sem isso,
   `/health/fleet` responde 503 e o vigia avisa.
4. Depois: etapa `frota`, um ciclo **novo** de canário HEALTHY e
   `release:smoke`.

**Fase E — janela de rollback**
- `rollback-ensaio`: ida e volta, RTO medido.

**No fim:** `node scripts/sessao-local-go.mjs --resumo` e mande o arquivo, que
não tem segredo.

## 4. Resultado das verificações na nuvem

- **Gate `pnpm gate:local -- --required`: 53/53 verde em `94d2dfd3`** (29,6 min,
  Node 22.23.3, Postgres 16 e Redis 7 reais, shellcheck instalado). Registro:
  `auditoria/go-itens-2-12-20261010/gate-nuvem.meta.json`, com o sha256 do log.
  - Também deu 53/53 em `1bf111f2`, antes da limpeza de testes.
  - Em `154f8486` o gate pegou 7 falhas reais da integração das frentes, todas
    corrigidas sem afrouxar nada:
    - senha em fixture;
    - golden não versionado;
    - o watchdog externo recusaria o manifesto v2, o que daria um alarme falso
      de backup corrompido;
    - a trava do pagamento, repinada com a aprovação do dono;
    - lint do painel;
    - JS do cardápio;
    - e o shellcheck, que faltava no container.
- **Isto NÃO é a atestação formal.** O `gate:attest` também roda Semgrep e
  TruffleHog em Docker, que a nuvem não tem. A atestação é a etapa `gate` da
  fase A.
- **Matriz de navegador no container Linux** (o gate avisa que layout exige):
  etapa `navegador` da fase A. As frentes rodaram com Chromium local os casos
  de login, Entregas, Mesas, Salão e os estados de mensagem do cardápio.
- **Item 12 em números** (`auditoria/testes-valor-2026-10-10/execucao.md`):
  - 6 contratos de texto removidos e 7 críticos convertidos em teste de
    comportamento. Nos 31 mutantes medidos, os testes novos matam 31 e os
    contratos antigos matavam 19.
  - Duplicatas de contraste e de chaves de tradução unificadas.
  - 5 testes órfãos ligados ao gate.
  - 8 buracos de cobertura de dinheiro fechados (estorno acima do pago,
    subtotal sem quantidade, conta paga exatamente, parte já quitada e outros).
  - **Dois bugs reais achados e corrigidos:** o estorno manual de maquininha
    não pedia o NSU que o servidor exige; e 52 chaves de tradução apareciam
    cruas, entre elas o painel inteiro da conciliação D+1.
  - **Ficou:** cerca de 54 contratos críticos ainda textuais
    (`operational-rbac`, `waiter-amount-authority`, `mfa-panel`,
    `order-alarm`…), a converter com o mesmo método. Isso é melhoria, não
    risco: eles continuam protegendo o que protegem.

## 5. Fora deste trabalho (continua com o dono ou outra sessão)

- `SUPER_ADMIN_EMAILS=admin@demo.com` em produção: trocar por conta real com
  MFA. É o item mais urgente.
- iFood (merchant real), IA com Claude (adaptador a reescrever; ver a análise
  da sessão), maquininha Mercado Pago Point (cerca de 85% pronta, bloqueada
  até prova em hardware), 3DS e chargeback reais, Mac físico e assinatura do
  desktop.
- Proteção da branch `main` no GitHub e desligar o Actions: são cliques do
  dono, descritos no `CONTRIBUTING.md`.
