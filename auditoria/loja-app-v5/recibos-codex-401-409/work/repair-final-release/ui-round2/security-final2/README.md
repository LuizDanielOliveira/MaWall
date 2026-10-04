# UI round 2 — segurança final do snapshot

**PASS_LOCAL**, freshness2026-10-01T04:47:02.384Z. HEAD `f394796ffe875050ef45f6826f1adc2f8e7083e2`, branch `feat/loja-app-v5`, checkout autoritativo `C:/Users/Luiz/Documents/GitHub/MaWall`.

Snapshot **34 arquivos** do diffUI integrado (32 modificados rastreados +2 novos revisados), incluindo a compactação final dos cupons e o agradecimento usando `branchLabel ?? name`. Hash:

`e6d4d32666deed17d715d7c34e6dcfc70dd831365b591d9293f03cd512781fb8`

- **Semgrep1.162.0:**25/25 TS/TSX efetivamente listados em scannedPaths,0 achados/0 erros, exit0. Canário positivo canônico detectou10 ocorrências nas6 regras, exit1 esperado; negativo0, exit0.
- **TruffleHog3.95.2:** snapshot completo fornecido ao filesystem scanner,0 segredos/0 erros, exit0. Canário sintético nunca emitido detectado pelo `Github`, verified=false, exit183 esperado; negativo0, exit0.
- **Freshness:** nenhum byte/path/rule mudou; cópias do snapshot íntegras e indexGit inalterado. Os9 CSS participam do scan de segredos, sem cobertura de linguagem pelas regrasSemgrep JS/TS.

Scanners isolados em namespaceWSL user+network, sem rede externa; Semgrep com regras locais, métricas/consulta de versãoOFF; TruffleHog com no-verification/no-update/fail-on-scan-errors. Archive oficial anteriormente verificado e equivalência do binárioTruffleHog conferidos novamente. Não houve staging, commit, build, CUA, Railway, download ou mutação de produção.

`security/` e `security-final/` foram preservados. `delta-from-previous.json` comprova que somente RateScreen mudou entre final e final2; o final anterior já incluía os quatro arquivos de compactação dos cupons. Todos os scans e canários deste diretório foram executados novamente; não reutilizamos os resultados anteriores para os bytes novos.

Recibos: `snapshot.json`, `semgrep-sanitized.json`, `secrets-sanitized.json`, `freshness-and-coverage.json`. Reprodução por `../scan-ui-final2-local.cjs`; o modo snapshot recusa sobrescrever prova existente. Saídas saneadas guardam local/detector/hash, sem valores de segredos.

Limites: varredura local pontual do diff, com seis regrasSAST e detectores instalados; não cobre históricoGit/dependências/auditoria integral, CI remoto, autorização emruntime ou PSP/produção. Mudança posterior exige nova conferência de bytes e nova prova aplicável; este recibo não é aprovação automática de outro commit.
