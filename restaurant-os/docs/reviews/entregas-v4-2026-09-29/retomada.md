# Portal V4 — estado da entrega

O usuário decidiu encerrar as novas otimizações e medições de desempenho,
concluir a segurança e integrar o trabalho à main. A retomada dessa frente
está preparada em [retomar-desempenho.md](retomar-desempenho.md). Nenhum
critério pendente ou reprovado foi promovido por essa decisão.

O fechamento de [segurança local](evidencias/testes/security-final/README.md)
foi aprovado: audit sem advisories, runtime Node 22.23.3, dependências
corrigidas, testes proporcionais aprovados e Semgrep final com zero achados
e zero erros em 3.540 arquivos. Isso não é certificação de produção nem
aceite dos critérios de desempenho adiados. GitHub Actions não é dependência
desta integração, conforme a orientação final do usuário.

## Leitura rápida

A recuperação dos 2.313 arquivos e a comparação por conteúdo com a main estão
concluídas. O portal tem prova funcional, de responsividade e de permanência;
as etapas obrigatórias locais foram aprovadas nos escopos e artefatos
identificados abaixo. Isso ainda não constitui aceite integral dos documentos.

As pendências adiadas estão concentradas na central: atribuição e correção de
custo por quadro, comparação dos modos de qualidade e confirmação temporal dos
comandos no artefato final. A revisão de teclado também identificou, nos dois
motores da main, uma lista de destinos com botões tabuláveis visualmente
ocultos. A correção usa uma lista visível ao abrir e passou dez cenários de
teclado/layout. O artefato final também passou a confirmação de texto ampliado
nos dois temas e vinte ciclos de abertura/fechamento. Resultados antigos
permanecem ligados aos artefatos que foram realmente medidos.

Há ainda onze critérios que dependem de aparelhos, aplicativos ou serviços
externos. Seus cenários estão separados em
[validacao-externa.md](validacao-externa.md). Nenhum comando manual de deploy
foi executado. A integração à main não certifica a publicação ou o runtime remoto.

O ensaio mais recente de mil paradas no artefato `3935f6a9` manteve a melhora
da digitação: proxy p95 de 88,305 ms, contra 742,38 ms na main de referência.
São cinco rodadas e 40 teclas; esse proxy não demonstra a apresentação.
O movimento do mapa ainda produziu tarefas de até 192 ms, por isso a parcela
de desempenho continua sem aprovação. A investigação e as medidas exatas de
comandos são registradas separadamente em
[performance-central.md](performance-central.md).

## Checkout e recuperação

Checkout: `C:\Users\Luiz\Documents\GitHub\MaWall`.
Branch: `codex/portal-v4-20260929`.
Base da main: `ccd7f6d10762b8fa447a485fa88ac2891c94b6f4`.
Último checkpoint medido de desempenho: `3935f6a9`; essa frente está adiada.
O mapa recebeu acesso textual visível e remoção de fade duplicado em `7419b301`;
`e938f141` move textos exclusivos do cadastro para sua parte já carregada
sob demanda e encurta o rótulo da lista para texto ampliado. `3935f6a9`
estende essa fronteira existente aos textos do livro por pedido no mesmo modal.
O gate web desse checkpoint passou 3.772/3.772 contratos, tipos, lint, build e verificações
seguintes; entregas usa 399,71/400 KiB. Os artefatos anteriores permanecem
identificados nas evidências respectivas.
Paginação da central: `4a21185a`; sessão/autorização: `8f533534`;
retenção dos marcadores: `1b0f1c53`; referências de foco: `69594a78`;
animação do portal: `6259c72`. Os manifestos de cada ensaio identificam o
artefato realmente carregado; um commit posterior de testes não muda essa identidade.

