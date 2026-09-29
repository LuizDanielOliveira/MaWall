# Desempenho e estabilidade — Portal V4

## Identidade e método

Execução local de 29/09/2026, no checkout
`C:\Users\Luiz\Documents\GitHub\MaWall`, branch
`codex/portal-v4-20260929`. Base comparada: `ccd7f6d1`, main remota obtida
nesta sessão. As tabelas finais e a matriz distinguem resultado medido,
contrato de código e validação externa. Este relatório não certifica produção.

Os testes usam Node 22.23.2 e pnpm 11.26.0. Os benchmarks do portal carregam
o bundle de produção no Chrome 154.0.8037.58 do Windows, em 390×844, DPR 2,
com API local sintética conforme o cenário declarado. Cada execução nova copia o artefato
para um diretório próprio e grava hashes de HTML/JS/CSS e fixture antes de
abrir o navegador. O relógio real continua correndo. O software de segurança
do host permanece ativo. Resultados de Linux e de GPU da central ficam
separados em [performance-central.md](performance-central.md).

O benchmark compara cinco execuções por latência artificial de 0, 800 e
3.000 ms. A latência é aplicada a cada requisição; uma conclusão com prova
ainda verifica o código e registra a entrega em duas requisições autorizadas.
A interface antiga exige dois gestos humanos; a V4 coordena as duas etapas
depois de uma intenção humana. O tempo de conclusão inclui a sondagem do
runner, portanto não é o tempo puro do servidor.

`domFeedbackMs` vem de MutationObserver: mede alteração do DOM e **não é
pintura**. Event Timing mede a duração apresentada das interações emitidas
pelo navegador, com limiar de 16 ms; ausência de amostra permanece nula.
O máximo emitido por intenção não soma eventos de uma mesma interação nem
duplica amostras. Traces são execuções diagnósticas separadas, pois o profiler
altera custo e alocação. Frames de soaks concorrentes não aprovam latência.

## Comparação da conclusão no checkpoint 45eb428e

A comparação desse checkpoint executou 15 rodadas por build, cinco por atraso, com a
mesma fixture e sem trace. Ambos terminaram todas as rodadas, emitindo um
comando de código e um de entrega por cenário. A V4 reduziu duas submissões
humanas simuladas a uma; nenhum envio foi disparado somente pelo preenchimento.

| Atraso por comando | V4 DOM mediana / p95 (ms) | V4 apresentação mediana / p95 (ms) | Amostras |
| --- | ---: | ---: | ---: |
| 0 ms | 11,1 / 13,7 | 32 / 32 | 5/5 |
| 800 ms | 13,1 / 13,7 | 40 / 40 | 5/5 |
| 3.000 ms | 16,0 / 21,2 | 40 / 48 | 5/5 |

A apresentação do gesto unificado custa um pouco mais que cada gesto antigo
isolado: na baseline, verificar teve mediana de 24 ms e entregar, 16 ms.
O benefício medido é remover a segunda submissão, com feedback abaixo de
100 ms em todas as amostras. Não houve erro, long task observada depois da
submissão ou overflow nessas rodadas. Com cinco amostras por célula, p95
nearest-rank coincide com o máximo; não se afirma INP de campo. A tabela
completa antes/depois e os tempos da sequência ficam em
[portal-comandos-comparacao.md](evidencias/portal-comandos-comparacao.md).

## Histórico e retomada

O ensaio em
`evidencias/portal-history-lifecycle-80a1660b/resultados.json` ofereceu 10.000
registros no servidor sintético. Três páginas de 50 foram solicitadas: a UI
renderizou 150 registros, sem baixar o universo inteiro. Vinte trocas de abas
e vinte consultas de recibo terminaram com 39 listeners, a mesma contagem
inicial; a diferença de heap coletado foi 248.768 bytes. Isso é uma janela
delimitada de retenção, não prova geral de ausência de vazamentos.

A suspensão CDP durou 300.004 ms. Não houve GET durante a suspensão; a
retomada recebeu o endereço alterado pelo servidor e teve no máximo um canal
de mudanças ativo. A navegação real de histórico observou `pageshow.persisted`
verdadeiro. O foco de retomada foi explicitamente despachado pelo runner.
Não se confunde esse resultado com alternância física de apps, Safari,
teclado virtual, GPS real ou abertura efetiva de Maps/Waze. A amostra logo
após bfcache tinha recursos ainda em trânsito e não é o platô final.

