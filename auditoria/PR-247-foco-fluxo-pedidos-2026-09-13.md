# Auditoria do PR #247 — Cozinha, Foco, Fluxo e Pedidos

Data: 13/09/2026. Repositório: LuizDanielOliveira/MaWall.

## 1. Identidade e escopo

- PR: https://github.com/LuizDanielOliveira/MaWall/pull/247
- Branch: `claude/foco-fluxo-pedidos`.
- Base de comparação: `main@799a1f4df32c2c326645d29f1d7a3ea233e716aa`.
- Candidato recebido: `5af9c522936f8decee033996b49b459ed22a83a5`.
- Checkout usado: `C:\Users\Luiz\Documents\GitHub\MaWall`.
- Estado inicial: checkout limpo em `main`; branch local homônima atrasada em `8d69ee73`, com upstream incorreto em `origin/main`.
- A branch local foi atualizada por fast-forward para o candidato remoto e passou a acompanhar `origin/claude/foco-fluxo-pedidos`. Nenhum commit do Claude foi reescrito.
- O PR recebido alterava 43 arquivos: 11.188 linhas adicionadas e 1.898 removidas. A leitura também usou `git diff -w`, pois parte do grande diff do detalhe era movimentação/indentação.
- Dez worktrees existentes do Claude foram inventariados e preservados. A integração em `.claude/worktrees/integracao-ffp` já apontava para `5af9c522`; não foi usada para fazer as correções.

A revisão cobre todas as áreas alteradas, seus consumidores e os contratos relevantes do sistema atual: produção, status comercial, logística de canal, disponibilidade das consultas, ações por permissão, acessibilidade, animação, build e CI. Não é uma declaração de homologação do iFood, auditoria financeira completa de produção ou certificação comercial de todo o monorepo.

## 2. O que vale preservar da branch

### Cozinha

O Foco separa trabalho imediato, próximos tickets, fila e passe. A mudança troca cortes silenciosos por contagens e portas explícitas, mede o espaço disponível e evita depender de uma quantidade fixa de cartões. O Fluxo passa a paginar por coluna. A reserva para o botão da Sinapse considera o modo integrado; o modo cozinha mantém seu próprio espaço.

As regras de conclusão continuam separadas da aparência: comida pronta não equivale a entrega concluída. `kds-pass-release.ts` e a tabela `orders-next-action.ts` mantêm a ligação entre canal, responsável pelo fulfillment e ação permitida. A branch não substitui essas regras por uma nova interpretação visual.

### Pedidos e detalhe do iFood

A divisão entre Entrega, Pagamento e atividade logística melhora a leitura. Código, origem, total e estado ficam no topo; dados financeiros permanecem derivados do servidor. Endereço, referência, telefone/localizador, códigos, notas, meios, troco, descontos e linhas não reconhecidas são preservados. O aviso de pré-pagamento continua explícito para evitar cobrança duplicada.

A fila vazia de pedidos do link ocupa menos espaço, mas mantém abas, pausa/retomada e acesso ao motivo. As contagens por origem têm uma regra própria de confiabilidade, em vez de converter toda ausência de dados em zero.

### Movimento

A base FLIP usa identidade estável, coordenadas relativas à rolagem e distingue mudanças operacionais de montagem, filtro e refetch sem mudança. O fallback de easing evita quebrar a renderização em engines que rejeitem a curva. Cópias de saída não recebem identidade operacional, são inertes e ficam fora da árvore acessível.

## 3. Defeitos encontrados e correções

P1 significa risco operacional relevante; P2, comportamento incorreto com condição específica; P3, robustez ou manutenção. A classificação considera o efeito observado, não o tamanho do diff.

### F01 — P1 — Concluir entrega do iFood podia ficar impossível na tela

**Gatilho:** pedido de entrega legado com `DELIVERED` local e `DSP`/estado aberto no parceiro.

**Antes:** o novo `orderIsLive` só aceitava estados ativos locais. A faixa logística e a conferência necessárias para concluir no parceiro desapareciam. O serviço `verifyDeliveryCode` permite a conclusão desse caso e a regra de despacho já continha a exceção para dados legados.

**Correção:** a tela preserva a operação da entrega iFood localmente `DELIVERED` enquanto o parceiro não a encerrou. Na direção inversa, `CON`, `CONCLUDED`, `CAN` e `CANCELLED` do parceiro encerram os controles mesmo se o status local ainda for `READY`.

**Prova:** renderização do detalhe nos dois sentidos, em `orders-detail-channel-cards.test.mjs`; revisão do serviço e de `channel-dispatch-gate.ts`. A API não precisou mudar.