Os 2.313 arquivos iniciais eram 2.296 exclusões, um teste modificado e 16
arquivos de cache. O inventário e o patch integral foram preservados antes
da recuperação. A main já continha o trabalho útil dos sete commits antigos,
integrado por outros SHAs. A branch antiga não precisa continuar como base
de desenvolvimento; permanece como referência recuperável. O teste original
também permanece no stash de recuperação. A análise por conteúdo e os
caminhos dos backups estão em [execucao.md](execucao.md).

A main local em outro worktree estava atrasada; o trabalho partiu da main
remota atualizada. Os demais worktrees não foram alterados. O worktree criado
somente para reconstruir a baseline já foi arquivado com snapshot recuperável;
os bundles de comparação continuam preservados no checkout principal.

## Experiência implementada

Agora reúne a próxima tarefa, o endereço, a navegação e a conclusão. Corridas
reúne histórico, ganhos e recibos; Ajustes reúne posição e preferência de
navegação. Endereço completo, valor e ação têm precedência sobre metadados.
Texto ampliado, alto contraste, movimento reduzido e telas estreitas receberam
correções verificadas em Chromium. Links antigos continuam funcionando.

A conclusão com código tem uma intenção explícita. Internamente, o cliente
verifica o código e só depois envia a entrega, com identidades imutáveis e
distintas. Mudança de corrida, tentativa, geração ou base monetária interrompe
a continuação incompatível. Resultado incerto conserva o pedido exato para
reconciliação/retry. Digitar seis caracteres não envia uma entrega. GPS,
animação e troca de aba também não a autorizam.

Recebimento é declarado junto da conclusão, com nota/troco e alternativas
visíveis. Ocorrências, mercadoria de retorno, presença, custódia, pendências
de caixa e ganhos permanecem separados. O redesign não altera o domínio
financeiro nem adiciona migração de banco. A matriz produtor → efeito →
consumidor → teste fica em
[fluxos-financeiros.md](evidencias/testes/fluxos-financeiros.md).

Na central, as rotas em volume usam Canvas compartilhado; prévias e conjuntos
pequenos conservam SVG. Geometria estável continua por referência, agora com
cache vinculado à sessão/montagem e descarte de hidratação atrasada. A lista
mostra páginas de 25 cartões e, durante a busca, conserva no máximo 50 montados.
Busca, contadores e seleção no mapa continuam sobre o conjunto completo.
Rascunhos ficam em memória por sessão, corrida e revisão, inclusive durante
paginação. As medições e os limites desse desenho ficam em
[performance-central.md](performance-central.md).

Os destinos desenhados em Canvas/GL também têm uma lista textual visível ao
abrir. Fechada, ela não monta centenas de botões invisíveis; aberta, conserva
o conjunto completo e a seleção leva o foco ao cartão correspondente.
As provas de teclado, texto ampliado e ciclos de abertura estão em
[map-destinations.md](evidencias/map-destinations.md).

## Verificação e limites

O cadastro [criterios.json](criterios.json) preserva as duas fontes: 80
critérios de redesign/performance e 64 de UX/fluidez. IDs iguais dos dois
documentos são tratados como requisitos distintos. A matriz V3 conserva seus
230 registros e a verdade histórica, sem promoção automática dos resultados.

Resultados já concluídos nesta execução:

- Revisão visual geral: 112 capturas da V4, pareadas com 100 de referência;
  reflow aprovado em 72 cenários, alto contraste em oito e movimento em quatro.
- Zoom visual/pinch: 16 capturas e quatro interações, com modalidade e limites
  declarados. Emulação de texto e zoom visual não são rotulados como teste de
  teclado virtual, gesto touch ou leitor de tela em aparelho físico.
- Gate do entregador nos dois temas: dez gestos e dois campos, sem falha de
  alvo, contraste, ação coberta ou abandono; ratchets originais preservados.
- Permanência do portal concluída em 60 minutos: 632 nós em 61 checkpoints,
  zero erros e listeners sem acúmulo (39, com pico transitório de 44).
  Snapshots 15/58 sem animação CSS retida ou DOM nativo destacado; esta prova
  usa revisão estável da fixture e ciclos de abas, sem mutações operacionais.
