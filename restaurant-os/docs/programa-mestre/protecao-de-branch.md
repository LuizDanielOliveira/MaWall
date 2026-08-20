# Proteção da branch `main` — estado observado em 20/08/2026

Esta página registra evidência observada; não substitui o ledger do programa.
O bloqueio `BLK-GITHUB-GOV-001` permanece **parcialmente aberto** até que todos
os controles exigidos pelo control plane sejam provados no mesmo candidato.

## Controles ativos

O PR [#59](https://github.com/LuizDanielOliveira/MaWall/pull/59) foi retirado de
draft e fundido em `main` no commit
`5b97b0828ed7b4360e147cd15e8305c97a012206`. Os dois workflows automáticos
voltaram a iniciar em runners hospedados e passaram no SHA do merge:

| Contexto estável                | Run no merge  | Resultado |
| ------------------------------- | ------------- | --------- |
| `Static checks and test suites` | `32352386789` | `SUCCESS` |
| `Portable Semgrep SAST`         | `32352386784` | `SUCCESS` |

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
    }
  ]
}
```

## O que esta regra prova

- um PR não pode satisfazer os contextos com jobs homônimos de outro app;
- a branch precisa estar atualizada com a base julgada;
- os gates automáticos econômicos precisam passar antes do merge;
- não existe bypass declarado para esses dois checks.

O workflow real continua na raiz, em `.github/workflows/ci.yml` e
`.github/workflows/security.yml`. O workflow aninhado em
`restaurant-os/.github/workflows/ci.yml` não é lido pelo GitHub.

## Fronteira ainda aberta

Este ruleset mínimo não contém regras `pull_request`, `deletion` ou
`non_fast_forward`. Também não há segunda identidade independente para aprovar
PRs, teste negativo registrado de um merge bloqueado nem `gate-result`
same-SHA incorporado ao ledger externo. Portanto:

- os dois required checks estão ativos e comprovados;
- PR obrigatório, revisão independente, anti-delete e anti-force-push ainda
  não estão comprovados;
- `PGM-GIT-GOV-001` continua `UNPROVEN` e `BLK-GITHUB-GOV-001` não pode ser
  marcado como fechado.

Adicionar essas regras é uma mudança de governança separada. Em conta com uma
única identidade, exigir uma aprovação independente sem antes disponibilizar
um segundo revisor confiável causaria deadlock de merge.

## Evidência necessária para fechamento

1. definir uma segunda identidade revisora e a política de aprovação;
2. ativar PR obrigatório, resolução de threads, exclusão e non-fast-forward;
3. executar um teste negativo que prove o bloqueio por check e por revisão;
4. exportar o ruleset sanitizado e registrar o `gate-result` no mesmo SHA do
   candidato avaliado;
5. reexecutar reducer/evaluator sem promover capability por narrativa.

## Recuperação

Uma recuperação excepcional deve usar break-glass temporário e auditável, com
motivo, escopo, responsável e prazo. Remover permanentemente a proteção de
`main` invalida a cadeia de evidência que depende dela.
