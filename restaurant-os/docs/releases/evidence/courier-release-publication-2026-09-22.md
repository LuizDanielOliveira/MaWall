# Portal do entregador publicado e fechamento da evidência de versão

Data: 22/09/2026. Candidato de aplicação: `3cfcb5cb5cde468dd7f2ebf1946ef68f83094788` (F). Este registro sucede as provas de `d003aede` (M) e de `c892da71` (C), preservando seus limites. **Publicação funcional não equivale a promoção GO.**

## Alteração entregue

A [PR #312](https://github.com/LuizDanielOliveira/MaWall/pull/312), mergeada às 22:19:17 UTC, reorganiza a aba Agora do portal do entregador. O retorno passa a fazer parte da página, com endereço, navegação, previsão e Voltei juntos; deixa de cobrir os pedidos. A parada ativa precede as próximas, e as concluídas ficam agrupadas. O foco acompanha a resposta bem-sucedida do servidor, inclusive quando uma viagem aberta muda de estado.

O deployment Railway do menu `2995bd44-73e5-408c-821f-a9b9f52d377e` terminou `SUCCESS`. Às 22:33 UTC, `https://pedir.mawall.com.br/version.json` respondeu 200, commit F, build `2026-09-22T22:25:37.983Z`. A conferência autenticada seguinte preserva as identidades de todos os serviços no [snapshot de 22:35:33 UTC](final-release-observation-2026-09-22T22-35-33-279Z-3cfcb5cb5cde468dd7f2ebf1946ef68f83094788.json).

| Superfície/processos                                                     | Artefato publicado | Motivo                                                              |
| ------------------------------------------------------------------------ | ------------------ | ------------------------------------------------------------------- |
| Loja pública e portal do entregador                                      | `3cfcb5cb` (F)     | A PR #312 altera os arquivos do menu.                               |
| Painel administrativo                                                    | `d003aede` (M)     | Nenhuma entrada coberta pelos seus watchPatterns mudou depois de M. |
| API, worker-critical, worker-outbound, worker-analytics e kafka-consumer | `d003aede` (M)     | Os arquivos de aplicação desses serviços não mudaram em #310/#312.  |

A sonda oficial `check-published-sha.mjs --strict`, executada com o token de observabilidade apenas em memória, aprovou `consistent-by-inputs` para as duas origens públicas e `aligned` para os cinco processos de backend. Não foi passado um SHA global único: por isso os resultados individuais incluem `unknown-expectation`, enquanto a comparação com a última alteração das entradas de cada serviço e a coerência da frota passaram. O roster explícito do watchdog abaixo também distingue M e F.

O banco foi consultado em transação somente leitura: **254 migrations concluídas, zero inacabadas**, head `20260922121000_retention_personal_classes`, 254 checksums comparados ao candidato F, 247 correspondências LF e sete CRLF, sem diferença SQL. Schema fingerprint `sha256:140bd065a03af211`; datamodel fingerprint `sha256:599582923e2e7c0b329afb7ce0727a897d89ef972e876915b7965ea7a2653277`. Todos os cinco membros da frota informaram `TENANT_GUARD_MODE=enforce`, e a API respondeu 200 ao health de frota sem problemas.

## Prova de interface e correção do medidor

A [revisão do portal](../../reviews/courier-agora-mobile-2026-09-22.md) registra builds TypeScript/Vite, **841 testes aprovados, incluindo 206 do portal**, jornadas Chromium claras/escuras e revisão visual em larguras 320, 336, 390 e 430 px. Foram exercitados chegada, entrega, código incorreto/correto, retorno, Hoje e Posição, com respostas fictícias de API. Não há alegação de aparelho físico, teclado nativo, GPS real ou entrega produtiva.

As quatro falhas inicialmente encontradas no PUB-03 eram do medidor: Chromium fornecia área geométrica para um textarea dentro de `<details>` fechado. A correção posterior verifica `checkVisibility()` e exige abrir por toque, medir o campo visível, digitar, recolher e concluir o envio. Os quatro cenários passaram, com contagem **0 fechado → 1 aberto → 0 fechado**, sem obstrução e CLS 0; passaram também 28 testes do gate e as duas jornadas do portal. Alcance, hit-test, limites de acessibilidade e baseline permanecem. Uma revisão independente do diff confirmou que campos visíveis obstruídos continuam sendo reportados. Checkout/CSS não foram alterados para obter o PASS.

## Inventário e observador

O [inventário canônico](../rel-00-railway-inventory-2026-08-20.json) foi recolhido para F e vinculado ao manifesto pelo hash `sha256:15f559ed825d65ee3692fe2f92d5985ff90f56bc556abd444f817c40605e03b1`. A [validação do vínculo](final-inventory-binding-3cfcb5cb-2026-09-22.json) não encontrou problemas de formato, frescor, binding ou autoridade. O estado continua `AUTHENTICATED_PARTIAL`, com 14 achados preservados: dez comparações de SHA global (seis aplicações legitimamente em M e quatro serviços em artefatos anteriores), duas limitações de redeploy do sintético, rollback não comprovado do backup-watchdog e volume retido sem proprietário operacional registrado. Os achados não foram removidos para tornar o inventário verde.

Os sete alvos anteriores das aplicações são observados como redeployáveis e sem diferença de schema; para o menu o alvo anterior agora é M. **Nenhum rollback produtivo foi executado.** O [inventário histórico M](railway-inventory-d003aede-2026-09-22.json) mantém os bytes cujo hash `sha256:d80f5ccbc88aaa12c2769b2fd0776c72c90d0bb8271959a88a72edf94802a411` aparece nas provas de C. As regras de fim de linha preservam esse vínculo no Git/Windows.

O watchdog foi [publicado uma vez](watchdog-3cfcb5cb-publish-2026-09-22T22-33-53-420Z.json) às 22:34:11.701617 UTC, versão `500859c9-826b-4b5d-971e-07c7b6d9dad6`, com release F e roster API=M, painel=M, menu=F. Código do worker inalterado; bindings existentes preservados. Não houve disparo manual de alerta, cron manual nem escrita direta de estado KV.

A [leitura inicial](watchdog-3cfcb5cb-observe-2026-09-22T22-43-33-189Z.json) preserva a divergência transitória das duas sondas do menu registrada às 22:30, antes de atualizar o roster. A [observação seguinte](watchdog-3cfcb5cb-observe-2026-09-22T22-45-08-258Z.json) comprova que ambas voltaram naturalmente a `healthy/OK` em F às **22:45:09.555 UTC**, sem editar o KV nem provocar uma rodada manual. O novo roster foi reconhecido às 22:35:09.277 UTC.

Os oito estados lidos estavam saudáveis e as seis identidades correspondiam ao roster M/M/F. Isso **não é prova de oito sondagens novas**: os estados inalterados de API/painel conservavam timestamps de 22:00, e live/ready de 21:45, devido à persistência horária de estados saudáveis. A janela de tolerância de 20 minutos ainda não havia terminado; `releaseGraceElapsed=false` e `allIdentityChecksObservedAfterGrace=false`. O último recibo técnico Discord permaneceu às 22:00, sem novo alerta nesta recuperação nem reconhecimento humano comprovado. Essas fronteiras são mantidas no resultado `OBSERVED_NOT_YET_FINAL` do arquivo.

Após atualizar o inventário, a medição do checkout e o relatório de migrations, passaram **144 testes dos contratos de release/inventário e 28 testes do gate de interface**. São validações locais delimitadas, adicionais à leitura produtiva; não são substitutos do CI oficial ou do verificador completo.

## Gate formal e limites que permanecem

A [PR #310](https://github.com/LuizDanielOliveira/MaWall/pull/310) consolidou as provas operacionais e foi mergeada às 22:14:26 UTC. Os comandos oficiais foram executados em **main limpa C**, com Node 22.23.2, pnpm 11.26.0 e cliente PostgreSQL 18.6:

- [release:preflight em C](release-preflight-c892da71-2026-09-22.json): identidade, toolchain, checkout limpo e manifesto versionado passaram; interrompido em `candidate-migration-policy`.
- [release:verify em C](release-verify-c892da71-2026-09-22.json): os mesmos quatro passos passaram; interrompido na mesma política antes de instalar dependências e executar as fases seguintes.

A política encontrou **28 ocorrências em 17 das 66 migrations do intervalo** desde `1dcb53badf370fe3274e380974d97daae2b584f4`: 14 adições de valor a enum, três remoções de constraint, nove escritas de dados e duas funções/procedures. Isso não é uma contagem de 28 defeitos produtivos. A classificação e as provas de compatibilidade/recuperação ainda precisam ser tratadas pelo processo de lançamento. Não se mudou baseline, SQL histórico ou waiver para liberar o gate.

Uma revisão independente reproduziu essas contagens nos blobs de C e encontrou um defeito no relatório: o executor colocava toda a lista na mensagem de erro, que era limitada a 500 caracteres. Os JSONs históricos ficam preservados com `summary:null` e a mensagem incompleta. A correção desta revisão compartilha o julgamento entre preflight e verify e conserva, na fase reprovada, contagens, caminhos, regras, hashes das instruções e motivos sanitizados. Nenhum SQL bruto é incluído. A mensagem curta continua sanitizada/limitada, e a execução continua falhando em `candidate-migration-policy` com `NO_GO`. As próximas execuções oficiais poderão ser examinadas por ocorrência, sem inferir a lista a partir de um texto truncado.

O reparo passou em **64 testes de preflight, verifier e candidate**, incluindo execução isolada da action e dos handlers reais do verifier, preservação da última ocorrência além de 500 caracteres, saída não zero e ausência de SQL/segredos no JSON. A recomputação sobre os blobs de C manteve os 28 findings idênticos ao classificador anterior e produziu 14.006 caracteres de metadata estruturada. Uma segunda revisão independente confirmou a manutenção da falha e do contrato de sucesso para migration aditiva. Essa validação do executor não aprova as 28 instruções para promoção.

Os runs automáticos GitHub de F [35791733475](https://github.com/LuizDanielOliveira/MaWall/actions/runs/35791733475) e [35791728201](https://github.com/LuizDanielOliveira/MaWall/actions/runs/35791728201) encerraram em `startup_failure`; o usuário mantém o Actions sem orçamento. Não houve contratação nem execução manual para substituir esse limite. O gate completo, receipt assinado e promoção continuam pendentes. O registro final e a correção do medidor não alteram as entradas de build das aplicações; depois de mergeados, os comandos oficiais devem apontar ao SHA final da main limpa, preservando este roster M/M/F.

## Operação que já foi comprovada e pendências externas

- O [monitor sintético](synthetic-restored-2026-09-22.md) voltou a executar naturalmente duas vezes, com cancelamento e heartbeat. Entrega técnica do alerta não comprova leitura por uma pessoa.
- Um [backup produtivo nativo no schema 254 foi restaurado e a API M iniciada](backup-native254-and-api-d003aede-2026-09-22.md), com smoke somente leitura. Recuperação integral de frota, failover, rollback real e três novas rodadas naturais completas ainda não foram demonstrados.
- O [estorno de sandbox foi recuperado](refund-sandbox-recovery-2026-09-22.md), com aprovação do Mercado Pago, conciliação local e idempotência. Não é prova de estorno de dinheiro real.
- O [iFood tem homologação apresentada de 60/60](ifood-homologation-assessment-2026-09-22.md), mas `IFOOD_ENABLED=false` e `INTEGRATION_WRITES_ENABLED=false` foram confirmados no snapshot atual. Acesso autenticado ao aplicativo aprovado, escopo liberado, autorização da loja, ativação delimitada e operação produtiva continuam separados dessa aprovação.
- A [capacidade do PostgreSQL](postgres-capacity-assessment-2026-09-22.md) requer decisão: aproximadamente 94% do volume de 5 GB estava usado na medição anterior. O aumento para 10 GB foi proposto com seu custo de armazenamento informado; não foi aplicado sem resposta do usuário.

O manifesto mantém `promotionEligible:false`, decisão `NO_GO` e waivers vazios. Nenhuma destas provas autoriza declarar concluídas as etapas não executadas.