- Histórico sintético com 10.000 registros: páginas de 50, 150 registros
  solicitados/renderizados; 20 consultas de recibo e 20 ciclos de abas.
- Suspensão real do Chromium por cinco minutos, recuperação de endereço novo
  e `pageshow.persisted` observado em navegação de histórico.
- Sete E2E de consumidores/rollout em PostgreSQL descartável passaram.
- Sete testes integrados de comandos passaram, incluindo dois clientes com
  código e declarações concorrentes, dois pools PostgreSQL reais, bloqueio
  transacional, consumo único e replay sem duplicação. Isso prova a integração
  controller/guard/domínio/banco, sem alegar dois aparelhos físicos.
- 9.479 testes unitários da API passaram nas duas execuções completas dessa
  etapa. A execução inicial passou as etapas 1–36 e reprovou três de 3.754
  contratos web. Depois da paginação, a repetição encontrou seis falhas:
  cinco contratos defasados e uma omissão de corrida nova ao Reordenar.
  `85c33a0d` corrige a âncora da página e preserva as proteções dos contratos;
  a nova suíte completa passou **3.763/3.763**, sem pular testes. As etapas
  posteriores têm resultado próprio, sem reclassificar as chamadas reprovadas.
  Após a correção de retenção dos listeners, as etapas 34–45 passaram
  novamente no checkpoint `758ba492`, agora com **3.765/3.765** contratos.
- A primeira integração com PostgreSQL passou 1.069 de 1.073 testes, em
  137 de 139 suítes. As quatro falhas foram isoladas em fuso do driver de teste
  e separador de caminhos no Windows. O banco descartável foi removido pelo
  runner. A segunda tentativa atingiu o limite original de 900 segundos sem
  resumo certificável. A terceira também atingiu esse limite (900.340 ms),
  com fingerprint de fontes inalterado e sem resumo Jest. Ambos os bancos
  isolados foram identificados e removidos, com ausência verificada. Essas
  tentativas são inconclusivas, não aprovadas; por fail-fast, a etapa de conta
  nova ainda não tinha iniciado nelas. Cada chamada conserva seu registro.
- A etapa 53, executada separadamente pelo comando original do gate,
  passou em 78,410 s: 40 invariantes em 40 chamadas HTTP de conta nova,
  com PostgreSQL e Redis reais. O fingerprint de 2.215 arquivos permaneceu
  estável. A verificação posterior confirmou banco descartável ausente,
  zero chaves do prefixo Redis e porta da API encerrada. Isso não promove
  a etapa 52 inconclusiva nem o gate completo.

O checkpoint `adc30455` corrige um defeito de compilação no Windows: caminhos
com barras diferentes faziam o analisador tratar a declaração do dicionário
como acesso dinâmico e impedir a compactação. A comparação agora usa a
identidade do `SourceFile` no mesmo programa TypeScript. Os seis testes de
análise passaram, preservando os acessos dinâmicos e a equivalência de conteúdo.
O primeiro rebuild passou e os contratos ficaram em 1.037/1.038: apenas
o orçamento total de JS reprovou, por 627 B. O Terser nativo da vitrine, em
`1ddb1fcb`, reduziu a diferença para 210 B. A configuração final em
`758ba492` encadeia Terser e Oxc dentro do build, antes de gerar os hashes,
e usa o piso Safari/iOS 16.4 já versionado. Textos, funções, propriedades
de contratos e tetos foram preservados. As etapas **46–51 passaram**,
incluindo **1.038/1.038** contratos sem skips, isolamento público, orçamento
web e verificação de segredos. O fingerprint ficou idêntico antes/depois.
O novo bundle terá sua própria identidade; os hashes dos ensaios anteriores
continuam associados aos artefatos realmente ensaiados.

