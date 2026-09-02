# Execução das metas — o que foi feito, o que cada nota alcançou, e o que trava o resto

> Continuação do [RELATÓRIO](../restaurant-os/docs/archive/2026-07/auditoria/RELATORIO.md) e do [ADENDO](../restaurant-os/docs/archive/2026-07/auditoria/ADENDO-producao-e-correcoes.md).
> Toda linha aqui foi **verificada por execução** — teste, gate ou medição — nunca por leitura.

---

## 1. Notas: onde estão agora

| Eixo | Auditoria | Agora | O que moveu | O que trava o 10 |
|---|:---:|:---:|---|---|
| **Segurança** | 7 | **8,5** | Enumeração fechada (mensagem + timing), JWT pinado, reuso de refresh detectado, claim de ator, cabeçalhos de origem no frontend, health protegido, `TRUST_PROXY` obrigatório, métrica+alerta de isolamento, 0 vulnerabilidades bloqueantes | **Rotação de credenciais** (só você), **`METRICS_TOKEN`** e **`SUPER_ADMIN_EMAILS`** no Railway, **retenção LGPD** (grande), `enforce` do tenant-guard (precisa da janela de observação) |
| **Performance** | 5 | **7,5** | `findAuthUserById` de **5 statements para 1** (provado contra banco real), 5 índices compostos, `statement_timeout`, timeout do Anthropic | Escrita em lote no `send()`/estoque (P8), cache de relatório (P14), `take` nos `findMany` (P9) |
| **Escalabilidade** | 4 | **5,5** | `statement_timeout` (fim do loop de restart), métrica+alerta de isolamento, pool aliviado por P1 | **Backup (C1)** — precisa do Railway; rate limit por usuário (C2); réplicas e limites (C5) |
| **Design/UX** | 5 | **6** | Trava de viewport 768px, cobertura de tablet, 4 rotas restauradas ao gate, 3 contrastes corrigidos | Adoção do design system (4%), escala de tipo/espaçamento, i18n vermelho, **N8 em aberto** |
| **Qualidade de código** | 8 | **9** | `check:web:quality` agrega em vez de curto-circuitar, 4 seletores obsoletos corrigidos, catraca de tenant apertada (8 melhorias), **+40 testes** | i18n vermelho (decisão sua); 6 suítes pré-existentes falhando (seu trabalho em andamento) |

**Nenhum eixo chegou a 10, e nenhum chegaria só com código.** O detalhamento do que falta está na seção 4.

---

## 2. O que foi feito — verificado

### Segurança

