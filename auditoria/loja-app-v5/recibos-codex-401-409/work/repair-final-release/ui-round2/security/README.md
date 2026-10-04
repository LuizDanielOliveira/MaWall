# UI round 2 — segurança local do snapshot

**PASS_LOCAL**, conferido em2026-10-01T04:39:22.695Z. Checkout `C:/Users/Luiz/Documents/GitHub/MaWall`, branch `feat/loja-app-v5`, HEAD `f394796ffe875050ef45f6826f1adc2f8e7083e2`.

Snapshot de **33 arquivos**, com bytes exatos do working tree:31 arquivos modificados rastreados e2 novos fontes explicitamente revisados (`AccountClubInvitation.tsx`, `home-presentation.behavior.test.ts`). Não inclui centenas de artefatos antigos, históricoGit, dependências ou arquivos fora do diffUI. Hash do conjunto:

`f7e5987c5b4a852c81703c7c33103f7e301c4d04850e112a94f6349a6ae1edb3`

| Verificação | Resultado |
|---|---|
| Semgrep1.162.0, seis regras locais canônicas |24/24 arquivos TS/TSX cobertos;0 achados,0 erros; exit0 |
| Canário Semgrep positivo do workflow |10 ocorrências atingem as6 regras; exit1 esperado |
| Canário Semgrep negativo do workflow |0 ocorrências; exit0 |
| TruffleHog3.95.2, filesystem do snapshot |33 arquivos fornecidos,76 chunks/708499bytes processados;0 segredos,0 erros; exit0 |
| Canário de segredo positivo sintético, nunca emitido |Detector `Github`, verified=false;1 ocorrência; exit183 esperado |
| Canário de segredo negativo |0 ocorrências; exit0 |
| Freshness após os scanners |Paths, hashes do working tree/snapshot/regras estáveis; indexGit inalterado |

Os9 CSS estão no snapshot e no scanner de segredos; não são linguagem coberta pelas regras Semgrep JS/TS. A cobertura24/24 é calculada a partir dos caminhos reportados pelo Semgrep, sem inferi-la apenas de exit0.

Ambos os scanners rodaram via WSLUbuntu dentro de `unshare --user --map-root-user --net`, sem interface externa habilitada. Semgrep usou apenas `.github/security/semgrep.yml`, métricas e consulta de versão desligadas. TruffleHog usou `--no-verification --no-update --fail --fail-on-scan-errors`; nenhum segredo foi enviado para validação. O binárioTruffleHog corresponde ao arquivo oficial cujo SHA-256 já estava verificado; a equivalência binário/archive foi refeita nesta rodada. Não houve download, staging, commit, build, CUA, Railway ou mutação de produção.

A primeira avaliação do canário de segredos marcou falha por esperar o nome `GitHub`, enquanto o scanner reporta `Github`; a detecção já existia com exit183. Esse recibo está preservado em `secrets-canary-name-first.json`. A asserção foi corrigida para o nome exato e os três casos foram repetidos, todos aprovados. Nenhum fonte/regra de segurança foi alterado.

Recibos: `snapshot.json`, `semgrep-sanitized.json`, `secrets-sanitized.json`, `freshness-and-coverage.json`. Reprodução: `../scan-ui-local.cjs` (modos `semgrep`, `secrets`, `verify`; `snapshot` recusa sobrescrever). Saídas saneadas não contêm valores detectados, apenas detector/local/hash.

**Limite:** evidência local e pontual das seis regras e dos detectores instalados. Não é auditoria integral de vulnerabilidades/dependências, scan do históricoGit, aprovação de CI remoto, prova de autorização emruntime, PSP ou produção. Qualquer mudança posterior de bytes exige revalidar freshness e escanear o novo snapshot; a prova não se transfere automaticamente para outro commit.
