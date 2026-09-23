# Continuação das provas de GO — 23/09/2026

Este registro consolida observações do candidato
`1195aaeafc37afb1b4860b565ef526d2183a249d`. Não certifica um SHA posterior,
não altera o manifesto, não muda os gates e não concede promoção. O resultado
da execução integral de `release:verify` descrita abaixo permanece **NO_GO**.

Os links para `.tmp` identificam recibos locais preservados nesta sessão; esses
arquivos são ignorados pelo Git e não passam a estar publicados por este documento.
Os recibos originais não foram reescritos para transformar limitações em sucesso.
Este resumo omite credenciais, identificadores de clientes, URLs privadas e
caminhos dos ambientes temporários protegidos.

## Recuperação local do backup produtivo no schema 256

O ensaio usou um backup diário já existente, lido do armazenamento, e o restaurou
em PostgreSQL 18 privado, com bind em loopback. Não conectou ao banco de origem,
não disparou backup manual e não fez escrita no armazenamento ou na Railway.
A API executada foi compilada do SHA `1195aaea`; não era uma imagem Railway.

Resultados registrados:

- **256 migrations**, head `20260923150000_ifood_orders_production_grants`;
  schema fingerprint `sha256:e9bf64aa9e59664a` e datamodel fingerprint
  `sha256:6332640667dda785392193915a2d589b393bef864eb751a67ddb988b7d8edce4`.
- **444 métricas financeiras comparadas**, com fingerprints e sentinelas
  preservados após restore e smoke.
- API real inicializada; leitura de cardápio respondeu 200, revalidação 304,
  loja inexistente 404 e acesso protegido sem autenticação 401. O readiness 503
  era esperado nesse perfil com jobs deliberadamente desligados; não foi
  interpretado como readiness produtivo aprovado.
- Redis e as três lanes de workers executaram o ensaio local. O backlog sintético
  persistiu ao reinício do Redis; após reinício dos workers, o replay de
  `operational-load.capture` registrou **15 deduplicações**, zero novas capturas
  e zero falhas. Não houve chamada a provedor externo.
- Restore PostgreSQL: **116,18 s**. Preparação até smoke da frota local:
  **276,62 s**; incluindo cleanup: **278,84 s**. A idade do backup no restore
  era aproximadamente **13,4 h**. São medidas do ensaio local, não RTO/RPO
  integrais de produção.
- Os processos e arquivos privados deste ensaio de recuperação foram encerrados
  e removidos. Isso é distinto dos resíduos do ensaio de cartão descritos adiante.

Recibos: [índice e hashes dos artefatos](../../../.tmp/recovery-1195aaea-evidence-index-2026-09-23.json),
[resumo do restore](../../../.tmp/recovery-schema256-2026-09-23T19-43-40-794Z-summary.json),
[verificação do dump](../../../.tmp/recovery-schema256-2026-09-23T19-43-40-794Z-restore.json),
[smoke de leitura da API](../../../.tmp/recovery-schema256-2026-09-23T19-43-40-794Z-api-read.json)
e [workers/Redis](../../../.tmp/recovery-schema256-2026-09-23T19-43-40-794Z-fleet.json).

## Rollback para o fallback declarado

O ensaio válido desta continuação percorreu
**`1195aaea → 6d720b20 → 1195aaea`**. O alvo completo foi
`6d720b20a8366733af505ab9eff321d24b9018c9`, o `rollbackTargetSha` do manifesto.
Ambos os artefatos foram exportados de commits, compilados e inicializados
sobre um banco sintético restaurado no schema 256. Não houve downgrade de schema.

Os artefatos são materialmente distintos: o candidato possui 841 arquivos JS
compilados e digest
`ed608ef24f6b4a7fd54714dc8d64bcb9559cb46490a1fd5ef7aa2bd23fbcebf2`;
o fallback possui 840 arquivos e digest
`c573b0ad513a617dc96234b769dbe0a4a69677feda3b78a47b5e3c7d4d8e6948`.
As três inicializações passaram no smoke de leitura, preservando o ledger de
migrations, as sentinelas e **189 métricas financeiras da fixture sintética**.
Essas 189 métricas não são as 444 métricas do restore produtivo anterior.