| ID | Mudança | Prova |
|---|---|---|
| **E2** | 9 vulnerabilidades → **0 bloqueantes**. `js-yaml` 5.2.1→5.2.2 e `brace-expansion` de chaves exatas para override global ^5.0.8 — **os overrides antigos fixavam a versão vulnerável**, então `pnpm update` nunca corrigiria. `postcss`, `valibot`, `react-router-dom` bumpados | `pnpm audit --audit-level=moderate` sai **0** |
| **E2b** | `apps/admin` e `apps/bar` fora do workspace (arquivos preservados). Eram a **única** porta de 2 HIGH sem correção sem major bump | audit + `depcheck`: 100% das deps deles sem uso |
| **E2c** | GHSA-qwww-vcr4-c8h2 como exceção **com guarda**: 4 testes falham se RSC/SSR/framework mode aparecer, ou se `react-router` escapar de `/waiter` | `react-router-exposure-contract.test.mjs` 4/4 |
| **A2** | `TRUST_PROXY` obrigatório no preflight (só perfil `api`) | 6 testes com supertest provando que `req.ip` reflete `X-Forwarded-For` **com** a variável e **não** reflete sem ela |
| **A1a** | `TENANT_GUARD_MODE` exigido no preflight — **declaração explícita**, não o valor `enforce` (migrar para bloqueio precisa da janela de observação) | 5 testes no preflight spec |
| **A1b** | Métrica `restaurant_os_tenant_guard_violations_total{model,operation,kind}`, sempre emitida (mesmo zerada) + 2 alertas + runbook | 4 testes provando que contar **não altera** args nem resultado; `promtool check rules` 18 SUCCESS; `promtool test rules` SUCCESS |
| **A9+A10** | Mensagem única (`'Credenciais invalidas'` sem acento era o vazamento) **e** hash-isca Argon2 nos caminhos sem senha real | 3 testes: igualdade **byte a byte** e KDF executado nos dois caminhos |
| **A14** | `algorithms`/`issuer`/`audience` pinados no `JwtModule` — assinatura e verificação da mesma fonte | typecheck + suíte |
| **A13** | Rotação de refresh passou de **delete** para **mark**: reapresentar token rotacionado revoga toda a família e audita | 5 testes, incluindo que token expirado **não** dispara alarme |
| **A6** | Claim `act` (RFC 8693) na sessão impersonada | suíte |
| **A18** | `/health/operations/outbox` exige `METRICS_TOKEN`, comparação timing-safe | 4 testes, incluindo que falha **antes** de tocar o banco |
| **B2** | `apps/web/serve.mjs`: `X-Frame-Options: DENY`, `frame-ancestors` (impossível via meta tag — era a lacuna real com cookies `SameSite=None`), HSTS, nosniff, Referrer-Policy, Permissions-Policy, COOP/CORP | 4 testes com servidor real; `check-web-security-baseline` passou a verificar o **servidor**; contrato de deploy invertido (antes proibia `startCommand`, agora exige) |
| **novo** | `UserRole.findMany` sem escopo de tenant em `operational-alerts` | catraca voltou a verde |

### Performance

| ID | Mudança | Prova |
|---|---|---|
| **P1** | `findAuthUserById`: `include` de 4 níveis → **uma query**. Rodava em **toda** requisição autenticada (356 rotas), na conexão WebSocket e no sweep de reautorização, consumindo **5 de 10** slots do pool antes do handler | **6 testes de integração contra Postgres real**, com contador determinístico via `$extends`: **1 operação, não 5**. Semântica preservada: identidade, cargos, permissões deduplicadas, `null` para INACTIVE/BLOCKED, `authVersion` normalizado para `Number` (SQL bruto devolve BigInt e o guard compara com `===`) |
| **P3+P5** | 5 índices compostos `CONCURRENTLY`, um por arquivo (string multi-comando vira transação implícita onde `CONCURRENTLY` é proibido) | As 5 aplicam em schema descartável real; 140/140 integração |
| **P11/C6** | `statement_timeout` de 10s no pool. O padrão do PostgreSQL é **sem limite**, e como `/health/ready` usa o mesmo pool, a saturação virava **loop de restart que não converge** | typecheck + suíte |
| **P7** | Anthropic com `timeout: 30s`/`maxRetries: 1`. Herdava **10 minutos × 3 tentativas** dentro de um laço de 5 rodadas, numa rota HTTP síncrona | typecheck + suíte |

### Qualidade / instrumentação

- `check:web:quality` **agrega** em vez de `&&`: os dois gates de browser voltaram a executar. Tem `--bail` e `--only=`.
- 4 rotas com cobertura **zero** restauradas: os `readySelector` apontavam para classes removidas pelos refactors (`.production-page-stack .production-board`, `.alr-page`). `/app/delivery` tinha causa diferente — faltava `delivery.view` na fixture, então a rota caía no fallback e renderizava o Mapa do salão.
- Viewports de tablet (768×1024, 1024×768) — a faixa que a trava de 768 abriu e o gate não cobria.
- Catraca de tenant apertada: 375 → **367** consultas sem escopo.

**Suítes**: API **1297 passando** (era 1270) · integração **140/140** · frontend **240/243**.

---

## 3. Erros meus nesta execução — e como apareceram

Registro porque o processo importa tanto quanto o resultado.