### F02 — P1 — Espaço podia agir no ticket errado

**Gatilho:** operador seleciona um ticket, foca paginação, ajuda, desfazer ou outro botão e usa Espaço.

**Antes:** o listener global podia interpretar a tecla como ação do ticket selecionado, concorrendo com o controle focado. Eventos de overlays também podiam alcançar o quadro.

**Correção:** uma regra explícita de teclado respeita eventos consumidos, repetição, composição, campos editáveis, modificadores, controles nativos e overlays. A revisão adicional exige preservar os atalhos dentro do takeover do próprio KDS, que também usa `role=dialog`; bloquear qualquer ancestral `dialog` seria outra regressão.

**Prova:** testes DOM/teclado em `kds-keyboard.behavior.test.mjs`, incluindo controles focados, modal, eventos fora do quadro e takeover.

### F03 — P2 — Instruções cortadas não tinham abertura direta no Foco/Fluxo

**Gatilho:** ticket com muitos itens, nomes, notas ou modificadores; especialmente em janela baixa.

**Antes:** o encaixe podia deixar só um `+N itens`, sem abertura direta para ler as instruções restantes no Foco/Fluxo. Grade e Estações ainda ofereciam cartões completos com rolagem, mas exigiam abandonar a vista de trabalho. Uma operação que permite aprontar o ticket deve oferecer acesso claro ao conteúdo inteiro.

**Correção:** código e indicador de itens restantes abrem o detalhe completo do ticket, com notas, modificadores, cancelamentos e ações por item. A visão resumida do quadro permanece compacta.

**Prova:** renderização e abertura do detalhe, conteúdo de todos os itens e permissões em `kds-details.behavior.test.mjs`; inspeção visual complementar.

### F04 — P1 — Paginação podia pular pedidos

**Gatilho:** uma coluna tem capacidade para um cartão e um ticket protegido do fim da lista ocupa essa vaga.

**Antes:** o avanço forçado do índice e a proteção podiam repetir o mesmo ticket, pulando entradas nunca mostradas.

**Correção:** a próxima página começa no primeiro item omitido. A navegação explícita reserva uma vaga para a cabeça da página; o operador consegue percorrer a lista mesmo com seleção/proteção ativa. O estado inicial e a página explicitamente aberta são distinguidos, inclusive quando o índice é zero.

**Prova:** percurso de todos os IDs com capacidades zero, um e dois, com IDs protegidos, em `kds-fit.test.mjs`.

### F05 — P2 — Mudança de instruções não invalidava o encaixe

**Gatilho:** atualização em tempo real muda o texto de uma observação, modificador ou identificação, sem mudar estado nem quantidade de linhas.

**Antes:** a assinatura do encaixe permanecia igual. O `ResizeObserver` do recipiente fixo não garante detectar o crescimento interno das linhas. A verificação posterior ainda roda em commits, portanto nem toda mudança de texto necessariamente causava corte; o problema era manter amostras e flags de redução/verificação de um conteúdo diferente, prejudicando a nova medição e a reexpansão.

**Correção:** a assinatura inclui conteúdo de notas, modificadores, quantidade, nome de produto e identificação do ticket.

**Prova:** testes de assinatura com mudanças que preservam estado e quantidade de itens.

### F06 — P2 — Contagem do período anterior aparecia como atual

**Gatilho:** alternar o período enquanto React Query conserva `placeholderData` da consulta anterior.

**Antes:** a nova regra de contagem considerava esse dado confiável, podendo mostrar as origens e o total antigos como se pertencessem ao novo período.

**Correção:** contagens só são afirmadas com timestamp confirmado e sem `isPlaceholderData`. Ausência provisória continua sendo ausência, sem zero inventado.

**Prova:** todas as partes provisórias e a mistura de agregado novo com parte antiga, em `orders-origin-counts.test.mjs`.

### F07 — P2 — Agendados podiam ficar desatualizados sem aviso

**Gatilho:** resposta boa, cache mantido e refetch com `503`; particularmente quando o cache anterior era vazio.

**Antes:** a aba só tratava falha sem cache. No modo compacto podia continuar quase vazia, sem indicar que perdeu atualização.

**Correção:** `stale-refetch` e `offline-stale` expandem o bloco necessário, exibem aviso, última sincronização e tentativa novamente. O vencimento da leitura da fila atual usa a mesma interpretação de degradação.

**Prova:** React real com sucesso → falha → retry → recuperação em `storefront-inbox-quiet.behavior.test.mjs`.

### F08 — P2 — Animações sobreviviam a mudanças de contexto

