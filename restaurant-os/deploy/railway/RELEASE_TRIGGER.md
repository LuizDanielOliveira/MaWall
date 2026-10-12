# Railway coordinated release

Release: `2026-10-12-1-ia-confirm-tudo-ativado`

Updating the release identifier requests a coordinated build of the same Git
commit across every service listed below as a watcher.

The marker is a deployment trigger only. It does not bypass CI, production
preflights, database migrations, readiness checks, or Railway's rollback
behavior.

## Roster (enforced by `scripts/check-deploy-contract.mjs`)

Every directory under `deploy/railway/` must appear in exactly one of the two
lists. The gate fails when a new service is born outside the roster, when a
watcher stops watching the marker, or when an excluded service starts watching
it. Editing this file without editing the manifest — or the other way around —
is the exact drift that left `storefront-production-aa20` four commits behind
the API on 2026-08-07.

### Watchers

- `api`
- `kafka-consumer`
- `menu`
- `web`
- `worker`
- `worker-analytics`
- `worker-outbound`

### Excluded

- `db-backup` — cron de continuidade independente do rollout da aplicacao. A
  imagem observa somente `services/db-backup/src/**` e sua configuracao propria;
  um release comum nao deve iniciar um dump extraordinario nem reiniciar o job.
  Ele ships somente quando `services/db-backup/src/**` ou
  `deploy/railway/db-backup/**` muda.
- `db-backup-watchdog` — verificador horario independente. Ele compartilha o
  motor versionado de continuidade, mas observa somente esse motor e seu
  Dockerfile; um release comum nao deve fabricar uma nova prova de backup. Ele
  ships somente quando `services/db-backup/src/**` ou
  `deploy/railway/db-backup-watchdog/**` muda.
- `redpanda` — single-replica broker on a persistent volume. Its artifact does
  not change with an application release, and restarting it drags the event
  transport down for a rollout that would not touch a single byte of the broker
  image. It ships only when `deploy/railway/redpanda/**` changes.
- `synthetic-monitor` — cron funcional independente do rollout. Ele cria e
  cancela um pedido somente na filial sandbox explicitamente atestada, observa
  apenas `services/synthetic-monitor/src/**` e sua imagem, e nao deve executar
  uma transacao extra porque o marcador comum de release mudou.
- `api-homologacao` — ambiente de ENSAIO do iFood, e o unico servico da pasta
  que nao e producao. Ele roda com `NODE_ENV=development` e banco proprio,
  justamente porque em producao o stop-ship `INT_01_NOT_CERTIFIED` desliga
  `IFOOD_ENABLED`/`INTEGRATION_WRITES_ENABLED` e nao existe poller
  (`release-capabilities.ts:178-179`). Poe-lo entre os observadores faria a
  CONVERGENCIA DA FROTA de um release de producao esperar por um sandbox — e um
  sandbox fora do ar, que nao serve nenhum cliente, passaria a segurar entrega
  de verdade. Ele ships somente quando `services/api/**`, `packages/**` ou
  `deploy/railway/api-homologacao/**` muda, e seu boot e guardado por um
  preflight proprio (`homologation-deploy-preflight.ts`) que RECUSA subir se o
  ambiente parecer producao.

## Historico de gatilhos

- 2026-10-12: a Sinapse passa a preparar acoes que uma pessoa confirma. Por
  decisao do dono neste dia ("tudo ativado"), `AI_MODE=confirm` foi aplicado
  por ele na Railway nos 5 processos que leem a variavel (`api`, `worker`,
  `worker-analytics`, `worker-outbound` e `kafka-consumer`), no lugar do
  `AI_MODE=read-only` de 14/08 ("So leitura no GO" em 11/10). O Claude prepara
  prato novo com ficha tecnica e insumos novos no estoque, mudanca de prato e
  configuracoes da filial; nada acontece ate quem tem a permissao da acao
  clicar em confirmar, e a confirmacao executa pelos mesmos servicos das
  telas, na transacao idempotente, com auditoria. `shadow` e `autonomous`
  continuam na parede de codigo (`AI_01_AI_02_NOT_CERTIFIED`). O perfil beta,
  o escopo W1 e a prova `ia-claude-producao` passam a exigir `confirm`
  (docs/releases/escopo-go-w1-decisao-do-dono-2026-10-11.md). As sete
  aplicacoes acompanham o mesmo SHA nesta atualizacao.

