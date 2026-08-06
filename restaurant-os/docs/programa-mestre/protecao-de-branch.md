# Proteção da branch `main` — ação de administrador

Fecha o bloqueio `BLK-GITHUB-GOV-001`. Enquanto isso não estiver ativo, o
programa não consegue promover nenhuma capability acima de `LOCALLY_PROVEN`,
porque a prova exigida vem do CI rodando no SHA candidato sob revisão imposta.

Só um administrador do repositório pode aplicar. O agente prepara, não aplica.

## Pré-requisito descoberto em 06/08/2026: plano pago

A tentativa real de aplicar o ruleset retornou:

> `403 — Upgrade to GitHub Pro or make this repository public to enable this feature.`

Rulesets (e branch protection clássica) em **repositório privado** só existem
com GitHub Pro (~US$ 4/mês) ou com o repositório público. Nada abaixo funciona
antes dessa decisão.

## Limitação de conta única (vale mesmo com Pro)

O GitHub proíbe o autor aprovar o próprio PR. Num repositório onde só existe
uma conta, `required_approving_review_count: 1` + Code Owners significa que
**nenhum PR consegue ser mergeado, nunca** — o único aprovador possível é
sempre o autor. Por isso a configuração abaixo usa `0` aprovações e desliga a
revisão de Code Owners: o que fica imposto é PR obrigatório + checks
obrigatórios + bloqueio de force-push. Quando existir uma segunda conta
(revisor humano ou conta de máquina), suba para `1` e ligue
`require_code_owner_review`.

## Por que isso trava tanta coisa

O registry define `target_maturity_by_gate` com `G-1: CI_PROVEN` e
`G0: CI_PROVEN`. Evidência produzida em ambiente local satura em
`LOCALLY_PROVEN` por regra do avaliador. Logo, correção local — por melhor que
seja, com teste de concorrência real e revisão adversarial — não fecha gate
sozinha. Ela precisa virar PR, passar no CI e ser revisada.

## Opção A — pelo painel

GitHub → Settings → Rules → Rulesets → New branch ruleset.

- Target: `main`
- Restrict deletions: sim
- Block force pushes: sim
- Require a pull request before merging: sim
  - Required approvals: **0** (ver limitação de conta única acima)
  - Dismiss stale pull request approvals when new commits are pushed: **sim**
  - Require review from Code Owners: **não, até existir segunda conta**
- Require status checks to pass: sim
  - `CI`
  - `Security`
  - Require branches to be up to date before merging: sim

## Opção B — pelo `gh` CLI

```bash
gh api -X POST repos/LuizDanielOliveira/MaWall/rulesets --input - <<'JSON'
{
  "name": "main-protected",
  "target": "branch",
  "enforcement": "active",
  "conditions": { "ref_name": { "include": ["refs/heads/main"], "exclude": [] } },
  "rules": [
    { "type": "deletion" },
    { "type": "non_fast_forward" },
    {
      "type": "pull_request",
      "parameters": {
        "required_approving_review_count": 0,
        "dismiss_stale_reviews_on_push": true,
        "require_code_owner_review": false,
        "require_last_push_approval": false,
        "required_review_thread_resolution": true
      }
    },
    {
      "type": "required_status_checks",
      "parameters": {
        "strict_required_status_checks_policy": true,
        "required_status_checks": [
          { "context": "CI" },
          { "context": "Security" }
        ]
      }
    }
  ]
}
JSON
```

## Verificação obrigatória depois de aplicar

A configuração não é a evidência. A evidência é a **tentativa bloqueada**:

1. abrir um PR de teste a partir de uma branch `codex/*`;
2. confirmar que o merge fica bloqueado sem revisão de Code Owner;
3. confirmar que fica bloqueado com `CI` ou `Security` vermelho ou ausente;
4. aprovar, empurrar um novo commit e confirmar que a aprovação foi invalidada;
5. exportar o ruleset ativo (`gh api repos/LuizDanielOliveira/MaWall/rulesets`).

## Ponto de atenção sobre o CI

O workflow real é `.github/workflows/ci.yml` na raiz do repositório, com o nome
`restaurant-os-ci`. O arquivo `restaurant-os/.github/workflows/ci.yml` é morto —
o GitHub só lê workflows do `.github` da raiz. Ao configurar os checks
obrigatórios, use os nomes que aparecem de fato na aba Actions do repositório,
não os do arquivo aninhado.

## Recuperação

Se a regra bloquear uma recuperação legítima, use break-glass temporário,
registrado com motivo, escopo e prazo, e revise depois. Não desproteja `main`
como solução permanente: isso reabre o bloqueio e invalida a cadeia de provas
que dependia da revisão imposta.