## Evidência visual e comportamento

As 100 capturas de referência e as 112 capturas gerais da V4 usam fixtures
alinhadas, temas claro/escuro e viewports declaradas nos JSONs. A revisão
pareada está em [evidencias/revisao-visual.md](evidencias/revisao-visual.md).
O primeiro reflow detectou oito transbordamentos com texto a 200%; ele foi
preservado como diagnóstico. O aceite usa a execução posterior completa,
com o mesmo artefato em todos os casos, e inspeção das imagens: overflow zero
sozinho não detectaria os rótulos da navegação sobrepostos.

O check de qualidade dedicado ao entregador exercita a mesma jornada nos
dois temas, preservando os ratchets existentes. Ele não substitui a jornada
inteira da loja pública nem uma inspeção com leitor de tela físico.

## Geração de HTML, diff e alocação

A revisão encontrou duas chamadas a `renderApp` para cada composição:
uma para comparar `lastHtml`, outra dentro de `renderAppFragment`. O
checkpoint `45eb428e` passou a gerar a string uma vez, compará-la e criar o
fragmento somente quando necessário. O builder fecha sobre a própria string
escapada e não aceita HTML arbitrário. Seis verificações focadas, incluindo
escape, snapshot único, composição, caret e foco, passaram em
`evidencias/testes/render-unico.tap`.

`evidencias/portal-render-cost.json` mede separadamente geração, criação do
fragmento e patch: 15 aquecimentos e 30 amostras por célula, nos estados de
conexão, código, pagamento e ocorrência. É um diagnóstico **Node/JSDOM**, com
validação concorrente; não mede pintura nem aprova o orçamento de interação.
O caminho anterior é uma reprodução da chamada duplicada com o renderer
atual, não o bundle V3. Não se atribui uma porcentagem de ganho de campo a
esse ensaio.

| Composição atual | HTML p50 / p95 (ms) | Fragmento p50 (ms) | Patch p50 (ms) |
| --- | ---: | ---: | ---: |
| Conexão | 1,776 / 2,782 | 15,433 | 2,762 |
| Código | 1,799 / 2,911 | 15,197 | 2,579 |
| Pagamento | 1,777 / 2,303 | 15,071 | 2,654 |
| Ocorrência | 1,760 / 2,828 | 16,758 | 11,858 |

O profiler de alocação de V8 amostrou a cada 16 KiB os dois caminhos, incluindo
objetos já coletados. `patch`, `keyOf` e escape aparecem nas alocações próprias
amostradas. São estimativas por pilha, não o total alocado; diferenças de heap
antes da coleta também não são interpretadas como alocações totais. O patch
continua percorrendo/serializando regiões com mudanças; a remoção da geração
duplicada não é uma afirmação de renderer inteiramente incremental.

Os traces do **Chrome com bundle de produção** ficam resumidos em
`evidencias/portal-trace-attribution.json`, com hash/tamanho dos brutos locais,
tipos de evento e amostras de CPU. No trace final de cinco ciclos de edição
de pagamento e ocorrência, a maior tarefa foi 28,49 ms; ParseHTML teve
48 eventos, p95 1,562 ms e máximo 2,027 ms. Não houve comando financeiro nesse
roteiro de edição. A janela inclui coleta explícita ao terminar: esse custo
do instrumento não é apresentado como trabalho de edição. Antes/depois da
geração única, os traces de conclusão tiveram máximos de tarefa de 31,747 e
34,175 ms; essa amostra isolada e concorrente **não demonstra melhora de
latência** nem substitui as cinco rodadas de aceite.

Os métodos estão preservados em `evidencias/metodo/`. Para reproduzir os
diagnósticos, copie os arquivos `.mjs` dessa pasta para `restaurant-os/.tmp/`
e execute dali com o diretório atual em `restaurant-os`. O runner de formulários
usa os mesmos helpers do benchmark e o bundle atual; o de render carrega as
fontes atuais. Não contêm credenciais nem realizam chamadas de produção.

## Retenção nativa e animação de navegação

