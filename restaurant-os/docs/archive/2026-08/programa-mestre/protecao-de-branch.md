# Proteção da branch `main` — estado observado em 20/08/2026

Esta página registra evidência observada; não substitui o ledger do programa.
O bloqueio `BLK-GITHUB-GOV-001` permanece **parcialmente aberto** até que todos
os controles exigidos pelo control plane sejam provados no mesmo candidato.

## Controles ativos

O PR [#61](https://github.com/LuizDanielOliveira/MaWall/pull/61) foi fundido em
`main` no commit `e9597e2e5b6f73874d9c583a8aa0f0e10408f507`. Os dois
workflows automáticos passaram no SHA do merge:

| Contexto estável                | Run no merge  | Resultado |
| ------------------------------- | ------------- | --------- |
| `Static checks and test suites` | `32367941490` | `SUCCESS` |
| `Portable Semgrep SAST`         | `32367941559` | `SUCCESS` |

O ruleset ativo
[`main-required-gates`](https://github.com/LuizDanielOliveira/MaWall/rules/21083236)
tem ID `21083236`, aplica-se à branch padrão e exige os dois contextos acima
com `strict_required_status_checks_policy: true`. Ambos estão presos ao app
GitHub Actions (`integration_id: 15368`) e o ruleset não possui bypass actors.
Depois da ativação, a API do GitHub informou `main.protected: true`.

Representação sanitizada da regra observada:

```json
{
  "name": "main-required-gates",
  "target": "branch",
  "enforcement": "active",
  "conditions": {
    "ref_name": { "include": ["~DEFAULT_BRANCH"], "exclude": [] }
  },
  "rules": [
    {
      "type": "required_status_checks",
      "parameters": {
        "strict_required_status_checks_policy": true,
        "required_status_checks": [
          {
            "context": "Static checks and test suites",
            "integration_id": 15368
          },
          {
            "context": "Portable Semgrep SAST",
            "integration_id": 15368
          }
        ]
      }
    },
    {
      "type": "pull_request",
      "parameters": {
        "required_approving_review_count": 0,
        "dismiss_stale_reviews_on_push": true,
        "required_review_thread_resolution": true,
        "require_code_owner_review": false,
        "require_last_push_approval": false,
        "allowed_merge_methods": ["merge", "squash", "rebase"]
      }
    },
    { "type": "deletion" },
    { "type": "non_fast_forward" }
  ]
}
```

## O que esta regra prova

- um PR não pode satisfazer os contextos com jobs homônimos de outro app;
- a branch precisa estar atualizada com a base julgada;
- os gates automáticos econômicos precisam passar antes do merge;
- atualizações de `main` precisam passar por PR e resolver as threads;
- exclusão e non-fast-forward de `main` são recusados;
- não existe bypass declarado para esses dois checks.

O workflow real continua na raiz, em `.github/workflows/ci.yml` e
`.github/workflows/security.yml`. O workflow aninhado em
`restaurant-os/.github/workflows/ci.yml` não é lido pelo GitHub.

## Fronteira ainda aberta

O ruleset agora contém `pull_request`, `deletion` e `non_fast_forward`, mas a
regra de PR está deliberadamente em zero aprovações para não causar deadlock:
Luiz continua sendo o único colaborador e o único CODEOWNER. Também não há
teste negativo registrado nem `gate-result` same-SHA no ledger externo.
Portanto:

- os dois required checks estão ativos e comprovados;
- PR obrigatório, resolução de threads, anti-delete e anti-force-push estão
  ativos; revisão independente ainda não existe;
- `PGM-GIT-GOV-001` continua `UNPROVEN` e `BLK-GITHUB-GOV-001` não pode ser
  marcado como fechado.

Adicionar essas regras é uma mudança de governança separada. Em conta com uma
única identidade, exigir uma aprovação independente sem antes disponibilizar
um segundo revisor confiável causaria deadlock de merge.

## Evidência necessária para fechamento

1. definir uma segunda identidade revisora e a política de aprovação;
2. elevar a regra de PR para uma aprovação independente e CODEOWNER confiável;
3. executar um teste negativo que prove o bloqueio por check e por revisão;
4. exportar o ruleset sanitizado e registrar o `gate-result` no mesmo SHA do
   candidato avaliado;
5. reexecutar reducer/evaluator sem promover capability por narrativa.

## Recuperação

Uma recuperação excepcional deve usar break-glass temporário e auditável, com
motivo, escopo, responsável e prazo. Remover permanentemente a proteção de
`main` invalida a cadeia de evidência que depende dela.
