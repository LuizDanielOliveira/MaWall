# Conferência do candidato d003aede e histórico 41105334

Candidato desta preparação: `d003aede3342b9c7dfcaf435aa4d9bd96933ad18`, merge da
[PR #311](https://github.com/LuizDanielOliveira/MaWall/pull/311) na main em
22/09/2026 às 18:29:52 UTC. O congelamento anterior de
`41105334d072e3f3671e5a11da38c18ed55b7c49`, após a PR #309, passa a ser
histórico. Seus snapshots e resultados permanecem com o SHA original.

A preparação documental e a correção do coletor estão em
`codex/release-proof-20260922`, que incorporou a nova main. A validação local
composta da #311 não certifica publicação, CI remoto ou a operação integral no
novo SHA. A leitura posterior da frota e seu inventário são provas separadas,
não presumidas por esta reancoragem.
**Decisão formal continua NO_GO; promotionEligible continua false.**

O titular decidiu manter GitHub Actions sem pagamento. Não houve mudança de
cobrança, habilitação de serviço pago, dispensa de segurança ou fabricação de CI
verde. É possível continuar reunindo provas locais e operacionais, mas o contrato
de promoção atual exige fontes oficiais que continuam ausentes.

## O que o roteiro acerta e o que precisa corrigir

| Afirmação | Conferência após a #311 |
| --- | --- |
| Congelar candidato e vincular provas | Correto. O candidato agora é d003aede; provas anteriores mantêm seus SHAs reais. |
| Manifesto tinha 243 migrations, árvore tem 254 | A divergência foi encontrada no preflight histórico de 411. Schema e bindings da preparação precisam continuar coerentes com a árvore e o novo inventário; não bastam para emitir GO. |
| Falta toda a prova de identidade produtiva | Incorreto para 411: existe snapshot autenticado com 13 serviços, imagem/SHA, fingerprints e guardas. A publicação de d003aede exige outra observação. |
| CI oficial indisponível | Confirmado também em d003aede: três runs terminaram em startup_failure. Validação local não foi convertida em CI verde. |
| Monitor depende do GitHub Actions | Não. A causa era o trial interno expirado; ele foi reativado pelo SuperAdmin/MFA e dois ciclos naturais completos passaram. Falta comprovar reconhecimento humano do alerta. |
| Restore não foi feito | Incorreto. Além da prova inicial de 433 métricas, um backup foi restaurado, atualizado de 251 para 254 migrations e lido pela API real isolada, com 439 indicadores preservados. Recuperação Railway e retomada integral continuam pendentes. |
| Refund continua sem confirmação externa | Superado para sandbox: a mesma intenção/chave recebeu POST 201/approved e GET refunded. A recuperação local gerou uma reversão. Endpoint/worker/webhook produtivos e dinheiro real não foram certificados. |
| Mapbox público continua sem domínio permitido | Superado: domínio salvo e mapa/pino conferidos antes da #311. Os novos fluxos têm provas próprias em prévias com Mapbox real; aparelhos físicos e política de armazenamento permanente continuam fora delas. |
| Basta alterar promotionEligible para true | Incorreto. O manifesto, verificadores e receipt têm pré-condições; editar um booleano não produz provas. |
| Pode emitir GO_CONDITIONED pelo fluxo atual | Incorreto. O contrato implementado não contém esse veredito nem permite waiver silencioso. |
| iFood e Sinapse desligados estão fora do escopo comercial | Proposta e flags históricas compatíveis; isso não remove automaticamente requisitos do perfil formal. Nenhuma flag foi alterada nesta reancoragem. |

## Provas posteriores ao primeiro congelamento

- [Monitor recuperado](synthetic-restored-2026-09-22.md): código
  `7be9f5b228856156cf603b3ca43ed81354cedb72`; ciclos naturais HEALTHY às
  17:50:26.769 e 18:01:13.589 UTC, incluindo acompanhamento, cancelamento e
  heartbeat. Dois tickets CASH_ON_DELIVERY cancelados foram consultados em
  READ ONLY. O acesso interno foi reativado até 21/12/2026; não houve cobrança.
  O recibo técnico Discord não equivale a leitura ou reconhecimento humano.
- [Estorno sandbox e recuperação local](refund-sandbox-recovery-2026-09-22.md):
  fonte `41105334`; uma retomada do POST com a mesma chave confirmou a devolução
  de 100 centavos. O domínio real, em banco local descartável, recuperou o estado
  com GET do PSP e produziu uma reversão; replay não duplicou efeitos. A fixture
  liquidada foi reconstruída da evidência anterior. Não foi nova captura nem
  fluxo integral contínuo, estorno com dinheiro real ou prova do worker produtivo.
- [Restore com API](restore-schema254-and-api-read-smoke-2026-09-22.md): backup
  de 22/09 às 06:15:51 UTC, upgrade 251→254, 439 indicadores preservados. API
  exportada de `41105334`, SELECT_ONLY, jobs desligados e rede restrita ao
  loopback serviu 4 categorias e 8 itens reconciliados. RTO do motor 115,77 s,
  upgrade 3,80 s, RPO 11,60 h. Isso não mede um desastre Railway, recuperação
  das chaves, jobs ou rollback de tráfego; readiness 503 é esperada no isolamento.
- [Mapas e precisão de endereços](../../reviews/map-address-precision-2026-09-22.md):
  50 etapas locais requeridas aprovadas em composição, API 7.965 testes,
  painel 2.861 e loja 838. O ajuste final de tokens em `a42b191d` foi seguido
  por novo build, typecheck, lint e contratos web. Mapbox real foi observado em
  prévias isoladas, nos dois temas e viewport móvel. As provas foram coletadas
  durante a implementação; não são uma execução única no merge d003aede, teste
  em aparelho físico ou nova transação financeira. O domínio público já havia
  sido salvo e o mapa/pino conferidos em produção antes da #311.

A consulta GitHub no SHA d003aede confirmou `completed/startup_failure` nos
runs [35767550752](https://github.com/LuizDanielOliveira/MaWall/actions/runs/35767550752),
[35767551524](https://github.com/LuizDanielOliveira/MaWall/actions/runs/35767551524) e
[35767542712](https://github.com/LuizDanielOliveira/MaWall/actions/runs/35767542712).
Nenhum foi apresentado como aprovado.

## Histórico 41105334: banco e identidades às 16:58 UTC

Fonte: [snapshot autenticado sanitizado](release-freeze-observation-2026-09-22.json).
Credenciais existentes foram usadas em memória; o banco foi consultado em
transação READ ONLY, encerrada com ROLLBACK. Nenhum pedido, pagamento, tenant ou
variável produtiva foi alterado.

| Campo                                             | Resultado                                                                 |
| ------------------------------------------------- | ------------------------------------------------------------------------- |
| Migrations concluídas no banco                    | 254                                                                       |
| Migrations sem finished_at e sem rollback         | 0                                                                         |
| Head no banco e artefatos backend                 | `20260922121000_retention_personal_classes`                               |
| Fingerprint da árvore/artefatos                   | `sha256:140bd065a03af211`                                                 |
| Fingerprint do datamodel versionado               | `sha256:599582923e2e7c0b329afb7ce0727a897d89ef972e876915b7965ea7a2653277` |
| API e quatro workers via health/fleet autenticado | HTTP 200; ok=true; nenhum problema informado                              |
| Tenant guard nos cinco processos                  | `enforce`                                                                 |
| iFood e escritas de integração                    | `false`                                                                   |
| AI_MODE                                           | `read-only`                                                               |

A contagem e o head não substituem comparação dos SQLs aplicados nem inspeção de
drift físico. A [comparação dos checksums](migration-checksum-review-2026-09-22.json)
encontrou 247 coincidências LF e sete coincidências exatas CRLF. Os sete SQLs
atuais, convertidos somente de quebra de linha Unix para Windows, reproduzem
exatamente os hashes registrados no banco. Não há divergência SQL inexplicada
nessa comparação; não foi feita inspeção completa do schema físico nem alteração
da tabela de migrations.

## Histórico 41105334: roster observado

IDs de serviço/deploy, status e digests completos de imagem estão no JSON.

| Serviço                        | SHA publicado       | Relação com o candidato                                                       |
| ------------------------------ | ------------------- | ----------------------------------------------------------------------------- |
| MaWall / painel                | `41105334`          | Candidato observado em version.json e Railway                                 |
| intelligent-charm / API        | `7be9f5b2`          | Diff 7be9f5b2..41105334 contém somente apps/web                               |
| worker-critical                | `7be9f5b2`          | Mesmo diff; identidade também conferida em health/fleet                       |
| worker-outbound                | `7be9f5b2`          | Mesmo diff; identidade também conferida em health/fleet                       |
| worker-analytics               | `7be9f5b2`          | Mesmo diff; identidade também conferida em health/fleet                       |
| kafka-consumer                 | `7be9f5b2`          | Mesmo diff; identidade também conferida em health/fleet                       |
| storefront / cardápio          | `7be9f5b2`          | Mesmo diff; version.json consultado                                           |
| synthetic-monitor              | `7be9f5b2`          | Nesse snapshot estava CRASHED; recuperação posterior documentada acima       |
| mawall-backup                  | `4a38744e`          | Sem diff em services/db-backup/src e deploy/railway/db-backup até o candidato |
| db-backup-watchdog             | `4a38744e`          | Sem diff em services/db-backup/src e deploy/railway/db-backup-watchdog        |
| restaurant-os-kafka / Redpanda | `1d88614f`          | Sem diff em deploy/railway/redpanda                                           |
| Postgres                       | Imagem, sem SHA Git | Infraestrutura; digest preservado no snapshot                                 |
| Redis                          | Imagem, sem SHA Git | Infraestrutura; digest preservado no snapshot                                 |

Essa explicação de equivalência de fonte não inventa redeploy, não substitui
proveniência de imagem e não converte serviços antigos em artefatos do SHA novo.
Sucesso de deployment de um cron não comprova execução de backup ou entrega de
alerta humano.

## Divergências formais restantes

O [preflight histórico de 41105334](release-freeze-preflight-2026-09-22.json) passou identidade,
toolchain e worktree limpa no checkout main exato. Reprovou
versioned-candidate-manifest: inventário de agosto expirado, hashes dos manifests
de workers antigos e catálogo de variáveis divergente. Não houve PASS de
release:verify. Seu cliente pg_dump também não foi localizado no PATH dessa
execução; isso não apaga a restauração anterior com toolchain explícito.

Na inspeção histórica, o coletor prendia a identidade ao nome `zoological-energy`. O projeto real
é `e479532f-934b-48c4-a03b-e4fb52b685e2`, nome de exibição `Mawall Tecnology
Sistems`. Nome de exibição não deve substituir o ID na fronteira de confiança.
A correção recebeu testes para rejeitar outro projeto/ambiente, mesmo que o nome
seja igual.

O coletor corrigido produziu o inventário de 41105334 às 17:04:20 UTC. Seus
bytes foram preservados no [arquivo histórico](railway-inventory-41105334-2026-09-22.json),
com SHA-256
`0815331ebba68237ab3f4fc427fff2d7c173ae053d8cd897048d115f1f4eb512`.

O estado dessa coleta era AUTHENTICATED_PARTIAL, com 26 findings preservados. Eles incluíam
SHAs distintos do candidato, falta de alvo de rollback comprovado para alguns
serviços, volume antigo retido sem owner e monitor CRASHED sem deployment saudável
atual comprovado. Vários achados de metadados derivam dessa mesma ausência do
monitor; não se deve interpretá-los como 26 defeitos independentes. A recuperação
posterior não apaga os resultados históricos. O inventário canônico do novo
candidato será coletado e vinculado separadamente, após observar a publicação.

O manifesto ganhou o blocker derivado ROLLBACK_TARGETS_NOT_ALL_EXECUTABLE.
Schema, projeção estrutural e binding entre os bytes do inventário e manifesto
passaram na conferência; isso não torna a frota elegível para promoção.

Há também divergência de **escopo** registrada: o perfil beta formal declara
PUBLIC_DELIVERY, PUBLIC_ADDRESS_MAP e COURIER_LINK false; a API observada no
snapshot histórico estava true. Registrar a diferença não autoriza desligar recursos produtivos nem ampliar
silenciosamente um perfil já validado.

## Próximas provas e dependências

1. Observar a publicação de d003aede e revalidar o roster por watchPatterns,
   imagens, schema e rollback; coletar inventário novo sem apagar o de 411.
2. Preservar findings e distinguir snapshot, operação e elegibilidade. Os
   testes locais e o merge não alteram NO_GO ou promotionEligible=false.
3. Obter reconhecimento humano do alerta, revisar divergências do watchdog
   após convergência da frota e definir a renovação da conta interna antes de
   21/12/2026. A reativação e dois ciclos naturais já estão comprovados.
4. Completar a verificação dos backups distintos e o ensaio de infraestrutura,
   chaves, jobs e rollback. Um backup com upgrade 254 e API isolada já passou;
   cinco tentativas com o mesmo backup não contam como três backups distintos.
5. Completar a matriz financeira em produção, 3DS, chargeback e recuperação
   de worker/webhook. A confirmação do estorno sandbox e a reversão local não
   precisam ser repetidas nem promovidas a prova de dinheiro real.
6. Conciliar o armazenamento permanente do geocoding com a conta/contrato
   Mapbox e validar aparelhos reais. Nenhuma modalidade paga foi habilitada.
7. Reavaliar CI/segurança quando houver execução oficial ou uma mudança formal de
   governança com controles verificáveis. O contrato vigente não contém essa
   exceção; não se emite receipt GO enquanto os requisitos estiverem ausentes.

A [inspeção dos três backups recentes](backup-latest-three-2026-09-22.json)
confirmou manifestos válidos e HEADs coerentes para 20, 21 e 22/09. O mais recente
terminou às 06:15:51 UTC, antes da integração das três migrations novas, e todos
declaram schema 251. A inspeção fez 1 LIST, 3 GETs de manifestos e 6 HEADs;
não baixou dump nem decifrou conteúdo naquela inspeção. A execução posterior
restaurou profundamente o backup de 22/09; isso não substitui três verificações
profundas de backups distintos.

O projeto não precisa ser refeito. A prioridade é corrigir registros falsamente
antigos, resolver as falhas operacionais e demonstrar as propriedades restantes,
sem trocar ausência de evidência por um rótulo de aprovação.

## Smoke público durante o rollout de d003aede

Em 22/09/2026, entre 18:42 e 18:44 UTC, o storefront já apresentava deployment
SUCCESS de `d003aede`, enquanto o backend ainda executava `7be9f5b2` durante o
rollout. Esta observação não comprova convergência da frota em d003aede.

No navegador, em `pedir.mawall.com.br/pedir/canalle/endereco`, informar o CEP
18070-230 e o número 111 exibiu a rua e carregou o mapa real do Mapbox com o
pino. Em “Ajustar ponto”, a seta para a direita alterou a longitude; confirmar
recalculou a cotação exibida para R$ 5,00, 1 minuto e 0 km. Esses valores são o
resultado apresentado pela cotação, não uma medição independente de precisão.
Apagar o número removeu a taxa anterior e o botão de continuação voltou a pedir
CEP e número.

Não houve POST de pedido, sacola, pagamento ou consentimento. Ao terminar, os
campos foram limpos, a retirada foi restaurada e a aba de teste foi fechada.
A prova cobre a interação pública de endereço e cotação nessa janela de rollout;
não cria uma nova prova de pagamento, aparelho físico ou publicação do backend.