- 2026-10-01 (3): a conta do cliente na loja publica aceita senha a partir de
  cinco caracteres no cadastro, login e recuperacao, sem exigir maiusculas,
  numeros ou simbolos. A validacao da tela e do servidor usa a mesma regra.
  As sete aplicacoes acompanham o mesmo SHA nesta atualizacao.

- 2026-10-01 (2): o painel confirma a identidade restaurada somente com a
  resposta atual de /me, sem esperar pela releitura periodica nem aceitar
  respostas de uma sessao anterior. A loja publica remove o aviso temporario
  de desfazer e mantem a exclusao da sacola imediata. As sete aplicacoes
  acompanham o mesmo SHA nesta atualizacao.

- 2026-10-01: o inspetor de produtos reserva o espaco da navegacao lateral e
  inferior em janelas pequenas. Os controles de grupos, tamanhos e sabores
  permanecem acessiveis por clique. Este marcador mantem as sete aplicacoes
  no mesmo SHA durante a correcao de layout.

- 2026-09-13: release trigger — o modo Garçom passa a ordenar necessidades
  simultâneas com tempos verificáveis, protege rascunhos durante escritas e
  reconcilia o próximo passo com mesa, produção e saldo canônicos. Pedidos,
  Cozinha e Bar mantêm uma saída visual curta e inerte quando itens deixam a
  fila, inclusive no último ticket, em todos os layouts e com movimento
  reduzido respeitado. A API também projeta timestamps operacionais que já
  existem no banco para impedir que a interface invente a idade de uma ação.
  Esta selagem leva `web`, `menu`, API e os quatro processos backend ao mesmo
  SHA, permitindo que as sondas oficiais de identidade verifiquem a frota
  inteira depois do merge.

- 2026-08-26 (2): release trigger — o trilho de pagamento fecha nos tres lugares
  onde se paga, e o cartao sai da parede. O garcom cobra na MAQUININHA pela tela
  do MaWall (intencao na Point, desfecho assincrono, veredito de cancelamento com
  TRES valores porque `ALREADY_PAID` nao e erro); o link publico cobra CARTAO com
  Secure Fields, onde o PAN nao passa pelo servidor nem pelo nosso JavaScript; e
  as duas coisas creditam a conta Mercado Pago DA FILIAL, por OAuth, sem passar
  pela conta do MaWall.

  `BLK-CARD-001` foi APROVADO pelo dono neste dia e `PUBLIC_CARD_ONLINE` saiu de
  `BETA_BLOCKED_CONDITIONAL_CAPABILITIES` — ver
  docs/releases/cartao-online-decisao-do-dono-2026-08-26.md, com o risco aceito e
  o criterio de reversao escritos antes. O bloqueio nunca foi certificacao: era
  `BLOCKED_EXTERNAL_CONTRACT` esperando uma decisao de dono, e o Secure Fields
  tinha barateado o item mais caro da lista (escopo PCI) desde que o texto foi
  escrito. `TERMINAL_PAYMENTS` continua atras de `BLK-TEF-001`, que e hardware e
  nao decisao.

  A onda tambem carrega cinco defeitos de dinheiro achados enquanto ela era
  fechada, e vale nomea-los porque nenhum tinha sintoma: o Pix na mesa
  reaproveitava a cobranca da MAQUININHA (duas formas de pagar vivas na mesma
  linha, que liquida uma vez so); o desafio 3DS recusava o pedido deixando
  dinheiro capturavel sem estorno agendado; so o Pix conferia se a conta de
  recebimento tinha mudado entre a reserva e a cobranca; o comparador de status
  de estorno lia a string inteira quando o Mercado Pago manda `status/detalhe`,
  transformando abandono — o caso normal — em alerta CRITICAL; e `CommercialModule`
  declarava metade do que injeta, de pe so porque um modulo global cobria a falta.

  Junto vem a razao de tudo isso ter passado: a suite de integracao e
  `workflow_dispatch` e o ultimo dispatch manual tinha sido em 15/08. Rodada
  contra Postgres 16 de verdade, ela tinha CINCO suites vermelhas em `main` —
  incluindo as duas provas de ponta a ponta do proprio trilho Pix, que estavam
  assim desde a troca para credencial por filial. As cinco entram verdes nesta
  onda. Alem delas, o guarda de tenant recusava todo SQL cru com comentario, e
  cancelar entrega com conta morria em 500 opaco por causa disso.