A revisão compilada da vitrine encontrou um defeito também presente na
main de referência: o botão de autenticação do cartão abria `./3ds.html`
a partir de `/pedir/:slug/p/:token`, resolvendo para uma página inexistente.
O Chromium confirmou HTTP 404. `033b90db` aponta para `/3ds.html` na mesma
origem e preserva a chave opaca no fragmento, registro de uso único e prazo
de dez minutos. O teste montado usa a rota real e o resolvedor nativo de URL.
Os 22 testes focados e a repetição das etapas 46–51 passaram, agora com
**1.039/1.039** contratos de menu. A verificação compilada usa provedor
sintético local; não realiza pagamento real.

`25f41527` acrescenta indicação acessível de carregamento de recibo e um
contador de leitura que recusa resposta antiga após fechar/reabrir a mesma
corrida. O caso controlado preserva o valor da resposta nova mesmo quando a
antiga chega por último. Os 67 testes focados e a repetição das etapas 46–51
passaram, totalizando **1.040/1.040** contratos do menu. O artefato desse
checkpoint tem manifesto próprio para os ensaios compilados posteriores.

A revisão independente também encontrou um erro herdado da main na
reconciliação de retorno incerto: o fato de outra corrida já ter retornado
podia confirmar indevidamente a intenção anterior. `73bcc5fb` compara a
identidade da corrida antes de aceitar o fato. Duas regressões reproduziram
a falha antiga; depois, 71 testes e o typecheck passaram. A compatibilidade
com a API antiga sem identidade permanece explícita nos testes.
As etapas 46–51 passaram novamente, com **1.042/1.042** contratos do menu
sem skips, no artefato `73bcc5fb` preservado para a comparação final.

Na central, `dd017be8` permite que valores do resumo de recolhimento passem
à linha seguinte quando o texto ampliado não cabe junto do rótulo. A prova
visual em dois temas detectou e eliminou a sobreposição entre Eletrônicos e
o código da entrega. `69594a78` libera referências de botões após fechar
inspetor/planejador, conservando o retorno de foco e protegendo uma reabertura
antes do quadro de limpeza. Os dois testes montados em StrictMode passaram.
A repetição das etapas 34–45 passou no checkpoint `73bcc5fb`, com
**3.767/3.767** contratos, sem skips, além de tipos, lint, build, WebGL e
verificações de idioma, tokens, design, acessibilidade e segurança.

`371f6272` torna a primeira abertura do inspetor e do simulador cancelável
durante o carregamento do módulo, com indicação acessível e retorno de foco.
Uma intenção mais recente durante a espera conserva seu campo ou gatilho;
resolver o módulo antigo não reabre um painel fechado. Cinco testes focados
passaram. A repetição das etapas 34–45 terminou às 15:07:12 UTC, com
3.770/3.770 contratos e as demais verificações aprovadas. O teto separado
de tamanho reprovou em 400,20/400 KiB. `29120eac` compartilha o cabeçalho
de carregamento e transfere os textos exclusivos de cadastro de entregador
para o catálogo que chega com seu modal. Os três rótulos de veículo usados
nos cartões permanecem na carga inicial. As 499 folhas da união de catálogos
mantêm seus valores em cada idioma, sem duplicação; 26 testes focados passaram.
O build candidato ficou em 399,86/400 KiB, com as mesmas 111 respostas.
A repetição passou tipos, lint e build, mas ficou em 3.770/3.771 contratos:
um teste ainda procura `savedNoPay` apenas no arquivo inicial do catálogo.
O ajuste do teste passou a verificar também a parte sob demanda, conservando a
exigência nos dois idiomas. O build de produto daquela execução foi `29120eac`; seu
orçamento fresco passou em 399,85/400 KiB e o scanner de exposição de
segredos dos dois frontends passou. A tentativa de reutilizar esse build
foi recusada pelo guard original, que exige o mesmo commit do teste. Por
isso a confirmação de `3d8f30f6` repetiu as etapas 36–45, incluindo o build,
e passou às 15:31:14 UTC: **3.771/3.771 contratos**, sem skips, WebGL e demais
verificações aprovados. O orçamento fresco passou em **399,79/400 KiB** e o
scanner dos dois frontends passou. O fingerprint dos 4.197 arquivos ficou
idêntico antes/depois; os processos foram encerrados. O guard não foi alterado
e os artefatos anteriores conservam suas identidades.

