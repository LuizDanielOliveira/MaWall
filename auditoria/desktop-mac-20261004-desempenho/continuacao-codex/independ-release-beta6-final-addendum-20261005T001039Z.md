# Adendo independente: beta.6 e site Windows beta.5 / Mac beta.6

Registro 2026-10-05 00:10:39 UTC / 2026-10-04 21:10:39 BRT. Complementa independ-release-beta6-9c172354.md: os limites antigos de gate/build pendentes sao substituidos somente pelas provas novas abaixo. Nenhum teste, build, browser, app ou download integral foi executado por mim nesta revisao. Fontes nao foram editadas; este e um recibo novo untracked.

## Conclusao funcional e limite

Nao encontrei bloqueio funcional no release desktop **9c172354daf768d84479cbafa47c3f0c9e22308f**, nos dois pacotes Mac reais nem nos cinco arquivos finais do site descritos abaixo. Esta conclusao cobre o delta revisado, pacote/source local e vinculos de publicacao R2 existentes. Nao certifica instalacao/execucao em Mac fisico, Gatekeeper, assinatura comercial/notarizacao, impressao ou fluidez; deploy do site e verificacao de producao sao provas posteriores separadas.

Preflight primary: branch codex/desktop-beta6-20261004, SHA 9c, tracked clean. Diff contra origin/main 9b709a1ee69e8469e864204750e57322b4b818d7 continua EXATAMENTE package.json beta.5 -> beta.6 e sua assercao de versao. Desktop CJS, API, web, providers, financeiro, locks, toolchain, workflows e demais arvores permanecem identicos; este release nao integra a rodada 3 nem demonstra ganho de desempenho.

## Gate e pacote real Mac

Gate meta lida agora: complete=true, exit=0, fim **00:02:07.017Z**, before=after 9c, trackedAtEnd vazio, Node22.23.3/pnpm11.26.0. Coordenador informou todos os 53 passos aprovados; a meta confirma conclusao/HEAD/exit, nao enumera os passos.

Li integralmente artifact-internals.json e local-release-receipt.json do run **macos-20261004-210602-03841ec59ccf4330a18220d59a6daa53**. Ambos aprovados, source exato 9c; verifiedAt **00:07:06.354936Z**, completedAt **00:07:06.628192Z**. O verificador lido estaticamente exige fonte limpa e SHA antes/depois, re-hash integral do ZIP antes/depois, arquitetura real dos headers Mach-O, plist, ASAR/package interno e igualdade literal dos dois CJS com a fonte congelada.

| Pacote real | Bytes | SHA-256 |
|---|---:|---|
| ARM64 beta.6 | 130114438 | 90ffe771e69af1f2a02b41e66f21cd8b3ab76d250966ef29e28f1a05f5433900 |
| Intel x64 beta.6 | 135723866 | bd970462ce06ae6eaeecbd90bec4cc9217c14f827b1e56f6253b93112051fad0 |

Cada pacote: 13 Mach-O exclusivamente da arquitetura correspondente, 603 entradas, 14 links, 9 bundles e 248 recursos conferidos. CFBundleIdentifier com.mawall.desktop, executable MaWall, CFBundleShortVersionString e CFBundleVersion **0.1.0-beta.6**, minimo13.0. ASAR interno beta.6; integrity header SHA 9b42dd2941f88cef368d58d2dfd8459da1d304a84ae9b196b2dd2674eadb0e70. main.cjs SHA b28ed4767fb4776489ff711076dc9b80ca6f9a55cb6669f9b3b95f3b88db5ec6 e quit-guard.cjs SHA 8d74db59c3b4a516084386decd5c5703a890a2e61feb6a60070c393c023aaacb, iguais aos CJS protegidos, ja presentes nos ZIPs beta.5 locais/preservados conforme recibo anterior.

Builder novo lido: Node22.23.3/Electron44.4.4/electron-builder26.16.1, imagem digest e lock SHA924c74563355a8612ed477a010418efbca3929d9f85733abd0bd8af02081e34a corretos. Fuses runAsNode/NodeOptions/inspect desligados e AsarIntegrity/OnlyLoadAsar ligados (0/0/0/1/1). Assinatura ad-hoc registra somente o CMS vazio conhecido; nao equivale a assinatura comercial/Gatekeeper. Desktop log do run:149/149, zero fail/skips. Nao repeti verificacao do ZIP ou assinaturas: essas medidas sao do builder/verificador executados pelo coordenador.

