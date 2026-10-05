# Provas do fechamento — 04/10/2026

Release MaWall #418: merge 8ccb11950948ded585c6463a39f7394ba26ed386, árvore igual ao candidato 9c172354daf768d84479cbafa47c3f0c9e22308f que passou 53/53. Site #4: merge 7982bfb078e2ee8e53be9e493fe5296ba1f63c1d, árvore igual a 22eefa7; build e 54/54 contratos locais. Actions desativadas.

## Receipts versionados

- `gate-desktop-beta6-9c172354.meta.json`: início/fim, toolchain pinada, exit0, HEAD igual, tracked tree limpo. Log integral local `gate-desktop-beta6-9c172354.log` contém as53 etapas.
- `r2-windows-beta5-publish-run2.json`: arquivo Windows real, publicação somente depois de ausência autenticada, download integral SHA/bytes e latest verificado. Lista de evidência preserva dois quits aprovados e loading inconclusivo.
- `r2-macos-beta6-publish-run1.json`: doisZIPs reais, hash de source/internals/build, download integral público200/SHA/bytes, latest completo e manifesto real.
- `published-windows-0.1.0-beta.5-2026-10-04T23-26-45-387Z-42208.json` e `published-macos-0.1.0-beta.6-2026-10-05T00-07-30-147Z-37412.json`: dados publicados usados literalmente no site.
- `desktop-release-results/macos-20261004-210602-03841ec59ccf4330a18220d59a6daa53/artifact-internals.json`: versões internas/plist/min13, ASAR/source, arquiteturas13Mach-O e14links porZIP.
- `desktop-release-results/macos-20261004-210602-03841ec59ccf4330a18220d59a6daa53/local-release-receipt.json`: package/149testes/build e verificação local, sem alegar instalação ou execução física.
- `independ-release-beta6-final-addendum-20261005T001039Z.md`: revisão independente local/publicaçãoR2/fivefiles site, preserva limites hardware/fluidez.
- `production-watch-post-pr418-2110.md`: Railway latest8ccbSKIPPED/effectiveD706SUCCESS, readiness público/Actionsfalse, canário anterior declarado.
- `site-beta5-beta6-live-run1.json`: site em produção às 21:12 BRT, manifesto exato HTTP 200, página 200, três redirects 307 reais e raiz do vigia 404. Deploy Vercel Production 6848662155 success às 21:11:11 BRT (00:11:11 UTC), SHA 7982bfb, descrição “Deployment has completed”.
- `watchdog-roster-8ccb1195.txt`: scriptcanônico prova expectativasAPI/web/menuD706 para globalrelease8ccb.

- `production-watch-final-2117.md`: nova leitura dos sete serviços e readiness às 21:17, todos saudáveis, com Actions ainda desativadas. Canário recebido continua anterior ao merge; pós-release não certificado.

- `canary-post-release-2118.md`: ciclo novo HEALTHY às 21:18:04 BRT, posterior ao merge/vigia, duração 1310 ms; consulta às 21:18:53–55 e recibo salvo às 21:19:11. Resolve a falta de ciclo novo na leitura anterior.

## Limites reais

Windows loading não certificado; NSIS instalado no Windows/registro não foi testado. Mac beta.6 recompila código já presente em beta.5, não adiciona otimização da web. Mac físico/Gatekeeper/Brave/Radeon/impressão/cartão não testados. Rodada3 ainda reprovada nos budgets de tema e latência de navegação, conforme documento decontinuação. Dadosraw e tracesGB permanecem locais; não se descartaram FAILs nem se repinaram baselines.

Vigia publicado às 00:09:09 UTC, versão 40116c37-d095-4785-b786-131875170653, deployment 854a0512-0d9f-4a1c-9670-3164c2860acb, tráfego 100%. Tag 8ccb e roster exato conferidos pela CLI. Raiz 404 sozinha não comprova tag. A observação final pós-ciclo será adicionada se recebida antes do prazo 21:19:45 BRT.