**Gatilhos:** desmontar a tela, trocar sua raiz, mudar o filtro enquanto há consulta pendente, ocultar a aba ou ativar movimento reduzido durante a animação.

**Antes:** parte das proteções só era aplicada no começo. Chegadas e cópias de saída tinham ciclo de vida separado; animações e observadores podiam continuar após a mudança de contexto.

**Correção:** registro comum para FLIP, chegadas e saídas, com cancelamento imediato, cleanup da raiz, observadores e timers. Preferência de movimento e visibilidade também interrompem animações já iniciadas.

**Prova:** testes comportamentais com React/jsdom, eventos de preferência/visibilidade e WAAPI simulada em `flip.test.mjs`, `orders-row-flip.behavior.test.mjs` e `kds-motion.behavior.test.mjs`.

### F09 — P2 — Novo movimento podia partir de uma posição intermediária

**Gatilho:** relógio, seleção ou refetch provoca um commit enquanto um cartão está animando; depois chega outro evento operacional.

**Antes:** `getBoundingClientRect` via o cartão transformado, e a posição intermediária podia substituir a posição final na referência. O movimento seguinte ou a cópia de saída começava deslocado.

**Correção:** commits sem evento preservam a geometria final; eventos novos cancelam a animação anterior antes de medir. Chegadas informam sua atividade ao hook. Trocar a raiz reinicia o histórico geométrico.

**Prova:** commits durante movimento e evento subsequente, em geometria controlada.

### F10 — P3 — Limpeza e limites auxiliares de movimento

`cancelFlips` agora libera seu registro de forma síncrona e idempotente, sem depender da entrega assíncrona do evento `cancel` da Web Animations API. Elementos sem área ou muito afastados horizontalmente não entram na animação. O histórico de toques do KDS expira na janela de 60 segundos usada para decidir a curva, evitando acumular IDs durante operação contínua.

### F11 — P2 de validação — O PR já chegava com CI vermelho

O candidato original falhou nos dois jobs de qualidade pela mesma asserção: `storefront-queue-decision-contract.test.mjs` exigia literalmente um callback de uma expressão para `pause.mutate(0)`. O callback passou a fechar o motivo expandido e ganhou bloco. O teste foi ajustado preservando a prova comportamental de que o clique em “Voltar a receber” envia `minutes=0`.

Run original: https://github.com/LuizDanielOliveira/MaWall/actions/runs/34754594973

Nesse run, o frontend reportou 2.209 testes aprovados, uma falha e um skip. Os passos posteriores de banco/integração do job completo não constituíam prova aprovada: ficaram sem execução após a falha.

### F12 — P2 de validação — Contratos não eram portáveis para Windows

Foram observados extratores dependentes de LF e um caminho baseado em `URL.pathname`, que produzia `C:\C:\...` no Windows. As leituras relevantes agora normalizam CRLF; o caminho usa `fileURLToPath`. Nenhuma condição de negócio foi removida.

O primeiro teste de tamanho de CSS também leu um build antigo já existente. Após construir o candidato, o orçamento passou. Um resultado sobre `dist` antigo não foi contabilizado como regressão do novo código.

### F13 — P1 — Detalhe de Pedidos ficava impraticável em 1280×640

**Prova observada:** com pedido preenchido, o painel tinha aproximadamente 188 px, dos quais 131 px eram ocupados pelo topo fixo. Sobravam 57 px para leitura; a ação de saída para entrega ficava cortada. A tela vazia passava no gate padrão, por isso a fixture preenchida foi decisiva.

**Correção:** em desktop com até 700 px de altura, o detalhe aberto ganha área mínima de leitura e a página pode rolar até ele. A seleção de outro pedido o revela depois do layout; polling do mesmo pedido preserva a posição do operador. A geometria reside em `commerce-v2.css`, seu dono canônico; a baseline de CSS legado não foi ampliada.

A instrumentação revelou uma transição CSS involuntária de `min-height`/`max-height`: o painel ainda estava em 188 px quando a rolagem era solicitada e depois crescia para 528 px. A regra de movimento reduzido fornecia duração sem restringir a propriedade padrão `all`. O painel baixo agora permite transição somente de cores; sua geometria já está resolvida quando o callback de seleção executa. A solução final usa um único frame e não mantém um observador. O teste cobre polling, nova seleção e janela alta, e a bancada verifica a primeira seleção após carregar a página.

Isso substitui a promessa original de que a página nunca rolaria em 1280: nessa altura, a prioridade é conseguir consultar e operar o pedido. Lista e detalhe conservam sua rolagem interna.

### F14 — P2 — Entrega ainda aberta aparecia em Concluídos