Hashes pequenos recalculados nesta revisao:
- artifact-internals.json: 3c8bccb521812c1f9c4c01f9444dc71ed675411959840acd75c4a6a0a41c1ea5
- local-release-receipt.json: efae14c5f9946ec22193ad59d0e3c20f466d0ed8265adcab9e366453c5cf1134
- macos-build.json: 2546eca5462ae2ceb638d25f374b1dfc4b5e4c3323a53074a0a3b8f480ce0b1f
- macos-release.json: 3d78876f6ea5083e35512b8d4fc3796ba7d391576f4002bd5f053ce8472c8493

## Publicacao R2 real

Li r2-macos-beta6-publish-run1.json completo. complete=true, source9c e internals acima vinculados. Cada URL versionada foi baixada integralmente pelo coordenador: HTTP200/bytes/SHA iguais ao local em **00:07:47.920Z ARM** e **00:08:03.772Z x64**. Fonte local depois continuou com os mesmos hashes. Manifesto latest 833 bytes foi publicado somente depois dos dois artefatos; HTTP200/hash confirmado em **00:08:06.557Z**. Publicacao usa um escritor coordenado e ausencia autenticada previa; recibo distingue explicitamente que PUT nao tem If-None-Match atomico.

r2-macos-beta6-publish-run1.json SHA recalculado **c2e00bb0eff1e9afd8a5553eea5efec00ecd7c352de48097d78bf50ece06d56f**. Manifesto publicado SHA recalculado **96f2e902cb8341e2b2792778458f3f302acae092f81cd0024e8ba62947314eca**, igual a sua publicProof. Windows beta.5 preserva a prova publica anterior e seu instalador de120374279 bytes/SHA cb4fe66df54d3840209d45103298ca7ea89a7806195abcc69a787b3ceb0378a6.

## Site final: cinco arquivos

Preflight siteMaWall: branch codex/installers-beta5-beta6-20261004, base HEAD/origin-main **99910350d7372602038b56f68d36a557b156b5ce**, cinco tracked diffs. Li deltas finais e conferi semanticamente os sete campos Mac de cada arquitetura contra o manifesto publicado (versao, publishedAt, signed, nome, URL, bytes e SHA): todos iguais.

baixar.html/baixar.json/vercel.json sao o mesmo snapshot revisado anteriormente: Windows5/Mac6, valores reais e comandos de hash corretos, minimoMac13 e signed=false, 11 rotas download sem duplicadas e todas temporarias. Win3/Mac4/Mac5 historicos continuam intactos; headers/CSP/noindex/API/contact nao mudam.

index.html muda somente quatro cachebusters **20260904-1559 -> 20261004-2109** nas mesmas referencias CSS/JS e noscript. Nao ha diff em assets/css/site.min.css ou assets/js/site.min.js nem mudanca no CSS inline. A quinta fonte e tests/site-contract.test.mjs: **uma linha509** remove o override publishedAt antigo de25/09 do winManifest, preservando schema1 e release.windows real. A assercao deepEqual permanece; casos invalidos, data futura, placeholders/host/nome/versao/arquitetura e isolamento cruzado Win/Mac continuam intactos. E uma correcao da fixture para a data real da beta.5, sem relaxar o resultado esperado.

O coordenador informou run1 com unico fail34 decorrente desse override. Nao li um recibo run1 nesta etapa nem o sobrescrevi. Li o run2 real: **54 testes/54pass/0fail/0skip/0cancelled**, duracao191.0624ms. Log site-beta5-beta6-tests-run2.log11549 bytes, SHA recalculado **0f9a014d7d9e9114cef426cab797dfdf4cc845bcabcab0d0ea2dd420fa2d2c6a**.

| Arquivo final | SHA-256 recalculado |
|---|---|
| baixar.html | 584b920fbd67b75177d7ceaffe118ea4548aca99b58b97c933c870782a567b37 |
| baixar.json | 1dc057dfd43a48743d6bd60101660562b9cc6aa72db755556b503e80a143d622 |
| vercel.json | 38cd6f895f35bc92dae54e04f111f575481166cebdc45a0b375bfac21137b85c |
| index.html | 5281defc6db46a56c8c1086b0bbc47c787090172cfbf41bd2a9c6e4c901bceaf |
| tests/site-contract.test.mjs | 0eea003b0dd53a236b31c0434c872157816936e244f175a35cbfec99b969a15d |

Esta e aprovacao funcional do snapshot; commit/merge/deploy, Actions desativadas e prova do site/Railway em producao devem ter seus proprios recibos atuais. Nao ha aprovacao de fluidez, Mac real ou da rodada3 a partir desta publicacao de instaladores.