Os relatórios [performance.md](performance.md) e
[evidencias/revisao-visual.md](evidencias/revisao-visual.md) distinguem testes,
capturas, traces, medidas, reprovações e condições externas. Logs sintéticos
não certificam parceiro real ou produção. Há GPU acelerada comprovada neste
host; falta configuração pública Mapbox utilizável. Abertura efetiva de
Maps/Waze, leitor de tela/teclado em aparelho e integrações externas precisam
de seus ambientes próprios.

Os onze critérios que dependem desses ambientes, a prova já disponível e
os cenários restantes estão em [validacao-externa.md](validacao-externa.md).

## Compatibilidade e reversão

Os endpoints, provas, intenção e revisões da API foram preservados. Não há
migração de dados a desfazer. Uma reversão de publicação deve usar o artefato
anteriormente aprovado do serviço e conferir seus consumidores; o ponto de
referência de código usado aqui é `ccd7f6d1`. Os testes de rollout/rollback
exercitam convivência de clientes e recusa de intenção antiga no mesmo link.

As medições e validações descritas foram locais. Ao encerrar a frente de
desempenho, o usuário autorizou integrar os commits à main. A integração por
fast-forward deve ser conferida pelo SHA local/remoto; não depende de GitHub
Actions e não certifica publicação ou operação real.
Backups de recuperação, stash e branch antiga foram conservados.

## Estado ao encerrar as medições

As etapas obrigatórias 1–53 têm resultados aprovados nos escopos recompostos,
registrados em `evidencias/testes/verificacao-gates.md`: menu `73bcc5fb`
e web `3935f6a9`, além dos fingerprints próprios das etapas de banco.
A passagem de `371f6272` pelas etapas 34–45 não anulou sua reprovação
separada de tamanho; a correção posterior tem prova própria.
A comparação final do portal terminou às 14:48:36 UTC no artefato
`73bcc5fb`: quinze rodadas medidas de conclusão, distribuídas entre atrasos
de rede de 0, 800 e 3.000 ms, tiveram Event Timing de 24 ms e uma intenção
humana por entrega. Problema e Ajuda também têm quinze medições completas
cada. Navegar teve resposta DOM rápida nas quinze rodadas, mas o navegador
só publicou Event Timing em cinco; a ausência das outras dez medidas não
aprova apresentação. A matriz de oito jornadas terminou às 15:42:25 UTC:
24 células de cinco medidas mais aquecimento e seis cenários separados de
falha/reconciliação, todos completos e funcionalmente aprovados. As lacunas
de Event Timing permanecem explícitas. O complemento de trace terminou às
15:49:02 UTC, com 210/210 gestos explicados ou provados e p95 máximo de
endpoint de 39,313 ms. A prova específica de retorno visível terminou às
15:51:28 UTC: quinze amostras, p95 máximo de 12 ms no DOM e 21,085 ms na
apresentação, antes da resposta. São execuções separadas; os campos nulos
originais não foram preenchidos retroativamente. O desempenho da central foi
adiado pelo usuário, com detalhes em [performance.md](performance.md) e
[performance-central.md](performance-central.md).

O estresse com
mil paradas reprovou a digitação antes da paginação. Nas cinco rodadas com
GPU do artefato `85c33a0d`, o proxy de resposta às teclas teve p95 de 85,57 ms
e máximo de 87,2 ms; isso não é prova direta de paint. Pan/zoom teve uma
tarefa de 116 ms, cuja atribuição continua pendente. Os documentos exigem
investigar tarefas a partir de 50 ms e nenhuma tarefa própria a partir de
100 ms. As matrizes restantes e a medição dos frames continuam necessárias.
Os testes funcionais passaram, sem substituir essas medidas.