O resultado é compatibilidade local de leitura e troca entre os artefatos
declarados. Não comprova rollback da imagem produtiva, troca de tráfego,
compatibilidade de todos os comandos de escrita ou recuperação de segredos.
Recibo: [rollback para o manifesto e retorno ao candidato](../../../.tmp/artifact-rollback-1195aaea-to-manifest-6d720b20-2026-09-23.json).

**Correção da interpretação histórica:** o recibo
[artifact-rollback-276921da-2026-09-23.json](artifact-rollback-276921da-2026-09-23.json)
percorreu `276921da → efc3b53f`, com o mesmo digest dos 840 arquivos JS nos dois
lados (`9d746269f0f9c6bd4c4175107d15e0f81fb1ca9f0dd08a9c9126cdd217043be9`).
Embora seu status local diga `LOCAL_SYNTHETIC_ARTIFACT_ROLLBACK_VERIFIED`, ele
não demonstrava mudança de artefato executável nem usava o fallback declarado
`6d720b20`. Portanto **não atende ao critério de rollback do manifesto** e não
deve ser reapresentado como aprovação desse critério. O ensaio posterior corrige
essa lacuna sem apagar o histórico.

## Gate integral e correção do runner de observabilidade

No SHA `1195aaea`, `release:verify` registrou **37 fases PASS** e falhou na
**38ª fase, `observability-config-validation`**. As fases aprovadas incluem
identidade, migrations, lint/typecheck/build/API unit, contratos web/cardápio,
PostgreSQL integration/e2e, canário de processos, backup, monitor e deploy.
O gate parou nessa falha; fases posteriores não são consideradas executadas.

A falha ocorreu ao descobrir/executar o plugin Docker Compose no ambiente
Windows filtrado do runner: faltava preservar `ProgramFiles`. O comando
`docker compose --file ...` retornou `unknown flag: --file`, exit 125. A
allowlist do runner local foi corrigida para incluir essa variável de ambiente.

A execução focada posterior de `observability:validate` passou: Compose config,
Prometheus config, **44 regras** e seus testes, Collector, Alertmanager, Tempo e
Blackbox. Esse resultado resolve o diagnóstico local da fase; **não transforma
a execução integral anterior em PASS** e não substitui uma execução completa
vinculada ao próximo SHA congelado.

Recibos: [execução integral](../../../.tmp/five-gates-verify-1195aaea-1790191766993.log),
[evidence.json com NO_GO](../../../artifacts/release/1195aaeafc37afb1b4860b565ef526d2183a249d/evidence.json)
e [validação focada após corrigir o runner](../../../.tmp/five-gates-observability-1195aaea-1790193518423.log).

## Monitor natural e recebimento humano

A observação somente leitura registrou jornadas naturais `HEALTHY` às
19:45:33, 20:00:36 e 20:16:23 UTC. As duas últimas eram consecutivas e recentes
na leitura de 20:17 UTC. O contrato de conclusão do monitor inclui tracking,
verificação de cancelamento e heartbeat aceito; o observador não criou cobrança.

O [recibo específico após a convergência](../../../.tmp/synthetic-post-convergence-1195aaea-2026-09-23.json)
separa as duas jornadas qualificadas: **20:00:36.651Z** e **20:16:23.115Z**,
ambas `HEALTHY`, posteriores à primeira observação de convergência dos cinco
serviços backend às 19:45:42Z. Disparos manuais: **zero**. A jornada das 19:45:33
é contexto histórico e não é contada como posterior a essa convergência.

O serviço de monitor conservava o artefato `7be9f5b2`, com o deploy de `1195aaea`
marcado `SKIPPED` pelas regras de caminhos monitorados. Isso não o transforma
na API `1195aaea` nem deve ser apresentado como identidade uniforme da frota.
Recibo: [jornadas naturais recentes](../../../.tmp/synthetic-recovery-natural-2026-09-23T20-17-04-518Z.json).