Mesmo após recuperar a ação no detalhe em F01, a lista recolhia o pedido legado `DELIVERED`/`DSP` em “Concluídos hoje”. O agrupamento agora mantém a entrega despachada em rota enquanto o parceiro continua aberto. Estados terminais do parceiro continuam terminais.

O agregado por status da API não soma essa exceção legada. Quando a lista traz evidência operacional que contradiz esse agregado, a contagem da origem afetada e de “Todos” é omitida. Não foi inventado um incremento juntando leituras diferentes, nem alterado o endpoint. A detecção depende dos pedidos carregados; ela não transforma esse agregado numa contagem completa da operação do parceiro.

### F15 — P2 — Robustez do novo detalhe da cozinha

A revisão da implementação do detalhe encontrou dois riscos adicionais: o trap de teclado do takeover podia capturar Tab de uma modal renderizada em portal; e guardar a abertura dentro do cartão fazia a janela fechar quando a chegada de outro ticket mudava o cartão de zona ou a paginação o desmontava.

O trap agora só trata alvos contidos em sua própria raiz DOM. O Board mantém uma única modal, guardando apenas ID e escopo; conteúdo, status e permissões são derivados do snapshot atual. A janela permanece durante reordenação, troca de vista e paginação, e fecha quando o ticket sai da fila ou muda o escopo. Remover e depois recolocar o ticket não reabre a janela.

Os testes usam Focus/Flow e Modal reais: atualizam instruções, revogam permissão, ativam busy, paginam e verificam o VM recebido pelo comando. A bancada Chromium verificou Tab até o nono item e Escape nos 24 cenários.

A revisão também corrigiu o retorno de foco depois que o launcher original deixa de existir. Ao fechar, o KDS procura o botão de detalhes do cartão atual; se o cartão está fora da página, foca o quadro. O fallback só atua se o foco caiu no `body`, depois do cleanup, e não existe outra modal nem uma nova escolha de foco do usuário. O componente Modal e seu lifecycle compartilhado não precisaram mudar.

### F16 — P2 — Origem e relógio se sobrepunham no Fluxo estreito

Em 1280×640 escuro, o mínimo zero da primeira trilha do cabeçalho permitia que origem/atendente fossem pintados sob o relógio. A trilha agora reserva o mínimo intrínseco do texto. A lista do cartão preenchido também ganhou uma coluna que pode encolher: o nome é truncado dentro de seu espaço, enquanto o detalhe mostra o nome completo em múltiplas linhas.

A matriz final mediu explicitamente sobreposição entre os blocos de origem/atendente e relógio, itens fora de sua lista, cartões cortados, hit-test dos controles e overflow horizontal. Todos ficaram em zero.

### F17 — Validação — Fixtures novas também obedecem ao SAST

O primeiro envio das correções (`4df92956`) foi bloqueado pelo Semgrep por duas atribuições de `innerHTML` em `kds-keyboard.behavior.test.mjs`. Eram montagens locais de fixture com texto constante, não uma vulnerabilidade comprovada na aplicação. Ainda assim, infringiam a regra do repositório contra sinks de HTML. As fixtures foram convertidas em criação explícita de elementos; a regra e os arquivos de ignore permaneceram intactos.

## 4. Sistema atual: avaliação por fronteira

| Fronteira | Evidência examinada | Conclusão e limite |
| --- | --- | --- |
| Tenant/filial | Guards estruturais e ratchet de queries | 161 models classificados, 58 relações críticas compostas e 112 constraints validadas pelo contrato de migration. O ratchet analisou 2.083 queries e mantém 351 ocorrências sem `tenantId` em 70 arquivos na baseline; isso não equivale a 351 vazamentos comprovados nem a ausência total de dívida. |
| Produção → pedido → logística | `kds-pass-release`, `orders-next-action`, despacho e serviço de conferência | A interface deve obedecer ao responsável real pela conclusão. F01 corrige uma divergência introduzida no detalhe. Regras transacionais de API permanecem iguais à base. |
| Pagamento | Cartão do detalhe e dados/notas do servidor | A tela não passa a ser autoridade de cobrança. Valor mostrado, recebido, repassado e devolvido são fatos distintos; esta branch não prova liquidação em provedor. |
| Consulta/realtime | Chaves, placeholder, timestamps e estado remoto | Realtime continua notificando mudanças; leituras HTTP/cache têm estado de confiabilidade. F06/F07 corrigem afirmações indevidas de atualidade. |
| Offline | Comandos KDS e kernel já existente | A alteração de visual não autoriza gravar estado financeiro local como verdade. Testes de UI com transporte simulado não substituem replay/concorrência com banco. |
| Segurança frontend | Gate de CSP, source maps, servidor e JS inline | Contrato do repositório aprovado. Headers efetivamente publicados não foram medidos nesta auditoria do PR. |
| Operação/deploy | Contratos de observabilidade, backup, workers e manifests | Os contratos passaram. Não foi feito restore real ou deploy de produção durante a validação local. |
| Registro de testes | Specs da API e suites vivas | 659 specs da API no total, todas alcançadas por alguma das sete suites vivas; esse número inclui testes unitários e não significa 659 specs de integração. O registro prova seleção executável, não aprovação de cada teste. |
| Governança GitHub | Ruleset consultado ao vivo | `Static checks and test suites` e `Portable Semgrep SAST` são obrigatórios; branch deve estar atualizada e threads resolvidas. Não foi usado bypass. |