- 2026-08-25: release trigger — o veredito do callback do PagBank vira metrica
  e o pipeline Pix ganha prova contra o provedor real. Medido no sandbox: tres
  pagamentos produziram tres callbacks e os tres viraram 401 MISSING_HEADER,
  porque o sandbox notifica SEM o cabecalho de autenticidade (reclamacao aberta
  na comunidade do PagBank desde 2024, sem resposta). A recusa era invisivel —
  uma linha de log —, e agora ha contador por veredito com o denominador junto:
  sem os aceitos contados, "zero recusas" nao se distingue de "nenhum callback
  chegou", e as duas situacoes pedem acoes opostas. Junto vai a prova do
  pipeline completo (emissao, pagamento, liquidacao no razao, estorno) contra o
  sandbox REAL, primeira das duas evidencias exigidas para tirar
  PUBLIC_PIX_ONLINE da parede; a segunda, conciliacao D+1, depende da API de
  extrato EDI, que o PagBank documenta como sem ambiente de teste. Esta selagem
  existe porque `web` e `menu` ficaram corretamente SKIPPED: a onda so tocou
  `services/api/**`.

- 2026-08-24 (2): release trigger — o valor que o provedor nao confirma deixa
  de liquidar, e o vigia passa a cobrar identidade so de quem este roster
  inclui. Do lado do dinheiro: PAID sem centavos legiveis liquidava com o
  valor COBRADO, o razao copiando o pedido onde nao havia comprovante; agora
  recusa, marca e vai para a conciliacao. Do lado do vigia: o robo sintetico
  esta EXCLUIDO aqui embaixo por decisao propria, e mesmo assim o batimento
  dele era comparado com a versao da frota — um SEV2 recorrente que ninguem
  podia resolver. A autoridade sobre quem precisa compartilhar o SHA e este
  arquivo. Selagem necessaria porque `web` e `menu` nao observam
  `services/api/**` nem `services/external-watchdog/**`.

- 2026-08-24: release trigger — a campanha da fila de mortos entra em escopo
  de sistema. Tres correcoes no caminho da DLQ, todas medidas contra producao
  no mesmo dia: o CLI passou a abrir o SystemScope `dlq-drain-campaign` antes
  de tocar o banco (sem ele o guard em enforce recusou 71.347 vezes e a
  campanha descartou zero); a varredura da fila de falhas ganhou orcamento
  proprio no lote e degrada em vez de recusar (15s derrubavam as duas maiores
  familias, que medem 25s e 53s pelo proxy); e o reconciliador passou a rodar
  em modo LIMPEZA acima do teto de retencao, porque acima de 20.000 envelopes
  ele executava zero passadas — exatamente a condicao em que o lote degradado
  promete que ele limpa. Esta selagem existe porque `web` e `menu` ficaram
  corretamente SKIPPED: a onda so tocou `services/api/**`, e o vigia apitou
  RELEASE_IDENTITY_DIVERGED por 30 minutos ate o roster voltar a servir um
  SHA unico. O marcador e o remedio previsto para isso.

- 2026-08-15 (2): release trigger — a onda do garcom e da autoridade. Catorze
  becos sem saida viraram caminho (recibo que escondia a rodada seguinte,
  conta nao encontrada, caixa fechado que agora pergunta o motivo e guarda na
  carteira, entrega parcial que informa os numeros); a cortesia deixou de
  morar dentro da chave de receber pagamento; as 9 chaves document.* passaram
  a existir em migracao em vez de script manual. Junto vao as DUAS regressoes
  que a bateria pegou antes de producao: o checkout que nascia com campo vazio
  e botao morto (dois efeitos disputando o mesmo estado) e a configuracao de
  filial que se desligava por omissao com corpo parcial. Esta selagem existe
  porque o `menu` ficou corretamente SKIPPED — a onda nao tocou nos arquivos
  que ele observa — e o roster precisa servir um SHA unico para o smoke aferir
  uma identidade so.

- 2026-08-15: release trigger — conta recem-criada nasce COMPLETA e suas telas
  seguem honestas. Incidente com cliente real ao vivo: o fingerprint canonico
  do kernel idempotente caminhava dentro do Decimal do Prisma e derrubava com
  TypeError TODA mutacao cujo resultado tem campo decimal (a planta do salao
  respondia 500 em toda gravacao); o adapter Express responde `null` de handler
  com corpo VAZIO, que o cliente fail-closed le como resposta truncada, entao
  "nenhum caixa aberto" e "nenhum turno aberto" degradavam Caixa e Conta
  inteiras para "Dados indisponiveis" com a API 100% saudavel; e o
  provisionamento nascia sem os FloorObjects vinculados. Esta onda leva a
  correcao dos tres MAIS a migracao idempotente que faz o backfill das contas
  ja nascidas incompletas — o deploy conserta o tenant do cliente sozinho, sem
  ninguem tocar no banco de producao.