Luiz confirmou o recebimento e forneceu screenshot do Discord com as mensagens
naturais de falha e recuperação de `api-fleet` durante a convergência Railway:
`HTTP_UNAVAILABLE`/SEV1 às 16:40 e `RECOVERED`/SEV3 às 16:50, horário de São Paulo.
A recuperação cita `1195aaeafc37`. A captura foi inspecionada pela sessão
responsável pelo monitor; o recibo preserva seu SHA-256 sem publicar a imagem.
Não foi induzida nova falha nem enviada mensagem manual para produzir essa prova.

Isso comprova **recebimento humano das duas notificações**. Não comprova SLA
medido de resposta humana, atuação de remediação ou cobertura contínua de plantão.
Recibo: [alerta e recuperação recebidos](../../../.tmp/monitor-human-alert-recovery-1195aaea-2026-09-23.json).

## Tentativa controlada de cartão: bloqueada antes do pagamento

Foi preparado ambiente local com a API congelada `1195aaea`, PostgreSQL privado
no schema 256, dados sintéticos e SDK real do Mercado Pago. Credencial e public
key `TEST` foram verificadas; `/users/me` confirmou recebedor exato e `test_user`.
O limite autorizado era de três pagamentos simulados de R$1: desafio 3DS
aprovado, desafio não autorizado e recusa `FUND`.

Os Secure Fields montaram iframes, mas produziram **zero eventos `ready` dos
três campos** no navegador disponível. A tela mostrou 0/3 após o timeout;
os campos permaneciam vazios. Não houve cartão digitado, token criado ou
**qualquer POST de pagamento ao PSP**. Dinheiro real movimentado: **R$0**.
Montagem do iframe e resposta 200 em uma consulta pública ao host não comprovam
readiness do SDK. O ensaio foi encerrado como
`BLOCKED_SECURE_FIELDS_NOT_READY`, sem substituir a interação por tokenização REST.

Nenhuma resposta de pagamento foi recebida para observar `live_mode=false`;
essa condição estava protegida no harness, mas não foi exercitada. Não houve
desafio 3DS, recusa, conciliação pós-desafio ou certificação produtiva.
O `/refresh` do harness oferecia apenas GET do PSP e snapshot local; não
executava o reconciliador canônico. O recibo final corrige expressamente a
descrição planejada mais ampla que havia no recibo bruto.

API, UI e PostgreSQL próprios foram parados. A verificação final encontrou zero
processos próprios e zero listeners nas seis portas desses ambientes. O cleanup
normal encontrou `EBUSY` ao tentar remover o diretório de trabalho do processo;
dois diretórios temporários permaneceram restritos por ACL ao usuário atual,
com os bancos parados. Nenhum caminho privado ou segredo é reproduzido aqui.

Uma tentativa de limpeza restrita, com caminho exato e guardas de propriedade
e processo, foi **rejeitada pela revisão automática**, cujo único motivo
fornecido foi `blocked by policy`. O processo de exclusão não chegou a ser
iniciado. Não houve nova tentativa de exclusão nem contorno dessa rejeição.

Recibos: [closeout final e limites](../../../.tmp/sandbox-card-ceremony-closeout-20260923.json)
e [índice financeiro com roteiro de retomada](../../../.tmp/financial-evidence-handoff-20260923.md).
O `WAITING_BROWSER` do recibo bruto é histórico: o erro de cleanup interrompeu
sua última gravação; o closeout final contém o estado verificado de encerramento.

## Revisão financeira pela fila existente — alteração ainda em validação

Após as provas de `1195aaea`, foi aplicada na branch
`codex/refund-review-from-billing-20260923` uma alteração para
revisar devoluções interrompidas pela própria fila de cobranças. Ela usa o ID
persistido do RefundIntent na consulta escopada; não depende de um alerta
operacional continuar aberto e preserva as rotas canônicas de permissão,
idempotência e MFA.

A revisão independente conferiu bloqueio de ação sem autoridade fresca,
cancelamento do HTTP/replay MFA ao sair do escopo, isolamento dos placeholders
entre filiais e identidades, verificação do ID e estado retornados, distinção
entre valor da cobrança e devolução parcial e instrução explícita de conferência
no provedor antes de SEM_CAPTURA. A ação não transforma declaração do operador
em prova automática do PSP.