## 5. Qualidade e manutenção

A branch melhora o trabalho do operador, mas o código continua complexo. `OrderDetailPanel.tsx` concentra apresentação, queries, comandos e muitos estados. `orders-v3.css`, `kds.css` e o hook de encaixe acumulam regras especializadas. São candidatos a extração incremental com provas de comportamento, depois de estabilizar esta entrega; um refactor amplo junto das correções aumentaria a superfície de regressão sem necessidade.

Há contratos estáticos que procuram strings ou o primeiro bloco CSS correspondente. Duas alterações corretas de estrutura já bastaram para fazê-los falhar. Os novos testes de interação/render ajudam, mas não transformam toda a suíte em teste de comportamento. Quando esses contratos precisarem mudar novamente, a melhoria adequada é testar o resultado/estrutura relevante, preservando o sinal que guardam.

Pedidos mantém limites separados para oito FLIPs e oito chegadas. O planejador do Foco/Fluxo limita a oito os movimentos que gerencia, mas chegadas marcadas `is-recent` usam CSS independente e ficam fora desse contador. Portanto, não existe prova de um teto global de oito animações em toda a interface. Essa diferença foi mantida e merece medição em hardware de balcão antes de uniformização. A sequência desta auditoria chegou a quatro elementos simultâneos; não foi um teste de saturação do orçamento.

O catálogo de i18n e o orçamento de lint também são ratchets: passar significa não piorar a dívida permitida, não zerar todas as ocorrências legadas.

O retorno lógico do foco após remontagem foi incluído na correção F15. Os testes cobrem também a presença de outro diálogo, para que o fallback não tome seu foco.

## 6. Provas e limites

Toolchain usada: Node `22.23.1` e pnpm `11.9.0`, em `C:\Users\Luiz\.mawall-toolchain\node-v22.23.1-win-x64`. O Node 24 padrão do terminal não foi usado como evidência de aprovação.

Logs locais ficam em `.tmp/pr247-*`; a bancada de pedidos usa build real com HTTP interceptado e a bancada de KDS usa os componentes reais com transporte de fixture. Os resultados de GitHub e o SHA efetivamente integrado ficam no PR, vinculados ao candidato enviado. Não se deve interpretar uma rodada anterior como aprovação de um commit posterior.

### Validação local integrada

| Verificação | Resultado |
| --- | --- |
| Frontend completo | 2.243 testes aprovados, zero falhas e zero skips; Node 22, concorrência quatro. |
| TypeScript e build web | `tsc --noEmit` e build com `tsc -b`/Vite aprovados. |
| Lint web | PASS; `react-hooks/exhaustive-deps` em 36/39. A bancada temporária também foi corrigida para não contaminar o gate com `any`. |
| Bundle, security, secrets, a11y, design, tokens, i18n e integration-budget | Oito gates aprovados, nenhum deles pulado na rodada selecionada. |
| JavaScript inicial gzip | 157,67 KiB / teto 165 KiB. |
| CSS global gzip | 65,88 KiB / teto 70 KiB. |
| Maior chunk lazy gzip | 66,20 KiB / teto 70 KiB. |
| Caminho inicial do dashboard | 254,02 KiB / teto 300 KiB. |
| Transferência de scripts em Pedidos | 358,21 KiB / teto 400 KiB, conforme métrica do gate. |
| Transferência de scripts em Cozinha/Bar | 356,17 KiB / teto 400 KiB, conforme métrica do gate. |
| Tenant isolation, tenant scoping, integration registration, operations e deploy | Contratos aprovados; limites de interpretação na seção 4. |
| KDS preenchido em navegador | 24/24 cenários aprovados: 1920×1080, 1366×768 e 1280×640 × claro/escuro × Foco/Fluxo × integrado/kiosk. |