A permanência do artefato `45eb428e` revelou um defeito que os testes curtos
não mostraram: depois de aproximadamente 40 minutos, a contagem de nós nativos
passou a crescer, embora o DOM conectado e o heap JavaScript parecessem estáveis.
Os snapshots localizaram subárvores destacadas retidas por
`CSSAnimation → DocumentTimeline → HTMLDocument → Global handles`.
No minuto 15 havia três CSSAnimation; no minuto 42, seis e 40 nós nativos
classificados como destacados. A contagem não identifica 40 raízes ou
dominadores distintos. Aquela execução parou antes
de 60 minutos e não é uma permanência aprovada.

A correção `6259c72` limita a animação das opções de navegação ao elemento
`details` aberto. O CSS compilado confirma: painel fechado sem animação,
painel aberto com 180 ms, nenhuma animação ativa após o término e nenhuma
com movimento reduzido. O gate de qualidade exercitou essa regra nos dois
temas. O controle curto não reproduziu o vazamento progressivo; por isso o
aceite da retenção depende da nova execução longa e dos snapshots equivalentes.

Os manifests antes/depois confirmam o mesmo JavaScript compilado
(`ea3bed4a7d4db55b0f9e145ef1d33011faf36f62f4c1bafc87221bddd0ad16f7`)
e a mesma fixture. No diff de `apps/menu/src` entre `45eb428e` e `8f533534`,
a única mudança é o seletor CSS que restringe a animação ao painel aberto.
Isso delimita a comparação ao conserto, sem atribuir o resultado a mudanças
na central. A execução corrigida começou em
**11:25:22 UTC / 08:25:22 BRT** em 29/09/2026, conforme seu supervisor.

Ela terminou normalmente às **12:25:28 UTC**, com 61 checkpoints e
3.600.468 ms no último. Os 632 nós e zero erros se mantiveram em toda a hora.
Houve 39 listeners em 60 checkpoints e um pico de 44 no minuto 10, já
normalizado no minuto seguinte. Os snapshots dos minutos 15 e 58 tiveram
zero `CSSAnimation` e zero natives classificados como destacados. Os grupos
de arrays, Maps, Sets, strings e closures no snapshot conservaram contagens
e tamanhos, sem atribuição individual à aplicação; os 33.576 B
a mais de heap V8 ficaram principalmente em código compilado e metadados.
O relatório [portal-retencao.md](evidencias/portal-retencao.md) apresenta os
deltas, as pausas do instrumento, as limitações de atribuição e a limpeza.

O roteiro conserva a revisão da fixture, consulta `/changes` e alterna
Corridas/Ajustes/Agora. Houve uma única leitura de snapshot e nenhum comando
financeiro nessa hora. A frase genérica `periodic snapshot refresh` no JSON
histórico é corrigida pelo relatório, sem alterar o registro original: esta
prova não é rotulada como 60 minutos de mutações/refetch. Os testes específicos
de comandos, histórico paginado e retomada permanecem evidências separadas.

## Reprodução

Na pasta `restaurant-os`, com o toolchain exigido e um build de produção:

```text
node scripts/bench-courier-v4.mjs --runs=5 --latencies=0,800,3000 --out=<depois>
node scripts/bench-courier-v4.mjs --runs=5 --latencies=0,800,3000 --legacy --api-prefix=/public/v1 --dist=<baseline> --out=<antes>
node scripts/bench-courier-v4.mjs --runs=0 --soak-min=60 --out=<permanencia>
node scripts/bench-courier-v4.mjs --runs=0 --history-size=10000 --lifecycle-min=5 --out=<historico-retomada>
node scripts/bench-courier-v4.mjs --runs=1 --latencies=0 --trace=<trace.json> --out=<diagnostico>
node scripts/check-courier-browser-quality.mjs
node scripts/check-delivery-v4-criteria.mjs
node scripts/check-delivery-v4-criteria.mjs --gate
```

A baseline usa `/public/v1` porque aquele build com configuração pública
vazia tinha esse prefixo. A correção V4 normaliza a configuração vazia para
`/api`, permitindo a origem do portal servir sua API. O ajuste do servidor
sintético da baseline não é uma afirmação de defeito em produção.