Validações focadas registradas: **35 testes de comportamento**, **16 testes
unitários API**, **1 teste com PostgreSQL real descartável**, **5 contratos**,
typecheck web e lint web aprovados. Recibos locais:
[comportamento](../../../.tmp/refund-review-behavior-1790195188450.log),
[API unit](../../../.tmp/refund-review-unit-1790194670954.log),
[PostgreSQL](../../../.tmp/refund-review-pg-1790194716433.log),
[typecheck](../../../.tmp/refund-review-web-1790195188460.log)
e [lint](../../../.tmp/refund-review-lint-1790195188488.log).

O componente aplicado foi também inspecionado no navegador em 390 × 844 e
1440 × 900, nos temas claro e escuro, com CSS real e API simulada. As duas ações
exigiram justificativa e atualizaram a fila simulada; offline bloqueou a revisão
e uma sessão de suporte removeu o formulário. Valores parciais ficam separados
do total e não permitem o encerramento integral sem captura, como exige a API.
Foram corrigidos o texto antigo que instruía estornar por fora, a mensagem de
sessão de suporte e os alvos de toque (mínimo de 44 px no formulário).
Isso não constitui transação produtiva, sessão autenticada real ou prova física
no Safari. A aba e o servidor da fixture foram encerrados.

Esses resultados são de alteração **ainda em validação**, sem certificar seu
futuro SHA, integração visual em produção, publicação ou fechamento de qualquer
intenção financeira. O gate de `1195aaea` não inclui automaticamente este patch.

## O que este registro mantém pendente

### Repetição integral em `aba3c090` e correção de cadência

A execução integral de `aba3c090fa46061aaf1b8228dc1db7b32366a446` passou nos
8.068 testes unitários da API, lint, typecheck e build, mas parou em
`admin-contract-tests`: o contrato existente UI-01 detectou que a nova revisão
usava refetch de 60 segundos com validade também de 60 segundos. Isso deixava
a ação sujeita a bloqueio entre atualizações. O recibo integral permanece NO_GO
em `artifacts/release/aba3c090fa46061aaf1b8228dc1db7b32366a446/evidence.json`.

A correção reduz a atualização para 30 segundos e mantém a autoridade máxima
em 60 segundos. Nenhum teste ou limiar de autoridade foi relaxado. A suíte
completa do painel passou **2.947/2.947** após a correção; recibo local:
[contratos completos após a correção](../../../.tmp/refund-review-full-web-after-cadence-20260923.log).
Essa alteração é somente web. As provas de API/restore/rollback de `aba3c090`
continuam identificadas por seu SHA de entrada; não afirmam que um próximo
painel ou gate integral já foi certificado.

- **Cloud:** restauração de volumes/serviços Railway, recuperação dos dados de
  Redis e Kafka produtivos, segredos, roteamento, failover e RTO/RPO completos.
  Os ensaios locais não certificam essas operações.
- **Três backups no schema final:** foram verificados manifestos e HEADs dos
  três backups mais recentes, com schemas **256, 254 e 251**. Apenas o primeiro
  corresponde ao candidato. Não são três restores completos nem três backups
  consecutivos no schema 256. [Recibo da seleção](../../../.tmp/recovery-backups-readonly-2026-09-23T19-38-49-594Z.json).
- **Cerimônia financeira:** a tentativa de SDK acima não fecha desafio 3DS,
  recusa ou recuperação pós-desafio. Nenhum novo estorno Pix, D+1 ou disputa
  foi provado por ela. Provas reais anteriores de venda/estorno permanecem
  separadas; não foram repetidas nem invalidadas por esse bloqueio.
- **Celular real:** o relato de teste no iPhone 12/Safari permanece válido no
  alcance informado pelo usuário. Retomada após perda de conexão no aparelho
  e repetição da versão final ficaram adiadas; emulação/local não substitui
  essa prova física.
- **Dependências externas e promoção:** GitHub Actions continua pendente por
  decisão do usuário; capacidade do banco e liberação/autorizações externas do
  iFood não são resolvidas por este documento. É necessário congelar e validar
  o SHA que efetivamente será promovido, sem atribuir a ele automaticamente as
  provas históricas de `1195aaea`.
