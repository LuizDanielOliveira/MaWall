# MaWall — Plano Único de Partida

**Corte:** 02/09/2026 · `main` em `ccfe0f7a` (+ PR #162) · frota Railway em `ea370077` · banco PostgreSQL 18.6 com 238 migrations
**Substitui:** `MaWall_Auditoria_GO_20260901.md`, as nove Waves do plano de 20/08, o parecer de 31/08 e os dois vereditos de 01–02/09. A partir daqui existe **um** documento de partida (este) e **um** documento de estado no repositório (`docs/program/current-state.md`). Todo o resto é histórico.
**Autor:** análise de código, Actions, evidências do repositório, sondas públicas de produção e o resultado dos 27 agentes da auditoria de 01/09. Sem credenciais de Railway, Cloudflare ou Mercado Pago — o que exige credencial está marcado como **ação do dono**.

---

## 0. Regra de leitura

Cada afirmação de estado neste documento tem uma de quatro etiquetas. Nada muda de etiqueta por plano, só por SHA, medição ou evidência.

| Etiqueta | Significa |
| --- | --- |
| **FUNCIONA** | código em `main`, no ar, com prova no SHA atual (CI, sonda, ensaio) |
| **FUNCIONA · SEM PROVA AO VIVO** | código completo e testado em CI, mas nunca exercitado contra o provedor/aparelho/pessoa real |
| **NÃO FUNCIONA** | defeito verificado no código ou em produção |
| **NÃO EXISTE** | a capacidade não está implementada |

"O melhor" não é adjetivo aqui: é a lista de números da seção 3. Enquanto um número não for medido no SHA da release, ele está aberto.

---

## 1. Onde estamos — o sistema inteiro, área por área

### 1.1 Tamanho real do que existe

| Peça | Medida (02/09) |
| --- | --- |
| API (NestJS + Prisma) | 235.327 linhas de TypeScript sem testes · 609 arquivos de teste · 89 controllers · ~522 rotas · 238 migrations |
| Painel/admin (`apps/web`) | 176.212 linhas TS/TSX · 68 folhas CSS (81.728 linhas, 2,0 MB no repositório) · 158 arquivos de teste |
| Loja pública (`apps/menu`) | 30.317 linhas TS/TSX · 8 folhas CSS (9.904 linhas) · 43 arquivos de teste · 443 contratos verdes no CI |
| Pacotes compartilhados | `money-core`, `contracts`, `offline-sync`, `help-catalog`, `api-client` |
| Serviços de operação | `db-backup` (cron 06:15 UTC), `db-backup-watchdog` (horário), `synthetic-monitor`, `external-watchdog` (Cloudflare Worker, 7 sondas) |
| Railway | 11 serviços: api, worker-critical, worker-outbound, worker-analytics, kafka-consumer, web, menu, redpanda, db-backup, db-backup-watchdog, synthetic-monitor |
| CI | gate required de 39 etapas em 7,1 min + suíte integral com Postgres/Redis/Redpanda em todo PR + 8 shards Chromium em PR marcado |

Isto não é um protótipo. É um sistema grande, com engenharia genuinamente boa em lugares onde a maioria não chega (guardas de transação, contratos fail-closed, vigia externo, restauração ensaiada). O padrão dos defeitos é sempre o mesmo: **a solução certa já existe no repositório e não foi aplicada no último lugar.**

### 1.2 Plataforma, release e verdade

| Item | Estado | Evidência |
| --- | --- | --- |
| Uma release só na frota | **FUNCIONA** | API, painel e vitrine em `ea370077` desde 03h35 de 02/09; `/api/health/ready` responde `fleet: up`, `alertChannel: PRONTO` |
| Vigia externo re-etiquetado pelo pipeline | **FUNCIONA** | `watchdog-release-tag` run #50 (03h34), roster por serviço |
| CI e segurança no SHA exato | **FUNCIONA** | #160/#161 12/12 no push; Semgrep obrigatório verde em todo PR |
| Ronda diária de segurança | **NÃO FUNCIONA → corrigido no #162** | run 547 morreu sem base para varrer (planner); ronda fica verde após o merge |
| Alerta falso do backup (`backup-r2`) | **NÃO FUNCIONA → corrigido no #162** | contrato de deploy exclui o job do rollout; vigia cobrava a versão da frota |
| Gate de promoção (GO-TOOL-01) | **FUNCIONA · SEM PROVA AO VIVO** | instalado em #160, verificador fail-closed, **zero execuções** |
| Program Truth | **FUNCIONA** (como catraca) | `check-program-truth.mjs` no CI; baseline `7bbdf62f`; `NO_GO`, `promotionEligible: false`; projeção ainda manual (GO-TOOL-02 não existe) |
| Manifesto do candidato | **PARCIAL** | `rel-00-beta-candidate.json` com schema/migrations corretos, mas `shaBinding: operator-supplied` e inventário Railway de 20/08 |
| Marcador de release coordenado | **FUNCIONA** | `RELEASE_TRIGGER.md` + `check-deploy-contract.mjs` (7 watchers, 4 excluídos, por desenho) |

### 1.3 Banco, backup, restauração e rollback

| Item | Estado | Evidência |
| --- | --- | --- |
| Schema | **FUNCIONA** | 238 migrations, head `20260830120000_a_purga_sem_tenant…`, fingerprint `b56935ab3f563a79` |
| Backup diário cifrado no R2 | **FUNCIONA** | manifest `COMMITTED`, sentinelas e fingerprint financeiro; dump de 02/09 06:15 UTC dentro do prazo |
| Restauração ensaiada | **FUNCIONA** | drill de 02/09 00h47: PG 18.6, 238 migrations, RTO 92 s, RPO 18,48 h, `VERIFIED` |
| Três backups consecutivos + restore mensal | **SEM PROVA** | exigido pelo critério de GO; só um drill até agora |
| Rollback N/N-1 cronometrado | **SEM PROVA** | `rollback-drill.mjs` existe; nunca executado no candidato atual |
| Purga de retenção (LGPD) | **NÃO FUNCIONA** | as duas flags nascem `false` e nenhum deploy as liga; primeira varredura só 24 h após o boot (achado de auditoria, não reverificado por mim) |

### 1.4 Dinheiro — Pix, cartão, maquininha, conciliação

| Item | Estado | Evidência |
| --- | --- | --- |
| Pix online no link público (Mercado Pago, OAuth por filial) | **FUNCIONA · SEM PROVA AO VIVO** | duas fases (banco → rede), guarda `PAYMENT_PIX_CHARGE_INSIDE_TRANSACTION`, retenção obrigatória até pagar, QR sobrevive a F5/outra aba, webhook com reconsulta, reconcile em `auto`; 973/973 testes contra Postgres real; **nenhum evidence pack de charge/webhook/refund real no SHA atual** |
| Cartão online + 3DS | **FUNCIONA · SEM PROVA AO VIVO** | Secure Fields (PAN não passa pelo servidor), 3DS amarrado à tentativa por chave opaca; matriz ao vivo (frictionless, challenge, recusa, refund, chargeback) nunca executada |
| Chargeback/disputa | **NÃO EXISTE** | sem estado, webhook, tela ou runbook (documento de 01/09 §25.8) |
| Cartão libera pedido sem conferir valor capturado | **NÃO FUNCIONA (P1)** | guarda que o Pix tem e o cartão não (achado de auditoria) |
| Cupom: teto e cota por telefone | **NÃO FUNCIONA (P0, verificado por mim)** | `redeemOnAccept` nunca é chamado em produção |
| Cupom: desconto atravessa o aceite | **NÃO FUNCIONA (P0, verificado por mim)** | o `select` do aceite não lê `discountCents`/`couponId` |
| Maquininha (Point) | **FUNCIONA · SEM PROVA AO VIVO** | intenção + desfecho assíncrono; `TERMINAL_PAYMENTS: false` no perfil beta |
| TEF, fiscal, billing SaaS | **NÃO EXISTE** (adapters `MANUAL`/`DISABLED`/`FAKE`) | bloqueios externos `BLK-TEF/FISCAL/BILLING` |
| Capacidade real por filial | **1 de 14** | sandbox de capacidades: 14 adapters em FAKE/SHADOW/DISABLED, todos com `evidenceId: null` |

A regra continua a que você deu: **Pix e cartão não se desligam; se provam.** O código para provar existe; a prova não.

### 1.5 Link público (a loja que o cliente vê)

| Item | Estado | Evidência |
| --- | --- | --- |
| Jornadas (retirada, entrega, modificadores, Pix, cartão) | **FUNCIONA** | 16 percursos na baseline; **12 re-medidos hoje (02/09, Chromium 141), com e sem pagamento online: PASS, iguais à baseline** — inclusive Pix e cartão com o SDK do Mercado Pago dublado (Secure Fields montados, 1 violação de CSP registrada e esperada pelo gate) — retirada 7 toques (mobile), modificador 9, Pix 7, entrega 11, cartão 13; zero erro de runtime; zero texto abaixo de 4,5:1; zero alvo destrutivo < 44 px |
| Desempenho no gate local (fixture, sem rede) | **MEDIDO hoje** | LCP 216–376 ms, INP 48–176 ms, CLS 0 em 12 cenários (320/360/390/desktop, claro/escuro, forced-colors, texto 200%, carrinho de 8 com 100 itens); Android lento simulado: LCP 1.460 ms. Orçamentos do gate: 2,5 s / 200 ms / 0,1. **Não substitui aparelho real em 4G** |
| Peso | **MEDIDO** | JS de entrada 352 KB (111 KB gzip) + CSS 131 KB (24 KB gzip) + 6 fontes (111 KB); telas de checkout/cartão/endereço/conclusão em chunks separados |
| Gate de navegador no CI | **NÃO FUNCIONA** | `check-menu-browser-quality.mjs` (4.886 linhas) só roda dentro de `release:verify`; nunca em PR ou `main` |
| Sistema de design | **FUNCIONA, mas desligado em 4 pontos (P0 UX)** | piso de 14 px com `!important` mata a escala em `p/li/label`; folha de paridade desfaz a escala; accent da filial não pinta 21 seletores (inclusive o anel de foco); nenhum `srcset` |
| Cascata CSS | **NÃO FUNCIONA (P0)** | 214 conflitos reais entre 7 folhas empilhadas por ordem de import; 50 seletores órfãos; uma geração de layout desktop morta ainda enviada |
| Desempenho | **NÃO MEDIDO em aparelho real** | achados: `serve.mjs` comprime cada resposta com `brotliCompressSync` sem cache (TTFB degrada com concorrência); `cssCodeSplit: false`; LCP descoberto na 5ª etapa em cascata; cards nascem com `opacity: 0` e atraso de até 200 ms; sem `React.memo`, busca sem debounce, catálogo sem virtualização |
| Textos de erro | **NÃO FUNCIONA (P0)** | `api.ts:903-914` deixa "unavailable", "malformed" e nomes de header virarem título de erro; todo 409 vira "loja fechada", todo 400 vira "revise a sacola"; 14 mensagens sem acento vindas da API |
| Controles mortos | 2 (desktop) / 3 (mobile) | o card inteiro do produto não responde ao toque — só o `+` |
| CTA abaixo da dobra | 1 (sacola desktop com 8 itens) | botão a 1.382 px numa janela de 800 px |

### 1.6 Painel: dono, caixa, salão, mapa, garçom e cozinha

| Item | Estado | Evidência |
| --- | --- | --- |
| Peso de entrada | **MEDIDO** | JS 500 KB (156 KB gzip) + CSS 437 KB (75 KB gzip) + dicionário pt-BR 216 KB (68 KB gzip) em **toda** rota, inclusive o celular do garçom e o monitor do KDS; rotas em chunks (245 assets) |
| Escala tipográfica | **NÃO FUNCIONA** | 2.143 `font-size` em px; quem aumenta a fonte do sistema não é atendido; 176 `!important`; 838 seletores usam `[data-ui-version="2"]` só para vencer especificidade |
| Verdade remota (erro ≠ vazio) | **NÃO FUNCIONA (P1)** | 403 não existe como estado (aparece como falha de servidor com "tentar de novo"); erro renderizado com a classe de vazio; descartar sugestão falha em silêncio |
| Salão e mapa (`FloorMapCanvas` 5.618 linhas, `SalonView` 4.694) | **FUNCIONA** | cobertura de integração real; risco é de manutenção, não funcional; 156 alvos abaixo de 44 px (nenhum abaixo de 24) |
| Garçom (`WaiterApp` 160 KB / 46 KB gzip) | **FUNCIONA com 2 furos (P1)** | fila offline descarta item recusado e ainda manda a comanda; a ação mais produtiva fica atrás de um `<details>` fechado |
| KDS | **FUNCIONA com 2 furos** | o "desfazer" de 5 s não tem estado visual e não sobrevive a F5 (P0 de UX); reimprime a fila inteira a cada carregamento |
| Impressão de comanda | **NÃO FUNCIONA (P0 de campo)** | o spool `edge-print` é in-memory, sem transporte e sem produtor; o único caminho real é `window.print`; roteamento cozinha/bar/caixa não existe; carimbo "impressa" gravado antes do diálogo do SO (achados de auditoria) |
| Fechar turno | **NÃO FUNCIONA (P1)** | fecha com mesa aberta e produção pendente; o único bloqueio é furável por `force`, sem CAS |
| Cancelar pedido enviado | **NÃO FUNCIONA (P1)** | nunca devolve o estoque baixado; derruba o total sem a guarda de cobrança online ativa |
| Testes de componente | **NÃO EXISTE** | nenhum componente é montado em teste; 157 "contratos" afirmam sobre o texto do código |
| Acessibilidade | **PARCIAL** | 18 campos só com placeholder (3,0:1); 13 buscas sem nome acessível; 10 interruptores da loja pública sem nome; erros de formulário sem live region; 2 de 10 presets de accent reprovam contraste |

### 1.7 Sinapse (IA)

| Item | Estado | Evidência |
| --- | --- | --- |
| Modo | `read-only` no perfil beta; provider determinístico no sandbox | `AI_MODE: read-only`; `ai: DETERMINISTIC` |
| Falsa normalidade | **NÃO FUNCIONA (P0)** | `degraded` vem de um regex sobre texto de interface, não do estado das consultas; `?? []` em 24 lugares |
| CSS do chat | **NÃO FUNCIONA (4 P0 mecânicos)** | cortado no rodapé em viewport ≤ 980 px (`100dvh − 6rem`); três fórmulas de altura para `.brain-chat`; zoom do iOS no campo (13,5 px); banner de suporte empurra o compositor para fora; ícone pintado de cinza por seletor de tipo |
| Governança | **PARCIAL** | kill-switch protegido por `table.manage`, permissão que o Garçom tem de fábrica (P2); contrato/segredo/custo do provider são bloqueios externos |

Nada disso mudou desde 01/09. O documento de 01/09 chama o CSS do chat de "substancialmente corrigido"; o repositório não confirma.

### 1.8 Integrações e canais

| Item | Estado | Evidência |
| --- | --- | --- |
| iFood | **NÃO FUNCIONA em produção, por desenho** | `IFOOD_ENABLED` e `INTEGRATION_WRITES_ENABLED` em parede de compilação (`INT_01_NOT_CERTIFIED`); webhook HMAC nunca validado contra tráfego real; kill-switch não cobre `PATCH /products` nem baixa de estoque (P1) |
| CNPJ | em andamento (dono) | necessário para iFood, fiscal, billing; **fora do caminho crítico do campo** |
| E-mail, WhatsApp, segundo marketplace | **NÃO EXISTE** (`mail: NOOP`) | bloqueios externos |
| Mapbox/geocoding | **DESLIGADO** | `PUBLIC_ADDRESS_MAP: false`; URL de busca carrega o endereço do cliente na query e vai para o log (P3) |

### 1.9 Segurança, tenant e LGPD

| Item | Estado | Evidência |
| --- | --- | --- |
| Isolamento de tenant | **FUNCIONA (código) · enforce global SEM PROVA** | guard fail-closed no boot, ratchet de queries, `TENANT_GUARD_MODE` log → canary → enforce; prova same-SHA em produção não existe (GO-TOOL-06 não existe) |
| Auth/RBAC/MFA | **FUNCIONA com 4 furos P2** | MFA sem contador de tentativas; política de senha forte por chave de cargo; anônimo revoga link de recuperação de terceiro (P3) |
| SAST/secret scan/SBOM/audit | **FUNCIONA** | Semgrep required; ronda diária (verde após #162) |
| ZAP | **PARCIAL** | manual, não bloqueante; alertas M4 sem nome nem triagem |
| CodeQL | **NÃO RODA** | job `skipped`; sem lane equivalente formal |
| Pentest | **NÃO EXISTE** | `BLK-PENTEST-001` |
| LGPD | **NÃO FUNCIONA** | loja não registra consentimento nem identifica controlador; eliminação do titular não toca `Order.customerName/Phone`; `fulfillmentNote` guarda endereço fora de todo mecanismo; PII no `localStorage` sem prazo |
| Readiness da API | **NÃO FUNCIONA (P0 de operação)** | `/api/health/ready` reprova se **qualquer** dos 4 workers sumir: um `worker-analytics` em OOM tira a loja do ar; Redis instável idem; graceful shutdown (20 s) menor que o lock dos jobs (120 s) |

### 1.10 Observabilidade e resposta humana

| Item | Estado | Evidência |
| --- | --- | --- |
| Vigia externo | **FUNCIONA** | sondas de API/painel/vitrine/site/backup/robô, roster por serviço, alertas em português com "o que fazer" |
| Alarmes sem ação | **2 eliminados esta semana** | synthetic (24/08), backup (#162) |
| Prometheus/Alertmanager | **NÃO FUNCIONA** | 43 regras versionadas nunca avaliadas; destinos apontam para `127.0.0.1` |
| Drills de alerta (5) | **PROVA ANTIGA** | precisam repetir no candidato |
| Correlação de logs em workers | **PARCIAL** | sem `requestId`/`traceId` fora do caminho HTTP |
| RUM / SLO de campo | **NÃO EXISTE** | não há medição de LCP/INP/erro em aparelho real |

### 1.11 Latência observada de produção (deste ambiente, via proxy — só ordem de grandeza)

| Origem | TTFB |
| --- | --- |
| `storefront-production-aa20.up.railway.app` | 0,27 s |
| `restaurant-os.up.railway.app` (painel) | 0,34 s |
| API `/api/health/ready` | 0,55 s (banco em 2,23 ms) |
| `pedir.mawall.com.br` | 0,85 s |

"Rápido e sem travamento" ainda **não é uma afirmação medida** para o cliente real: não há RUM, não há teste de carga, e o `serve.mjs` da vitrine tem um gargalo conhecido sob concorrência. É a seção 3 que diz o que "rápido" vai significar.

### 1.12 Governança e documentos

- 123 arquivos markdown disputando "estado atual"; a partir de hoje: **um estado** (`docs/program/current-state.md`) e **um plano** (este).
- 25 paredes externas: 18 abertas, 7 `RESOLVED_PROVEN` (governança, escopo, alerta humano, tenant, backup, Mapbox, e-mail).
- 26 capabilities P0 em `UNPROVEN` no Program Truth — não porque falhem, mas porque a prova é de `c1ccaabd`, 214 commits atrás. É trabalho de **rederivar prova**, não de reescrever.

---

## 2. Correções ao documento de 01/09 (para que ele não volte a ser fonte)

| O que ele afirma | O que vale hoje |
| --- | --- |
| `P0-REL-IDENTITY`, `P0-SAME-SHA-CI`, `P0-RESTORE` (parcial), `P0-PROMOTION-ROOT` abertos | fechados entre 01/09 15h e 02/09 07h (#159, #161, drill, #160) |
| "Sinapse substancialmente corrigido" | falso — nenhum arquivo de `components/brain` mudou |
| Exige `PAYMENT_RECONCILE_ENABLED=true` literal | o default `auto` já liga o reconciliador; a literal é forma, não fundo |
| `GO-TOOL-03`: pôr `db-backup`, watchdog do backup e synthetic no gatilho coordenado | contradiz o contrato de deploy (que os **exclui** de propósito e proíbe que observem o marcador). O remédio certo era o vigia honrar o contrato — feito no #162. Sobra do GO-TOOL-03 só a janela de env |
| ZAP como evidência de segurança | os alertas M4 continuam sem nome; ZAP não bloqueia nada |
| "Pix e cartão prontos para o piloto" | código sim; capacidade real em 1 de 14 filiais; nenhuma evidência ao vivo |
| Ordem mestra em 12 blocos + 7 instrumentos antes de tudo | correta em espírito, mas coloca **toda** a instrumentação antes de qualquer valor de campo. A ordem da seção 4 intercala instrumento e prova, porque a prova de Pix real não depende do projetor de Program Truth |

O que o documento acertou e este plano preserva: a regra de evidência (SHA + digest + receipt), o gate de promoção fail-closed, a regra de reinício (mudou fingerprint → novo candidato), a proibição de desligar Pix/cartão para facilitar promoção, e o tracker mínimo de execução (§25.13).

---

## 3. Onde queremos chegar — "o melhor", em números

"Ser o melhor" vira estas medições. Cada uma tem instrumento no repositório ou um a criar (marcado com ★).

**Dinheiro**
- 0 P0 financeiro aberto (hoje: 2 de cupom + 1 de valor do cartão).
- Pix e cartão com **evidence pack ao vivo** no SHA da release: charge, webhook, replay sem segunda cobrança, reconcile, refund, chargeback (★ `GO-TOOL-05`).
- 0 pedido duplicado, 0 total divergente, 0 pedido pago sem liberação, 0 cozinha com pedido online não pago — medidos pelo reconciliador e pelo smoke de release.

**Link público**
- LCP ≤ 2,5 s e INP ≤ 200 ms em Android básico em 4G; CLS ≤ 0,1 (★ RUM + Lighthouse no gate).
- Retirada ≤ 7 toques, Pix ≤ 7, entrega ≤ 10, cartão ≤ 10 (hoje 13); 0 controle morto (hoje 2–3); 0 CTA abaixo da dobra.
- 100% dos textos ≥ 4,5:1, 100% dos alvos ≥ 44 px, texto a 200% sem perda, teclado e leitor de tela sem tarefa impossível.
- ≥ 90% de conclusão no ensaio com 8–12 pessoas, incluindo 60+, baixa familiaridade, baixa visão e Android básico.
- O gate de navegador roda em **todo PR** e reprova regressão.

**Salão, garçom, cozinha**
- Comanda impressa com **prova de papel** em impressora térmica real, com roteamento cozinha/bar/caixa.
- Fila offline: 0 item perdido, 0 comanda duplicada, 0 comanda enviada com item recusado.
- Fechar turno impossível com mesa aberta ou produção pendente, salvo motivo registrado.
- 21 telas honestas: erro nunca parece vazio; 403 tem estado próprio; toda ação tem feedback.
- Painel abre em ≤ 2 s no tablet do caixa (★ medir); CSS de entrada ≤ 40 KB gzip (hoje 75).

**Plataforma**
- Uma release = um SHA em toda a frota, com receipt assinado do GO-TOOL-01.
- RPO ≤ 24 h e RTO ≤ 60 min **provados todo mês** (hoje: 1 drill, RTO 92 s).
- Rollback N-1 ensaiado e cronometrado.
- `TENANT_GUARD_MODE=enforce` em toda a frota, com harness seguro (★ `GO-TOOL-06`).
- 0 alarme sem ação; toda sirene tem "o que fazer".
- Readiness da API independente dos workers; p95 das rotas públicas < 300 ms (★ medir).

**Segurança e LGPD**
- ZAP bloqueante: 0 High; Medium com dono e prazo. CodeQL ou lane equivalente rodando de verdade.
- Retenção rodando; consentimento e controlador na loja; PII com prazo; eliminação do titular completa.
- Pentest independente antes do GO geral.

**Governança**
- 1 estado, 1 plano, 1 manifesto por candidato. Nada é "feito" sem SHA + evidência.

---

## 4. O caminho único — oito etapas, uma ordem

Substitui as Waves W1–W9 e as Fases A–F. Cada etapa tem: o que fazer, quem faz (código = eu/agente; **dono** = precisa de credencial ou decisão), e o que prova que fechou. Etapas de código podem andar em paralelo com ações do dono; a ordem abaixo é a ordem de **prova**.

### E0 — Hoje: limpar a mesa (1 dia)

| Fazer | Quem | Prova |
| --- | --- | --- |
| Mergear #162; disparar `watchdog-release-tag` à mão | eu · **feito 02/09 13h06** (merge `3add8851`, run #56 verde) | ronda das 07h17 UTC verde; alerta de backup não volta às 04h |
| Arquivar os 123 markdowns fora de `docs/program` e `docs/releases` em `docs/archive/` com índice | eu | `check-program-truth` verde; um único ponto de entrada |
| Fechar a janela de env: `TENANT_GUARD_MODE=enforce` (após E2), `PAYMENT_RECONCILE_ENABLED=true` (forma) | **dono** | inventário Railway atual |

### E1 — Dinheiro fecha o círculo (código: 3–4 dias · prova ao vivo: 1 dia com o dono)

| Fazer | Quem | Prova |
| --- | --- | --- |
| Cupom: chamar `redeemOnAccept` no aceite; levar `discountCents`/`couponId` ao pedido interno | eu | teste de integração que falha no código atual |
| Cartão: conferir valor capturado antes de `PAID` (mesma guarda do Pix) | eu | teste com valor divergente → não libera |
| `releaseAfterPayment`: aviso e aceite automático dentro do CAS ou varredura de recuperação | eu | teste de crash entre commit e efeito |
| Cancelar pedido enviado devolve estoque; sem derrubar total com cobrança ativa | eu | testes |
| Chargeback/disputa mínimo: estado, webhook/reconsulta, alerta, tela, runbook | eu | teste + runbook |
| `GO-TOOL-04`: `check-menu-browser-quality.mjs --include-conditional-online-payment` no `full-quality` | eu | PR não fica verde sem Pix/cartão na matriz |
| `GO-TOOL-05`: `docs/runbooks/mercadopago-go.md` + validador `payment-live-evidence` | eu | receipt sanitizado validável |
| **Fase D ao vivo** na filial pronta: Pix mínimo → webhook → replay → reconcile → refund; cartão frictionless, challenge 3DS, recusa, refund; caso de reconcile preso e DLQ controlada | **dono + eu** | `payments-live.json` no R2, preso ao SHA |

Saída: Pix e cartão passam de "sem prova ao vivo" para **FUNCIONA**. Sem isso não há piloto com dinheiro.

### E2 — Verdade e continuidade (3–4 dias)

| Fazer | Quem | Prova |
| --- | --- | --- |
| `GO-TOOL-02`: projetor determinístico do Program Truth | eu | um comando gera os 3 arquivos e o gate passa |
| Readiness da API só com o que **este** processo precisa; frota vai para `/health/fleet` + vigia | eu | worker morto não derruba a loja (teste) |
| Graceful shutdown ≥ lock dos jobs; estado `draining` | eu | teste |
| `GO-TOOL-06`: harness tenant seguro (tenant sintético, contradição antes do efeito) | eu | probe bloqueia, controle não vaza |
| Canário `TENANT_GUARD_MODE=canary` 60 min + 24 h → `enforce` global → 24 h | **dono** | fleet + métricas |
| Três backups automáticos consecutivos + restore PG18 + rollback N-1 cronometrado | **dono** (executa) + eu (scripts) | reports `VERIFIED`, RTO ≤ 60 min |
| Repetir os 5 drills de alerta no candidato | **dono** | entrega, ACK, escalonamento |
| Retenção: ligar flags, primeira varredura no boot, purga em lote pequeno **após aprovação jurídica** | eu + **dono** | job executa; evidência |

### E3 — Telas honestas e Sinapse (3 dias)

| Fazer | Quem | Prova |
| --- | --- | --- |
| `degraded` derivado do estado das consultas; envelope `{state, data}` nas fontes obrigatórias | eu | teste: API caída → "sem dado", nunca "sob controle" |
| Um `brain-chat.css` importado pelo componente: uma fórmula de altura, `rem`, input 16 px, alvos 44 px, `prefers-reduced-motion` | eu | Chromium em 320×568 e 980×600 sem corte |
| 403 como estado; erro nunca com classe de vazio; descartar sugestão com feedback | eu | testes de componente **montado** (primeiros do repositório) |
| KDS: "desfazer" com estado visual e sobrevivendo a F5; sem reimpressão em massa | eu | teste |
| `api.ts`: nunca renderizar transporte ("unavailable", header) como título; erro ramificado por `code`, não por status; acentos na API | eu | teste que reprova a string interna |

Até E3 fechar, Sinapse fica **fora do menu** de quem decide.

### E4 — O link público que impressiona (5–6 dias)

| Fazer | Quem | Prova |
| --- | --- | --- |
| `@layer reset, tokens, base, primitives, components, screens, a11y` declarado uma vez; cada folha existente envolvida na sua camada (zero mudança de regra) | eu | 214 conflitos → 0 por ordem declarada |
| Um componente por PR, na ordem do dinheiro: `PaymentSelector` → `CheckoutScreen` → `DoneScreen` → `ProductConfigurator` → `MenuScreen`; regras antigas apagadas no mesmo PR | eu | gate de navegador prova que a tela não mudou |
| Escala: remover o piso de 14 px `!important`; 5 degraus (32/24/18/16/15 em 390 px); 0 `font-size` literal fora dos tokens | eu | gate reprova literal |
| Accent da filial pinta os 21 seletores, inclusive o anel de foco | eu | teste de token |
| Fotografia: `srcset` + pipeline de redimensionamento; adapter `media-storage` real (R2) | eu + **dono** (bucket) | LCP com imagem ≤ 2,5 s |
| Desempenho: cache de brotli em `serve.mjs`, `cssCodeSplit`, preconnect/preload de fonte, cards visíveis no primeiro frame, `React.memo`/debounce/virtualização, cache HTTP no catálogo | eu | Lighthouse no gate (★) |
| `check:menu:browser` no `full-quality` em **todo PR** | eu | build vermelha quando piorar |
| Aparelhos reais: Android básico 4G, Safari/iOS, leitor de tela | **dono** + eu | relatório de aparelhos |

### E5 — Operação de salão que aguenta um turno (4–5 dias)

| Fazer | Quem | Prova |
| --- | --- | --- |
| Impressão: transporte real do `edge-print` (agente local ou impressora de rede), roteamento cozinha/bar/caixa, carimbo "impressa" só após o SO confirmar | eu + **dono** (impressora) | comanda no papel |
| Fila offline do garçom: item recusado não vai para a cozinha; trava entre abas; FIFO respeitado | eu | testes |
| Fechar turno com CAS; motivo obrigatório para forçar | eu | teste |
| Rodada na mesa: nunca no-op silencioso | eu | teste |
| Tipografia do painel em `rem` (mudança mecânica nos tokens); CSS de entrada por rota | eu | ≤ 40 KB gzip no boot; fonte do sistema respeitada |

### E6 — Segurança, LGPD e observabilidade (3 dias + contratos)

| Fazer | Quem | Prova |
| --- | --- | --- |
| ZAP passivo bloqueante com triagem por severidade; nomear e fechar os M4 | eu | 0 High |
| CodeQL rodando ou lane equivalente formal (`GO-TOOL-07`) | eu | análise no SHA |
| Consentimento + controlador na loja; PII com prazo; eliminação completa do titular; `fulfillmentNote` sob LGPD | eu | testes |
| MFA com contador; senha forte por permissão efetiva | eu | testes |
| Prometheus/Alertmanager real ou remover as 43 regras mortas; `traceId` em workers | eu + **dono** | alertas avaliados |
| RUM leve na loja e no painel (LCP/INP/erro por rota) | eu | painel de SLO |
| Pentest independente | **dono** (contrato) | relatório + retest |

### E7 — Campo e GO condicionado (2 semanas de calendário)

| Fazer | Quem | Prova |
| --- | --- | --- |
| Restaurante piloto, responsável, catálogo, fotos, horários, contato reais | **dono** | `BLK-DESIGN-PARTNERS-001` fechado |
| Ensaio interno sem provedor → sandbox → dinheiro presencial; você presente nos primeiros turnos | **dono** + eu | smoke, backup e restore após a última mudança |
| FIELD-01: 12 fluxos, 8–12 pessoas, coortes de acessibilidade, ≥ 90% | **dono** | `field-rehearsal.mjs verify` + receipt |
| Request de promoção real pelo `GO-TOOL-01` | eu | `promotion-receipt.json`, `promotionEligible: true` |

### Trilhas externas (correm em paralelo, não bloqueiam E0–E7)

CNPJ → iFood (developer, merchant, sandbox, homologação Order+Events), fiscal (contador, UF, certificado), TEF/hardware, billing SaaS, e-mail/DNS, provider de IA (DPA, custo, canário), WhatsApp. O **GO geral** só existe quando estas deixam de ser `SCOPED_OFF`.

---

## 5. O próximo passo — o que acontece agora

1. **Hoje (eu):** merge do #162 e re-etiquetagem do vigia — **feitos às 13h06**; falta arquivar os markdowns soltos (E0, PR próprio).
2. **Amanhã 04h–08h (conferir):** nenhum alerta de backup; ronda de segurança verde.
3. **Esta semana (eu):** E1 código — cupom, valor do cartão, `releaseAfterPayment`, chargeback mínimo, `GO-TOOL-04/05`. Cada item num PR pequeno, com teste que falha no código atual.
4. **Quando E1 código estiver em `main` (dono + eu, 1 dia):** Fase D ao vivo na filial pronta. Precisa de: conta Mercado Pago da filial vinculada (`linked=true`, `cardReady=true`), um cartão de teste real e um Pix de valor mínimo.
5. **Em seguida:** E2 e E3 em paralelo (E2 tem mais ação do dono; E3 é só código).

Ordem de valor: primeiro o que faz dinheiro entrar certo (E1), depois o que garante que ele não se perde (E2), depois o que o cliente e o garçom veem (E3–E5), depois a camada externa (E6), depois o campo (E7).

---

## 6. Regras que valem daqui para frente

1. **Estado só por SHA, medição ou evidência.** Plano não muda etiqueta.
2. **Um documento de estado, um plano.** Nenhum plano novo nasce ao lado; a decisão muda este ou não existe.
3. **Cada PR pequeno, com o teste que falha antes.** Um PR que muda fingerprint (migration, workflow, manifesto) cria um novo candidato.
4. **Pix e cartão não se desligam; se provam.**
5. **Alarme sem ação é defeito.** Toda sirene diz o que fazer; falso alarme é corrigido no dia.
6. **Nada de rebuild/redeploy "para alinhar versão".** A frota converge pelo marcador de release; jobs excluídos convergem quando o código deles muda.
7. **Nada de decomposição de componentes grandes antes do campo.** O campo diz quais telas merecem investimento.

---

## Apêndice A — Evidências desta leitura

- CI/segurança: runs 33631817959 (#162), 33628039425 (ronda 547, vermelha), 33600947089/33600973930 (#160 verde), 33587544409 (`watchdog-release-tag` #50).
- Produção: `/api/health/ready` 200 com `fleet: up`; `version.json` do painel e da vitrine em `ea370077` (builds 03:36/03:38 UTC de 02/09).
- Repositório: `docs/program/*.md` (baseline `7bbdf62f`), `docs/releases/rel-00-beta-candidate.json`, `docs/releases/full-capability-sandbox.json`, `scripts/baselines/menu-browser-quality.json`, `deploy/railway/RELEASE_TRIGGER.md`.
- Auditoria de 01/09 (27 agentes): 103 achados em 11 áreas, 6 estudos de UX, 10 afirmações do parecer de 31/08 verificadas — arquivos `audit-achados.json`, `audit-ux.json`, `audit-verif.json` entregues junto com este plano. Três achados foram reverificados por mim no código (dois do cupom e a readiness); os demais são achados de leitura, com arquivo e linha, ainda sem reverificação independente.
- Builds locais de 02/09: `apps/menu/dist` e `apps/web/dist` (tamanhos da seção 1).

## Apêndice B — Mapa das nove Waves para as oito etapas

| Wave (20/08) | Onde vive agora |
| --- | --- |
| W1 verdade de release, Railway, backup | fechada em essência (01–02/09); resto em E0/E2 |
| W2 tenant, auth, banco, LGPD | E2 (tenant, backups), E6 (auth, LGPD) |
| W3 verdade remota e base UI/UX | E3 |
| W4 núcleo operacional e impressão | E5 |
| W5 link público e delivery | E4 (delivery pública continua `false` no perfil beta até E7) |
| W6 Pix, cartão, TEF, fiscal, billing | E1 (Pix/cartão); TEF/fiscal/billing nas trilhas externas |
| W7 iFood, integrações, e-mail, onboarding | trilhas externas |
| W8 IA e qualidade universal | E3 (Sinapse), E4/E6 (qualidade, RUM) |
| W9 convergência e GO geral | E7 + trilhas externas |