| O que errei | Como apareceu | Correção |
|---|---|---|
| Premissa errada de saltos de proxy no teste de `TRUST_PROXY` | O teste falhou | Corrigi o teste: com XFF de 2 entradas e `trust=1`, o Express devolve o intermediário — e o `.env.example` passou a explicar a aritmética |
| Mock de `auth.service.mfa.spec.ts` quebrado pela mudança `deleteMany`→`updateMany` | Falha **nova** na suíte, distinta das 6 pré-existentes | Ajustei o mock; validei que voltou às 6 |
| Regex do gate parando na primeira aspa (valores de CSP têm aspas internas) | O próprio gate acusou | Captura da aspa de abertura para casar a de fechamento |
| Teste de travessia assumindo que `/../x` é travessia | Falhou | `new URL()` **normaliza** `..` literal; só as formas percent-encoded importam — teste reescrito com contraprova |
| `pg_stat_statements` para contar statements | Falhou (extensão ausente) | Contador determinístico via `$extends $allOperations` |
| Correção de contraste em `waiter.css` | Não teve efeito | Descobri que o arquivo é **código morto** (não importado, ausente do build) — revertida |
| Fallback de `var()` no waiter-v3 e depois `:where()`, ambos como "correção" do N8 | Nenhum mudou o valor medido | Fallback revertido; `:where()` mantido pelo mérito próprio, **com o comentário corrigido** para não afirmar o que não fez |

---

## 4. O que trava cada 10 — com honestidade

### Segurança 8,5 → 10

| Bloqueio | Por quê |
|---|---|
| **Rotação das credenciais expostas** | Só você. Cuidado com `MFA_ENCRYPTION_KEY`: há segredo TOTP cifrado com ela |
| **`METRICS_TOKEN`** no Railway | Sem ele `/api/metrics` responde 404 (fail-closed correto) e **os 18 alertas não têm de onde ler** — inclusive os 2 de isolamento que acabei de criar |
| **`SUPER_ADMIN_EMAILS=admin@demo.com`** | E-mail de demonstração com acesso cross-tenant e impersonação |
| **Retenção LGPD (B1)** | 6 tabelas de PII sem retenção e sem fluxo de titular. É trabalho grande e com decisão de produto no meio |
| **`enforce` do tenant-guard** | Deliberadamente não fiz: exige a janela de observação da métrica em produção. Ligar às cegas pode lançar exceção em qualquer uma das 367 consultas sem escopo |
| A3 (APP_GUARD), A7, A8, A11, A12, B3, B5, B6 | Não alcancei nesta sessão |

### Performance 7,5 → 10
P8 (escrita em lote em `orders.service.send()` e estoque) é o maior item restante — **não fiz porque o arquivo está sob sua edição ativa e o veredicto adversarial veio truncado**. Faltam também P14 (cache de relatório), P9 (`take`), P12 (cursor), P13.

### Escalabilidade 5,5 → 8
**O backup é o teto.** Enquanto não existir dump agendado com destino externo e drill testado, este eixo não passa de 6 — e isso depende de acesso ao Railway ou de decisão de plano. Depois dele: rate limit por usuário (C2) e réplicas/limites declarados (C5).

### Design/UX 6 → 10
Depende de você em três frentes: as 6 telas que está refatorando, a decisão sobre o i18n (atualizar baseline vs converter 41 arquivos), e o **N8** — o CTA do garçom com 3,21:1, onde já gastei duas tentativas erradas e documentei a medição exata que fecha o caso.

### Qualidade 9 → 10
Só o i18n. É uma decisão sua: `pnpm check:web:i18n:update` aceita a dívida explicitamente (1 comando), ou converter os 41 arquivos.

---

## 5. Se você fizer só três coisas

1. **`METRICS_TOKEN` no Railway.** Sem isso, tudo que instrumentei nesta sessão continua invisível — inclusive os alertas de isolamento entre clientes.
2. **Rotacionar as credenciais expostas.**
3. **Decidir o i18n.** Um comando destrava o último ponto de qualidade e, com o agregador que instalei, os dois gates de browser voltam a rodar no CI.
