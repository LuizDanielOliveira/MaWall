# Tenant guard: prova de isolamento com o harness GO-TOOL-06

Este runbook complementa [`tenant-guard-canary.md`](./tenant-guard-canary.md).
Aquele define o **contrato** do canário e da promoção para `enforce`; este
define a **prova**: como as sondas do tenant selecionado e do controle passam
a ser executadas por uma ferramenta repetível, com evidência sanitizada e
veredito fail-closed, em vez de conferência manual.

A ferramenta é `scripts/tenant-enforce-harness.mjs` (atalho:
`pnpm probe:tenant-enforce`).

## O que o harness prova — e o que não prova

Prova, contra a API viva e no SHA que ela serve:

- **controle** (mesmo tenant): cada tenant sintético cria, lê, altera e apaga a
  própria mesa — espera sucesso. Sem controle verde, uma negação cruzada não
  prova nada (uma API fora do ar também "nega" tudo);
- **cruzadas** (A sobre a mesa de B, e B sobre a de A): leitura, escrita e
  exclusão — espera negação (`403`/`404`) e, em seguida, confere **pelo dono**
  que nada mudou. A contradição é verificada antes do efeito e o efeito é
  conferido de novo depois: uma negação que deixou rastro é vazamento;
- **frota**: com `METRICS_TOKEN`, lê `/api/health/fleet` e registra o modo do
  guard de **cada** processo; com `--expect-mode=<canary|enforce>` recusa
  sondar uma frota fora do modo esperado, sem escrever nada.

Não prova: isolamento entre filiais (contrato separado), rotas de worker, nem
o comportamento do guard sobre queries contraditórias sintéticas dentro do
processo — isso continua sendo o papel dos testes de integração
(`tenant-guard.integration.spec.ts`) no mesmo SHA.

## Pré-requisitos (ato do dono, uma vez)

1. **Dois tenants sintéticos**, provisionados pelo caminho normal
   (`POST /api/platform/tenants`, super-admin com step-up), com um usuário
   **dono** cada, em uma filial ativa. O e-mail de login de cada um precisa
   carregar o token `harness` como palavra (ex.: `harness-a@<dominio>`,
   `harness-b@<dominio>`); o harness recusa qualquer outro. Sem MFA nesses dois
   usuários — o harness não completa segundo fator (sai com código 2).
2. **Origem administrativa**: o valor de `TENANT_HARNESS_BROWSER_ORIGIN` precisa
   ser uma origem listada em `CORS_ORIGIN`/`FRONTEND_URL` da API. O login
   público exige `Origin` confiável; sem ele a API responde `403`.
3. **`METRICS_TOKEN`** do ambiente (o mesmo de `/health/version`) para a
   leitura da frota. Opcional para sondar; obrigatório para `--expect-mode`.
4. As credenciais ficam **fora** do repositório: segredo do Railway (rotina
   agendada) ou variável de ambiente local exportada no terminal.

Variáveis:

| Variável                                               | Uso                                                 |
| ------------------------------------------------------ | --------------------------------------------------- |
| `TENANT_HARNESS_API_ORIGIN`                            | origem da API (com ou sem `/api`); ou `--origin=`   |
| `TENANT_HARNESS_BROWSER_ORIGIN`                        | header `Origin` — origem administrativa da API      |
| `TENANT_HARNESS_A_EMAIL` / `TENANT_HARNESS_A_PASSWORD` | credencial do tenant A                              |
| `TENANT_HARNESS_B_EMAIL` / `TENANT_HARNESS_B_PASSWORD` | credencial do tenant B                              |
| `TENANT_HARNESS_A_TOKEN` / `TENANT_HARNESS_B_TOKEN`    | alternativa: JWT já emitido (Bearer)                |
| `TENANT_HARNESS_SYNTHETIC_EMAIL_PATTERN`               | regex do e-mail sintético (padrão: token `harness`) |
| `TENANT_HARNESS_KILL_SWITCH`                           | `true` = recusa tudo, código 3, sem requisição      |
| `METRICS_TOKEN`                                        | leitura de `/api/health/fleet`                      |

## Códigos de saída (fail-closed)