O verificador sem `--gate` valida integridade e rastreabilidade da matriz.
Com `--gate`, exige aprovação efetiva de todos os 144 critérios, inclusive
os que precisam de ambiente externo; não transforma bloqueios em verde.

## Comparação final do portal e limites restantes

A comparação de comandos e primeiras superfícies terminou conforme os dados
abaixo. A matriz de oito jornadas, o complemento de apresentação de Navegar
e a bateria final da central têm resultados próprios. A matriz conserva seus
estados explícitos; esta seção não constitui aceite integral.

O plano da comparação seguinte foi registrado antes das amostras em
`evidencias/metodo/portal-final-plan.json`: por latência e artefato, seis
rodadas brutas de conclusão, com a primeira excluída como aquecimento e as
cinco seguintes medidas, sem escolher descartes pelo resultado. Navegar,
Problema e Ajuda usam um contexto novo por primeira abertura, cache HTTP
desligado e cinco amostras após um aquecimento separado. Isso não simula um
processo ou JIT inteiramente frio. O helper de superfícies correlaciona
pointerdown/up/click por timestamp e interactionId; a ausência de Event
Timing continua nula. Os comandos conservam seu runner original, com a
limitação explícita de depender da entrada click emitida.

Antes de iniciar a bateria, `25f41527` acrescentou feedback de carregamento
de recibo e recusou respostas de leituras anteriores após fechar/reabrir a
mesma corrida. Os 67 contratos focados e a repetição das etapas 46–51 passaram
(1.040 contratos do menu). O artefato foi preservado em uma nova pasta, sem
sobrescrever os anteriores. O plano `portal-final-receipt-plan.json` altera
somente o destino compilado usado nas medições posteriores; a metodologia e
o descarte pré-declarado do aquecimento permanecem iguais. O ensaio anterior
de 60 minutos continua identificado por seu próprio hash, anterior a essa
mudança de leitura, e não é relabelado como uma hora desta nova build.

A revisão seguinte corrigiu em `73bcc5fb` a aceitação de retorno de outra
corrida para uma intenção incerta. O menu passou novamente nas etapas 46–51,
agora com 1.042 contratos. O destino efetivamente escolhido para a bateria
final é `portal-v4-final-return-fixed-dist`, conforme
`evidencias/metodo/portal-final-return-plan.json`, registrado antes das
amostras. A execução começou às **14:43:49 UTC**, depois do encerramento dos
gates, da permanência da central e dos navegadores de validação funcional.
Durante a medição, o trabalho paralelo ficou limitado a leitura e edição
leve, sem nossos builds, testes, outros benchmarks ou análise pesada de heaps.

O runner original de comandos abre uma aba nova por rodada no mesmo contexto
de navegador, com cache HTTP normal; usa essa mesma política nos dois
artefatos. Apenas o ensaio específico de primeiras superfícies usa contextos
isolados e cache HTTP desligado. Nenhum deles representa inicialização fria
do sistema operacional, processo do navegador ou JIT.

Essa execução terminou às **14:48:36 UTC**, com os três processos em exit 0.
As 18 rodadas brutas por artefato conservam três aquecimentos e 15 amostras
medidas. A V4 fez uma submissão humana por conclusão, um comando de código
e um de entrega, sem erro, long task ou overflow observados. O p95 do feedback
DOM foi 7,9 / 8,5 / 7,4 ms para atrasos de 0 / 800 / 3.000 ms; Event Timing
teve 15/15 amostras, todas em 24 ms. São resultados de laboratório com cinco
amostras por célula, não INP de campo. Na baseline faltaram entradas de
Event Timing em parte das rodadas: não se deduz melhora de apresentação
comparando conjuntos incompletos.

Problema e Ajuda tiveram todas as amostras de apresentação em 24 ms e
feedback DOM p95 máximo de 5,2 ms. Navegar teve feedback DOM em todas as
rodadas (p95 máximo 5,1 ms), mas somente 5/15 entradas de Event Timing. Seu
orçamento de apresentação permanece **sem medição completa**, não reprovado
por lentidão e não aprovado por ausência. O complemento de trace fica
separado dessa coleta. Os dados, contagens e definições estão em
[portal-final-comparison/leitura.md](evidencias/portal-final-comparison/leitura.md)
e `resumo.json` no mesmo diretório; o cleanup foi verificado separadamente.

