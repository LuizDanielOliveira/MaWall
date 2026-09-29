# Diagnóstico da primeira execução das etapas 52 e 53

O gate integral anterior falhou na etapa 37. Esta execução separada não converte
essa invocação em sucesso. Os logs e o manifesto da primeira tentativa de banco
ficam preservados em `gate-database-run-52-53/`; a etapa 53 depende do sucesso da
52 e o runner mantém o fail-fast original e o limite de 15 minutos por etapa.

Resultado preservado: 137 de 139 suítes aprovadas, 1.069 de 1.073 testes
aprovados, quatro assertions reprovadas; 862,5 segundos para a etapa completa.
O runner removeu seu banco descartável ao terminar. A etapa 53 não começou.

## Horários: contrato UTC do processo de testes

Três assertions em
`restaurant-os/services/api/src/delivery/courier-portal-revision.integration.spec.ts`
(linhas 1148, 1298 e 1397 na fonte examinada) compararam horários lidos pelo
serviço com `Date.toISOString()` de um `pg.Client` cru. As duas primeiras leem
`DeliveryRun.dispatchedAt`; a terceira lê `CourierRunToken.lastSeenAt`.
Ambas as colunas são `TIMESTAMP(3)` sem timezone nas migrações, OID PostgreSQL
1114. O parser padrão do `pg` interpreta esse valor no timezone do processo;
o adapter `PrismaPg` normaliza o mesmo tipo com `+00:00`.

Uma prova local de leitura executou exatamente
`SELECT TIMESTAMP '2026-09-27 20:00:00' AS stamp` pelo `pg.Pool` e pelo
`PrismaPg.queryRaw`, com Node 22.23.2 em Windows, PostgreSQL com `SHOW timezone`
igual a UTC e os mesmos pacotes instalados (pg 8.21.0, PrismaPg 7.10.0):

| TZ do processo filho | pg OID 1114 / ISO | PrismaPg / valor normalizado |
| --- | --- | --- |
| America/Sao_Paulo | 2026-09-27T23:00:00.000Z | 2026-09-27T20:00:00+00:00 |
| UTC | 2026-09-27T20:00:00.000Z | 2026-09-27T20:00:00+00:00 |

O probe temporário `.tmp/probe-timestamp-drivers.mjs` não criou nem modificou
registros. As credenciais vieram do ambiente e não foram registradas.

A regressão `db-suite-runtime-utc.tap` passou 9/9 testes no Node 22.23.2 em
Windows. Ela primeiro reproduz o parser pg com o processo filho em São Paulo,
depois valida UTC em um filho e em seu descendente, herdando o ambiente. Também
verifica que o ambiente original e o processo pai continuam intactos.

O runner `services/api/test/run-db-suite.mjs` já define o banco descartável em
UTC e verifica `SHOW timezone`, mas seu ambiente filho herdava o timezone do
host. A correção em `d0648f1` fixa UTC somente nos processos de migração e
teste desse runner, preservando as assertions e o ambiente da aplicação em
produção. Os callers existentes compartilham o contrato de banco descartável;
os testes não sobrescrevem `process.env.TZ`. Os fusos de filial explicitamente
definidos nas fixtures continuam iguais. A prova fresh-account tem runner
próprio e não usa essas comparações `Date.toISOString()`; esse runner não foi
alterado como efeito colateral. Na repetição local das etapas 52 e 53, o
supervisor também recebeu `TZ=UTC` explicitamente no processo de teste.

Esse diagnóstico não certifica o timezone do deploy em produção nem robustez
geral a qualquer fuso. Não foi feita escrita em produção. A configuração
Railpack da API examinada não declara TZ; a diferença demonstrada aqui vem do
parser de leitura do oráculo de teste.

## Caminhos Windows: coletor de escritores

O contrato `door-payment-commands.integration.spec.ts:1401` espera exatamente
três escritores autorizados. O coletor em `:1395` produz `relative(root, path)`,
que no Windows usa barras invertidas. O conjunto de arquivos e métodos é
idêntico, mas não a representação textual. A correção em `d0648f1`
normaliza o resultado coletado para `/`; a allowlist exata permanece intacta.

