# Instrumentos complementares da Central V4

**Desempenho adiado por solicitação explícita do usuário.** Nenhum helper
está em execução. Consulte [o documento de retomada](../../../retomar-desempenho.md)
antes de reaproveitar os jobs: os smokes de apresentação de comandos e
superfícies revelaram lacunas instrumentais e não autorizam uma matriz de
aceite sem revisão. Propostas não executadas permanecem somente preparação.

As cópias aqui preservam os helpers usados e preparados durante a investigação. Copie o helper e seus arquivos auxiliares para `restaurant-os/.tmp` antes de executar, com Node 22.23.2 e a raiz de trabalho `restaurant-os`. Os imports e nomes gerados assumem essa localização. Os cenários comuns continuam em `scripts/bench-delivery-dock.mjs` e `scripts/bench-delivery-scenarios.mjs`.

`central-heap-retainers.mjs`, `central-heap-ownership.mjs` e `count-pin-records.mjs` recebem o heap gzip e o caminho do JSON sanitizado. Caminhos fortes excluem arestas weak e atalhos fora da raiz sintética. Strings de conteúdo são omitidas. Ausência nos maiores grupos de coleções não prova contagem zero: a lista desses grupos é limitada a 120; a contagem de PinRecords percorre o heap inteiro.

`prepare-lifecycle-bench.mjs` cria o cenário com aquecimento, censo e atualização de versão durante a aba oculta. `prepare-lifecycle-focus-final.mjs` acrescenta outros vinte ciclos e dumps separados para a correção de foco; execute depois do primeiro gerador. A identidade do bundle vem do manifesto do ensaio, nunca do HEAD atual. Uma frase herdada no instrumento menciona soak concorrente; os relatórios narrativos registram a concorrência efetiva de cada rodada. Não usar os tempos funcionais como aceite temporal.

`prepare-cold-surfaces.mjs` usa os dois arquivos `scenario-*-source.mjs` para acrescentar histórico/recibo e localidade. Os fixtures são canônicos e somente de leitura; histórico tem trinta linhas. O teste de dez mil registros pertence à integração PostgreSQL, não a este DOM. O feedback rAF+MessageChannel é um proxy e é registrado separadamente de Event Timing e do estado visível.

`prepare-geometry-ref-bench.mjs` cria o controle adicional de transporte por referência, idêntico antes e depois. Usa o espelho SHA do servidor e o limite de cem referências por leitura. Ele não substitui o A/B principal com o transporte legado nem apaga suas falhas.

`prepare-frame-bench.mjs` instala a sonda rAF sem dividir callbacks longos; `check-frame-probe.mjs` verifica esse controle. `summarize-central-frames.mjs` correlaciona janelas do renderer com BeginFrame/DrawFrame e produz limites conservadores de trabalho. Isso não associa automaticamente um gesto à apresentação individual. `summarize-central-longtasks.mjs` preserva a duração externa de RunTask, a duração de thread e os controladores internos; lacunas sem trabalho identificado não recebem causa externa inventada.

`central-linux-v4.mjs <dock|comandos|qualidade> <nome-do-dist-imutavel>` impõe quatro CPUs, 4 GiB, 1 GiB de shm e rede desabilitada no container. Só executar quando a declaração de janela exclusiva for verdadeira. Tile ausente e renderer por software são limitações explícitas desse ambiente; Windows com GPU real é uma célula distinta.

Os arquivos brutos de heap e trace ficam locais em `.tmp`, pois podem conter muito estado. Seus hashes de entrada, contagens sanitizadas e métodos permanecem nos JSON de evidência. `manifest.json` registra os hashes desta cópia dos helpers, e os geradores registram hashes dos instrumentos derivados.

Para a bateria final, copie estes arquivos para `restaurant-os/.tmp`, execute os geradores `prepare-cold-surfaces.mjs`, `prepare-geometry-ref-bench.mjs`, `prepare-frame-bench.mjs` e `prepare-cold-panels.mjs`, e passe explicitamente o nome do diretório imutável. `freeze-central-candidate.mjs` copia um build cujo `version.commit` coincide com o HEAD de produto e compara todos os arquivos antes/depois da cópia. A aprovação do gate é evidência separada.

`central-windows-v4.mjs <estresse|controle|dock|comandos|qualidade|superficies|geometry> <nome-do-dist>` usa GPU por hardware solicitada e registra o renderer real nos relatórios. `estresse` mede primeiro o estresse posterior; `dock` mede pico/estresse anteriores e pico posterior, sem duplicar a primeira célula. Ambos usam o LoAF limitado a 256 entradas por janela, gerado por `prepare-loaf-bench.mjs`; `controle` mede o estresse posterior sem esse observador, em amostra separada. Cada célula tem um aquecimento descartado e cinco medições. Comandos comparam ambos os artefatos; qualidade e primeiras superfícies validam o posterior. O estágio geometry é controle adicional, sem substituir os resultados do transporte legado. Cada etapa preserva seu próprio manifesto.

`central-linux-frames-v4.mjs <nome-do-dist>` registra cinco medições e um aquecimento por modo completo/leve/automático. Os traces ficam em `.tmp/central-v4-final-frame-traces`; os relatórios sanitizados são produzidos pelos sumarizadores já descritos. A instrumentação é separada da qualidade sem trace no mesmo container, para permitir avaliar seu custo. A cadência é observada nos frames, nunca presumida como 60 Hz a partir da configuração.

O container Docker Desktop usa o endpoint local `npipe:////./pipe/dockerDesktopLinuxEngine`, kernel WSL2 e as CPUs deste Windows. Por isso as baterias Linux e Windows são sequenciais, sem testes, builds, capturas ou soaks concorrentes. Os pares antes/depois são internos a cada ambiente; não se compara Windows GPU com Linux software.