A comparação final da doca em Windows com GPU terminou às 16:10 UTC,
com um aquecimento e cinco medidas por perfil e artefato. O proxy de
digitação rAF+canal teve p95 de **61,815 → 36,315 ms no pico** e de
**742,38 → 83,72 ms no estresse de mil paradas**, comparando a main limpa
`ccd7f6d1` ao pin `3d8f30f6`. São 40 teclas por célula; o proxy não é prova
direta de apresentação. As máximas de long task de digitação no estresse
foram 676/673/717/658/698 ms na main; depois, somente uma rodada teve uma
entrada de 50 ms. Nenhuma parada foi removida do conjunto pesquisável.
O pan posterior teve máximas de 102/58/163/69/96 ms: essa parcela continua
sem aprovação. O controle sem LoAF não repetiu tarefas de 100 ms ou mais,
mas não explica nem apaga os eventos da primeira coleta. A investigação e
o controle adicional com geometria por referência permanecem separados.
Dados em `evidencias/perf-antes/windows-gpu-final/dock` e
`evidencias/perf-depois/windows-gpu-final/dock`.

O portal apresentou crescimento de DOM nativo depois do minuto 40. Snapshots
mostraram subárvores destacadas retidas por animações CSS no caminho
CSSAnimation → DocumentTimeline → documento. A animação das opções de navegação
agora só existe quando o painel está aberto. O primeiro ensaio curto não
reproduziu o crescimento progressivo e não aprovou o conserto; a nova permanência
de 60 minutos terminou e os snapshots aos 15 e 58 minutos não reproduziram
o retentor ou o crescimento de DOM. A evidência completa e seus limites ficam
em [portal-retencao.md](evidencias/portal-retencao.md).

Na central, uma nova execução pico/Canvas completou 60 minutos, mas os
snapshots revelaram retenção real: os mesmos 250 destinos correspondiam a
500 modelos no minuto 5 e a 2.189 no minuto 60. Listeners de clique dos
marcadores retinham o contexto de reconciliação e suas listas antigas.
`1b0f1c53` cria esses listeners fora daquele contexto, conservando apenas
a referência de seleção e o ID. O teste com controle positivo reproduz o
defeito antigo; a variante corrigida libera as gerações obsoletas e os
marcadores continuam selecionando pelo callback atual. Seis testes
direcionados passaram, assim como a repetição integral das etapas 34–45.
A permanência corrigida terminou às 14:24:26 UTC, após 60 minutos e 61
checkpoints. Os snapshots dos minutos 0, 5, 10, 20, 30 e 60 mantiveram
exatamente 250 modelos para 250 entregas, sem gerações antigas. O heap
diminuiu 186.832 B entre os minutos 10 e 60; a execução anterior permanece
reprovada. A prova da hora pertence ao artefato `1b0f1c53`. Os ciclos de
inspetor/abas posteriores e a ocultação por cinco minutos pertencem ao
artefato `73bcc5fb`: a correção de foco reduziu os nós destacados de 219
para 12, estes ligados aos marcadores em uso. Não se atribui uma hora de
ensaio ao novo checkpoint. Detalhes e limites em
[performance-central.md](performance-central.md).

O diagnóstico completo de banco terminou abaixo dos 900 segundos: 138
suítes e os 1.073 testes executados passaram, mas um erro EPERM do reporter
temporário impediu a suíte restante de iniciar. A confirmação pelo comando
original, sem esse instrumento, **passou 139/139 suítes e 1.074/1.074 testes**
em 756,016 s. O fingerprint backend permaneceu idêntico. A checagem posterior
confirmou o banco descartável ausente e zero processos próprios restantes.
O índice [verificacao-gates.md](evidencias/testes/verificacao-gates.md)
preserva resultados e limites de cada execução. Esta seção não constitui
declaração de aceite integral.