- 2026-08-14 (3): release trigger — endurecimento pos-abertura, tudo defeito
  REAL visto em producao na mesma noite: crash-loop do kafka-consumer (relogio
  do cliente Prisma 7 × clock_timestamp() do banco violava o CHECK do inbox em
  toda entrega; agora GREATEST + park com seek em vez de derrubar o processo,
  e o publisher realtime vira best-effort com whenReady), motor Mapbox
  condenado ao Leaflet quando a aba/painel ficava oculto no boot (prazos
  cientes de visibilidade + botao de retry explicito), banner "Atualizacao
  pendente" piscando a cada poll saudavel (kernel remote-data-state so rebaixa
  sem autoridade em janela), realtime reagindo na hora ao acordar do idle,
  403 de secao dizendo capability quando e capability, copy da IA leitura
  dizendo que o motor deterministico e desenho, e boot mais rapido (preload
  de locale/fontes, motion fora do entry, warm do chunk da rota no login).

- 2026-08-14 (2): release trigger — abre as duas paredes certificadas: Entregas
  no admin (DL-01, prova CAS 412/409/428) e IA somente-leitura sobre o motor
  deterministico (sem provedor de rede). Catalogo novo ja no ar em `c5e68de`
  com `DELIVERY_ENABLED=true` e `AI_MODE=read-only` aplicados nos 5 processos
  Node depois do codigo (nunca env novo sobre codigo velho). Esta selagem
  existe porque o push deixou o `menu` corretamente SKIPPED servindo o SHA
  anterior — a onda leva o roster inteiro ao mesmo commit para o
  `release:smoke` aferir uma identidade unica.

- 2026-08-13: release trigger — candidato REL-00 consolidado no schema de 195
  migrations (`20260813020000_ai01_ai02_private_chat`), com saga duravel de
  estorno, CAS de delivery e conversas privadas da IA. O perfil beta permanece
  fail-closed: IA, delivery publico, Pix online, cupons, mapa de endereco,
  iFood, escritas de integracao e impersonacao continuam desligados.

- 2026-08-10 (2): release trigger — plano da loja publica confiavel inteiro:
  antifraude com admissao atomica e tetos gravaveis, pre-pagamento Pix destravado
  (cobranca deixa de exigir conta), identidade da loja no link, ordem da vitrine e
  a tela do cliente com gate de navegador proprio. Migracao aditiva unica
  (20260810210000_loja_publica_confiavel).

- 2026-08-10: release trigger — leva a producao a causa visivel do fallback da
  IA (a conta da OpenAI sem credito passa a ser dita na tela, com o codigo
  `credit_exhausted` separado de excesso de chamadas), a Central de Ajuda com
  procedimento nas 30 areas, a comanda rapida (toque local + grade paginada, sem
  rolagem no catalogo) e os rotulos de mudar-de-mesa / juntar-contas dizendo a
  consequencia. Junto vai o conserto do deslocamento de 12px do `main` ao abrir
  o flyout de navegacao, que ja estava em producao.

- 2026-08-07: roster do release passa a ser afirmado pelo gate. O `menu` (a loja
  publica) entra como observador — ate aqui ele era o unico servico da aplicacao
  que nao via este arquivo, e por isso servia `5630e08b` enquanto a API servia
  `a65a8a70`.

- 2026-08-07: release trigger — reavaliar gates apos SKIPPED por flake do browser:dark no run 31200230510 (rerun verde nao reavalia o gate; este commit forca novo ciclo com suites limpas). Conteudo alvo: guard endurecido + DLQ + jornadas G2 + fix semgrep NUL.

- 2026-08-07: release trigger pos-fix do browser gate (vies de primeira amostra morto: brotli memoizado + mediana-em-estouro, tetos intocados). Ciclo para entregar guard+DLQ+G2+version stamp em producao.

- 2026-08-08: release trigger — API e workers estavam em 9cdca528 (8 commits atras) porque os commits seguintes que os tocavam tiveram CI vermelho e o ultimo verde (711def0c) so mexeu no front. Este bump leva a producao: autoridade unica de COGS, snapshot de receita/timing, segregacao de funcao no caixa (migracao), quota de cotacao por filial (migracao), prova financeira do restore e o fix de partida fria da quota.