Qualquer repetição depois das correções deve ter novo diretório de evidência e
novo fingerprint das fontes backend. O manifesto original não será reescrito.

## Repetição UTC: timeout preservado, sem aprovação implícita

`gate-database-utc-final-52-53/manifest.json` registra a segunda etapa 52 como
**indeterminate** por timeout em 900.373 ms; a etapa 53 não executou. O
fingerprint backend permaneceu igual durante toda essa rodada. A ausência de
linhas de falha não equivale a aprovação: não houve resumo final do Jest.

O modo de certificação original não ativa `atomic-jest-reporter.cjs` nem o
`runner.json` diagnóstico. `recordPhase` retorna sem `diagnosticTombstonePath`,
portanto não existe contador parcial confiável de suítes/testes finalizados.
Os logs continuavam criando fixtures e inicializando serviços até 11:39:45 UTC,
imediatamente antes do timeout; não mostram uma espera por handles depois de
um resumo concluído. A primeira rodada levou 823,547 s dentro do Jest e 862,5 s
na etapa inteira. Na segunda, o primeiro log Nest apareceu aproximadamente
62 s depois do supervisor, contra aproximadamente 50 s na primeira. Houve
trabalho simultâneo de portal/diagnóstico/build, mas esses dados não permitem
atribuir a diferença de duração a uma causa única.

O processo foi encerrado e a inspeção de processos não encontrou seus runners
ou Jest ainda ativos. `gate-database-utc-final-52-53/cleanup.json` documenta a
limpeza posterior: somente o banco cujo nome foi registrado no `52.log`, zero
sessões antes do DROP e ausência confirmada depois. A etapa 52 desabilita
Redis; a etapa 53, que usaria prefixo próprio, não chegou a criar recursos.

A rodada integral seguinte deve manter o limite de 900 s e reservar CPU sem
builds, testes ou traces concorrentes. Soaks leves de retenção, quando
presentes, devem ser declarados. O caso adicional V4 de código + pagamento em
duas conexões será validado separadamente antes dessa repetição; ele não foi
incluído retroativamente em nenhuma evidência anterior.

## Nova repetição UTC: segundo timeout e escopo do diagnóstico

`gate-database-utc-rerun-52-53/manifest.json` registra a etapa 52 novamente
como **indeterminate**, em 900.340 ms. O supervisor iniciou às 11:46:59 UTC e
terminou às 12:02:05 UTC de 29/09/2026. A etapa 53 não começou; o fingerprint
backend ficou idêntico antes e depois. Não há resumo final Jest nessa tentativa.
O log ainda registrava inicialização de banco e fixtures às 12:02:03 UTC,
portanto o timeout ocorreu durante os casos, antes de qualquer espera final
por handles. Houve somente os soaks leves de retenção concorrentes declarados;
não houve build, outra suíte ou trace concorrente nesta janela.

O processo foi encerrado. `gate-database-utc-rerun-52-53/cleanup.json` confirma
às 12:03:08 UTC a limpeza exclusiva do banco criado por essa chamada, com zero
sessões antes do DROP e ausência confirmada depois. Nenhum recurso de Redis
foi criado por essas etapas nessa rodada.

Os três logs de integração têm aproximadamente 0,53–0,58 MB; esse volume não
mostra um gargalo evidente de saída. O cache de tempos do Jest, preservado em
`jest-integration-perf-cache-diagnostic.json`, contém as 139 suítes da primeira
rodada concluída, com a suíte de comandos atualizada pelo foco posterior 7/7.
Sua soma de duração é 831,1 s; esse cache não é um relatório atômico de testes
e não certifica os casos das tentativas interrompidas. A primeira etapa
concluída levou 862,5 s, dos quais 823,547 s dentro do Jest, deixando margem
pequena no teto de 900 s. Ainda não há prova para atribuir a variação a GC,
CPU, PostgreSQL, concorrência dos soaks ou outra causa isolada.

O próximo diagnóstico proposto adiciona somente um reporter temporário por
suíte, com duração, heap/RSS, CPU e pausas de GC, sem chamar GC, mudar casos,
assertions, serialização ou teto. Não usa `forceExit` nem `detectOpenHandles`,
que alterariam a execução. A etapa 53 também terá execução independente para
revelar problemas próprios de conta nova/Redis, sem transformar a etapa 52 ou
a invocação integral original em sucesso. Ambos aguardam janela coordenada.