`supervise-central-formal.mjs <config.json>` recebe `args`, `out`, `phase`, `artifact` e `concurrency`, inicia o runner com logs persistidos e grava PID, heartbeat, código de saída e horários. Os comandos efetivos e o nome do artefato estão nos `supervisor.json` de cada etapa. No Windows, o supervisor deve ser iniciado com `Start-Process ... -WindowStyle Hidden`; os processos pertencentes à etapa precisam ser verificados no encerramento.

`prepare-cold-panels.mjs` acrescenta uma prova compilada funcional: pausa a primeira requisição dos chunks por CDP, observa status localizado, fecha durante a espera, libera o arquivo e confirma que o painel cancelado não reaparece. Testa inspetor, simulação e cadastro nos dois idiomas. Não transforma essa execução com requisições artificialmente pausadas em medição de latência.

Os geradores de superfícies e painéis frios criam um BrowserContext por página, desativam cache HTTP e aplicam `Network.setBypassServiceWorker` antes da navegação. Esse isolamento pertence ao método frio e não altera perfis normais do usuário.

`prepare-central-presentations.mjs` deve ser executado depois de `prepare-cold-surfaces.mjs`. Copia a instrumentação de apresentação para um suplemento separado, usando `central-gesture-interaction-trace.mjs` com SHA256 congelado `f2f652002882627c95272d09bffa78758c41f48dd501a9de3d767d2ef28b76f5`. Os três eventos nativos pointerdown/pointerup/click precisam de joins exatos por frame, nó, interação, tipo, processamento e track de apresentação. Ausência ou ambiguidade permanece desconhecida. Esse suplemento não substitui os tempos do ensaio principal e não usa DrawFrame próximo como atalho.

`prepare-central-command-targets.mjs` usa `central-command-targets-source.mjs`
para criar um instrumento novo de comandos. A tentativa original em
`windows-gpu-final/comandos` é inválida porque podia aceitar alvo ausente.
O novo instrumento fixa IDs ordenados, usa a mesma busca nativa nos dois
artefatos, preserva o universo do mapa e exige alvo, hit-test, evento nativo,
corpo, versão e contagem exatos. Os smokes pareados em
`comandos-canonicos-smoke` devem passar antes da matriz completa. Preparação
fora da janela do gesto não pode ser confundida com feedback do comando.

`prepare-central-native-trace.mjs` cria uma captura diagnóstica separada,
com um aquecimento e três medidas fixas, acrescentando categorias nativas
cc/viz/gpu/scheduler/sequence_manager. Não acrescenta profiler de CPU nem
pilhas de invalidação. `join-central-task.mjs` correlaciona a LT nativa ao
RunTask com tolerância explícita de relógio; suas listas antigas top-N não
provam ausência de eventos. `extract-central-full-tail.mjs` conserva todos
os eventos do PID/TID no intervalo, sem top-N. Diferenças wall/thread não
provam CPU ociosa, e um evento novo não atribui retroativamente outro.

### Controle causal de transições e quadro mínimo

Os helpers `prepare-transition-control.mjs`, `run-transition-control.mjs`,
`bench-delivery-dock.transition-{baseline,native-opacity}.mjs`,
`explain-central-frame-work.mjs`, `explain-central-events.mjs` e
`summarize-transition-control.mjs` registram a dupla diagnóstica no pin 3d.
Restaure as cópias no diretório `.tmp` da raiz `restaurant-os`; os imports
relativos foram escritos para esse local. O driver usa Docker no mesmo host,
com quatro CPUs, 4 GiB, rede bloqueada e mounts de dados sintéticos.
O `method.json` do resultado contém os hashes anteriores à execução.

`prepare-frame-overhead-control.mjs` gera o instrumento mínimo a partir da
cópia congelada `bench-delivery-dock.frames.mjs`. Para um pin novo, execute
`run-frame-overhead-control.mjs <nome-do-diretorio-dist-imutavel>`; ele escreve
uma pasta própria por pin, mede um aquecimento e uma rodada por braço e nunca
sobrescreve os resultados 3d. `summarize-minimal-frames.mjs` lê somente marcas
e DrawFrames reais. A ausência de script nessa captura não é custo zero.
O resumo completo continua em `summarize-central-frames.mjs`; a diferença
entre braços é diagnóstico de instrumentação, não desconto autorizado.

### Comandos e próximas células do pin final

O preparo canônico executado e aprovado no smoke é a cópia congelada
`bench-delivery-scenarios.comandos.mjs`, hash `eb18f41e…`. O novo suplemento
`prepare-central-command-presentations.mjs` usa essa cópia e o join exato
`central-gesture-interaction-trace.mjs`, hash `f2f65200…`, sem alterar ambos.
Os manifests de geração distinguem propostas ainda não executadas de medidas.
A versão final do suplemento deve ter movimento real confirmado no gesto,
novo feedback visível e prova de apresentação do mesmo clique; lacunas
permanecem desconhecidas. Rode smoke pareado antes da matriz completa.

`prepare-central-final-jobs.mjs <nome-do-dist-imutavel>` escreve jobs explícitos
por célula em `.tmp` e copia esses arquivos para este arquivo de método. Cada
job pode ser executado por `run-central-batch.mjs <arquivo-jobs.json>`, com
recibo de início/fim, hash do instrumento e integridade do index. O manifesto
completo do dist continua sendo necessário: o recibo de index não o substitui.
Os diretórios de saída incluem a identidade do pin. O roteiro não autoriza
reutilizar uma medição de outro artefato como se fosse do novo bundle.