## Oito jornadas com rede controlada

A matriz complementar sem trace terminou às **15:42:25 UTC**, em 471,5 s,
no mesmo pin de portal `73bcc5fb`: 24 células completas (oito jornadas por
três atrasos), cada uma com um aquecimento preservado e cinco amostras, mais
seis cenários separados de falha e reconciliação. As verificações funcionais
passaram, os fingerprints permaneceram iguais e as três limpezas terminaram;
a conferência posterior não encontrou processos próprios restantes.

As entradas de Event Timing efetivamente emitidas chegaram a 40 ms, mas
várias teclas não emitiram entrada. Seus campos permanecem nulos, sem
inferência de aprovação. Os totais de abertura inicial, instrução do servidor,
retorno, recibo e volta pelo histórico incluem rede e têm o trecho da resposta
até o DOM separado. Não se aplica o teto de interação ao total de duas
requisições de 3 s nem se chama navegação inicial de gesto de entrada.

As medidas completas ficam em
[portal-jornadas-final/medidas.md](evidencias/portal-jornadas-final/medidas.md),
com amostras, feedback visível e contagens em `resumo.json`/`resultados.json`.
O complemento único de trace, iniciado às 15:43:04 UTC, é uma execução
separada; não substitui os nulos desta matriz nem se mistura aos seus percentis.

Ele terminou às **15:49:02 UTC**, em 358,3 s, com 21 células completas e
**210/210 gestos explicados ou provados**, sem lacunas nas amostras retidas
ou repetição seletiva. Houve 120 mudanças de valor com apresentação
comprovada. Das 210 interações, 134 tiveram todos os endpoints apresentados;
76 conservam separadamente o endpoint de soltura da tecla que não precisava
de nova pintura. Isso não é rotulado como apresentação da interação inteira.
O maior p95 de endpoint foi 39,313 ms e o maior p95 de apresentação da mudança
de valor, 35,208 ms, dentro deste instrumento com tracing.

Navegar teve cinco provas válidas por latência, com p95 de apresentação de
20,503 / 21,442 / 20,735 ms para 0 / 800 / 3.000 ms. A correlação liga o
evento específico ao frame, nó, interação, processamento e apresentação,
com tratamento explícito de fallback. Os dez campos ausentes da primeira
coleta continuam ausentes; o complemento tem seus próprios registros em
`evidencias/portal-gestos-trace-final`. Fingerprint e limpeza passaram. Os
126 traces brutos (216.053.744 bytes) continuam somente no destino `.tmp`
predefinido, identificados por inventário e hash.

No ensaio original, o texto visível de espera do recibo teve p95 de
6,6 / 5,5 / 5,4 ms. O proxy rAF+canal teve 19,3 / 17,5 / 17,5 ms e não é
chamado de paint. O seletor original não observava o texto “Enviando…” do
botão de retorno; seus quinze campos de feedback visível permanecem nulos.
Uma matriz específica de 18 contextos começou às 15:50:24 UTC para observar
esse botão e a apresentação no mesmo gesto, sem alterar a coleta anterior.

Essa matriz terminou às **15:51:28 UTC**, em 64,2 s, com as quinze amostras
medidas aprovadas: o botão “Enviando…” ficou visível e foi apresentado no
mesmo gesto, antes da resposta. Os p95 de feedback DOM foram
10,6 / 11,2 / 12,0 ms e os de apresentação, 19,933 / 20,545 / 21,085 ms.
Uma intenção produziu um efeito em cada amostra; o fingerprint permaneceu
estável. A limpeza dos três processos foi confirmada e a conferência às
15:52:12 UTC não encontrou processos próprios restantes. Os resultados
ficam em `evidencias/portal-retorno-feedback-final`; os 35.526.162 bytes
de traces brutos permanecem somente em `.tmp`.

O [relatório consolidado das jornadas](evidencias/portal-jornadas-final/leitura.md)
reúne as três execuções sem misturar suas amostras. A navegação de histórico
observou BFCache real em 15/15 casos, com foco local emulado declarado;
isso não certifica a ida e a volta pelo aplicativo Maps/Waze no aparelho.