## Validação complementar do cenário V4 concorrente

`gate-database-cmd-v4-focused/manifest.json` registra a execução isolada da
suíte `courier-portal-commands.integration.spec.ts`: 7/7 testes aprovados em
46,128 s de Jest, 81,2 s na etapa com preparação e descarte. Inclui o novo
caso de código e declaração V2 por dois controllers/pools, na linha 477 do
spec. O banco próprio foi removido pelo runner. Essa execução focada não é a
etapa 52 integral.

A verificação complementar do novo código em `api-new-command-checks/`
aprovou emissão/registro e encontrou apenas uma assertion de tipo redundante
(`ladoDois!`, linha 600). Foi removido somente o `!`, sem alterar JavaScript
emitido, assertions ou sequência concorrente. A repetição preservada em
`api-new-command-checks-final/manifest.json`, concluída às 12:16:36 UTC,
aprovou lint direcionado sem diagnósticos, emissão de 836 specs e registro de
823 specs nas sete suítes vivas. O hash do spec ficou estável durante esses
checks. Não houve repetição desnecessária dos unitários da API nem alegação
de aprovação do gate integral a partir dessas verificações.

## Etapa 53 independente: aprovada

`gate-database-fresh-account-53-run/manifest.json` registra o comando original
`pnpm test:fresh-account:gate` isoladamente, aprovado em 78.410 ms, exit 0 às
12:34:16 UTC de 29/09/2026. Foram 40 invariantes em 40 chamadas HTTP: o
provisionamento real da conta, convite/login do dono, kit inicial, leituras de
conta vazia e mutações principais passaram com PostgreSQL e Redis locais.
O fingerprint dos 2.215 arquivos backend permaneceu
`56db7c2f76b6df1f5968a0125e6deb9260663749da69f0929eaa6c37db92cee0`.

O runner removeu 13 chaves do seu namespace Redis. A verificação posterior
somente de leitura, em `cleanup-verification.json`, confirmou às 12:36:03 UTC
que o banco próprio não existia, o namespace tinha zero chaves remanescentes e
a porta da API de teste estava fechada. Não houve limpeza global do Redis.

A tentativa anterior `gate-database-fresh-account-53/` não chegou a iniciar a
etapa: seu preflight exigia que todo stdout fosse exatamente a versão, embora
o subprocesso tivesse retornado exit 0 e uma linha `v22.23.2` em 205 bytes de
saída. O texto adicional não foi preservado pelo helper antigo; sua causa
exata não é inferida. O parser do helper temporário passou a exigir exit 0 e
**uma única linha de versão exata**, rejeitando versões divergentes ou
duplicadas e registrando hash/tamanho da saída. O novo probe confirmou pnpm
11.26.0 e Node 22.23.2. A tentativa abortada e seu manifesto foram preservados.

Essa aprovação é apenas da etapa 53. A etapa 52 continua inconclusiva nas
repetições, e a invocação integral original continua reprovada na etapa 37.

## Contratos corrigidos: 24/24 aprovados

`gate-database-corrected-specs-utc/manifest.json` registra 2/2 suítes e 24/24
testes aprovados, com zero pendentes: 11 em `door-payment-commands` e 13 em
`courier-portal-revision`. Jest levou 69,974 s; a etapa completa, 106,666 s.
O runner saiu com 0 às 12:45:48 UTC e registrou o descarte do banco próprio.
O fingerprint backend permaneceu inalterado durante a execução.

Essa repetição demonstra as correções dos quatro erros da primeira rodada
(três comparações UTC e o coletor de caminhos Windows), preservando as
assertions originais. O reporter passivo temporário também funcionou nas duas
suítes; seu código e hash ficam junto do manifesto, com `passive-jest.json`.
Ele observou aproximadamente 268 ms de GC acumulado e heap final de 260 MiB
nessa execução focada. Esses números não são extrapolados à integral.