A matriz KDS mediu 118 cartões/linhas e 274 controles: zero cortes, controles obstruídos, sobreposição entre origem e relógio, item fora da lista, overflow horizontal ou erro JavaScript. Cada cenário abriu os nove itens completos; Tab alcançou o nono e Escape fechou, sem disparar comando de negócio. Foram retidas 48 capturas.

Capturas da fixture local, não de pedidos reais:

![Fluxo em 1280×640, tema escuro, após corrigir origem e relógio](assets/pr-247/kds-fluxo-1280-escuro.png)

![Detalhe completo do ticket em 1280×640, tema escuro](assets/pr-247/kds-detalhe-1280-escuro.png)

Em 1280×640, o AGORA integrado disponibiliza 92,67 px para itens, enquanto o primeiro item longo da fixture mede 103,44 px; no kiosk, são 107,81 px e 122,42 px. Mostrar `+9` nesse caso é consistente com o espaço medido. O acesso ao detalhe completo é indispensável para não tornar esse encaixe uma perda de informação.

A bancada KDS usa a cadeia real de contêineres do shell, porém simula seus espaços externos com 76 px no topo e 240 px na lateral. Autenticação, configurações, API e realtime são fixtures. Isso limita a prova à interface e não ao transporte ou à persistência.

### Pendência original de corte durante movimento

A sequência adicional cobriu oito cenários do Fluxo: 1280×640/1366×768 × integrado/kiosk × movimento normal/reduzido. Foram 803 amostras e 48 capturas de chegada, mudança de estado, reordenação e expiração do desfazer. O corte persistente de aproximadamente três segundos citado no PR original não foi reproduzido.

Os retângulos medidos no término das animações finitas ficaram íntegros nas 803 amostras: a medição `atRest` posiciona temporariamente essas animações no término e depois restaura seus tempos. Não houve cortes da geometria exibida nas janelas estáveis de 2 a 4,9 segundos nem a partir de 5,7 segundos. Todos os casos terminaram sem ghosts, animações ou erro JavaScript. O pico observado foi de cinco efeitos, quatro elementos e um ghost; com movimento reduzido, nenhum efeito acima de 1 ms, nenhuma animação WAAPI e nenhum corte.

Durante os deslocamentos normais houve cortes transitórios de passagem. O maior intervalo conservador delimitado pelas amostras foi de até 1.253 ms e incluiu vários eventos sobrepostos; os efeitos individuais duraram até 480 ms. A amostragem nominal de 50 ms teve intervalos máximos de 361 ms no normal e 939 ms no reduzido sob carga de CPU. Assim, o resultado comprova os destinos e os períodos estáveis medidos, sem prometer ausência de qualquer corte intermediário em todo hardware ou conjunto de pedidos. Cada caso enviou um único comando ao transporte de fixture, após a janela de desfazer.

A primeira rodada Chromium do gate padrão cobriu Cozinha, Bar e Pedidos vazios em 1280×640, 1366×768 e 1920×920, tema escuro. Esses nove casos passaram, mas não provam fila cheia, operações de ticket nem cartão iFood. Por isso foi acrescentada a bancada com conteúdo extenso e pedidos completos. Baselines de imagem não foram simplesmente atualizadas para absorver falhas.

Em Pedidos preenchidos, a primeira seleção em 1280×640 terminou com painel em `y=100`, altura de 528 px, borda inferior em 628 px e 395 px de área útil sob o topo. O clique por coordenadas na confirmação de entrega abriu o formulário de código. A captura abaixo é uma fixture local com nomes, valores e documento fictícios:

A rodada final cobriu 1920×1080, 1366×768 e 1280×640 × claro/escuro × movimento normal/reduzido: 12 combinações, com 84 capturas de estados de pagamento, logística, legado e indisponibilidade. Não houve erro JavaScript nem overflow horizontal. Os 12 cliques reais na confirmação abriram o formulário. O pedido legado permaneceu em rota e as contagens incompatíveis de Todos/iFood foram omitidas. Com logística disponível, a primeira seleção baixa terminou entre `y=97` e `y=100`. No cenário indisponível com movimento reduzido, o painel terminou em `y=112,22` e borda inferior `640,22`, dentro da tolerância geométrica de 1 px do harness; isso não impediu leitura ou ação.

![Pedidos em 1280×640, tema claro, com ação e pagamento acessíveis](assets/pr-247/pedidos-1280-claro.png)

