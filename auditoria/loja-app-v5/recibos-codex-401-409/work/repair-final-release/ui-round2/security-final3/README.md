# UI round 2 — segurança final do snapshot 3

**PASS_LOCAL**, freshness 2026-10-01T04:53:18.800Z. HEAD `f394796ffe875050ef45f6826f1adc2f8e7083e2`, branch `feat/loja-app-v5`, checkout autoritativo `C:/Users/Luiz/Documents/GitHub/MaWall`.

Snapshot de **36 arquivos** do diff UI integrado (34 modificados rastreados e 2 novos revisados), incluindo a remoção do parallax da capa, endereço compacto da home, compactação dos cupons e agradecimento por filial. Hash:

`c5c1646aba255899b6d9ec6282e8165beeeaf658bf5175405e62315dd08c4e19`

- **Semgrep 1.162.0:** 27/27 TS/TSX efetivamente listados em scannedPaths, 0 achados/0 erros, exit 0. Canário positivo canônico: 10 ocorrências nas 6 regras, exit 1 esperado; negativo: 0, exit 0.
- **TruffleHog 3.95.2:** snapshot completo fornecido ao filesystem scanner, 0 segredos/0 erros, exit 0. Canário sintético nunca emitido detectado por `Github`, verified=false, exit 183 esperado; negativo: 0, exit 0.
- **Freshness:** nenhum byte, caminho ou regra mudou; cópias do snapshot íntegras e index Git inalterado. Os 9 CSS participam do scan de segredos, sem cobertura de linguagem pelas regras Semgrep JS/TS.

Scanners isolados em namespace WSL user+network, sem rede externa. Semgrep usou regras locais, métricas e consulta de versão desativadas; TruffleHog usou no-verification/no-update/fail-on-scan-errors. O arquivo oficial do scanner e a equivalência do binário TruffleHog foram conferidos novamente. Não houve staging, commit, build, CUA, Railway, download ou mutação de produção nesta auditoria.

Os diretórios `security/`, `security-final/` e `security-final2/` foram preservados. `delta-from-previous.json` registra 2 adições ao recorte e 7 arquivos com bytes novos desde final2. Todos os scans e canários foram executados novamente sobre este snapshot; resultados anteriores não foram reutilizados para os novos bytes.

Recibos: `snapshot.json`, `semgrep-sanitized.json`, `secrets-sanitized.json`, `freshness-and-coverage.json`. Reprodução por `../scan-ui-final3-local.cjs`; o modo snapshot recusa sobrescrever prova existente. Saídas saneadas guardam local, detector e hash, sem valores de segredos.

Limites: varredura local pontual do diff, com seis regras SAST e detectores instalados. Não cobre histórico Git, dependências, auditoria integral, CI remoto, autorização em runtime ou PSP/produção. Mudança posterior exige nova conferência de bytes e nova prova aplicável; este recibo não aprova automaticamente outro commit.