A integral seguinte, em `gate-database-passive-52/`, usa as 139 suítes sem
seleção, com teto de 900 s e somente esse reporter adicional. A equipe encerrou
seus browsers, soaks e builds antes da janela; isso não afirma ociosidade de
outros aplicativos do usuário. A execução e seu resultado permanecem
separados da invocação original do gate.

## Integral instrumentada: erro do instrumento, sem timeout

`gate-database-passive-52/manifest.json` registra **failed**, sem timeout, em
789,453 s de etapa e 754,226 s de Jest. O resultado foi 138 suítes aprovadas e
uma que não iniciou: o reporter temporário recebeu `EPERM` ao renomear seu
snapshot no Windows, no callback `onTestStart` de
`postgres-pool-saturation.integration.spec.ts`. Não foi falha do produto nem
de uma assertion desse spec. A suíte contém um teste que não executou; os
outros 1.073 testes passaram. Portanto, o manifesto mantém
`completeConfiguredScope: false`; **essa rodada não aprova a etapa 52**.

O erro e o código exato do reporter foram preservados. Após observá-lo,
cessaram as leituras do snapshot mutável enquanto a rodada continuava. Não
foi alterado o instrumento em execução, não se forçou GC e o limite de 900 s
permaneceu. O sistema Windows recusou o rename, mas não há evidência para
atribuir o lock a um leitor, antivírus ou outro processo específico. A próxima
prova deverá usar o comando original, sem esse reporter customizado.

`diagnostic-summary.json` resume os dados após o fechamento do arquivo: pico
amostrado ao concluir suítes de 1.307 MiB de heap e 1.587 MiB de RSS, heap final
de 574 MiB e aproximadamente 32,02 s de GC acumulado. O processo Jest consumiu
433,08 s de CPU. As primeiras dez suítes somaram 287,53 s, e as últimas dez,
8,40 s. Não se demonstrou crescimento ilimitado de heap. A rodada terminou
abaixo de 900 s, mas diferenças de condições e o teste omitido impedem atribuir
causalmente a melhora em relação à primeira execução (862,47 s de etapa e
823,55 s de Jest) à exclusividade, memória ou qualquer fator isolado.

O runner registrou o descarte do banco. `cleanup-verification.json` confirma
às 13:01:41 UTC, por consulta somente de leitura, que ele não existia mais e
que nenhum runner/Jest/supervisor dessa rodada permanecia ativo. Redis ficou
desabilitado na integração. A equipe liberou CPU para os benchmarks seguintes;
nenhuma nova integral começou automaticamente.

## Etapa 52 original aprovada, sem reporter adicional

`gate-database-original-final-52/manifest.json` registra a execução exata de
`pnpm --filter api --fail-if-no-match test:integration`, no HEAD
`033b90db5339b1075b65c54fa58e30bd5f61bb11`, Node 22.23.2 e processo UTC. Não foram
acrescentados reporter, filtro, forceExit, GC ou tolerância. Em 29/09/2026,
13:40:31–13:53:13 UTC, passaram **139/139 suítes e 1.074/1.074 testes**, incluindo
o caso antes omitido pelo instrumento. Jest consumiu 725,159 s e a etapa inteira
756,016 s, dentro do teto original de 900 s.

O fingerprint do escopo backend permaneceu
`56db7c2f76b6df1f5968a0125e6deb9260663749da69f0929eaa6c37db92cee0` antes/depois.
`execution-window.json` declara a concorrência do ensaio leve de retenção da
central; não houve builds, outros testes ou auditorias de navegador da equipe.
Os processos do usuário não foram encerrados. Isso não prova causalidade para
os timeouts anteriores e não constitui uma comparação controlada de velocidade.

O runner registrou o DROP de
`mawall_test_20260929134044284_2c5497a50be5`. A verificação somente de leitura
em `cleanup-verification.json`, às 13:55:01 UTC, confirmou banco ausente;
`remaining-processes.json` confirmou zero runners/Jest/supervisores próprios.
Redis foi desabilitado pelo runner de integração. A equipe liberou a janela
para validações de navegador após essa confirmação.

Esta rodada aprova a **etapa 52 recomposta**; a 53 tem seu resultado separado.
Ela não transforma a invocação integral original, que falhou na etapa 37, em
uma invocação aprovada e não apaga falhas ou limitações dos demais ensaios.