| Código | Significado                                                                                                                                         | O que fazer                                          |
| ------ | --------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------- |
| `0`    | passou; toda sonda conclusiva; mesas apagadas                                                                                                       | arquivar a evidência                                 |
| `1`    | **violação**: dado ou efeito cruzou tenant                                                                                                          | **abort imediato** (ver canário)                     |
| `2`    | inconclusivo: controle, auth, rede, login limitado por taxa (`RATE_LIMITED`), frota fora do modo, limpeza, `--out` não gravado (`OUT_WRITE_FAILED`) | investigar antes de seguir; **não** conta como prova |
| `3`    | recusado: kill-switch, configuração, credencial não sintética                                                                                       | corrigir a configuração; nada foi escrito            |

Qualquer exceção não prevista também é `2`. Nunca `0` por omissão — e nunca
`1`: o `1` é reservado à violação, porque este runbook o traduz em abort +
rollback. Por isso a gravação de `--out` e o próprio ponto de entrada também
são protegidos: um `--out` em diretório inexistente ou sem permissão sai com
`2`, `error.code=OUT_WRITE_FAILED` e `out={written:false, cause:"ENOENT"}` (ou
`EACCES`), com o JSON completo ainda no stdout; se a execução já era `1`, ela
continua `1` (a violação é o fato mais grave); se já era `2`/`3`, a razão
original é mantida e a falha fica em `out`. Sem o arquivo, um `0` não pode ser
arquivado como prova — por isso vira `2`. Até 02/09/2026 esse caso derrubava o
processo com `ENOENT` cru, sem JSON e com o exit `1` padrão do Node: um erro
de digitação no caminho viraria rollback de canário.

## Evidência

Um único JSON no stdout (e em `--out=<arquivo>`): `runId`, host alvo,
`expectMode`, impressões digitais (`sha256:` truncado) de tenant, filial e
e-mail, modo do guard por processo (e, em `guard.superseded`, os predecessores
em drenagem que foram ignorados), cada sonda com método, rota em forma de
template (`/tables/:id`), status HTTP e veredito, resultado da limpeza e `out`
(`written` e, em falha, `cause`). **Nunca** entram: token, cookie, e-mail,
UUID, corpo de resposta. Nomeie os arquivos `tenant-enforce-<fase>-<UTC>.json`
e guarde-os junto do receipt do release (mesmo lugar do `payments-live.json`).
O diretório do `--out` precisa existir; o harness não o cria.

Se uma requisição cai no meio das sondas (rede, timeout transitório), a
execução sai com `2`/`NETWORK`, a evidência guarda as sondas já colhidas e a
limpeza apaga as mesas já criadas nos dois tenants — a execução não deixa
resíduo. Os códigos `HX-<runId>` são únicos por execução, então uma falha de
limpeza (registrada em `cleanup`) também não quebra a execução seguinte.

## Sequência: canário 60 min + 24 h → enforce global → 24 h

Cada passo abaixo cita a fase do runbook do canário; os pré-requisitos de
compatibilidade N/N-1, JIT e deployment IDs continuam valendo lá.

### 0. Antes de tudo — ensaio a seco

```bash
export TENANT_HARNESS_API_ORIGIN=https://<api>
export TENANT_HARNESS_BROWSER_ORIGIN=https://<painel>
# credenciais A/B e METRICS_TOKEN exportados fora do histórico do shell
pnpm probe:tenant-enforce --dry-run
```

Espera `0` com `verdict=dry-run`, dois tenants e `guard.status=read`. Um `3`
aqui é configuração (e-mail sem `harness`, mesmo tenant, origem errada).

O login real tem teto de **5 tentativas por minuto por IP**. Ensaio a seco +
execução real no mesmo minuto consomem 4 logins (dois tenants em cada); uma
terceira execução no mesmo minuto recebe `429`, que o harness reporta como `2`
com `RATE_LIMITED` — não é credencial errada (essa é `AUTH_FAILED` com o
status): espere um minuto ou use `TENANT_HARNESS_A_TOKEN`/`_B_TOKEN` (JWT já
emitido; não há login).

### 1. Fase 1 do canário — API em `canary`

O JSON de `TENANT_GUARD_CANARY_SCOPES` deve conter o **tenant A** com
`action=enforce` e o **tenant B** com `action=observe` (o `tenant_id` sai de
`/api/auth/me` de cada usuário; nunca copie os IDs para ticket ou log).

Após o redeploy somente da API:

```bash
pnpm probe:tenant-enforce --expect-mode=canary --out=tenant-enforce-canary-T0-$(date -u +%Y%m%dT%H%M%SZ).json
```

