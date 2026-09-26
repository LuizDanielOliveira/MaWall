# Verdade do programa — ponto de entrada único

> Projeção conservadora do Git, gerada por `scripts/project-program-truth.mjs`.
> O Git decide o candidato; checks exact-SHA provam o código. O Control Plane v4
> não está disponível nem versionado nesta reancoragem.

```yaml
baseline_sha: 6dfcae9271d515e532e73ec30d98add7d90fc4b2
generated_at: 2026-09-26
p0_total: 26
p0_open: 26
```

| Fonte                                                                   | Estado em 26/09/2026                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| ----------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Candidato reancorado                                                    | `6dfcae9271d515e532e73ec30d98add7d90fc4b2`, `main`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| Control Plane v4                                                        | indisponível e não versionado; nenhuma contagem viva promovida                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| Pacote v3                                                               | externo, sem Git e parcial; `MANIFEST.sha256` cobre 105 de 1.422 arquivos                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| Histórico: CI exact-main                                                | [run 33523702806](https://github.com/LuizDanielOliveira/MaWall/actions/runs/33523702806) falhou; Chromium foi `skipped` (SHA `7bbdf62f`, Δ444)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| Histórico: segurança exact-main                                         | [run 33523702811](https://github.com/LuizDanielOliveira/MaWall/actions/runs/33523702811): somente Portable Semgrep comprovado; demais partes não comprovadas (SHA `7bbdf62f`, Δ444)                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| Pagamento real: cartão e Pix observados na #305                         | A #305 registra uma compra real de cartão com identidade, recebedor, BRL e valor correspondentes, cobrança SETTLED, conta PAID e pedido liberado. Não homologa todos os emissores, 3DS, estornos ou chargebacks. (SHA `377b131f`, Δ201)                                                                                                                                                                                                                                                                                                                                                                                                                        |
| Histórico: primeiro backup produtivo restaurado em PostgreSQL local     | Restauração efetiva do backup selecionado, RTO do motor de 136,21 s e RPO observado de 23,74 h. Não inclui aplicação restaurada ou recuperação Railway. (SHA `ec5d8869`, Δ190)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| Histórico: estorno inicialmente sem confirmação externa                 | Na primeira tentativa, a confirmação externa não existia e HTTP 500 não significava devolução. O resultado original permanece preservado; a retomada posterior com a mesma intenção/chave é uma prova separada abaixo. (SHA `79f462a7`, Δ188)                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Histórico 41105334: preflight oficial                                   | Execução na branch main e SHA exato. Inventário stale, manifests e catálogo de variáveis divergentes; release:verify não foi certificado. (SHA `41105334`, Δ141)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Histórico 41105334: CI oficial                                          | Consulta gh run list no SHA congelado; indisponibilidade permanece explícita e sem alteração de cobrança. (SHA `41105334`, Δ141)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Histórico 41105334: frota e schema autenticados                         | Snapshot somente leitura, coletado após o candidato. Não é receipt de promoção nem prova financeira/recuperação; os SHAs reais de cada serviço estão preservados. (SHA `41105334`, Δ141)                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| Salão 3D: contratos locais anteriores ao merge                          | Build, lint, bundle, baseline de segurança e navegador local. Evidência registrada no SHA filho anterior ao merge, sem alegar execução completa no candidato final. (SHA `2099d983`, Δ142)                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| Histórico 41105334: manifestos e presença de três backups               | 1 LIST, 3 GETs de manifestos e 6 HEADs, sem download de dump ou restore nessa inspeção. Todos os backups eram anteriores às três migrations novas. A recuperação posterior de um deles até schema 254, com API isolada, está registrada separadamente. (SHA `41105334`, Δ141)                                                                                                                                                                                                                                                                                                                                                                                  |
| Monitor sintético: recuperação e dois ciclos naturais                   | SuperAdmin/MFA reativou somente o tenant interno. Dois tickets CASH_ON_DELIVERY cancelados foram conferidos em consulta READ ONLY. Há recibo técnico Discord, sem reconhecimento humano comprovado; não é prova do código d003aede. (SHA `7be9f5b2`, Δ147)                                                                                                                                                                                                                                                                                                                                                                                                     |
| Histórico 22/09: estorno sandbox e recuperação do domínio local         | Mesma intenção/chave, sem nova cobrança. Serviços reais sobre PostgreSQL descartável recuperaram via GET do PSP uma fixture local de liquidação reconstruída; replay não duplicou reversão. Endpoint, worker e webhook produtivos e dinheiro real não foram certificados. (SHA `41105334`, Δ141)                                                                                                                                                                                                                                                                                                                                                               |
| Backup restaurado, upgrade 254 e leitura pela API isolada               | Backup de 22/09 restaurado localmente; aplicação exportada de 41105334, role SELECT_ONLY e integrações/jobs off. Cardápio com 4 categorias/8 itens reconciliados. RTO do motor 115,77 s e RPO 11,60 h; não é recuperação de infraestrutura, chaves, jobs ou validação da alteração de mapas. (SHA `41105334`, Δ141)                                                                                                                                                                                                                                                                                                                                            |
| Mapas e endereços: validação local antes do merge 311                   | Provas coletadas nos commits de implementação e repetidas conforme correções: build/2861 contratos web/typecheck/lint finais após tokens. Mapbox real em prévias com API fictícia, claros/escuros e 390 px; sem afirmar rodada integral única no SHA do merge, aparelho físico ou nova cobrança. (SHA `a42b191d`, Δ128)                                                                                                                                                                                                                                                                                                                                        |
| Histórico d003aede: merge 311                                           | O novo candidato incorpora mapas, precisão e as provas operacionais delimitadas. O histórico 411 permanece preservado; publicação e inventário próprios agora estão registrados abaixo, mantendo as limitações de promoção. (SHA `d003aede`, Δ126)                                                                                                                                                                                                                                                                                                                                                                                                             |
| Histórico d003aede: CI oficial                                          | Consulta gh run list no SHA exato confirmou três falhas de inicialização. Não foram convertidas em PASS nem substituídas silenciosamente pela validação local. (SHA `d003aede`, Δ126)                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| Histórico d003aede: frota e schema autenticados                         | Leitura autenticada, sem mutação: os cinco processos API/workers apresentaram fingerprint sha256:140bd065a03af211 e TENANT_GUARD_MODE=enforce. Os 254 checksums correspondem ao git (247 LF e sete CRLF). O snapshot não certifica todas as jornadas, drift físico PostgreSQL ou promoção. (SHA `d003aede`, Δ126)                                                                                                                                                                                                                                                                                                                                              |
| Histórico d003aede: inventário com vínculo válido e nove findings       | Coletor a125ef7a para candidato d003aede; hash d80f5ccbc88aaa12c2769b2fd0776c72c90d0bb8271959a88a72edf94802a411. Sete alvos antigos observados como redeployable não são rollback executado. Mantidos NO_GO, promotionEligible=false, cinco códigos bloqueantes e waivers vazios. (SHA `d003aede`, Δ126)                                                                                                                                                                                                                                                                                                                                                       |
| Histórico d003aede: identidade e ciclo natural do watchdog              | Worker version 9fe6d007-cb41-4f19-999f-80cf9243af1f, publicação 21:58 UTC e ciclo natural 22:00:15.536 UTC. Recibo Discord DELIVERED técnico. Oito estados saudáveis lidos às 22:06–22:07, mas api-live/api-ready conservavam 21:45 por persistência horária. Não é prova posterior à tolerância de 20 minutos nem reconhecimento humano. (SHA `d003aede`, Δ126)                                                                                                                                                                                                                                                                                               |
| Backup nativo 254 e API d003aede restaurada localmente                  | Backup extraordinário produzido pelo serviço Railway no SHA 4a38744e; API local exportada de d003aede. Preparação até cleanup 141,93 s, sem build prévio/recuperação Railway; idade do backup manual 0,04 h não define RPO garantido. Role SELECT_ONLY, integrações/jobs off, egress bloqueado e cleanup concluído. Não fecha failover, rollback ou três novos ciclos naturais. (SHA `d003aede`, Δ126)                                                                                                                                                                                                                                                         |
| Provas operacionais incorporadas: merge 310                             | Documentação, inventário, recuperação local, monitor e avaliação da homologação iFood incorporados. Cada prova preserva seu SHA e fronteira; o merge não fecha o gate comercial. (SHA `c892da71`, Δ114)                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| Preflight e verify oficiais em c892da71                                 | Main limpa, Node 22.23.2 e pnpm 11.26.0. Identidade, toolchain, worktree e manifesto passaram. Política reportou 28 findings em 17 de 66 migrations desde 1dcb53ba (14 enum, três drop constraint, nove escritas de dados, duas procedures). Exigência formal de revisão, não 28 bugs produtivos; não é execução em 3cfcb5cb. (SHA `c892da71`, Δ114)                                                                                                                                                                                                                                                                                                           |
| Portal Agora: implementação e validação local composta                  | Implementação anterior à #312, com ensaios na branch de trabalho e após integração da main. Retorno inline, próxima parada e entregas relatadas conferidos em 320/336/390/430 px, conforme cenários claros/escuros do relatório. Não é uma suíte integral rodada no merge nem prova em celular físico ou produção. (SHA `62032190`, Δ125)                                                                                                                                                                                                                                                                                                                      |
| Candidato 3cfcb5cb: merge 312 e publicação do portal                    | A publicação do portal foi confirmada; checagem estrita das duas origens passou e a distribuição dos artefatos é consistente com os insumos. Cinco processos backend mantêm schema/fingerprint e enforce alinhados. Essa identidade não comprova todas as jornadas operacionais do candidato. (SHA `3cfcb5cb`, Δ111)                                                                                                                                                                                                                                                                                                                                           |
| Candidato 3cfcb5cb: CI oficial                                          | GitHub Actions indisponível por orçamento, restrição aceita pelo titular. Não houve assinatura, compra de orçamento, waiver ou substituição dos resultados oficiais por testes locais. (SHA `3cfcb5cb`, Δ111)                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Inventário 3cfcb5cb: vínculo válido, completude parcial                 | Hash 15f559ed825d65ee3692fe2f92d5985ff90f56bc556abd444f817c40605e03b1. Histórico d003aede preservado com hash d80f5ccb. Sete alvos canRedeploy=true, incluindo cardápio anterior d003aede; nenhum rollback Railway executado. NO_GO, promotionEligible=false, cinco códigos bloqueantes e waivers vazios. (SHA `3cfcb5cb`, Δ111)                                                                                                                                                                                                                                                                                                                               |
| Watchdog 3cfcb5cb: publicação com roster explícito                      | Versão 500859c9-826b-4b5d-971e-07c7b6d9dad6, deployment 9248a937-81df-461e-8c3e-58102356bf7e; API/painel d003aede e cardápio 3cfcb5cb. Bindings preservados e zero cron/alerta manual ou escrita KV. O novo ciclo natural não foi observado nesse registro; o ciclo anterior de 22:00 continua histórico. (SHA `3cfcb5cb`, Δ111)                                                                                                                                                                                                                                                                                                                               |
| Medidor PUB-03: correção local posterior à publicação 3cfcb5cb          | Ensaio posterior à publicação 3cfcb5cb, sobre artefato local construído em 62f2760d mais diff do medidor: 0 fechado → 1 aberto → 0 recolhido, sem obstrução e CLS 0. Baseline/CSS/checkout intactos; sem declarar CI ou prova financeira/produção. (SHA `a7e507d5`, Δ110)                                                                                                                                                                                                                                                                                                                                                                                      |
| Histórico 3cfcb5cb: leitura anterior à recuperação natural do menu      | Os estados comparavam o cardápio publicado com a expectativa antiga d003aede. Essa leitura não foi apagada nem reinterpretada como PASS; a recuperação natural aparece em observação separada abaixo. Não representa duas falhas novas executadas às 22:43. (SHA `3cfcb5cb`, Δ111)                                                                                                                                                                                                                                                                                                                                                                             |
| Watchdog 3cfcb5cb: recuperação natural observada às 22:45               | First-seen do roster às 22:35:09.277; fechamento da leitura às 22:45:36.750. Duas verificações do menu novas em 3cfcb5cb. As quatro identidades de API/painel d003aede permaneciam persistidas às 22:00, e api-live/api-ready às 21:45: não são oito probes novos. Tolerância de 20 minutos não expirada, allIdentityChecksObservedAfterGrace=false. Último recibo Discord técnico às 22:00, sem novo alerta necessário ou reconhecimento humano; zero cron/alerta manual ou escrita KV. (SHA `3cfcb5cb`, Δ111)                                                                                                                                                |
| Estorno real de cartão: confirmação produtiva em 23/09                  | Solicitado pelo titular na UI normal; confirmado às 02:54:47.439 UTC. GET ao PSP e READ ONLY posterior validaram 100 centavos, live_mode e identidade. A prova cobre UI/API/worker d003aede; não certifica 3DS, chargeback ou crédito final na fatura. (SHA `d003aede`, Δ126)                                                                                                                                                                                                                                                                                                                                                                                  |
| Rollback de builds locais sobre restauração sintética 254               | PostgreSQL 18 isolado, leituras restritas, proteções de rede do instrumento e cleanup confirmado. Total 175,365 s, dump+restore 4,325 s. Não é rollback de imagem/roteamento Railway, retomada de workers ou RTO/RPO da frota; o backup produtivo 439 indicadores é outra prova. (SHA `d003aede`, Δ126)                                                                                                                                                                                                                                                                                                                                                        |
| Checkout móvel: falhas e recuperação com servidor simulado              | Artefatos locais reais, API/SDK fictícios e viewports 320–430 px: recusa→Pix, resposta perdida/replay, reload e rede lenta/altura reduzida preservaram chave/snapshot e um pedido no servidor simulado. Não comprova aparelho físico, IME, Safari/iOS, GPS ou transação produtiva. (SHA `0fa03745`, Δ106)                                                                                                                                                                                                                                                                                                                                                      |
| Watchdog 3cfcb5cb: observação posterior à tolerância em 23/09           | Todos os timestamps de identidade eram posteriores à tolerância, no roster API/painel d003aede e menu 3cfcb5cb. Somente leitura; zero cron/alerta manual ou escrita KV. Não há reconhecimento humano comprovado nem prova do novo roster cea8e2c8. (SHA `3cfcb5cb`, Δ111)                                                                                                                                                                                                                                                                                                                                                                                      |
| Integração #314 em 23/09: seis deployments confirmados                  | API/painel/quatro workers com deployment SUCCESS; menu preservado em 3cfcb5cb por insumos inalterados. UI de estorno conferida. Fleet 503 de 03:36 preservado; leitura posterior de 03:38:28 passou com cinco membros cea8e2c8 e a sonda strict passou às 03:38:52. Inventário tem binding válido/nove findings; watchdog after-grace e gates formais seguem pendentes, NO_GO/false preservados. (SHA `cea8e2c8`, Δ98)                                                                                                                                                                                                                                         |
| CI oficial cea8e2c8: indisponibilidade após o merge #314                | O titular mantém Actions sem pagamento por enquanto. Os resultados locais e o merge autorizado não substituem o gate formal nem constituem waiver. (SHA `cea8e2c8`, Δ98)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| Três backups diários históricos: restauração profunda local em 23/09    | SHA identifica o checkout do executor; backups de 20–22/09 foram produzidos por 4a38744e. Manifestos/dumps cifrados e claros, catálogo, sentinelas e fingerprints conferidos; três clusters removidos. Supera HEAD/manifestos apenas para esses IDs. Não houve upgrade, aplicação, conexão à origem, escrita remota, atestação do cron ou RTO/RPO integral. (SHA `cea8e2c8`, Δ98)                                                                                                                                                                                                                                                                              |
| Interface de estorno em produção: publicação cea8e2c8                   | A primeira recarga manteve o shell PWA anterior; a segunda, após atualização natural do service worker, carregou o bundle atual e exibiu o resultado persistido do estorno real anterior. Captura SETTLED preservada, ação de novo estorno ausente, sem limpar sessão/storage. Não é nova transação nem leitura da fatura do comprador. (SHA `cea8e2c8`, Δ98)                                                                                                                                                                                                                                                                                                  |
| Snapshot cea8e2c8 às 03:36 UTC: identidade e schema, fleet 503          | 254 checksums correspondentes (247 LF/sete CRLF), zero migrations pendentes, head/fingerprint alinhados. Fleet listou seis membros, com outbound cea8e2c8 e d003aede coexistentes. Falha preservada; não é health PASS, prova de drift físico ou promoção. (SHA `cea8e2c8`, Δ98)                                                                                                                                                                                                                                                                                                                                                                               |
| Inventário cea8e2c8: renovação e binding em 23/09                       | Hash 6f305e5746264639313c7dcb55e2c334296e53698fc3d03bd9b2fde294655fed. Volume retido sem proprietário preservado nominalmente com finding, sem waiver. Sete alvos anteriores d003aede canRedeploy=true; rollback produtivo não executado. NO_GO/false e cinco códigos bloqueantes permanecem. (SHA `cea8e2c8`, Δ98)                                                                                                                                                                                                                                                                                                                                            |
| Watchdog cea8e2c8: publicação do novo roster                            | Versão 3e25c3cc-21bc-474d-81ba-910707027e71, publicada às 03:30:56.992 UTC, API/painel cea8e2c8 e menu 3cfcb5cb. Bindings preservados; zero cron/alerta manual e zero escrita KV. A prova after-grace do roster anterior não certifica este novo ciclo. (SHA `cea8e2c8`, Δ98)                                                                                                                                                                                                                                                                                                                                                                                  |
| Watchdog cea8e2c8: primeira observação anterior à tolerância            | First-seen às 03:35:09.281; tolerância até 03:55:09.281. api-fleet guarda HTTP_UNAVAILABLE de 03:35 e o painel guarda RELEASE_IDENTITY_DIVERGED de 03:30, anterior à publicação. Não são novas falhas às 03:38. Recibo técnico Discord de 03:35; sem reconhecimento humano, cron/alerta manual ou escrita KV. (SHA `cea8e2c8`, Δ98)                                                                                                                                                                                                                                                                                                                            |
| Frota cea8e2c8: recuperação observada às 03:38:28 UTC                   | API, critical, outbound, analytics e Kafka consumer alinhados em commit, head 20260922121000_retention_personal_classes, fingerprint sha256:140bd065a03af211 e tenant guard enforce. A leitura anterior 503 permanece histórica. GET somente, sem escrita produtiva ou acesso ao banco de origem; não certifica todas as jornadas ou recuperação de desastre. (SHA `cea8e2c8`, Δ98)                                                                                                                                                                                                                                                                            |
| Publicação cea8e2c8: sonda oficial strict e identidade complementar     | scripts/check-published-sha.mjs --strict --timeout=15000 no modo oficial por watchPatterns, sem exigir igualdade global de SHA. Insumos dos dois frontends conferidos contra o checkout e cinco membros backend em cea8e2c8; menu 3cfcb5cb esperado. Não é CI, receipt de promoção ou prova after-grace do watchdog. (SHA `cea8e2c8`, Δ98)                                                                                                                                                                                                                                                                                                                     |
| Watchdog cea8e2c8: recuperação natural de api-fleet às 03:40 UTC        | api-fleet recuperou às 03:40:09.259 pelo ciclo natural; allIdentityChecksMatchRelease=true. Os dois checks do painel ainda guardavam falhas de identidade de 03:30, anteriores à publicação. allEightChecksHealthy=false; a tolerância até 03:55:09 não venceu e after-grace=false. Nenhum cron/alerta manual, escrita KV ou reconhecimento humano comprovado. (SHA `cea8e2c8`, Δ98)                                                                                                                                                                                                                                                                           |
| Convergência de migrations com fallback publicado 6d720b20              | SHA identifica o fallback realmente exportado. Vinte findings de 13 migrations só fecham com o contexto verificado: target exato, mesmo schema/histórico/lockfile, deployment observado e hashes. Dois migrate deploy não reaplicaram preferências, permissões ou liberação de ticket. Não é reversão histórica, imagem Railway ou preflight do candidato final. (SHA `6d720b20`, Δ81)                                                                                                                                                                                                                                                                         |
| Roster autenticado 6d720b20 às 08:57 UTC                                | Hash sha256:8d49d590693f7d33e996e505c59caa6bb6699e8785b9541d6c7b39f4c10279b9 vinculado ao manifesto. Ambos os alvos de rollback são currentDeployment 6d720b20. Nomes de capacidades inventariados não provam seus valores. SHAs auxiliares, rollback do sintético e volume retido continuam explícitos. (SHA `6d720b20`, Δ81)                                                                                                                                                                                                                                                                                                                                 |
| Watchdog 6d720b20 após a tolerância                                     | API/painel 6d720b20, menu 3cfcb5cb. Onze leituras KV, zero escritas/cron/alerta manual. DELIVERED no Discord é confirmação técnica e não reconhecimento humano. Prova da base publicada, sem certificação da continuação ainda não publicada. (SHA `6d720b20`, Δ81)                                                                                                                                                                                                                                                                                                                                                                                            |
| Sintético natural observado às 09:00 UTC                                | SHA da linha é a base da aplicação observada; o executável do monitor continua 7be9f5b no deployment SUCCESS, posteriores SKIPPED. O contrato inclui acompanhamento/cancelamento/heartbeat. Observador não criou pedidos; jornadas de pagamento na entrega não provam cobrança online ou browser. (SHA `6d720b20`, Δ81)                                                                                                                                                                                                                                                                                                                                        |
| Backup schema 256 e recuperação isolada da base 6d720b20                | Backup existente 06:20:12 UTC do produtor 4a38744e; origem do disparo não atestada pelo manifesto. Aplicação exportada de 6d720b20 com dependências locais, não imagem Railway. Restore 89,52 s, preparação→smoke 189,03 s, cleanup concluído em 191,31 s e idade 2,67 h. Exclui failover, Kafka, Redis/chaves produtivos e RTO/RPO integral. (SHA `6d720b20`, Δ81)                                                                                                                                                                                                                                                                                            |
| Pagamentos reais existentes reconfirmados por leitura às 08:25–08:30    | SHA identifica a base da inspeção, não o SHA histórico de criação dessas transações. Não houve nova compra/refund. Uma intenção SUCCEEDED/REFUNDED e uma compensação confirmadas. Reconcile natural executado; nenhum refund devido naquele ciclo. Nove intents produtivos DEAD_LETTER e DLQ geral não foram tratados por esta leitura. (SHA `6d720b20`, Δ81)                                                                                                                                                                                                                                                                                                  |
| Recuperação de disputa conhecida sem callback final — continuação local | SHA é a base 6d720b20, não a correção final publicada. O recibo marca sourceWorkingTree e fixa hashes do código ensaiado. Provedores simulados; callback final perdido, repetição e avanço justo do lote testados. Não descobre disputa sem notificação inicial nem prova 3DS, recusa, refund Pix, disputa PSP ou D+1 reais. (SHA `6d720b20`, Δ81)                                                                                                                                                                                                                                                                                                             |
| Recuperação do checkout após resposta perdida — Chromium local          | SHA é a base do build em working tree, com hash do HTML e harness. Pix por tentativa/recarga e cartão por recarga; token não persistido/reenviado, storage não apagado. Backend e PSP controlados. Não certifica celular físico, Safari, rádio, teclado ou compra produtiva. (SHA `6d720b20`, Δ81)                                                                                                                                                                                                                                                                                                                                                             |
| Onboarding iFood gerenciado — autoridade e concorrência locais          | SHA é a base do código sob revisão, sem declaração de publicação. Uma secret.sealed, resposta sem segredo, UUID normalizado, retry PAUSED preservado. Zero grant, comando ou sync. Credenciais sintéticas e nenhuma chamada iFood; não comprova aprovação do aplicativo, merchant autorizado ou posse da loja. (SHA `6d720b20`, Δ81)                                                                                                                                                                                                                                                                                                                           |
| Interface de onboarding iFood — continuação local                       | SHA é a base do working tree. Navegador embutido 1280×720 escuro e 768×1024 claro/escuro, com API fictícia, sem sobreposição observada. Wizard preserva dados ao voltar e não exibe segredo. Piloto Orders oferece atalho apenas com order.view. O titular relatou compra normal em iPhone 12/Safari, sem ensaio de perda de conexão; não há matriz física completa nem ativação iFood comprovada. (SHA `6d720b20`, Δ81)                                                                                                                                                                                                                                       |
| Cinco frentes: processos locais reais                                   | Provas working tree com hashes das fontes/dist. APIs, PostgreSQL, Redis e Redpanda privados; não certifica publicação final ou descarte da DLQ produtiva. (SHA `fd69154b`, Δ65)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| Cinco frentes: monitor natural e responsável humano                     | Leitura 19:05 UTC, depois da carência; resposta humana registrada 19:06:12 UTC. Sem exercício novo ou SLA medido. (SHA `276921da`, Δ69)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| Cinco frentes: restore e rollback atualizados                           | Restore 276 em API + 3 lanes+Redis e rollback276→efc→276 locais; não imagem/rota Railway nem RTO/RPO cloud. (SHA `276921da`, Δ69)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Cinco frentes: encerramento sem captura protegido                       | Correção local com trava, journal e CAS; nenhum refund, cobrança ou descarte produtivo. Publicação e cerimônia externa exigem provas próprias. (SHA `fd69154b`, Δ65)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| Cinco frentes: roteiro físico móvel adiado                              | Titular só poderá testar depois.4 casos Chromium históricos preservados byte a byte; não Safari/rádio/teclado nativo. (SHA `fd69154b`, Δ65)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| iFood: aplicativo aprovado em 25/09, Order e Events homologados         | Capturas do titular, não versionadas, com o hash de cada uma. O e-mail aprova o app a448a87e em 22/09 para uso em produção. SHA é a base do registro; o do ensaio segue desconhecido. O manifesto de prontidão passa a APPROVED. Loja autorizada, Verificar acesso, grant e pedido real não foram provados, e o Merchant não homologado pode recusar o Verificar acesso. (SHA `84f29afd`, Δ16)                                                                                                                                                                                                                                                                 |
| Merges de 25/09: 345, 347, 348, 349 e 346                               | A árvore de 84f29afd é a mesma da combinada 5357a115, que passou em `pnpm gate:local -- --required` com Postgres real e 257 migrations. Às 21:04 UTC, /version.json mostrou o painel em 75b07440 e /api/health/ready respondeu 200. O commit da API não foi lido (rota autenticada) e o CI oficial segue indisponível. Sem promoção. (SHA `84f29afd`, Δ16)                                                                                                                                                                                                                                                                                                     |
| Banco: índice curto de OperationalMetricSnapshot removido (#346)        | DROP INDEX CONCURRENTLY do índice curto, prefixo exato do longo; ele media 928 MB às 02:52 UTC de 23/09, e o memorando prevê ~3.810 MB (~76%). Nenhum dado apagado. Sem leitura do volume depois do deploy, a capacidade continua pendente. (SHA `84f29afd`, Δ16)                                                                                                                                                                                                                                                                                                                                                                                              |
| Estorno Pix real relatado pelo titular em 25/09                         | Relato: "ESTORNO PIX CONFIRMADO, e testado com dinheiro real". Não há GET ao PSP, intenção lida no banco nem o commit da API que processou o estorno. Não certifica refund Pix; fecha só com a leitura pelo ID do pagamento. (SHA `84f29afd`, Δ16)                                                                                                                                                                                                                                                                                                                                                                                                             |
| Merges de 25/09, noite: 350, 351, 352 e 353                             | A tree de 17f48fbe é 58d8bb5c, a mesma da combinada fac41a42 que passou em `pnpm gate:local -- --required`. A primeira rodada (6118b40d) fechou 51/53: teste da prontidão do iFood esperando app em revisão e rota de Integrações a 400,04 KiB, corrigidos antes do merge. Às 22:29 UTC, /version.json mostrou o painel em 30ea9c37 (build 22:18:10 UTC; #352 e #353 não mexem no painel), loja 4e1122d7 e /api/health/ready 200. O commit da API não foi lido e o CI oficial segue indisponível. Sem promoção. (SHA `17f48fbe`, Δ12)                                                                                                                          |
| Estorno Pix real: observação documental do painel do PSP                | Duas capturas do titular (hashes 134a1277 e 38c079c6) mostram venda de R$ 1,00 por Pix, taxa R$ 0,01, reembolso R$ 0,99 mais cancelamento de taxa, total R$ 0,00, "Você devolveu o dinheiro ao comprador", descrição "Pedido" igual à constante do cliente e referência adicional truncada na forma de PaymentCharge.id. O refund é das 14:34:47 UTC pelo relatório, coerente com o relato das 14:35:13. Não prova RefundIntent SUCCEEDED/REFUNDED, compensação, commit da API nem crédito ao comprador; o ID permite a leitura READ ONLY futura. (SHA `17f48fbe`, Δ12)                                                                                        |
| Relatório de liberações do Mercado Pago, setembro/2026                  | Três transações: 180264030918 (cartão, pago 21/09 e estornado 22/09), 180561088968 (cartão, pago e estornado 23/09) e 180817615060 (Pix, pago e estornado 25/09). SHA-256 de "180264030918" é igual ao providerReferenceSha256 da confirmação lida de 23/09, e o refund no relatório cai no mesmo instante (02:54:47 UTC): casamento documental. O CSV não veio como arquivo, não há importador no código e não houve casamento com o razão; não é conciliação D+1. (SHA `17f48fbe`, Δ12)                                                                                                                                                                      |
| Volume do Postgres a 77% depois da #346                                 | Captura do painel da Railway (hash a1fb94ef): "postgres-volume is at 77% capacity", ~3,8 GB de 5,00 GB, gráfico dos últimos 15 minutos plano. Confirma o efeito do DROP INDEX da #346 sobre os 95% relatados de manhã. É um instante, não a série de métricas: ritmo, TTL e dimensionamento continuam pendentes. Nenhum dado apagado. (SHA `17f48fbe`, Δ12)                                                                                                                                                                                                                                                                                                    |
| Ambiente e empresa, pelo titular: AI_MODE, MAIL e dados cadastrais      | Captura da Railway (hash 4a86e3c6) mostra AI_MODE=read-only; sem AI_PROVIDER/OPENAI_API_KEY no inventário de 23/09, a IA roda sobre o motor determinístico e o preflight recusa provedor externo. O titular não viu MAIL_ENABLED; o inventário lista o nome e o default do código é false, então fica desligado até a leitura do valor. Região sem confirmação (sfo pelo inventário). Razão social Mawall Tecnologia LTDA e CNPJ 68.980.106/0001-32 preenchidos nos documentos da LGPD; endereço da sede não informado. Nenhum valor pessoal do pagador foi registrado. (SHA `17f48fbe`, Δ12)                                                                  |
| Inventário Railway 76f89a87: leitura autenticada de 26/09               | Coletor `collect-railway-inventory.mjs` às 05:32 UTC, só nomes de variáveis (nenhum valor persistido), volume retido `postgres-volume-gYAq` declarado por `--retained-volume`. Findings: DEPLOYMENT_SHA_DIVERGES em web, menu, db-backup, db-backup-watchdog, redpanda e synthetic-monitor; ROLLBACK_DEPLOYMENT_UNPROVEN nos dois serviços de backup; sintético não redeployable; volume sem dono. Nomes de `MAIL_*`, `IFOOD_*`, `RETENTION_*`, `VAPID_*`, `MAPBOX_*` e `SUPER_ADMIN_EMAILS` presentes na API. Não prova valores, rollback executado nem promoção; o manifesto beta ainda aponta o inventário de 23/09. NO_GO preservado. (SHA `6dfcae92`, Δ0) |
| Smoke de release 76f89a87 em produção, 26/09                            | `release-smoke.mjs` às 05:32–05:33 UTC com o token de observabilidade só em memória. A API publicada já carrega a migration da dispensa do Merchant (#360). As duas falhas são de SHA esperado, não de disponibilidade: painel e loja estão no último commit que os toca (watchPatterns). Não é receipt de promoção nem leitura da frota; NO_GO preservado. (SHA `6dfcae92`, Δ0)                                                                                                                                                                                                                                                                               |
| Três backups diários 23–25/09: manifestos e HEAD lidos em 26/09         | `verify-recovery-backups-readonly.mjs` às 05:43 UTC com a credencial do watchdog: 1 LIST, 3 GET e 3 HEAD de manifesto, 3 HEAD de dump, zero escrita, zero restore. IDs 9c823354 (25/09), 4a3869bf (24/09) e b753ce24 (23/09), produtor 4a38744e, dumps de ~208 MB cifrados; os logs da Railway mostram COMMITTED nos três dias e watchdog_healthy às 01:46 UTC de 26/09. Os três backups atuais naturais passam de relatados a lidos por manifesto; não há restore, decriptação nem atestação do cron, e allThreeMatchCandidateMigrationHeadAndCount=false. (SHA `6dfcae92`, Δ0)                                                                               |
| Merge                                                                   | `MERGED_WITH_LOCAL_VALIDATION` Publicação lida às 22:29 UTC de 25/09 com o painel em 30ea9c37 (PR #351) e /api/health/ready 200, sobre o main 17f48fbe (PRs #350–#353). As árvores combinadas 5357a115 (manhã) e fac41a42 (noite) são idênticas às do main que passaram no portão local 53/53. Registros da noite versionados; próximo merge/publicação exigem recibos próprios. NO_GO preservado.                                                                                                                                                                                                                                                             |
| Lançamento público                                                      | `NO_GO`; `promotionEligible: false`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |

Não existe fonte v4 local ou versionada que permita recalcular geração, eventos
ou evidências. O v3 encontrado fora do repositório continua ancorado em
`c1ccaabd`, hoje Δ658; seu manifesto verifica somente 105 entradas entre 1.422
arquivos observados. Esta projeção, portanto, conserva estados antigos como
históricos e falha fechado em `UNPROVEN`; não inventa uma nova geração do
control plane.

Os documentos deste diretório são:

- [`current-state.md`](./current-state.md): candidato, evidências e decisões;
- [`blockers.md`](./blockers.md): 30 paredes externas preservadas;
- [`program-truth.source.json`](./program-truth.source.json): os fatos mantidos
  à mão de que os três markdown derivam — edite aqui, nunca neles;
- [`project-program-truth.mjs`](../../scripts/project-program-truth.mjs):
  projetor determinístico que regenera os três markdown a partir do git e do
  source;
- [`check-program-truth.mjs`](../../scripts/check-program-truth.mjs): catraca de
  âncora, frescor, autoconsistência e rederivação.

## Governança do merge

O ruleset
[`main-required-gates (registro histórico)`](https://github.com/LuizDanielOliveira/MaWall/rules/21083236)
exige `Static checks and test suites` e `Portable Semgrep SAST`, com branch
atualizada e threads resolvidas. Os requisitos acima descrevem o registro
histórico, não proteção ativa comprovada: a consulta de 22/09 anterior à #311
retornou protected=false e as PRs #304/#306/#307 não apresentavam status checks.
Nenhuma proteção foi alterada nesta reancoragem. O titular autorizou o merge
após informar que não reativará a assinatura do Actions por agora. Ausência de
checks não foi convertida em aprovação; a validação local e as provas externas
continuam separadas. A autorização de incorporar todas as correções resultou no
merge #311. Os três runs oficiais de d003aede terminaram em startup_failure. A
decisão mantém NO_GO e não altera os critérios de segurança ou promoção. Em
23/09, a base publicada é a PR #318/6d720b20; esta continuação segue a decisão
do titular de não pagar Actions agora. Preflight/verify do candidato final e os
demais gates formais continuam necessários. Novas provas locais e leituras
produtivas não mudam NO_GO/promotionEligible=false, não alteram regras de
proteção e não introduzem waiver. 23/09, continuação das cinco frentes: manter
Hobby/Actions pendentes e não ativar iFood por homologação apenas. Confirmação
humana de Luiz fecha recebimento/responsável dos alertas; disponibilidade física
adiada. Não criar recursos cloud enquanto imagem/isolamento não forem
executáveis, nem habilitar discard global sobre banco quase cheio. Nenhum waiver
ou promotionEligible:true.

A projeção versionada ficará alguns commits à frente de `6dfcae92`. Isso é
esperado: um commit não pode conter o próprio SHA. O merge só pode ocorrer
depois de os checks repetirem no HEAD final e um receipt JIT vincular exatamente
esse SHA.

## P0

Das 26 capabilities P0, 26 continuam abertas nesta projeção conservadora. As
colunas de execução e de ledger abaixo são históricas: `ACCEPTED` em `c1ccaabd`,
hoje Δ658, não é aceitação do candidato.

<!-- p0-table:start -->

| Capability                | Estado no candidato | Gate | Execução histórica        | Último evento no ledger            | Parede declarada / próximo passo                                                                                                                                                 |
| ------------------------- | ------------------- | ---- | ------------------------- | ---------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `PGM-BOOT-001`            | UNPROVEN            | G-1  | READY                     | —                                  | Executar validator e reconciliar o HEAD                                                                                                                                          |
| `PGM-LEDGER-001`          | UNPROVEN            | G-1  | READY                     | EVIDENCE_ADDED · `e12e55cd` · Δ708 | Popular ledger no SHA observado e validar referências                                                                                                                            |
| `PGM-DOC-HIERARCHY-001`   | UNPROVEN            | G-1  | READY                     | EVIDENCE_ADDED · `e12e55cd` · Δ708 | Produzir crosswalk e registro de supersessão                                                                                                                                     |
| `PGM-EVIDENCE-001`        | UNPROVEN            | G-1  | READY                     | EVIDENCE_ADDED · `e12e55cd` · Δ708 | Validar exemplo e criar índice de evidências                                                                                                                                     |
| `PGM-GIT-GOV-001`         | UNPROVEN            | G-1  | BLOCKED_AUTHORITY         | EVIDENCE_ADDED · `e12e55cd` · Δ708 | `BLK-GITHUB-GOV-001` caiu; falta gate-result same-SHA neste candidato                                                                                                            |
| `PILOT-JOURNEY-001`       | UNPROVEN            | G2   | BLOCKED_DEPENDENCY        | —                                  | `BLK-DESIGN-PARTNERS-001` (a parede `BLK-BACKUP-001` caiu)                                                                                                                       |
| `PAY-FINANCIAL-FLOOR-001` | UNPROVEN            | G0   | READY                     | ACCEPTED · `c1ccaabd` · Δ658       | Proteção de fechamento SEM_CAPTURA passou 72 unitários/22 PostgreSQL; concluir publicação, decisões individuais das pendências e cerimônia externa sem fabricar desafio/disputa. |
| `MNY-SEED-001`            | UNPROVEN            | G0   | READY                     | ACCEPTED · `c1ccaabd` · Δ658       | Revalidar guards/cascatas no candidato                                                                                                                                           |
| `PAY-DLV-SETTLE-001`      | UNPROVEN            | G0   | READY                     | ACCEPTED · `c1ccaabd` · Δ658       | Revalidar concorrência e claim atômico                                                                                                                                           |
| `INV-DLV-CLOSE-HOOK-001`  | UNPROVEN            | G0   | READY                     | ACCEPTED · `c1ccaabd` · Δ658       | Revalidar fechamento canônico e hook                                                                                                                                             |
| `PAY-WALLET-001`          | UNPROVEN            | G0   | READY                     | ACCEPTED · `c1ccaabd` · Δ658       | Revalidar settle/link/reversão concorrentes                                                                                                                                      |
| `ORD-PUBLIC-CAS-001`      | UNPROVEN            | G0   | READY                     | ACCEPTED · `c1ccaabd` · Δ658       | Revalidar CAS antes da materialização                                                                                                                                            |
| `INV-NEGATIVE-001`        | UNPROVEN            | G0   | READY                     | ACCEPTED · `c1ccaabd` · Δ658       | Revalidar writers e saldo sob corrida                                                                                                                                            |
| `RBAC-STREET-001`         | UNPROVEN            | G0   | READY                     | ACCEPTED · `c1ccaabd` · Δ658       | Revalidar ceiling e matriz negativa                                                                                                                                              |
| `TEN-GUARD-001`           | UNPROVEN            | G1   | READY                     | GATE_EVALUATED · `c1ccaabd` · Δ658 | `BLK-TENANT-ENFORCE-001` caiu; falta prova same-SHA                                                                                                                              |
| `OPS-ALERT-001`           | UNPROVEN            | G1   | READY                     | GATE_EVALUATED · `c1ccaabd` · Δ658 | Recebimento humano/responsável e monitor natural276 comprovados. Falta encerramento de incidente cronometrado e observação da próxima publicação.                                |
| `OPS-DLQ-001`             | UNPROVEN            | G1   | BLOCKED_AUTHORITY         | EVIDENCE_ADDED · `c1ccaabd` · Δ658 | `BLK-DLQ-AUTH-001` (aberto)                                                                                                                                                      |
| `OPS-BACKUP-001`          | UNPROVEN            | G1   | READY                     | GATE_EVALUATED · `c1ccaabd` · Δ658 | Restore real256 com276/API/3lanes/Redis passou; comprovar três backups naturais atuais e recuperação integral cloud com imagem/segredos/filas/rota.                              |
| `REL-SHA-001`             | UNPROVEN            | G1   | READY                     | GATE_EVALUATED · `c1ccaabd` · Δ658 | `BLK-GITHUB-GOV-001` caiu; falta prova same-SHA                                                                                                                                  |
| `REL-ROLLBACK-001`        | UNPROVEN            | G1   | READY                     | GATE_EVALUATED · `c1ccaabd` · Δ658 | Rollbacklocal276→efc→276 passou; falta imagem original e roteamento Railway. Gate final por SHA permanece obrigatório.                                                           |
| `CI-COVERAGE-001`         | UNPROVEN            | G1   | READY                     | GATE_EVALUATED · `c1ccaabd` · Δ658 | `BLK-GITHUB-GOV-001` caiu; falta prova same-SHA                                                                                                                                  |
| `SEC-MAPBOX-001`          | UNPROVEN            | G1   | READY                     | GATE_EVALUATED · `c1ccaabd` · Δ658 | `BLK-MAPBOX-001` caiu; falta prova same-SHA                                                                                                                                      |
| `CERT-RELIABILITY-001`    | UNPROVEN            | G6   | BLOCKED_BACKUP_OWNER      | —                                  | Plano de recuperação cloud preparado, ainda sem acesso executável à imagem original nem isolamento de saída comprovado. Não pedir gasto antes de resolver esses pré-requisitos.  |
| `CERT-SECURITY-001`       | UNPROVEN            | G6   | BLOCKED_EXTERNAL_CONTRACT | —                                  | `BLK-PENTEST-001`, `BLK-PRIVACY-001`                                                                                                                                             |
| `CERT-QA-001`             | UNPROVEN            | G6   | BLOCKED_DEPENDENCY        | —                                  | Fechar gates anteriores e montar evidence pack                                                                                                                                   |
| `CERT-CUSTOMER-OPS-001`   | UNPROVEN            | G6   | BLOCKED_DEPENDENCY        | —                                  | `BLK-DESIGN-PARTNERS-001`, `BLK-PRICING-001`                                                                                                                                     |

<!-- p0-table:end -->

## Gates

**Gate corrente:** `G-1` (Program Truth). **Próximo:** `G0` (Money, Data and
Authority). Para o merge desta projeção, o code gate pode ficar verde sem
promover G0–G6. Para o lançamento público, permanecem obrigatórias provas atuais
de:

- GitHub Actions, CodeQL e segurança oficial continuam pendentes por decisão de
  orçamento. Provas locais não equivalem ao gate oficial nem constituem waiver.;
- Executar preflight/verify no SHA final, observar publicação e gerar receipt
  assinado quando todas as fontes exigidas existirem. Os três ensaios de
  processo passaram localmente com PostgreSQL/Redis/Kafka isolados, removendo o
  impedimento técnico da rodada anterior.;
- Recuperação cloud e RTO/RPO integrais: acesso executável à imagem Railway
  original e isolamento de saída no Hobby não comprovados. Restore local do
  backup schema 256 e rollback276→efc→276 passaram. Três backups naturais no
  schema atual ainda não existem; primeira possibilidade 25/09 se as próximas
  execuções e a origem automática forem comprovadas.;
- Frota: nove findings preservados no inventário atual. Cinco SHAs auxiliares
  têm inputs declarados iguais; isso não dispensa o gate. Redeploy sintético,
  rollback backup-watchdog e volume retido exigem solução operacional. Escopo
  das flags produtivas continua separado do inventário de nomes.;
- Monitoramento: Luiz reconheceu o alerta Discord e assumiu resposta. Oito
  checks naturais e jornadas sintéticas passaram em 276921da. Falta encerramento
  cronometrado de incidente no SLA e observação própria após próxima
  publicação.;
- Financeiro: disposição individual de refunds/outbox pendentes e conciliação
  externa restante. O estorno Pix real de 25/09 foi mostrado em captura pelo
  titular (ID 180817615060, R$ 1,00, devolução R$ 0,99 mais taxa); falta o GET
  ao PSP e a RefundIntent SUCCEEDED/REFUNDED com uma compensação. O relatório de
  liberações de setembro foi mostrado e transcrito, sem importador nem
  conciliação com o razão. Censo dos 71.042 envelopes Redis concluído; o
  descarte auditado geraria mais de 142 mil linhas no banco, portanto permanece
  sem execução. Provas controladas/sandbox de 3DS não equivalem a desafio
  produtivo; emissor decide o desafio, e chargeback não deve ser fabricado.;
- Campo móvel: iPhone 12/Safari teve fluxo normal relatado pelo titular; testes
  físicos de endereço/GPS, teclado e perda de conexão ficaram para depois por
  disponibilidade. Quatro casos Chromium controlados e roteiro pronto não fecham
  a prova física.;
- Capacidade PostgreSQL: 95% pelo titular em 25/09 antes da #346 e 77% no painel
  da Railway, em captura do titular recebida às ~23:18 UTC (hora da captura não
  lida; deployments a 51–59 min na tela; previsão do memorando ~76%). É leitura
  de painel, não a série de métricas: ritmo de crescimento, TTL e
  dimensionamento continuam pendentes. Licenciamento de armazenamento de
  geocoding pendente. Hobby preservado; nenhuma expansão ou purga de dados foi
  feita.;
- iFood: aplicativo aprovado para produção em 25/09, "Parcialmente homologado"
  (Order e Events; Merchant não homologado). Falta a loja de produção: merchant
  autorizado no Portal, Verificar acesso aprovado, grant válido e operação
  comprovada, sem anunciar disponibilidade integral..

O contrato atual não define GO_CONDITIONED e não aceita waiver silencioso. Falta
de orçamento é uma restrição operacional registrada; não muda sozinha os
critérios do receipt. publicGate=NO_GO e promotionEligible=false permanecem.

Histórico de 22/09 às 16:58 UTC, candidato 41105334: banco produtivo com 254
migrations concluídas e zero pendentes, head
20260922121000_retention_personal_classes. API e quatro workers estavam
saudáveis, fingerprint sha256:140bd065a03af211 e TENANT_GUARD_MODE=enforce. Essa
observação não é uma leitura do novo candidato.

Histórico de 22/09: painel 41105334/API-workers-menu 7be9f5b2, sete aplicações
d003aede às 21:57 UTC, e menu 3cfcb5cb/API-painel-workers d003aede às 22:35 UTC.
Em 23/09, API/painel/quatro workers foram publicados em cea8e2c8 com SUCCESS e
menu permaneceu 3cfcb5cb. O snapshot de 03:36 preserva 254 checksums
correspondentes (247 LF/sete CRLF), zero migrations pendentes e fleet 503
durante coexistência outbound antiga/nova. Às 03:38:28, fleet retornou 200 com
cinco membros cea8e2c8/enforce e problems=[]; a sonda strict de 03:38:52 passou
por watchPatterns e verificações adicionais. Nenhum resultado inicial foi
apagado; crons e infraestrutura mantêm identidades próprias.

iFood: o relatório do titular comprova CONCLUDED, 60/60 Orders/Events por
polling em 22/09, sem SHA ensaiado. Em 23/09 às 03:01 UTC, a leitura autenticada
confirmou perfil Profissional após o cadastro pelo titular, app IN_REVIEW e zero
merchants. Login/cadastro concluídos não equivalem a operação real. O snapshot
cea8e2c8 de 03:36 UTC confirma IFOOD_ENABLED=false,
INTEGRATION_WRITES_ENABLED=false e AI_MODE=read-only; nenhuma flag foi aberta.

Divergência histórica: o manifesto beta define
PUBLIC_DELIVERY/PUBLIC_ADDRESS_MAP/COURIER_LINK=false, enquanto a API observada
às 22:35 UTC de 22/09 estava true nesses três campos. Nenhuma flag produtiva foi
desligada nem o perfil formal ampliado nesta preparação. O roster de 23/09
inventaria nomes, não revalida os valores; a divergência precisa de escopo
revisado e prova correspondente.

Histórico de 22/09: o refund sandbox antes interrompido por HTTP 500 foi
retomado com a mesma intenção/chave, POST 201/approved e GET refunded; o domínio
local produziu uma reversão e saldo zero, sem dinheiro real nessa prova. Em
23/09 às 02:54:47 UTC, o estorno real de cartão de R$ 1,00 foi confirmado pela
UI/API/worker d003aede: RefundIntent SUCCEEDED/REFUNDED, uma tentativa e uma
compensação de 100 centavos; o GET posterior ao PSP confirmou
live_mode=true/refunded. São provas distintas, sem certificação de 3DS,
chargeback ou crédito final na fatura.

A recuperação anterior de 433 métricas no schema 251 permanece histórica. Uma
nova execução restaurou o backup de 22/09, preservou 439 indicadores no upgrade
251→254 e serviu o cardápio pela API exportada de 41105334. Restore 115,77 s,
upgrade 3,80 s e RPO 11,60 h descrevem apenas o ensaio local; não são RTO/RPO de
desastre Railway.

O trial interno do monitor foi reativado pelo SuperAdmin/MFA, até 21/12/2026. As
execuções naturais de 17:50 e 18:01 UTC passaram no código 7be9f5b2, incluindo
checkout, acompanhamento, cancelamento e heartbeat. Foram pedidos
CASH_ON_DELIVERY sem cobrança online; leitura humana do alerta continua sem
comprovação.

O domínio público Mapbox foi incluído e mapa/pino foram conferidos em produção
antes da #311. A #311 acrescenta números reais de casas, confirmação da entrada
e proteção contra respostas antigas, validados com Mapbox real em prévias
isoladas. Não certifica celular físico, precisão GPS ou uma nova transação
financeira.

A comparação histórica dos 254 checksums aplicados encontrou 247 coincidências
LF e sete coincidências exatas com CRLF. As diferenças iniciais eram
exclusivamente quebras de linha, sem divergência SQL inexplicada; não foi
inspeção de drift físico dos objetos PostgreSQL.

Inventário cea8e2c8 recolhido em 23/09 às 03:37 UTC e vinculado às 03:38:01,
hash 6f305e5746264639313c7dcb55e2c334296e53698fc3d03bd9b2fde294655fed:
manifesto/inventário/frescor/binding/autoridade sem erros, porém
AUTHENTICATED_PARTIAL com nove findings. O inventário anterior 3cfcb5cb/hash
15f559ed tinha 14 findings e foi preservado. O volume retido sem proprietário
permanece nominalmente declarado pela mesma opção --retained-volume e com seu
finding; não é waiver. Sete alvos anteriores canRedeploy=true não comprovam
rollback Railway. NO_GO, promotionEligible=false e waivers=[] permanecem.

Watchdog do roster 3cfcb5cb publicado em 22/09 às 22:34:11 UTC, versão
500859c9-826b-4b5d-971e-07c7b6d9dad6. O snapshot das 22:43 preserva falhas
antigas do menu; às 22:45 os oito estados já eram saudáveis, ainda antes do fim
da tolerância. A leitura de 23/09 encerrada às 03:01:17 UTC confirmou oito
estados saudáveis e seis identidades correspondentes, todas observadas após a
tolerância: HEALTHY_EXACT_RELEASE_STATES_READ_AFTER_GRACE. Prova restrita ao
roster API/painel d003aede e menu 3cfcb5cb, sem cron/alerta manual, escrita KV
ou reconhecimento humano do alerta. Não certifica o novo roster cea8e2c8.

Novo backup extraordinário pelo serviço oficial Railway, produzido em 22/09 às
21:59 UTC no código de backup 4a38744e, já contém schema 254. Restore local
preservou 439 indicadores, aplicou zero migrations e iniciou a API exportada de
d003aede com seis verificações HTTP aprovadas. Preparação até cleanup levou
141,93 s, excluindo build prévio e recuperação Railway; a idade de 0,04 h do
backup manual não é RPO do cron. Não são três novos backups naturais nem
retomada integral da frota.

Histórico de capacidade: em 22/09 às 18:43–18:50 UTC o volume estava 93,998%
ocupado; em 23/09 às 02:25 passou a 94,47%. A análise identificou 86.400
snapshots/dia em 15 filiais e retenção insuficiente para esse ingresso. A
correção de checkpoint durável foi incorporada à base publicada 6d720b20 e
validada novamente na cópia restaurada: 15/15 filiais capturadas, 15/15
deduplicadas após reinício, sem novas linhas no replay. O roster das 08:57
registra 94,70%; não há redução sustentada de crescimento ou prazo de
esgotamento comprovados. Hobby, TTL, índices e dados produtivos foram
preservados.

Histórico: preflight e verify em main limpa c892da71 passaram identidade,
toolchain, worktree e manifesto, parando em candidate-migration-policy. A
revisão de 23/09 classificou os mesmos 28 findings em 17 de 66 migrations desde
1dcb53badf370fe3274e380974d97daae2b584f4: 14 enums, três constraints, nove
escritas e duas rotinas/trigger. Não são 28 bugs demonstrados. Provas de
compatibilidade e backfill continuam necessárias; nenhum SQL aplicado, baseline
ou waiver foi alterado, e as fases posteriores/receipt não foram certificados.

Portal Agora da #312: retorno no fluxo normal, parada ativa primeiro, próximas
paradas legíveis e entregas finalizadas compactas, preservando identidade da
loja e estado do servidor. Validação local composta: 841 testes do menu/portal,
incluindo 206 do portal, builds/typecheck e Chromium com API fictícia em 320,
336, 390 e 430 px, claro/escuro conforme a matriz registrada. Não equivale a
aparelho físico, teclado nativo, GPS real ou entrega em produção.

As quatro falhas PUB-03 do checkout eram falsos positivos ao medir textarea
dentro de details fechado. A correção posterior do medidor, a7e507d5, exige 0
controles fechado → 1 aberto por toque → 0 recolhido, com hit-test, digitação,
nenhum controle obstruído e CLS 0 nos quatro cenários claros; 28 testes do gate
passaram. Checkout/CSS e baseline permaneceram intactos. O ensaio mede artefato
local construído sobre 62f2760d com o diff do medidor, e não é CI nem teste
integral da publicação 3cfcb5cb.

Histórico da continuação go-operacao: 23 testes financeiros privados passaram
antes da PR #318, com provedores simulados. A nova continuação
go-ifood-onboarding ampliou a prova para 28 testes de banco e 85 unitários,
corrigindo uma disputa conhecida que não era reconciliada sem callback final. As
provas e seus hashes estão no relatório financeiro; a correção ainda precisa de
publicação e observação. Não substituem 3DS, recusa, chargeback ou conciliação
externos.

Consolidação de 23/09, base publicada 6d720b20: o roster autenticado e o
manifesto apontam API/kafka-consumer ao deployment atual desse SHA como
fallback. O gate de convergência verifica ancestralidade,
schema/migrations/lockfile idênticos, disponibilidade observada e recibo
commitado com hash fixado. Passaram 36 testes de banco e 88 unitários do export
exato, além de 104 testes locais dos gates. Compatibilidade com este fallback
não torna reversíveis os backfills históricos nem comprova preferências
anteriores a eles.

Monitoramento de 23/09: às 08:26–08:27, watchdog 8/8 saudável com identidade e
after-grace completos para API/painel 6d720b20 e menu 3cfcb5cb. Às 09:00, o
sintético registrava oito jornadas naturais HEALTHY em duas horas, últimas
08:45:59.856 e 09:00:33.339, incluindo acompanhamento, cancelamento e heartbeat.
O executável sintético permanece 7be9f5b; não são pagamentos online. Recibo
Discord DELIVERED é técnico, sem reconhecimento humano comprovado.

Recuperação de 23/09: backup existente concluído às 06:20:12, produtor 4a38744e,
schema 256/head 20260923150000_ifood_orders_production_grants. Restore final
08:59:56–09:03:07 VERIFIED com 444 métricas intactas, API e três workers
exportados de 6d720b20, Redis AOF/restart e replay de checkpoint. Restore 89,52
s; preparação até smoke 189,03 s; incluindo cleanup 191,31 s; idade do backup
2,67 h. Não são RTO/RPO de desastre produtivo. O horário é compatível com o
cron, mas o manifesto não atesta o ator do disparo. Três tentativas anteriores
FAILED foram preservadas; a correção de rótulo de origem não altera seus
resultados.

Onboarding iFood gerenciado local: o restaurante informa nome e merchant; a
credencial da plataforma fica no backend, restrita ao ambiente production,
cifrada e vinculada a tenant/filial. Dois cadastros concorrentes sob quota um
convergiram para um DRAFT e uma selagem, sem grant, comando ou sincronização.
Retry preservou conexão PAUSED. Dez testes de banco e 23 de autoridade passaram.
Isso não configura a conta real, não valida propriedade do merchant e não ativa
Orders/Events automaticamente.

Checkout após resposta perdida: três jornadas Chromium em viewport 390×844
passaram com backend/PSP controlados (Pix por tentativa, Pix após recarga e
cartão após recarga), mantendo comando/chave e um pedido/uma cobrança; token de
cartão não foi persistido nem reenviado. A confirmação beforeunload foi aceita
apenas pelo harness e registrada. Não certifica aparelho físico, Safari, teclado
nativo, rádio ou pagamento real.

Leituras financeiras às 08:25–08:30 reconfirmaram quatro Pix reais existentes e
o refund de cartão de R$ 1,00 já concluído, com uma compensação. Jobs naturais
de reconcile e expiração estavam executando; nenhum refund estava devido no
ciclo observado. Nove intenções de refund produtivas e uma sandbox em
DEAD_LETTER permanecem sem redrive. O defeito local corrigido recupera o
resultado final de disputa já conhecida, não descobre uma disputa cuja
notificação inicial nunca chegou.

Observação 26/09 (relato): `SUPER_ADMIN_EMAILS=admin@demo.com` na API de
produção, segundo o
[relato de 26/09](../releases/evidence/owner-reports-2026-09-26.md). É a lista
de quem pode emitir e revogar o grant de produção do iFood e quem tem poder de
plataforma; é uma identidade de demonstração. Ação do dono: trocar por conta
real com MFA e conferir que a conta de demonstração não existe (ou está
desativada) no banco de produção; nenhum grant antes disso. Fecha com o valor
novo lido com data. Nenhum valor além do relatado foi transcrito.

Observação 26/09 (relato): `PUBLIC_DELIVERY`, `PUBLIC_ADDRESS_MAP`,
`PUBLIC_CARD_ONLINE` e `PUBLIC_PIX_ONLINE` valem `true` na API e `false` nos
quatro workers, segundo o
[relato de 26/09](../releases/evidence/owner-reports-2026-09-26.md). O manifesto
beta (rel-00-beta-candidate.json) diz `false` para as duas primeiras (a
divergência da API já era conhecida desde 22/09) e `true` para as duas últimas
(aí são os workers que divergem). Ação do dono: alinhar os quatro workers ao
manifesto, ou o manifesto ao que se quer, antes de ler a frota. Fecha com a
leitura da frota sem divergência, ou com o manifesto revisado por decisão
registrada. No mesmo relato, o release 8010f61a (#358) está SUCCESS em API,
painel e quatro workers desde 01:18 UTC de 26/09 e f3e488fe (#355, só docs) foi
SKIPPED; a publicação não foi lida pela sessão (`/version.json`, readiness, rota
da frota). NO_GO preservado.

Por isso, **merge aprovado não significa deploy aprovado**.

## Como regenerar

A catraca `check-program-truth.mjs` reprova quando `baseline_sha` fica mais de
`MAX_DRIFT` commits atrás do HEAD ou quando `generated_at` fica mais de
`MAX_AGE_DAYS` dias antes da data do commit julgado. Antes de abrir (ou
reexecutar o CI de) um PR que vai estourar um desses tetos, rode o projetor no
HEAD da branch e commite os três markdown junto com o source:

```bash
pnpm project:program-truth                      # reancora no HEAD
node scripts/project-program-truth.mjs --sha=<40 hex>   # num commit exato
node scripts/check-program-truth.mjs            # confere a saída
```

O projetor lê só o git e `program-truth.source.json`: `generated_at` é a data do
commit alvo, cada Δ é `git rev-list --count`, e `derived_digest` é recalculado
do conteúdo. Ele não decide GO, não promove capability e não inventa evidência —
para registrar uma prova nova ou mudar uma decisão, edite o source e reprojete;
a mudança aparece no diff do source. Duas execuções sobre o mesmo SHA produzem
bytes idênticos, e `--check` reprojeta no baseline declarado e reprova qualquer
edição manual dos três markdown.

## Como conferir

```bash
node scripts/check-program-truth.mjs
```

O gate é determinístico por commit e reprova reancoragem sem rederivação.
