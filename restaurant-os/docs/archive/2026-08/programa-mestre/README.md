# Programa Mestre v3 — como retomar

> **Este diretório é sobre COMO OPERAR o control plane externo.** Se a sua
> pergunta é sobre o ESTADO do programa — SHA candidato, P0 abertos, próximo
> gate, paredes externas, régua de maturidade — a resposta está em
> [`docs/program/README.md`](../../../program/README.md), que é derivado do ledger e
> guardado por `pnpm check:program-truth`.

O plano de execução (registry de 101 capabilities, gates, blockers, ledger e
validadores) vive **fora** deste repositório, de propósito: versioná-lo aqui
mudaria o SHA auditado e faria o próprio bootstrap entrar em `RECONCILE_ONLY`.

Este diretório guarda apenas o que pertence ao produto: a lista de entradas
externas pendentes e a ação de administrador que destrava a governança.

- [entrada-externa.md](entrada-externa.md) — **histórico** (baseline
  `d303acce`): tudo que só você pode fornecer, com o local exato de
  configuração. A projeção atualizada e agrupada por dono está em
  [`docs/program/blockers.md`](../../../program/blockers.md).
- [protecao-de-branch.md](protecao-de-branch.md) — a configuração de proteção da
  `main`, que é hoje o bloqueio de maior alavancagem.

## Onde está o control plane

Extraído fora do worktree:

```
~/mawall-programa-mestre-v3          # PROGRAM_ROOT (WSL)
/mnt/c/Users/Luiz/Documents/GitHub/MaWall   # REPO_ROOT
```

## Comando exato de retomada

```bash
wsl -d Ubuntu -- bash -lc 'export PROGRAM_ROOT=$HOME/mawall-programa-mestre-v3 PROGRAM_PY=$HOME/.mawall-program-v3-venv/bin/python REPO_ROOT=/mnt/c/Users/Luiz/Documents/GitHub/MaWall; "$PROGRAM_PY" -B "$PROGRAM_ROOT/validators/bootstrap.py" --repo-root "$REPO_ROOT" --compact'
```

Se o bootstrap responder `decision: RECONCILE_ONLY`, o HEAD mudou desde o
baseline: reconcilie antes de implementar qualquer coisa. Se responder `STOP`,
não edite produto.

Depois do bootstrap, o próximo nó seguro sai do scheduler, não da ordem visual
dos arquivos:

```bash
"$PROGRAM_PY" -B "$PROGRAM_ROOT/validators/schedule.py" --root "$PROGRAM_ROOT" --repo-root "$REPO_ROOT" --compact
```

## O teto honesto desta fase

O registry define `target_maturity_by_gate` com **`G-1: CI_PROVEN`** e
**`G0: CI_PROVEN`**, e o avaliador limita evidência de ambiente `LOCAL` a
`LOCALLY_PROVEN`. A consequência prática é direta: correção local, mesmo com
teste de concorrência em Postgres real e revisão adversarial, **não fecha gate
sozinha**. Ela precisa virar PR, passar no CI e ser revisada sob proteção de
branch imposta.

Por isso a proteção da `main` aparece como primeiro item da ordem recomendada em
[entrada-externa.md](entrada-externa.md): sem ela, todo o resto fica com teto.