`--expect-mode=canary` codifica o contrato da fase 1: o processo **API** em
`canary` e **todos os outros** (workers e consumer) em `log`. Um worker que
apareça em `canary` — sinal de que subiu no SHA candidato — sai com `2` e
`GUARD_MODE_MISMATCH` nomeando o componente, sem uma escrita sequer; é o mesmo
critério de abort do runbook do canário.

**Janela de transição no T+0.** Logo após o redeploy, o processo API
**anterior** (ainda em `log`) continua no registro da frota por até
`MEMBER_TTL_SECONDS` (90 s) mais a drenagem. O harness o trata como
**predecessor superado** — e não como divergência — somente quando outro
membro `api`, com `startedAt` estritamente mais novo, já está em `canary`; ele
fica listado em `guard.superseded`. Um membro **mais novo** no modo errado
nunca é superado por um mais velho (é exatamente o worker que subiu no SHA
candidato), e um predecessor sem `startedAt` comparável é divergência
(fail-closed). Se o T+0 sair com `2`/`GUARD_MODE_MISMATCH` apontando só o
`api` antigo, aguarde ≥ 90 s após o redeploy e repita — não há escrita a
desfazer.

- T+0, T+30 min, T+60 min: três execuções, três `0`.
- Qualquer `1`: abort imediato e rollback para `apiBeforeDeploymentId`.
- Mantenha as métricas `tenant_guard_actions_total`, violations e passthrough
  sem IDs, como no runbook do canário.

### 2. Janela de 24 h

Uma execução a cada 6 h (rotina agendada com as mesmas variáveis; o
kill-switch silencia a rotina sem editar cron). Quatro `0` consecutivos fecham
a janela. Um `2` interrompe a contagem até ser explicado; um `1` aborta.

### 3. Fase 2 — promoção global para `enforce`

Após JIT novo e CI do mesmo SHA, seguindo a ordem da fase 2 do canário
(remover `TENANT_GUARD_CANARY_SCOPES`, `TENANT_GUARD_MODE=enforce` em todos os
serviços, `BACKGROUND_JOB_SCHEDULERS_ENABLED=true` só no owner API):

```bash
pnpm probe:tenant-enforce --expect-mode=enforce --out=tenant-enforce-enforce-T0-$(date -u +%Y%m%dT%H%M%SZ).json
```

`--expect-mode=enforce` agora **exige** todos os cinco processos em `enforce`;
um único processo em `log`/`canary` sai com `2` e `GUARD_MODE_MISMATCH` listando
o componente — sem uma escrita sequer.

### 4. Mais 24 h em `enforce`

Mesma rotina de 6 h com `--expect-mode=enforce`. Quatro `0` consecutivos e a
frota inteira no mesmo SHA fecham a promoção. Só então o `TENANT_GUARD_MODE`
da frota deixa de ser uma janela aberta no inventário de env.

### Retenção durante o canário

Se `RETENTION_SWEEP_ENABLED` e `RETENTION_PURGE_ENABLED` estiverem ligadas no
candidato, a primeira varredura de retenção acontece **no boot** (atraso base +
jitter) e as seguintes a cada intervalo. Ela roda em `SystemScope` allowlisted
e não passa pelo guard como tráfego de tenant; mesmo assim, registre o
`retention_sweep` do log da API na evidência da fase. Ligá-las é **ato do
dono** (decisão jurídica, ver `docs/lgpd-inventario-dados-pessoais.md`): as
duas continuam `false` por padrão, o preflight exige as duas **escritas**
(`false` declarado passa; omissão reprova) e recusa `sweep=true` sem
`purge=true`. Com as flags ligadas, cada processo que carrega o `AppModule`
(API + 4 workers) agenda a própria varredura de boot; colisões por tenant caem
no `pg_try_advisory_xact_lock` e aparecem como `failures` na linha
`retention_sweep` — ruído esperado, não regressão.

## Abort e rollback

Um `1` em qualquer fase é "dado de outro tenant retornado" ou "efeito cruzou
tenant" — o primeiro item da lista de abort do canário. Rollback conforme a
fase (fase 1: `apiBeforeDeploymentId`; fase 2: frota coordenada e compatível
com o schema). Não edite o JSON do canário para "corrigir rápido": alvo ou ação
nova exige `change_id` e hash novos.