Os documentos `docs/program/current-state.md` e `blockers.md` continuam ancorados em `41def497`, de 06/09/2026. São contexto documental histórico. Seus números e estados não foram promovidos a resultados atuais desta auditoria. Aprovar este PR não remove os requisitos externos de homologação, fiscal, pagamentos, observabilidade e liberação comercial do sistema.

### Evidência remota e triagem ampliada

No candidato de aplicação `da19fe3d`, o job completo do [run 34756059269](https://github.com/LuizDanielOliveira/MaWall/actions/runs/34756059269/job/103720539920) aprovou 7.164 testes unitários da API em 563 suites, 728 testes de integração em 93 suites e 13 testes E2E em três suites. Também passaram as provas de processos com Redis/Kafka, migrations, fingerprint financeiro de restore, jornadas, Firefox e os dois perfis de navegador da loja pública. O check obrigatório passou em 46 etapas. A atualização documental posterior não altera os arquivos da aplicação; o PR registra os checks vinculados ao seu HEAD final.

O frontend no CI teve 2.242 aprovações e um skip por ausência de `dist` na etapa anterior ao build. A loja pública teve 521 aprovações e três skips pela mesma dependência de artefato. Esses skips não foram convertidos em passes: os gates de build/navegador rodaram depois, e a rodada local do frontend com `dist` pronto aprovou todos os 2.243 testes.

O [workflow de segurança](https://github.com/LuizDanielOliveira/MaWall/actions/runs/34756059302) passou no mesmo candidato. O scan ampliado é informacional e registrou oito alertas, todos em arquivos idênticos à base: seis payloads deliberados de XSS em testes de escape da loja; uma mensagem `postMessage('*')` contendo somente comando de foco na instrumentação de navegador; e `USER root` no Dockerfile do Redpanda. Portanto, sucesso do workflow não significa ausência de alertas. CodeQL e ZAP ficaram fora dessa execução, conforme as condições do workflow.

No Redpanda, root prepara o volume e o entrypoint usa `setpriv` para UID/GID 101, remove capabilities e ativa `no-new-privs` antes de iniciar os serviços. O passo de Docker aprovado no CI verifica esses atributos e o volume `101:101:700`, inclusive após recriar o container; não há modo de skip nessa prova. O alerta genérico não demonstra que o broker rode como root.

Existe um acompanhamento de hardening preexistente: tornar o entrypoint proprietário de root e provar que UID 101 não consegue reescrevê-lo, protegendo também um possível reinício do mesmo writable layer após comprometimento do processo. Essa condição não foi explorada nesta análise. Nenhum deploy de infraestrutura foi alterado nesta entrega de interface.

### Revisão da referência visual após a matriz completa

O [run 34757079156, candidato `a9175126`](https://github.com/LuizDanielOliveira/MaWall/actions/runs/34757079156) aprovou os checks estáticos, a suíte completa e a execução dos 356 casos Chromium. A agregação final, porém, **falhou em 22 comparações estruturais**: 12 de Pedidos e dez de Impacto. A passagem dos oito shards não foi tratada como aprovação da matriz; o merge ficou suspenso para analisar essas diferenças.

Em Pedidos, a referência anterior tinha 31 controles e 40 âncoras; a tela atual tem 33 e 42. Cinco selects e um checkbox deixaram de ficar sempre visíveis; quatro botões de origem, o botão Filtros e três chips foram acrescentados. O saldo é exatamente dois controles. Essa barra veio do PR #246, já incorporado à base `799a1f4d`, enquanto a referência estrutural geral foi gravada em `eef6df48`, de 08/09. O PR #247 acrescenta a fila vazia compacta e sua mensagem curta.

| Pedidos, ambos os temas | Banda anterior de texto estável | Banda atual |
| --- | --- | --- |
| Tablet portrait | 1.184 | 800 |
| Tablet landscape | 1.216 | 832 |
| Short, compact, desktop e wide | 1.248 | 832 |

A revisão complementar produziu 24 capturas, em seis resoluções e dois temas, com filtros fechados e abertos. Os quatro filtros de estado, período, ordenação e atraso continuam acessíveis. Título, abas, pausa e mensagem da fila vazia permanecem visíveis, com quebra em 768 px. Não houve overflow horizontal nem erro JavaScript. A banda de texto menor corresponde à apresentação recolhida; não é evidência de perda de ações.

As medições utilizadas para a atualização restrita vêm do artefato Linux do próprio run: 356 casos, oito shards, SHA de aplicação `a91751266869f4de545bf24c7437a0dadbf625e0`, dist `3c5f3a7f1763f0524f642990f31717c3f6683235e6b9160858ae1295dc14533d` e Chrome `152.0.7977.82`. A inspeção local serve para revisar a interface; suas medidas Windows não substituem as assinaturas Linux. Os fingerprints originais são preservados, e a atualização de referências exige uma nova rodada remota com os fingerprints novos.

O artefato de build `web-browser-dist-34757079156-1` também foi baixado separadamente. Seus 383 arquivos tiveram bytes, tamanhos e hashes verificados pela reconstrução do manifesto GO com a função oficial. O hash do diretório de runtime corresponde exatamente ao dist acima; somente o sidecar do manifesto foi excluído da cópia de runtime, como o workflow determina. O download original e o dist local permaneceram intactos.

Em Impacto, a âncora zero é o `h2#impact-title`, cuja largura acompanha seu contêiner; a âncora 36 é o primeiro campo de data. O baseline de 08/09 esperava título com 476 px e input com 140 px, enquanto a medição Linux atual apresenta 496 px e 132 px. Referências anteriores, de 16/08 até 07/09, já tinham 496/132. Somente esse histórico não bastou para atribuir a diferença à referência.

Foi então exportado `main@799a1f4d` para `.tmp/pr247-impact-main-799a1f4d`, sem mudar branch/worktree e sem alterar o dist do checkout de trabalho. Seu build foi comparado ao candidato `a9175126` no mesmo Chrome Windows `153.0.8010.36`, com as mesmas fixtures e tema escuro, em 1024×768, 1280×640 e 1440×900. Oito seletores por viewport — título, pai, parágrafo, timezone, faixa de datas, dois inputs e presets — tiveram métricas, estilos de fonte e layout idênticos nas 24 comparações. Não houve erro JavaScript nem overflow do documento ou do hero. As três capturas de main e HEAD também foram idênticas byte a byte; sua inspeção confirmou a mesma interface. Isso demonstra que a divergência medida não foi introduzida pelo PR #247; a causa histórica exata da gravação de 08/09 não foi determinada. Não se atribui a diferença ao sistema operacional ou à versão do Chrome sem prova.

A atualização usa `auditStructuralBaseline` com `merge:true`, sobre os resultados Linux validados: seis casos de Pedidos por tema e somente os cinco casos divergentes de Impacto por tema. São **22 entradas substituídas e 334 preservadas**, incluindo os dois casos de Impacto em tablet portrait que já passavam. Chaves, metadados, assinaturas e ausência de mudanças nas demais entradas são conferidos; nenhuma tolerância é aumentada. A comparação offline das 356 medições é uma verificação do delta, não uma nova execução do navegador. O candidato com as referências corrigidas deve obter nova agregação remota verde antes da integração; o resultado e os links ficam registrados no PR.

[Registro verificável da revisão](assets/pr-247/baseline-review.json): identidades do CI/build, 22 chaves e assinaturas anteriores/novas, 334 entradas preservadas, comparação completa sem diferenças após a atualização proposta e hashes dos três pares de capturas main/HEAD. Os 16 testes do validador de evidências também passaram após aplicar as referências.

## 7. Integração e rastreabilidade

As correções foram gravadas no checkout anunciado, sem reescrever os commits recebidos:

| Commit | Conteúdo |
| --- | --- |
| `76e2d9ea` | Conclusão do parceiro, contagens provisórias e degradação da fila agendada. |
| `5234c4b1` | Portabilidade dos contratos no Windows. |
| `82a24c28` | Cancelamento, limpeza e geometria estável das animações. |
| `44ee0c87` | Paginação KDS, instruções completas, teclado e encaixe. |
| `29046c18` | Retorno do foco após remontagem do cartão. |
| `758eb521` | Entregas operacionais na lista e detalhe utilizável em janela baixa. |
| `4df92956` | Relatório detalhado e três capturas das fixtures. |
| `da19fe3d` | Construção do DOM de teste sem sinks HTML, atendendo ao SAST. |
| `a9175126` | Contagens das suites e triagem dos oito alertas informacionais. |

`services/api`, migrations e `.github/workflows` não possuem diff contra a base examinada. A revisão das referências visuais é descrita acima; não aumenta tolerâncias nem modifica políticas, guards ou proteções. A descrição do PR solicita a matriz completa de 356 casos Chromium, além dos checks obrigatórios e da suíte completa de banco e integração.

Critério de integração: candidato publicado idêntico ao revisado; base atualizada; checks obrigatórios aprovados; suíte completa e matriz solicitada sem falhas; merge normal, sem bypass nem force-push. O resultado remoto, seu horário e o SHA do merge são registrados pelo próprio PR #247. Os checks do PR constituem a evidência do candidato, não uma afirmação de implantação em produção.
