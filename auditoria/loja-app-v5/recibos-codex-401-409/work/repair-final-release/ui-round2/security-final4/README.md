# UI round 2 — segurança final do snapshot 4

**PASS_LOCAL**, freshness 2026-10-01T05:00:45.601Z. HEAD `f394796ffe875050ef45f6826f1adc2f8e7083e2`, branch `feat/loja-app-v5`, checkout autoritativo `C:/Users/Luiz/Documents/GitHub/MaWall`.

Snapshot de **36 arquivos** do diff UI integrado. A comparação prévia confirmou que todos os 36 blobs staged eram idênticos ao final3; somente App.tsx estava modificado fora do staging, com o SHA autorizado `d142a4900fb5d6455404efd05fc89f0181ebe0bac2dc394e34e35b2019cbea85`. O delta condiciona a nota compacta de retirada a `!tableSelected`, preservando a apresentação de TABLE. Não altera handlers, pagamento ou identidade.

Hash do conjunto: `cf8a2bfb1a7fa44bc1d99e463ca0b08653648977be96930c74e0d88774e5c7dc`.

- **Semgrep 1.162.0:** 27/27 TS/TSX cobertos em scannedPaths; 0 achados, 0 erros, exit 0. Canário positivo: 10 ocorrências nas 6 regras, exit 1 esperado. Negativo: 0, exit 0.
- **TruffleHog 3.95.2:** todos os 36 arquivos fornecidos ao scanner; 0 segredos, 0 erros, exit 0. Canário sintético nunca emitido detectado por `Github`, verified=false, exit 183 esperado. Negativo: 0, exit 0.
- **Freshness:** bytes, paths, regras e index inalterados durante os scans; snapshot íntegro. Os 9 CSS são cobertos pelo scanner de segredos, sem cobertura de linguagem nas regras Semgrep JS/TS.

Execução local isolada em namespace WSL user+network, sem rede externa. Semgrep usa somente regras locais, métricas e consultas de versão desativadas. TruffleHog usa no-verification/no-update/fail-on-scan-errors. Proveniência do arquivo oficial e equivalência do binário conferidas novamente. Não houve staging, commit, build, CUA, Railway, download ou mutação de produção nesta auditoria.

Os snapshots anteriores foram preservados. Todos os scans e canários foram executados novamente sobre o snapshot final4; não se reutilizou a aprovação anterior para os novos bytes. O root pode agora atualizar somente o staging de App.tsx, desde que seu conteúdo ainda corresponda ao SHA acima.

Recibos: `staged-final3-precheck.json`, `snapshot.json`, `delta-from-previous.json`, `semgrep-sanitized.json`, `secrets-sanitized.json`, `freshness-and-coverage.json`. Reprodução por `../scan-ui-final4-local.cjs`; o modo snapshot recusa sobrescrever prova existente. Saídas saneadas não guardam valores de segredos.

Limites: scan pontual do diff local, com seis regras SAST e detectores instalados. Não cobre histórico Git, dependências, auditoria integral, CI remoto, autorização em runtime, PSP ou produção. Nova mudança exige nova conferência de bytes e prova aplicável.
