# MaWall — Codex: portal do entregador redesenhado e fechamento da fluidez

**Documento de implementação, não de auditoria.**  
**Repositório:** `LuizDanielOliveira/MaWall` · **workspace:** `restaurant-os`  
**Referência reconferida na preparação:** `9373a79cf9d19d72651df1917e513be1ea02b870` (`main`).  
**V4 identifica este roteiro. Não exige recriar o backend, trocar a stack ou versionar todas as APIs como v4.**

## 1. Mandato do usuário e resultado obrigatório

Implemente as correções restantes da última revisão e **reformule profundamente a experiência completa do portal do motoboy**. A melhoria precisa ser visível na composição, na hierarquia, na quantidade de decisões, no atendimento na porta, nas exceções e na fluidez. Trocar cores, aumentar bordas ou reorganizar dois botões não atende ao pedido.

O portal deve deixar de parecer uma sequência longa de cartões de relatório. Deve conduzir a tarefa atual: **qual é o destino, o que preciso fazer aqui, o que falta e como resolver um problema**. O endereço e a próxima ação são os protagonistas; histórico, configuração de GPS e dados de ganhos não podem disputar o primeiro plano durante uma entrega.

A regra da operação permanece: **o funcionário da central despacha e recolhe uma vez por corrida no caminho normal. O entregador confirma a execução. Todos os consumidores pertinentes convergem sem baixa intermediária.** Exceções reais continuam auditadas, mas não impõem confirmações extras a todas as corridas.

Trabalhe em duas frentes integradas:

| Frente | Resultado necessário |
|---|---|
| Portal | Nova composição e fluxo de ponta a ponta, com conclusão em um gesto explícito após preenchimento, navegação preferencial, pagamentos claros, ocorrências utilizáveis, retorno/recibo e acessibilidade |
| Central e mapa | Corrigir atualização ampla no despacho, repetição desnecessária de geometrias, custo no estresse e investigação de memória; comprovar a resposta da operação sob carga |

**O redesign do portal é entrega central, não polimento opcional depois de corrigir a performance.** Preserve os ganhos funcionais da V3. Não reconstrua conclusão física, corrida, recibo, ocorrências ou Sinapse se já atendem aos contratos. Corrija regressões que a nova integração revelar.

Este documento autoriza trabalho de implementação e testes **em ambiente isolado**, respeitando as permissões da sessão. Não autoriza push em `main`, merge, deploy, alteração de produção, cobrança/estorno real ou contratação de logística. Autorizações históricas escritas em documentos de outros PRs não se transferem para esta tarefa.

## 2. Ponto de partida: verificar sem repetir a auditoria inteira

### 2.1 O que está estabelecido na revisão

A referência é o código lido em `9373a79` [R01–R07]. Os resultados abaixo foram registrados pela execução anterior, não medidos por quem preparou este roteiro. Revalide o HEAD, reproduza o que o diff exigir e registre achados corrigidos antes de sua sessão. Não recoloque um defeito antigo no relatório como se ainda existisse.

| Item | Referência da revisão | Tratamento nesta execução |
|---|---|---|
| Conclusão física | `DeliveryPhysicalCompletion` e efeitos operacionais separados do recolhimento | Preservar e provar antes do dinheiro |
| Portal sincronizado | Revisão operacional, canal de mudanças, comandos independentes e DOM atualizado por partes | Preservar durante todo o redesign |
| Identidade/replanejamento | Corrida e progresso canônicos do servidor, prévia e aplicação versionadas | Consumir corretamente; não reconstruir rota no browser |
| Pagamento e ocorrências | Declaração, divisão/parcial/não recebido, instruções e retorno com mercadoria | Melhorar profundamente a interação mantendo o domínio |
| Recibo | Projeção canônica, revisões e consumo pela central/caixa/portal | Integrar na jornada; não criar calculadora financeira paralela |
| Conclusão com código | Ainda há `Conferir` e depois outro gesto para concluir | Coordenar em uma intenção explícita, preservando prova e recuperação |
| Navegação | Links paralelos de Maps/Waze na composição atual | Uma ação principal de navegação e preferência facilmente alterável |
| Linguagem | Mistura de `Entreguei`, `Concluir` e ajuda antiga | Vocabulário único por função e estado |
| Feedback no pico | p95 registrado: despacho 114 ms, planejador 158 ms, recolher 123 ms; meta 100 ms | Corrigir causas e medir novamente |
| Estresse | Maior tarefa longa registrada com mil paradas: 306 ms | Reduzir trabalho e provar lista/contadores completos |
| Geometria | Geometria estável ainda retorna em releituras gerais | Separar transporte/versão de geometria dos fatos frequentes |
| Memória | 30 minutos inconclusivos; aumento de heap e degrau de ouvintes sem causa fechada | Diagnosticar em 60 minutos e estados comparáveis |
| Validação externa | Mapbox/GPU, aparelho físico e sandbox do parceiro ainda exigem seus ambientes | Executar onde autorizado; manter bloqueio específico onde faltar |

Os documentos da V3 registram 217 critérios aprovados, 4 reprovados, 6 bloqueados e 3 sem avaliação, de 230. **Não importe essa contagem como aprovação independente.** Os quatro reprovados registrados são `V3-PER01`, `V2-P04`, `V2-P11` e `V2-P23`. `V3-PER03`, `V3-PER04` e `V2-P05` também precisam de fechamento. IDs diferentes podem compartilhar a mesma causa.

### 2.2 Arquivos e evidências para começar

Leia as instruções aplicáveis de projeto, incluindo `AGENTS.md`/`AGENTS.override.md` onde existirem, documentos relevantes e scripts reais. Não invente que determinado arquivo de instrução existe; descubra-o. Não sobrescreva as instruções do repositório com este documento. O uso de instruções de projeto no Codex está descrito em [T01].

Referências existentes para investigação, não uma lista de arquivos que obrigatoriamente precisam mudar:

```text
restaurant-os/apps/menu/src/courier/
  app.ts
  state.ts
  render.ts
  patch.ts
  sync.ts
  api.ts
  model.ts
  strings.ts
  navigation.ts
  position.ts
  storage.ts
  courier.css
  journey-view.ts e arquivos relacionados

restaurant-os/apps/web/src/components/delivery/
  RoutesDeliveries.tsx
  geo-sim.ts
  componentes de corrida, doca e motores de mapa
  run-receipt/
  arquivos de replanejamento e ocorrências

restaurant-os/apps/web/src/realtime/
  delivery-query-invalidation.ts
  realtime-query-router.ts

restaurant-os/services/api/src/delivery/
  courier-link.service.ts
  courier-link-public.controller.ts
  courier-portal-changes.ts
  courier-portal-signals.ts
  physical-completion.ts
  delivery-run-replan.service.ts
  run-progress.ts e leitores relacionados
  serviços de declaração, ocorrência, recibo e recolhimento existentes

restaurant-os/services/api/test/
  delivery-v3-consumers.e2e-spec.ts
  delivery-v3-rollout.e2e-spec.ts

restaurant-os/docs/reviews/entregas-v3-2026-09-27/
  retomada.md
  performance.md
  criterios.json
  rastreabilidade.md
  roteiro-v3.md
  rollout.md
  sinapse-chegada-v3.md
  bench-final/
  evidencias/
```

Use os testes ao lado desses módulos para entender as invariantes. Procure também consumidores fora de `delivery`: pedido, cozinha/passe, estoque, acompanhamento do cliente, caixa, histórico e integrações.

## 3. Como executar no Codex

Comece pelo estado real do checkout: branch, SHA, alterações locais, instruções, dependências e ambientes. Não use `reset --hard`, limpeza destrutiva, force-push ou atualização de dependências em massa. Preserve alterações do usuário e de outras frentes.

Faça um plano curto de incrementos com validação e **avance à implementação na mesma tarefa**. Não encerre depois de escrever o plano. A organização por marcos com evidência e retomada é apropriada para tarefas longas [T02]; ela não autoriza fazer promessas de trabalho em segundo plano fora da execução real.

Um documento enxuto de retomada deve guardar decisões, arquivos, próximos comandos e gates abertos. Evite milhares de linhas narrando a própria execução. Registre o que permite retomar e verificar.

Se houver subagentes disponíveis, separe responsabilidades sem edição concorrente dos mesmos arquivos: experiência/estilo, integração/comandos e performance/testes. Um integrador conserva os contratos. Não dependa de paralelismo nem de ferramenta indisponível. Benchmarks comparativos não rodam enquanto outros agentes/builds disputam a mesma máquina.

**Autonomia de design:** decida composição, espaçamento e microinterações dentro deste briefing, implemente e avalie no navegador. Não devolva perguntas genéricas de cor ou preferência já resolvida pela marca. Só peça esclarecimento quando faltar uma decisão de negócio não inferível, autorização externa ou credencial realmente necessária. Continue o restante enquanto a prova externa estiver bloqueada.

## 4. Direção visual: profissional, direta e claramente diferente da versão atual

### 4.1 Conceito de interface

Construa uma **superfície de tarefa**, não um dashboard em miniatura. A tela de uma corrida ativa deve apresentar uma parada dominante, com início e fim visualmente claros. As demais paradas são uma sequência secundária consultável; não repetem todos os controles da parada atual.

Ordem visual:

1. Contexto curto da loja e da corrida, com conexão discreta.
2. Destino atual e referência de acesso.
3. Navegação e contato úteis para esse destino.
4. Instrução urgente, pagamento e código quando necessários.
5. Ação contextual e alternativa de ocorrência.
6. Restante da corrida, itens detalhados e histórico.

Essa ordem é uma decisão de produto deste roteiro, não uma afirmação científica sobre todos os usuários. Valide a composição com os cenários reais abaixo.

### 4.2 Linguagem visual

Use a marca e os tokens do MaWall/loja já existentes. Na base examinada o portal usa os tokens da loja pública; não copie o dourado da central nem introduza outra identidade por conveniência. Pode criar aliases/tokens semânticos próprios do portal quando necessários, sem afetar outras telas.

Direção inicial: superfícies sólidas, contraste claro, tipografia hierárquica, poucos níveis de profundidade, bordas discretas, ícones consistentes e cor de ação usada com parcimônia. A rota/progresso pode ser um elemento visual característico; não transforme toda informação em pílula colorida.

Elimine a dominância do nome grande do entregador, cabeçalhos repetidos, faixas de estado excessivamente longas e cartões que repetem o mesmo contexto. Não desapareça com informações necessárias: reorganize-as por prioridade e revele detalhes secundários no contexto correto.

**Não entregar:** gradiente genérico por toda parte, vidro/blur em toda superfície, dezenas de badges, tipografia minúscula para caber, foto decorativa gigante, mapa pesado na primeira dobra, carrossel de cards essenciais ou painel de métricas concorrendo com o endereço.

### 4.3 Escala de produto e componentes

Use a escala existente ou proponha aliases com valores próximos aos abaixo. São metas de design, não limites normativos universais:

| Elemento | Direção inicial |
|---|---|
| Texto de atendimento e campos | Aproximadamente 16 CSS px, sem encolher inputs para resolver altura |
| Endereço da parada | Aproximadamente 24–28 CSS px no mobile, quebra natural, número destacado |
| Valor principal | Aproximadamente 26–32 CSS px, dígitos tabulares, moeda legível |
| Metadados secundários | Aproximadamente 14 CSS px; nenhuma instrução essencial microscópica |
| Ações principais | Altura 52–56 CSS px; área de toque generosa |
| Ações secundárias e ícones isolados | Área efetiva de toque de pelo menos 44 × 44 CSS px, preferencialmente 48 |
| Espaçamento | Escala coerente de 4/8 px; aproximadamente 16–20 px laterais em telefone comum |
| Cantos e sombras | Compatíveis com tokens; uma hierarquia, sem sombra em cada linha |
| Conteúdo no desktop | Largura controlada, sem esticar o cartão móvel por toda a tela |

Meça contraste pelos critérios aplicáveis [T05, T06]. Área de toque e foco: [T07, T08]. Diferencie as metas mais exigentes deste produto dos mínimos de conformidade; não declare WCAG integral apenas por medir um botão.

## 5. Arquitetura de informação do portal inteiro

Reorganize a navegação em três destinos principais:

| Destino | Conteúdo |
|---|---|
| **Rota** | Tarefa atual, próximas paradas, instruções, ocorrências, retorno e recolhimento |
| **Corridas** | Histórico pesquisável/paginado, recibos e ganhos, claramente separados do dinheiro da loja |
| **Ajustes** | Preferência de navegação, localização/privacidade, aparência quando suportada e contato da loja |

Pode adaptar rótulos à linguagem existente se demonstrar clareza equivalente. Preserve URLs, hashes e links já emitidos: `#agora`, `#hoje` e `#posicao` precisam de tradução compatível para os novos destinos. Voltar/avançar do navegador deve funcionar; abrir ajustes não pode apagar o rascunho da parada vigente.

Não mantenha três abas antigas e outras três novas concorrendo. Uma única navegação principal. Durante atendimento com teclado, ela pode sair da área fixa; não pode cobrir campo, erro ou botão de envio. Não empilhe navegação inferior, rodapé de ação, aviso de rede e barra de retorno ocupando metade da tela.

A localização passa a ter um indicador compacto e um destino de configuração claro. A preferência do navegador de mapas fica acessível no próprio contexto de `Navegar`, sem obrigar o usuário a ir a Ajustes para trocar uma vez.

Uma nova saída reservada não pertence à corrida fisicamente ativa. Exiba-a separadamente como próxima retirada, sem fazer parecer que o motoboy já está levando aquela sacola.

## 6. Rota ativa: redesenhar a tarefa principal

### 6.1 Composição concreta

A tela principal deve ser reconhecivelmente nova por sua estrutura. Use esta referência de hierarquia, não uma imagem fixa a copiar pixel por pixel:

```text
LOJA · CORRIDA #C-204                    Atualizado

PARADA 1 DE 3 · PEDIDO #D-1082
Rua das Acácias, 742
Apto 32 · Bloco B
Cliente: Beatriz
Referência: portaria da rua lateral

[Navegar · Waze]      [Ligar]      [Mais opções]

PAGAMENTO NA ENTREGA
R$ 70,00 · Dinheiro
Combinado: nota de R$ 100,00 · troco de R$ 30,00
[Pagou de outra forma]

Código de entrega, quando exigido
[ Campo único com teclado numérico ]

[ CONCLUIR ENTREGA ]
Ao concluir, você informa o recebimento mostrado acima.
[Tive um problema]

A seguir · 2 paradas                 [Ver rota]
Itens do pedido                     [Ver itens]
```

Os dados são **fixtures ilustrativas**, nunca valores padrão do produto. Campo ausente no contrato não deve ser inventado nem extraído de texto livre com suposição perigosa. Quando complemento/referência tiverem campos próprios, preserve-os até o portal.

Só uma ação tem a maior ênfase em cada contexto. Durante deslocamento, `Navegar` pode receber essa ênfase; no atendimento, a ação dominante é `Concluir entrega`. A mudança de contexto de apresentação não grava chegada, não comprova presença e não exige uma etapa obrigatória a mais. A conclusão deve continuar acessível sem exigir um toque prévio em `Cheguei`.

### 6.2 Primeira dobra e uso com uma mão

Na fixture comum de 360 × 800, destino, navegação e ação contextual precisam ser identificáveis na primeira dobra, sem reduzir texto ou esconder código/valor. Informações longas podem aumentar a altura: a regra é legibilidade e caminho claro, não forçar todas as exceções a caber no mesmo retângulo.

Dê ao endereço mais peso que ao nome do cliente. Número, apartamento, bloco e instrução de acesso não podem ficar truncados em `title`, pois o toque não oferece o mesmo acesso que hover. Observação longa fica expandível com indicação de existência; alertas essenciais de acesso permanecem visíveis.

Ações recorrentes ficam em área confortável. `Ligar`, copiar endereço e ajuda possuem rótulo compreensível; ícone sem texto precisa de nome acessível e não pode ser ambíguo. Fallback de copiar mostra o endereço selecionável se Clipboard não estiver disponível, sem alegar cópia bem-sucedida.

O fluxo é para uso com o veículo parado. Não instruir a pessoa a digitar dirigindo, não premiar rapidez de deslocamento e não depender de medição GPS de velocidade para bloquear/desbloquear os comandos legítimos.

### 6.3 Estados antes do despacho

**Sem corrida:** mostrar “Aguardando nova corrida” somente depois de uma leitura válida; conexão e contato discretos. Não exigir atualizar manualmente a cada nova saída. Não exibir erro como fila vazia.

**Recebeu corrida:** apresentar conjunto, sequência, valores/instruções necessários e sacolas/itens quando o dado existe. Não criar um `Aceitar corrida` ou checklist obrigatório de retirada que não exista no domínio. O despacho da loja continua a ação operacional do caminho normal.

**Reserva futura:** indicar claramente que é para retirar depois, sem misturar paradas com a corrida ativa nem consumir o foco da tarefa atual.

## 7. Concluir entrega com código e pagamento em uma única intenção

### 7.1 Mudança obrigatória de UX

Substitua o caminho normal `Conferir código → botão de conclusão aparece → outro toque` por **preencher o necessário e tocar uma vez em `Concluir entrega`**.

Código, pagamento e resultado ficam no mesmo contexto. Não abrir uma sequência de modais de confirmação. Não concluir automaticamente ao digitar o sexto dígito. O usuário precisa realizar o gesto explícito, que comunica o fato e a declaração exibida.

Use preferencialmente um input real para o código, com apresentação agrupada se útil. Aceite colar código com separadores, preserve os seis dígitos segundo o contrato e ofereça teclado numérico. Não trocar por seis caixas que quebrem colagem, cursor e leitor de tela. O texto auxiliar diz onde obter o código sem revelar o segredo na própria resposta da API.

### 7.2 Orquestração segura, sem reescrever o kernel

Prefira coordenar as rotas e o envelope existentes. Um gesto visível pode produzir duas chamadas internas. A redução de toques **não exige fingir atomicidade entre duas requisições**.

Modelo conceitual a implementar ou adaptar:

```text
Pronto para concluir
    ↓ gesto explícito com alvo e dados fixados
Validando a prova, somente se necessária
    ├─ recusa definitiva → erro no campo; nenhuma conclusão
    ├─ resultado incerto → reconciliar a mesma intenção; nenhuma conclusão cega
    └─ prova confirmada + escopo/dados ainda válidos
          ↓
Enviando conclusão para a mesma corrida/parada/tentativa
    ├─ resultado incerto → consultar/repetir com a mesma identidade
    ├─ conflito real → mostrar o que mudou; revisão contextual
    └─ aceito → próxima tarefa, consumidores e feedback após confirmação
```

A intenção guarda alvo, tentativa, revisão pertinente, declaração aprovada e identidades dos subcomandos. Uma repetição incerta preserva a mesma chave e conteúdo do subcomando; erro de código definitivamente respondido permite nova tentativa legítima com a chave correta. Não usar o `deliveryId` sozinho como identidade eterna da intenção.

Código não vai para URL, storage, log, analytics ou fingerprint que permita ataque offline ao espaço de seis dígitos. Preserve o mecanismo de proteção e contagem já implementado. Uma tentativa errada continua cobrada quando cabível; rollback não pode apagá-la acidentalmente. Não inclua o segredo na documentação de teste ou no relatório.

Depois de verificar o código, confira novamente escopo da sessão, corrida, tentativa, política, saldo e cancelamento relevantes antes de enviar a conclusão. Se nada mudou e o usuário não cancelou a intenção, **continue automaticamente a etapa interna da mesma intenção**, sem exigir o segundo clique antigo.

Se mudou valor/forma/alvo, não reinterpretar a intenção antiga. Mostre a diferença e ofereça a ação sobre o estado atual. Essa é uma exceção real, não um modal obrigatório do fluxo normal.

### 7.3 Interrupções e ambiguidades

Se a prova foi aceita e a conclusão falhou, mostrar “Código confirmado · falta confirmar a entrega”. Preserve a operação e reconcilie o resultado, sem gastar outra tentativa de código automaticamente.

Se o usuário fechou/trocou o contexto antes da segunda etapa começar, não inicie silenciosamente uma conclusão nova ao chegar a resposta da prova. Se a conclusão já foi enviada, a navegação não desfaz o commit: exiba/reconcilie seu resultado para o alvo original.

Após F5 ou descarte da aba, recupere a verdade do servidor. Não recrie segredo perdido nem invente que uma intenção ainda não enviada foi concluída. Uma ação de retomada exigida por perda real de contexto é aceitável; duas confirmações rotineiras não são.

Um evento de fundo não pode trocar `Concluir A` por `Concluir B` sob o mesmo toque. Prenda a identidade desde a preparação do gesto e valide no envio. Desabilitar o botão é auxílio, não garantia de domínio.

## 8. Pagamento: claro na porta e pronto para o recolhimento

O redesign não acrescenta poderes de caixa ao motoboy. Preserve separadamente **saldo canônico**, **meio esperado**, **declaração do atendimento**, **confirmação do provedor**, **custódia** e **acerto da loja**.

### 8.1 Caminho comum

| Situação | O que apresentar | Ação normal |
|---|---|---|
| Pago comprovadamente | “Já pago” e nada a receber na porta | Concluir entrega |
| Dinheiro conhecido | Valor devido, nota combinada identificada como combinado, troco aplicável e alteração acessível | Concluir com declaração clara do que o gesto informa |
| Cartão esperado | Meio efetivo selecionável sem nova tela de caixa | Selecionar quando necessário e concluir uma vez |
| Pix online sem confirmação | “Pagamento ainda não confirmado”, saldo e alternativa pertinente | Não promover intenção a pagamento; tratar o fato correto |
| Sem meio definido | Escolha compacta entre meios permitidos | Não preencher dinheiro silenciosamente |

Use CTA curto e um resumo adjacente persistente para explicitar o compromisso. Exemplo: `Concluir entrega`, acompanhado de “Você informa: R$ 70,00 recebidos em dinheiro”. O nome acessível contém o texto visível e o contexto necessário; não obrigue a ler um parágrafo no botão.

Nota combinada no pedido não é prova de nota recebida. Prefill é sugestão identificada; o gesto declara apenas o que foi exibido e confirmado. Não exija marcar `Recebi` e depois `Concluir` em todos os casos conhecidos. Não converta a soma da nota em receita.

### 8.2 Exceções progressivas

`Pagou de outra forma` abre um painel inline ou folha única, sem modais empilhados. Conserve seleção e valores enquanto a mesma tentativa estiver válida.

Ofereça alteração de meio, divisão suportada pelo domínio, recebimento parcial, não recebido e informação ainda desconhecida. Não amplie meios proibidos pela política do canal/loja. Uma divisão em duas formas já suportada não exige inventar N parcelas, nova adquirente ou novo checkout.

Na divisão, o valor da primeira parcela e o restante ficam legíveis, com preview da soma. Validar centavos inteiros e saldo no servidor; a prévia do cliente não é uma segunda escrituração. Erro aparece no campo correto. Na parcial/não recebido, deixe claro que a comida pode ter sido entregue e a conta continua pendente.

Quando a rede cair depois do envio, congele a declaração da intenção pendente. Não permitir editar o corpo e reenviar sob a mesma chave. Para corrigir uma declaração já aceita, use o caminho de correção auditada existente e explique que isso não faz estorno.

### 8.3 Dinheiro que mudou durante a interação

Pagamento online enquanto o motoboy preenche código ou pagamento deve atualizar o contexto sem destruir o input. Se houver diferença em relação ao que ele ia declarar, destaque-a sem substituir a intenção em silêncio.

Distinguir “saldo mudou antes do recebimento” de “dinheiro já recebido na porta e pagamento online posterior”. O segundo é uma ocorrência a conciliar, não razão para apagar o relato do dinheiro ou inventar troco devolvido.

Fixture obrigatória: fundo R$ 30; venda A R$ 70; nota R$ 100; troco R$ 30; venda B R$ 50 já paga online. No retorno, custódia esperada R$ 100 = venda em dinheiro R$ 70 + fundo R$ 30. Ganhos do motoboy e pré-pago não viram espécie adicional.

## 9. Navegação: uma ação principal, sem fingir GPS contínuo

Substitua a competição entre vários links de mesmo peso por `Navegar`, com aplicativo preferido indicado discretamente. Primeira escolha pode abrir seletor curto; as seguintes usam a preferência. `Trocar aplicativo` permanece encontrável no próprio contexto.

Guarde somente a preferência não sensível de aplicativo. Não grave endereço, corrida, código ou token em storage para lembrar o navegador. Se storage estiver bloqueado, mantenha preferência na memória e continue funcionando.

Use os contratos públicos de Maps/Waze [T03, T04], com encoding correto, destino confiável, alternativa web e rótulo acessível. Não detectar instalação por técnica frágil nem aguardar uma consulta assíncrona desnecessária que faça perder o gesto necessário à abertura externa. Não afirmar que o app abriu ou recebeu a nova rota só porque um link foi acionado.

Ao retornar de Maps/Waze, recuperar a revisão atual, a parada e eventual instrução antes de retomar a apresentação. Não resetar a corrida nem abrir destino cancelado. Destino cancelado deixa de oferecer navegação como tarefa atual; o histórico pode preservá-lo conforme acesso.

Navegar não registra `Cheguei`, não confirma visita e não conclui entrega. `Cheguei` continua opcional e útil para quem quiser registrar o fato no local, sem pré-requisito universal.

Detalhe de trajeto pode continuar disponível sob demanda. Não monte mapa interativo pesado na abertura do portal nem um mapa por card. Sem mapa, endereço, contato, instrução, código e conclusão continuam operáveis. Não remover a consulta de trajeto que já existe sob pretexto de simplificar.

Localização web continua limitada pelo contexto do navegador. Não prometer coleta contínua com app oculto/tela bloqueada, não implementar hacks de áudio e não adicionar app nativo sem novo escopo. A interface informa posição recente, antiga, permissão negada e atualização suspensa conforme fatos reais.

## 10. Problemas na entrega: fluxo curto e acompanhado

`Tive um problema` fica visível no contexto da parada atual e tem alternativa adequada para impedimento da corrida. Não é escondido entre itens e histórico distante, nem tem mais ênfase que a ação normal em toda tela.

Apresente opções curtas e compreensíveis: cliente não atende, endereço incorreto, acesso impedido, problema com pedido, problema no pagamento, não consigo continuar. Reutilize os códigos existentes. Não inventar taxonomia incompatível apenas para trocar o nome do botão.

Após escolher, mostrar só perguntas pertinentes. Uma descrição curta pode ser opcional quando o tipo já comunica o problema; campo obrigatório precisa de razão operacional. Foto, gravação e GPS preciso não se tornam obrigatórios por redesign.

Depois do envio, a ocorrência **permanece na tarefa**, com status, instrução e próxima ação. Diferencie enviado, entregue ao sistema da loja, visto por responsável e resolvido; socket conectado não é leitura humana.

A instrução da loja deve aparecer junto do destino/ação afetados, com horário e ciência somente quando prevista. `Entendi` registra ciência, não entrega, recebimento ou retorno. Nunca peça ciência enquanto a pessoa dirige.

A folha de problema precisa de voltar/fechar com comportamento previsível. Fechar antes de enviar abandona só o rascunho quando apropriado; fechar depois de enviar não cancela a ocorrência. Resultado incerto oferece conferência segura, não novo envio com ID aleatório.

Retorno com mercadoria deve ter um estado próprio, com lista do que precisa voltar e origem da autorização. Não exigir declarar todas as paradas entregues para liberar esse caminho. Nova tentativa e endereço corrigido atualizam a mesma jornada, preservando histórico e identidades.

## 11. Próxima parada, retorno e encerramento

### 11.1 A concluída → B atual

Após confirmação real de A, destaque B como tarefa atual. A passa ao resumo de concluídas; não apague a prova/declaração. Mostre feedback curto “Entrega registrada · próxima parada …”. Evite uma tela de sucesso intermediária que exija `Continuar` a cada casa.

A estimativa A→B começa pelo fato aceito de A, não pelo horário planejado nem por `settledAt`. Não manter moto em A por causa da transição visual. Uma animação interrompida não afeta o progresso.

Se o comando foi do próprio usuário, coloque foco na próxima tarefa de forma acessível. Se a mudança veio de outro dispositivo, não roube foco/scroll indiscriminadamente; avise e preserve o contexto até que a tarefa inválida precise ser retirada com explicação.

Exemplo de regressão: saída 20h00; A prevista 20h10, entregue 20h07 → B começa às 20h07. Se A só foi entregue 20h18, B começa às 20h18, não aparece quase concluída. Sem acerto financeiro entre as duas.

### 11.2 Última parada e retorno

Troque a tarefa principal para retornar à loja quando o servidor confirmar que o restante está concluído ou autorizado para retorno. Mostrar endereço da loja, `Navegar`, resumo de mercadorias/pendências e espécie esperada canônica.

Não derivar retorno da última posição na lista quando a ordem real mudou. Use o progresso/replanejamento do servidor. Cancelamento não prova visita à casa cancelada. Sem origem confiável, informar estimativa/rota pendente em vez de reutilizar geometria de outra casa.

`Cheguei à loja` pode substituir visualmente `Voltei`, preservando o comando de relato atual. É uma ação do motoboy ao chegar, não uma confirmação adicional exigida do funcionário. **O funcionário consegue recolher a corrida elegível mesmo sem um relato prévio do motoboy**, conforme o domínio existente; não transformar o novo botão em pré-requisito universal.

### 11.3 Aguardando recolhimento e acerto

O estado “Aguardando recolhimento” mostra que a ação seguinte é da loja. Não continua convidando o motoboy a confirmar a mesma volta. Valores são do resumo canônico: esperado, contado, fundo, eletrônicos e pendências claramente separados.

Se a loja recolheu e o caixa está fechado, mostrar “Retorno registrado · acerto pendente na loja”, sem fingir que o motoboy ainda está na rua e sem marcar dinheiro inexistente como liquidado.

Depois de recolhida/encerrada, disponibilizar recibo e resumo conciso, sem confete ou tela que bloqueie a próxima corrida. Nova corrida não herda código, formulário, erro nem resultado incerto da anterior; o resultado antigo continua rastreável onde pertence.

## 12. Corridas, ganhos, ajustes e estados de acesso

**Histórico:** lista por corrida, identificador curto, data, quantidade de paradas, situação e acesso ao recibo. Busca/filtro/paginação usam o serviço existente; não baixar 30 dias de detalhes em cada alteração da tarefa atual. Histórico não deve revelar dados pessoais antigos além da política já definida.

**Ganhos:** bloco separado de custódia. Mostrar calculado, estimado, parcial e pago somente se cada estado tiver fonte. Não escrever “pago” para valor apenas calculado. Diferença na contagem da loja não desconta automaticamente remuneração.

**Recibo:** informações principais em resumo legível e detalhe progressivo para parcelas/revisões. Preservar as contagens anteriores e suas razões. Compartilhar/exportar só conforme capacidade existente e escopo seguro, sem token do portal nem dados desnecessários. Não criar exportação como obrigação nova para encerrar este redesign.

**Ajustes:** navegação preferencial, localização com finalidade/condições claras, tema quando permitido pela identidade da loja e contato. Não acrescentar dezenas de opções que transfiram decisões de design ao motoboy. Alteração de aparência não muda feature flag de negócio.

**Link expirado/revogado:** mensagem direta, contato disponível permitido e remoção dos dados privados. Não manter endereço em modal antigo, cache ou resposta tardia. Não pedir autenticação de funcionário nem inventar uma recuperação de token inexistente.

**Rede ruim:** distinguir sem conexão, reconectando, dados antigos e envio ainda não confirmado. Um banner pequeno e persistente comunica a limitação; não uma sequência de toasts que some. `Tentar novamente` não gera identidade nova para comando incerto.

## 13. Estabilidade visual, acessibilidade e movimento

### 13.1 Componentes com identidade, sem trocar a stack

Evolua os módulos atuais com fronteiras de apresentação e atualização pequenas. Nomes conceituais possíveis: shell, destino atual, instrução, bloco de atendimento, pagamento, campo de código, ocorrência, próximas paradas, retorno e recibo. Não é necessário criar um arquivo para cada linha nem adicionar React ao portal.

Preserve `patch.ts` ou mecanismo equivalente de atualização localizada. **Preservar nó não basta se gerar/serializar toda a página a cada batida continuar caro:** meça também geração de HTML, diff e alocações. Atualize regiões relevantes, sem construir histórico/recibo quando a aba Rota só mudou um estado de conexão.

Mantenha identidade de controles por corrida/parada/tentativa, escaping, sanitização e validação de URLs. Não ganhar desempenho com HTML não escapado ou parser excessivamente permissivo. Respostas do servidor não viram seletor CSS sem cuidado.

Inputs mantêm nó, valor editado, seleção, caret, composição IME, autofill e teclado. Quando um campo deixa legitimamente de existir — código liberado, pagamento quitado, tentativa cancelada — o foco vai a um destino lógico com explicação, não ao `body` nem a um botão de outro pedido.

Um comando em curso bloqueia apenas ações incompatíveis. Endereço, navegação, contato e informação continuam disponíveis. Resultado incerto tem ciclo próprio; uma leitura bem-sucedida não apaga sua mensagem.

### 13.2 Reflow e teclado

Teste 320, 360, 390 e 430 CSS px, retrato/paisagem, texto ampliado e teclado visível. Teste central em notebook baixo, tablet e zoom 200%. Reflow textual precisa funcionar mesmo quando o mapa conserva uma região espacial própria [T09].

Barra contextual inferior pode ser usada para alcance, mas tem de respeitar safe areas, teclado, zoom e navegador móvel. Dê ao conteúdo espaço real para não ficar atrás dela. Em tela curta ou teclado aberto, troque para fluxo normal ou forma equivalente comprovada; não desenhe botão fixo por cima do erro.

Não bloqueie zoom, não use altura rígida que corte texto e não desative a rolagem da página sem devolver o comportamento. Se houver diálogo/folha modal, use foco inicial e retorno, Escape/voltar quando suportado, nome acessível e fechamento claro; nunca armadilhas de foco em folhas não modais.

Ação crítica não pode depender só de swipe, arraste, pressão longa, hover ou cor. Alvos canceláveis respeitam o gesto; arrastar para rolar não confirma entrega. Use semântica nativa quando possível.

### 13.3 Catálogo de movimento obrigatório

As durações abaixo são direção de produto; ajuste dentro do orçamento, com evidência. Prefira opacidade/transform onde apropriado e investigue qualquer custo de layout [T10].

| Transição | Tratamento |
|---|---|
| Pressionar/focar botão | Resposta local rápida, sem movimentar o alvo para outro lugar |
| Campo válido/erro | Mensagem e contorno locais; sem tremor de página ou limpar dados válidos |
| A confirmada → B atual | Ênfase/transição localizada de aproximadamente 160–220 ms; B utilizável sem esperar |
| Pagamento alternativo | Abertura de aproximadamente 160–200 ms sem fechar/reabrir teclado por frame |
| Ocorrência/instrução nova | Ênfase discreta única; sem pulse infinito |
| Aba/folha de detalhe | Aproximadamente 160–220 ms com contexto e foco preservados |
| Recolhimento confirmado | Confirmação curta depois do commit; nenhuma animação de valores intermediários |
| Atualização sem mudança | Nenhuma animação de entrada/reordenação |
| Movimento reduzido | Sem deslocamento decorativo; mesmos dados, controles e resultado |

Não use `transitionend`, `animationend` ou rAF como autoridade para enviar/concluir negócio. Não reproduza sucessos passados ao reconectar. Sons/háptica, se mantidos, são opcionais, deduplicados e nunca a única confirmação. Não adicionar bibliotecas grandes de animação sem necessidade demonstrada.

Animação não pode roubar o `transform` que o SDK do mapa usa para posicionar marcador. Use camada interna apropriada para efeito e preserve o wrapper do motor.

### 13.4 Leitor de tela e linguagem

Região viva pequena para resultado e próxima tarefa, não lista inteira anunciada a cada segundo. Conexão e relógios não devem narrar continuamente. Erro ligado ao campo, resumo de envio ligado ao CTA e texto visível coerente com nome acessível [T11].

Padronize a interface nova em `Concluir entrega`; `Código da entrega`; `Entrega registrada`; `Retorno informado`; `Aguardando recolhimento`; `Acerto pendente`. Revise ajuda, banners, botões, aria-labels, recibos e notificações. Strings legadas ainda necessárias ficam limitadas à compatibilidade, não aparecem aleatoriamente no caminho novo.

## 14. Integração: a UI nova não cria outra verdade

Use as revisões, comandos e projeções da V3. Não duplicar estado canônico em reducers locais de cada card nem elevar o rascunho visual a fato aceito. Preferências de apresentação são separadas de negócio.

| Mudança | Consumidores obrigatórios | Prova antes de concluir o incremento |
|---|---|---|
| Despacho | Portal, central, pedido/cliente e canal quando aplicável | Mesma corrida e composição, sem precisar F5 |
| Conclusão física A | Pedido/itens, estoque no timing correto, KDS/passe, cliente, portal, mapa | Tudo pertinente correto antes de recolher; B atual |
| Código liberado | Campo, capacidades e guarda de conclusão | Atualiza enquanto digita; nenhuma perda indevida de contexto |
| Pagamento online/declaração | Portal, saldo, resumo, recibo e financeiro | Sem dupla cobrança, declaração alterada ou espécie inventada |
| Ocorrência/instrução | Portal e central da mesma corrida | Mesmo registro, autorizações, estado e retorno com mercadoria |
| Replanejamento | Progresso, navegação, mapa e portal | Nova revisão, origem correta e histórico preservado |
| Recolhimento | Recibo, caixa, disponibilidade, portal e histórico | Um gesto normal; revisões e dinheiro coerentes |
| Revogação/troca de contexto | Canal, requests, DOM, cache e comandos | Nenhum dado anterior reaparece |
| Sinapse | Plano assistido, KDS e despacho canônico | Mesma composição; nenhuma autonomia nova por redesign |

Teste papéis reais de permissão: cozinha não precisa de acesso financeiro nem de sala de entregas para receber seu próprio fato. Evento só com identificadores/revisões pertinentes; dados pessoais em leituras autorizadas.

Conserve a proteção contra GET antigo, incluindo GET iniciado depois mas lendo réplica atrasada. Revisão da projeção e geração de sessão, não apenas requestId, decidem validade. Não comparar versões de corridas diferentes como se fossem uma linha única.

A assinatura privada continua única por sessão/escopo. Um novo shell/tab não abre um canal por componente. Retomada de bfcache, foco e visibilidade não duplica timers. Posição não refaz dinheiro/geometria. Nenhum fato confirmado deve depender da aba do funcionário estar aberta para ser persistido.

## 15. Central: eliminar o gargalo de processamento amplo no comando

Reproduza em build de produção o caminho `confirmar despacho → isPending → render amplo → atraso da pintura`. Não considerar o achado resolvido só porque o callback dura menos de 5 ms. Meça input, processamento, React/DOM/layout e apresentação.

Localize quem observa a mutação e quais estados/props mudam: central, lista, cards, botões, contexto, seletores e mapa. Mantenha o estado efêmero do comando no menor escopo responsável. Uma corrida em processamento não deve reconstruir todas as linhas ou publicar novas referências de geometrias.

Pode extrair controlador de comando/observador dedicado ou usar seletores adequados ao stack existente. Se usar TanStack Query, confira as otimizações e o contrato da versão instalada [T12]. Não adicionar store global apenas para mover o problema de lugar.

Preserve idempotência, `If-Match`, resumo apresentado, composição aprovada e tratamento de resultado incerto. `memo`/comparador não pode ignorar valor, permissão, versão ou parada ativa. Não desativar regras de hooks para congelar closures.

O botão deve pintar feedback local e o comando deve ser despachado sem dependência de animação. **Não faça `requestAnimationFrame(() => enviarPagamentoOuDespacho())` como única via de envio.** Em abas ocultas callbacks podem ser pausados [T13]. Se distribuir trabalho em tarefas, só o não crítico pode esperar e a continuação precisa ser segura e testada. Não mascarar travamento com spinner enquanto o trabalho amplo continua igual.

Não use `flushSync` global ou aumento de timeouts como remédio automático. Atribua o custo e prove redução do trabalho. Mantenha endereço, busca, lista e recolhimento válidos quando o motor de mapa falha.

## 16. Geometria: transportar apenas o que mudou, sem desenhar plano velho

A atualização fina de GPS já implementada deve continuar. O problema restante é a repetição de geometrias estáveis nas leituras operacionais gerais. Reduza também custo de parsing, alocação, hashing e reconstrução, não apenas bytes de rede.

### 16.1 Contrato recomendado

Adote mecanismo equivalente a um manifesto de geometria por **escopo + corrida + revisão de plano + identificador de geometria**. A projeção operacional informa estado e referências; a geometria é recuperada por demanda/em lote quando desconhecida ou alterada. Use o que o repositório já oferece se atender a esse contrato.

Não confundir revisão financeira da corrida com revisão do desenho. Mudança de troco não muda a rua. Mudança de plano/endereço pertinente invalida precisamente a geometria afetada. Snapshot sem corpo de geometria não significa apagar a rota: o contrato distingue omitido, indisponível, removido e substituído.

Cache privado em memória, limitado por entradas/bytes, com escopo e limpeza. Não colocar geometrias de clientes em cache público, CDN ou disco indiscriminadamente para ganhar um benchmark. Toda leitura nova continua autorizada. Referência/ETag não é credencial.

### 16.2 Hidratação e concorrência

Metadados e comandos não esperam mapa terminar de hidratar. Se o plano atual ainda não tem geometria, mostrar essa condição localmente, sem desenhar a anterior como se fosse atual. Uma resposta tardia da revisão 4 não substitui a revisão 5.

Evite N+1 de requests por parada. Recupere geometrias faltantes em lote com limite/cancelamento e retenha compartilhamento estrutural quando nada muda. Após reinício/reconexão, snapshot e manifesto recompõem o estado íntegro.

Preserve adaptação para clientes antigos ou faça transição contratual explícita. Não remover campos do endpoint legado sem estratégia de convivência. Parser, API client, seletores, dois motores e testes precisam chegar juntos.

No Mapbox, separar dados grandes/estáveis dos poucos elementos que mudam frequentemente reduz trabalho de atualização [T14]. Não presuma que `feature-state` move coordenadas nem que uma API incremental existe na versão instalada.

Mantenha simplificação visual, âncoras e origem corretas. Coordenadas `[lng, lat]` e `[lat, lng]` não se misturam. Simplificação não altera distância contábil, remuneração, promessa original ou fato observado.

## 17. Estresse, memória e ciclo de vida

### 17.1 Mil paradas com dados completos

Trate mil paradas como diagnóstico de estresse, não promessa comercial. Corrija a maior tarefa longa atribuível ao trabalho próprio e documente o custo remanescente do SDK com mitigação. Não aprove teste usando mapa vazio, eliminando controles ou escondendo pedidos.

Use windowing/virtualização ou paginação adequada quando a lista exigir, preservando foco, altura variável, expansão, busca e contadores completos. Não criar uma linha de DOM por resultado oculto só para afirmar que virtualizou. `content-visibility` pode ajudar em um recorte, mas não prova por si só custo/DOM limitado.

Busca deve encontrar elementos fora da janela visível e levar ao alvo correto. Contador é do conjunto canônico/filtro, não do número de cards montados. Evento terminal pode retirar/reordenar um item sem enviar o toque para o vizinho.

Meça planos, geometrias, comparadores, ordenação, formatação repetida e layout. Cálculos pesados saem do frame/caminho do clique; se houver worker, payload e fila têm limite e resposta obsoleta é descartada por versão. Não um worker/timer/rAF por pedido.

### 17.2 Investigação de memória de 60 minutos

Reproduza o padrão de permanência, agora por pelo menos 60 minutos, com aquecimento e checkpoints definidos. Compare o mesmo estado de UI e dados quando procurar retenção. Explicite crescimento legítimo de histórico/fixtures para não chamar dados novos de vazamento.

Registre nós, ouvintes, timers, observadores, workers, contextos, instâncias do mapa, geometrias/cache, promises/closures retidas e heap. Observe especialmente a região do minuto 28 identificada no relatório anterior; não suponha que o mesmo degrau ocorrerá exatamente nesse minuto.

Use snapshots e caminhos de retenção para atribuir a causa [T15]. GC forçado pode ser usado apenas no diagnóstico comparável, nunca como otimização de produção. Heap que cresce uma vez não prova vazamento; crescimento sustentado sem explicação não aprova estabilidade.

Execute também 20 ciclos de abrir/fechar central, inspetor e portal; ida/volta de mapa externo; mudanças de tema e navegação; 5 minutos de aba oculta e retomada. O trabalho visual para quando não deve rodar; a volta mostra o agora sem replay de minutos de movimento.

### 17.3 Modos e falhas

Preserve Automático/Completo/Leve com histerese e mesma verdade operacional. Compare no mesmo hardware; não atribua melhora à versão nova comparando modo completo antigo com leve novo sem declarar a mudança.

CDN/chunk/estilo/tiles/WebGL indisponíveis devem ter recuperação limitada e indicação localizada. Um motor vivo por superfície. Lista e comandos continuam quando a falha é visual; impedimento real de roteamento necessário ao despacho tem mensagem própria.

Mantenha o ganho já demonstrado do modo leve. Reduzir efeitos é válido; esconder dinheiro, retirar pedidos ou parar a sincronização não é otimização.

## 18. Orçamentos e prova: desempenho do portal também conta

São critérios de produto preservados/explicitados, não resultados já obtidos nem garantias para qualquer aparelho. Não relaxar metas ao final para conseguir aprovação. O limiar de INP e sua interpretação são explicados em [T16]; os demais orçamentos são específicos desta tarefa.

| Indicador | Critério |
|---|---|
| Feedback visual inicial de ação | p95 ≤ 100 ms no perfil controlado, central e portal |
| Interação crítica em laboratório | p95 ≤ 200 ms, distinguindo processamento local e conclusão de rede |
| INP de campo, quando houver população válida | p75 ≤ 200 ms, separado por dispositivo; não fabricar a partir de poucos testes |
| Mapa completo em referência 60 Hz | Alvo próximo de 60 fps e p95 de intervalo de frames ≤ 20 ms nas janelas definidas |
| Modo leve em referência limitada | Alvo ≥ 30 fps com comandos/fatos preservados |
| Trabalho próprio por frame | p95 ≤ 4 ms no perfil desktop de referência |
| Tarefa longa própria após aquecimento | Nenhuma ≥ 100 ms; investigar todas ≥ 50 ms |
| Pausa perceptível por trabalho do mapa | Nenhuma ≥ 250 ms no roteiro aplicável; SDK também exige mitigação |
| Propagação saudável | Fato confirmado → telas ativas pertinentes em até 2 s no ambiente controlado |
| Geometria inalterada | Não retransmitir/reconstruir corpo completo em releitura operacional nova sem mudança |
| Instância do mapa | Zero recriação por GPS, dinheiro, contador, processamento local ou tema rotineiro |
| Recursos | Sem retenção sustentada não explicada em estado equivalente após aquecimento |
| Bundle | Respeitar os gates existentes de portal, menu e painel; não elevar teto |
| Uso móvel | Campo, erro, endereço e ação operáveis com teclado/zoom, sem sobreposição indevida |

Fixe SHA, build de produção, máquina, CPU/GPU, navegador, resolução/DPR/frequência, rede, flags, fonte dos mapas, seed, massa e roteiro antes/depois. Não comparar referência V2 com V4 e atribuir à V4 tudo que a V3 já ganhou.

Use pelo menos cinco rodadas curtas por célula, com amostra de interações suficiente e dispersão. Reporte percentis calculados sobre a amostra identificada. Um callback rAF rápido não é prova de pintura nem FPS da GPU. Trace/Event Timing/frames, input→feedback e efeito do servidor são medidas distintas.

Perfis: vazio; 10 paradas/3 entregadores; 60/15; 250/60; mil/200; histórico 10 mil paginado. Se a fixture real do runner usa outra distribuição, declare a composição efetiva e use-a igual no A/B. Não mudar massa entre lados.

Portal: medir abrir tarefa, digitar código, mudar meio, dividir valor, concluir, abrir problema, receber instrução, passar A→B, retorno, recibo e voltar de navegação. Testar rede 0/800/3000 ms controlada, falha e perda de resposta após commit. Não confundir atraso legítimo de rede com main thread congelada.

Screenshots e vídeo são para revisão visual/temporal; execute medição de performance em rodada separada quando a captura alterar os resultados. Software rendering e emulação são categorias próprias. Não declarar Mapbox/GPU/aparelho físico validados por teste com SDK dublado ou JSDOM.

## 19. Critério de aprovação de UI/UX — não basta “parece melhor”

### 19.1 Evidência de antes e depois

Use o portal real com fixtures determinísticas, não um HTML paralelo de demonstração. Reutilize os scripts de captura existentes ou amplie-os. Não instalar Storybook ou uma suíte visual inteira sem necessidade.

Capture pares equivalentes de: espera; primeira parada; dinheiro; pré-pago; código; código errado; troca/divisão; pagamento parcial/não recebido; envio incerto; ocorrência; instrução; A→B; rota atualizada; retorno; mercadoria devolvida; recolhido pendente; encerrada; recibo; histórico; ajustes; expirado/revogado.

Em 360/390 px e dois temas, revise de fato as imagens. Amplie para 320/430, paisagem, texto ampliado e teclado nos estados de maior risco. Captura estática sem teclado não comprova teclado. Não alterar snapshots cegamente nem mascarar os controles que estão sendo avaliados.

### 19.2 Rubrica com condições, sem nota inventada

| Dimensão | Aprova quando |
|---|---|
| Transformação | Hierarquia, navegação, tarefa atual, atendimento, problemas e retorno foram recompostos; não só recoloridos |
| Clareza | Destino e próxima ação são inequívocos; nome/relatório não dominam a tarefa |
| Economia de interação | Conclusão com código não exige dois envios humanos normais; não há `Continuar` obrigatório após cada casa |
| Informação | Valor/endereço completos, dados ausentes honestos, declaração e confirmação distintas |
| Resiliência | Erro/pendente/conflito têm saída local sem perder o trabalho ou fabricar sucesso |
| Consistência | Mesmo vocabulário, escala e semântica entre telas/estados |
| Acessibilidade | Alvos/foco/reflow/teclado/nomes/contraste verificados com evidência |
| Fluidez | Interações e atualizações medidos, não apenas screenshot bonita |
| Continuidade | Próxima parada, reserva, retorno e recibo preservam a mesma corrida e verdade do servidor |

Não atribua uma nota subjetiva a si mesmo para aprovar. Registre fatos observados: cortes, overlays, quantidade de envios humanos, foco, comandos, tempo e estados. Faça ao menos uma revisão crítica do primeiro redesign e corrija os problemas encontrados antes de encerrar.

Teste de usabilidade com pessoas, se não realizado, fica não realizado. Leitura do agente e teste automatizado não viram “usuários preferiram”. Metas de reduzir toques podem ser provadas pelo fluxo; facilidade percebida exige outra evidência.

## 20. Convivência, escopo e regressões

Mantenha os 230 critérios V2/V3 rastreáveis no repositório. Não copie status como verdade; execute os afetados, feche os pendentes e registre o que não foi reexecutado. Critério de domínio aprovado não pode se tornar frágil para abrir espaço no bundle.

Não renomeie IDs do relatório nem retire critérios para mudar denominador. Este roteiro acrescenta critérios focados de redesign/fechamento; não exige recodificar 230 cenários em uma suíte duplicada.

Mudanças de API são aditivas/versionadas quando necessário, com capacidade negociada e fallback seguro. Cliente antigo continua entendendo a rota ou recebe instrução recuperável; comando antigo não atinge tentativa nova. Teste corrida aberta antes e depois da atualização.

Não duplique protocolo de sincronização, outbox, razão financeira ou mecanismo de idempotência. Não fabrique JWT privilegiado nem afrouxe guards. Permissões de recolhimento, prova da porta, autoridade do parceiro e estoque continuam no domínio canônico.

Não habilite Sinapse ASSIST, matriz paga, entrega pública, rastreamento ou integração comercial ao publicar um tema/portal. O escopo é preservar a Sinapse atual e seus consumidores; não introduzir outra IA, chatbot, reconhecimento por foto, app nativo ou sistema de gamificação.

Rollback deve preservar fatos da V3, recibos e contratos. Use censo/procedimento existente e ensaio isolado quando o diff exigir. Uma alternativa visual pode ter rollout separado, mas não podem existir dois escritores operacionais para a mesma corrida.

## 21. Incrementos, comandos e entrega final

### 21.1 Ordem de implementação

| Marco | Entrega concreta | Evidência mínima |
|---|---|---|
| M0 | Baseline atual, inventário dos estados/ações e contrato de intenção | Capturas e testes de partida; plano curto |
| M1 | Conclusão unificada, navegação preferencial e linguagem | Testes reais de sucesso, recusa, código e resultado incerto |
| M2 | Novo shell e parada atual; pagamentos e teclado | Portal real recomposto, não protótipo; captura comparável |
| M3 | Ocorrências, próxima parada, retorno, recibos/histórico/ajustes | Jornada completa com todos os estados difíceis |
| M4 | Processamento local da central e transporte de geometria | Contagens/contratos e A/B com metas |
| M5 | Estresse, memória, acessibilidade, animação e revisão visual | 60 min, ciclos, teclado, motion, métricas e correções |
| M6 | Integração transversal e convivência | Gates avaliados, provas externas quando disponíveis e diff revisado |

A central pode avançar em paralelo ao portal com responsáveis distintos. Não deixe domínio e sincronização para uma “integração no fim”. Cada marco deve funcionar de ponta a ponta no recorte que entrega.

### 21.2 Comandos documentados na base

Estes comandos constam dos documentos do projeto. Confirme existência, `package.json`, ajuda dos scripts, versão de runtime e parâmetros no HEAD antes de executar. Rode a partir de `restaurant-os/`, salvo indicação. Não apontar env de testes para produção.

```bash
# Consistência da matriz existente, sem fingir gate integral aprovado
node scripts/check-delivery-v3-criteria.mjs

# Portal: scripts do workspace
pnpm --filter @restaurant-os/menu test
pnpm --filter @restaurant-os/menu typecheck
pnpm --filter @restaurant-os/menu build

# Capturas (defina o diretório de evidências real e mantenha fixture isolada)
node scripts/capture-courier-portal.mjs --out=<diretorio-de-evidencias>

# Bench de comandos e permanência: conferir os parâmetros suportados no HEAD
node scripts/bench-delivery-scenarios.mjs --scenarios=comandos --latencies=0,800,3000 --runs=5
node scripts/bench-delivery-scenarios.mjs --scenarios=permanencia --soak-min=60

# Integração/e2e: banco descartável e ambiente do runner do projeto
pnpm --filter api test:integration
pnpm --filter api test:e2e

# Gate completo existente e gate específico: ambos precisam de resultado explícito
pnpm gate:local -- --required --fail-fast
node scripts/check-delivery-v3-criteria.mjs --gate
```

Se criar novos scripts de teste/benchmark, implemente-os e execute-os. Não escrever comando fictício no relatório. Onde testes gerais forem longos, registre as rodadas direcionadas e a última rodada completa, com o SHA exato; teste anterior ao último código não comprova automaticamente o último diff.

### 21.3 Entregáveis

Entregue código integrado e documentação proporcional ao trabalho: resumo executivo; arquivos alterados e decisões; contratos; matriz de consumidores; capturas pareadas do portal; prova temporal da conclusão/A→B; relatório de performance com ambiente e dados; causa/correção de memória ou bloqueio delimitado; compatibilidade; testes e comandos; próximo passo preciso para evidência externa.

O relatório final separa **implementado**, **integrado**, **testado**, **aprovado no requisito**, **validado visualmente**, **medido**, **aparelho**, **parceiro** e **produção**. Relate os reprovados mesmo quando o gate geral ficou verde. Não usar números de arquivos, linhas ou testes gerais como substitutos de aceitação.

Não encerrar com “100%”, “zero travamentos” ou “portal premium” sem evidência correspondente. Não apresentar o blueprint como implementação. Não fazer merge/deploy para compensar a ausência de prova.

**Conclusão exigida:** o motoboy entende a tarefa atual, navega sem fricção, preenche código/pagamento no mesmo contexto e conclui por uma intenção explícita; os casos difíceis têm saída; a próxima parada e todos os consumidores pertinentes avançam sem baixa do funcionário; a central despacha e recolhe sem bloqueios do mapa nos perfis aprovados.

# Anexo A — cenários específicos desta execução

Os 64 cenários abaixo são obrigações de comportamento, não testes já aprovados. Reutilize suítes/fixtures existentes quando elas realmente provarem o resultado. Acrescente asserts sobre destino e momento, não apenas presença de função ou texto no código.

## A.UX — Experiência completa e design

| ID | Cenário | Resultado obrigatório |
|---|---|---|
| V4-UX01 | Aguardando corrida e novo despacho | Vazio somente após leitura válida; corrida nova aparece sem F5 e sem aceite adicional inventado. |
| V4-UX02 | Tarefa comum em 360×800 | Destino, navegação e ação contextual identificáveis; nome/relatório não dominam e informações essenciais não são escondidas. |
| V4-UX03 | Hierarquia nova nos dois temas | Composição de tarefa e escala consistentes; não aprovação por recoloração; contraste e estados distinguíveis. |
| V4-UX04 | Endereço, nome, complemento e valores longos | Sem truncar dado necessário em hover; número, acesso e dinheiro completos sem texto microscópico. |
| V4-UX05 | 320 px, paisagem, texto ampliado e zoom | Reflow operável e sem bloqueio global; mapa não é desculpa para cortar controles textuais. |
| V4-UX06 | Teclado móvel aberto | Campo, erro e ação permanecem alcançáveis; footer/nav não encobrem o atendimento. |
| V4-UX07 | IME, colagem e autofill durante atualização | Input real, caret e composição preservados; colagem de código formatado não perde dígitos válidos. |
| V4-UX08 | Nova navegação e links antigos | Rota/Corridas/Ajustes, hashes antigos e voltar/avançar funcionam sem perder o contexto válido. |
| V4-UX09 | Navegar pela primeira vez e novamente | Escolha clara, preferência lembrada, troca local e fallback; storage bloqueado não impede uso. |
| V4-UX10 | Ajuda na parada e impedimento da corrida | Tipo correto, poucos campos, envio acompanhado e saída acessível; nenhuma obrigação de declarar entrega falsa. |
| V4-UX11 | Instrução/rota alterada recebida | Mostra a instrução no contexto correto, preserva foco e distingue publicação, recebimento e ciência. |
| V4-UX12 | A concluída, próximas e encerradas | B disponível sem tela de Continuar; A consultável conforme política, sem lista inteira repetida. |
| V4-UX13 | Última entrega e retorno | Loja como destino, mercadorias/pendências claras; relato de chegada não vira confirmação duplicada do funcionário. |
| V4-UX14 | Recolhida, pendente e encerrada | Textos distintos; nenhuma presença fictícia na rua e nova corrida não herda erro/rascunho. |
| V4-UX15 | Histórico, recibo e ganhos | Detalhes por demanda, navegação previsível, ganhos separados de custódia e pago somente com fonte. |
| V4-UX16 | Ajustes, GPS e link revogado | Configuração clara sem rastreamento fictício; revogação limpa conteúdo privado e preserva saída autorizada. |
| V4-UX17 | Movimento habilitado, reduzido e interrupção | Transições úteis, curtas, sem impedir negócio; sem reanimar tudo por leitura ou repetir sucesso. |
| V4-UX18 | Leitor de tela/teclado e rolagem por toque | Uma mensagem útil por desfecho; foco lógico e acionamento cancelável; rolar não conclui a entrega. |

## A.CMD — Conclusão coordenada e recuperação

| ID | Cenário | Resultado obrigatório |
|---|---|---|
| V4-CMD01 | Pré-pago sem código | Um gesto de conclusão, nenhum recebimento novo e próximo destino após confirmação do servidor. |
| V4-CMD02 | Código correto e pagamento conhecido | Após preencher: um único envio humano; verificação e conclusão internas na mesma intenção, sem outro botão obrigatório. |
| V4-CMD03 | Sexto dígito sem gesto explícito | Não conclui, não confirma pagamento e não dispara tentativa automática. |
| V4-CMD04 | Código errado e nova tentativa | Erro local, tentativa contabilizada corretamente e nova entrada legítima; nenhuma conclusão indevida. |
| V4-CMD05 | Resposta da prova se perde | Mesmo subcomando é reconciliado, sem gastar tentativas adicionais ou seguir para conclusão sem confirmação. |
| V4-CMD06 | Prova confirmada, conclusão incerta | Estado intermediário claro; mesma intenção de conclusão recuperada, sem nova verificação desnecessária. |
| V4-CMD07 | Concluir commitou, resposta se perdeu | Recibo/estado recuperados, uma entrega e um conjunto de efeitos; sem falso fracasso definitivo. |
| V4-CMD08 | Saldo/cancelamento muda entre as etapas | Não reutiliza declaração/alvo obsoleto; conflito contextual e nenhuma composição alterada em silêncio. |
| V4-CMD09 | Usuário cancela o atendimento antes da segunda etapa | Resposta da verificação não inicia uma nova conclusão tardia contra a intenção cancelada. |
| V4-CMD10 | Usuário navega depois de enviar conclusão | Não promete desfazer o envio; resultado chega ao alvo original e não conclui a nova parada. |
| V4-CMD11 | F5 depois da prova ou durante incerteza | Recupera fatos do servidor sem guardar código no disco, inventar segredo ou duplicar efeito. |
| V4-CMD12 | Duplo clique e dois dispositivos | Identidade de intenção mais invariante por tentativa impedem duplicação; respostas não se atribuem ao alvo errado. |

## A.PAY — Pagamento sem burocracia extra

| ID | Cenário | Resultado obrigatório |
|---|---|---|
| V4-PAY01 | Dinheiro conhecido e nota combinada | Valor/nota/troco identificados; gesto declara o que está visível e não transforma sugestão em prova escondida. |
| V4-PAY02 | Cartão escolhido, Pix recebido | Meio permitido pode ser alterado no contexto e chega ao recolhimento sem reclassificação repetida. |
| V4-PAY03 | Divisão em duas formas | Soma e restante claros, centavos exatos, espécie separada de eletrônico e validação canônica. |
| V4-PAY04 | Recebimento parcial ou nenhum recebimento | Conclusão física verdadeira com ocorrência/saldo; sem quitação ou diferença inventada. |
| V4-PAY05 | Pix online pendente versus comprovado | Intenção não aparece paga; confirmação real remove saldo devido sem cobrança duplicada. |
| V4-PAY06 | Dinheiro recebido e online posterior | Fatos preservados, conflito encaminhado ao domínio apropriado; nenhuma compensação automática. |
| V4-PAY07 | Fundo30, A70, nota100, troco30, B50 pré-pago | Custódia100 = receita em espécie70 + fundo30; ganhos e online não viram caixa em dobro. |
| V4-PAY08 | Corrigir declaração já aceita | Caminho auditado, revisão e recibo coerentes; não altera envelope ainda incerto nem faz estorno pelo portal. |

## A.SYNC — Estado, sessão e atualização localizada

| ID | Cenário | Resultado obrigatório |
|---|---|---|
| V4-SYNC01 | GET antigo chega depois de conclusão | Mantém revisão nova e B; não limpa estado do comando por leitura. |
| V4-SYNC02 | GET iniciado depois contém réplica atrasada | Revisão impede regressão; não confiar só na ordem local de requests. |
| V4-SYNC03 | Mudança durante digitação de código ou dinheiro | Mudança crítica aparece, campo válido permanece e intenção velha não confirma valor novo. |
| V4-SYNC04 | Evento entre snapshot e assinatura; queda e retorno | Cursor/revisão e ressincronização recuperam sem perder fato ou reproduzir animação antiga. |
| V4-SYNC05 | Troca de corrida/tentativa/credencial | Não transfere rascunho ou comando, respostas antigas não repovoam a interface nem o cache. |
| V4-SYNC06 | Maps/Waze, bfcache, foco e visibilidade repetidos | Um canal e recursos limitados; operação recuperada e nenhum replay de GPS/quadros atrasados. |

## A.PER — Desempenho e recursos

| ID | Cenário | Resultado obrigatório |
|---|---|---|
| V4-PER01 | Despacho/recolhimento no pico | Processamento localizado e feedback/interação dentro dos orçamentos; nenhuma dependência exclusiva de rAF para enviar. |
| V4-PER02 | Abrir planejador, ajuda, recibo e histórico | Feedback rápido, carregamento sob demanda e contexto preservado sem render amplo desnecessário. |
| V4-PER03 | GPS sem mudança de plano | Atualização pequena; não refaz snapshot grande, geometria, histórico ou cálculo de dinheiro. |
| V4-PER04 | Releitura operacional com geometria igual | Manifesto/referência reutilizados; corpo de geometria não é retransmitido nem reprocessado sem necessidade. |
| V4-PER05 | Geometria falta, é removida ou chega atrasada | Sem apagar por omissão ou mostrar plano velho; hidratação versionada, autorizada e em lote. |
| V4-PER06 | Mil paradas: busca e contadores | DOM/trabalho limitado, busca encontra item fora da janela e totais completos; medir e fechar o critério. |
| V4-PER07 | Mil paradas: pan/zoom e comandos | Tarefas longas e pausas dentro dos gates aplicáveis; não aprovar removendo funções ou dados. |
| V4-PER08 | Sessão de 60 minutos | Retenções atribuídas e corrigidas/explicadas; recursos em estados comparáveis, sem fingir prova por heap isolado. |
| V4-PER09 | 20 ciclos e troca de motor/tema | Sem instâncias, timers, listeners, workers, observers ou DOM privado abandonados. |
| V4-PER10 | Aba oculta e falha real de mapa | Pausa correta, recuperação limitada, leitura vigente na volta e operação textual preservada. |
| V4-PER11 | Portal durante código/pagamento/ocorrências | Pintura e edição rápidas; medir render/HTML/diff/alocações além de estabilidade dos nós. |
| V4-PER12 | Completo/Leve e GPU/aparelho | Comparação equivalente, mesmas funções e evidência no ambiente necessário; mock não aprova hardware. |

## A.INT — Cadeia, segurança e fechamento

| ID | Cenário | Resultado obrigatório |
|---|---|---|
| V4-INT01 | Entrega pública ON_ITEM_DELIVERED antes de recolher | Pedido/itens/estoque/KDS/cliente pertinentes corretos, zero recebimento fictício e B ativa. |
| V4-INT02 | ON_BILL_CLOSED e repetição de efeitos | Timing financeiro preservado e consumo único; recolhimento não duplica o fato físico. |
| V4-INT03 | Cancelamento e entrega fora de ordem | Mesmo plano/progresso do servidor, origem/retorno corretos e instrução disponível no portal. |
| V4-INT04 | Recolher normal e caixa fechado | Um gesto do funcionário sobre resumo atual; recibo canônico e pendência explícita quando necessário. |
| V4-INT05 | Papéis distintos e isolamento de escopo | Central/cozinha/caixa/cliente/entregador recebem só o que cabe; nenhum vazamento por cache ou canal. |
| V4-INT06 | Rollout com corrida em andamento | Clientes antigos têm leitura/recusa recuperável e tentativa antiga não atinge a nova; rollback ensaiado quando aplicável. |
| V4-INT07 | Sinapse e integrações existentes | Plano aprovado e efeitos externos preservados, sem habilitação automática; prova do parceiro só em ambiente autorizado. |
| V4-INT08 | Matriz e revisão visual finais | Critério reprovado/bloqueado não vira aprovado; pareamento antes/depois e testes do resultado, não somente texto/função. |

# Anexo B — demonstração integrada que precisa funcionar

Use dados sintéticos identificados. Execute o mesmo percurso com o portal real e a central abertos, API/banco descartáveis nos testes integrados e permissões representativas. A demonstração serve de roteiro; não substitui as concorrências da matriz.

**Jornada 1 — caminho comum.** Funcionário despacha A e B. Portal apresenta A sem F5. Motoboy navega, volta ao portal, preenche código e pagamento necessário e conclui em uma intenção. A é entregue; pedido/estoque/cliente aplicáveis atualizam antes de recolher. Portal e mapa mostram B com relógio pelo fato. Concluir B inicia retorno estimado, sem baixa. Funcionário recolhe uma vez; recibo/portal/financeiro concordam.

**Jornada 2 — pagamento diferente e rede ruim.** Pedido esperava cartão; motoboy declara meio permitido diferente ou divisão. Simule perda de resposta depois do commit. Portal mostra envio em confirmação e recupera a mesma intenção. Resumo de recolhimento usa a declaração aceita sem pedir redigitação de toda a corrida.

**Jornada 3 — cliente ausente.** Motoboy abre ocorrência. Loja recebe e instrui retorno com mercadoria pelo caminho autorizado. Portal apresenta instrução e destino sem marcar entrega falsa. Recolhimento registra presença/mercadoria e situação financeira correta.

**Jornada 4 — rota revisada.** Cancele uma parada intermediária ou corrija endereço durante corrida. Prévia/aplicação versionadas, portal recebe nova tarefa, navegação não leva ao cancelado, mapa não usa geometria de outra revisão. O histórico executado não é reescrito.

**Jornada 5 — interface sob pressão.** Pico com pan/zoom, busca, GPS, seleção, despacho e recolhimento. Portal com teclado enquanto chega atualização. Repita com movimento reduzido e mapa indisponível. Confirme responsividade, foco, dinheiro e ausência de sucesso falso.

**Jornada 6 — retorno, dinheiro pendente e próxima saída.** Loja recolhe com caixa fechado, depois resolve o acerto pelo caminho correto. Portal diferencia presença e pendência; recibo preserva a contagem anterior. Nova corrida não herda formulário, código nem erro. Ganho do motoboy continua separado da custódia.

# Anexo C — fontes de partida e referências técnicas

As fontes de repositório são evidência de partida. As medições históricas pertencem à execução anterior; revalidar no HEAD. Os desenhos, durações e critérios de UX deste roteiro são propostas de produto, não resultados medidos nem alegações de preferência dos usuários.

## C.1 Repositório

Referência fixa: `9373a79cf9d19d72651df1917e513be1ea02b870`. Não reproduzir tokens temporários de download ou dados sensíveis.

```text
[R01] Retomada e pendências da V3
https://github.com/LuizDanielOliveira/MaWall/blob/9373a79cf9d19d72651df1917e513be1ea02b870/restaurant-os/docs/reviews/entregas-v3-2026-09-27/retomada.md

[R02] Medição final: cenários, tempos, geometria e memória
https://github.com/LuizDanielOliveira/MaWall/blob/9373a79cf9d19d72651df1917e513be1ea02b870/restaurant-os/docs/reviews/entregas-v3-2026-09-27/performance.md

[R03] Portal: apresentação, código/pagamento e navegação
https://github.com/LuizDanielOliveira/MaWall/blob/9373a79cf9d19d72651df1917e513be1ea02b870/restaurant-os/apps/menu/src/courier/render.ts

[R04] Portal: orquestração e estado
https://github.com/LuizDanielOliveira/MaWall/blob/9373a79cf9d19d72651df1917e513be1ea02b870/restaurant-os/apps/menu/src/courier/app.ts
https://github.com/LuizDanielOliveira/MaWall/blob/9373a79cf9d19d72651df1917e513be1ea02b870/restaurant-os/apps/menu/src/courier/state.ts

[R05] Sincronização e atualização localizada
https://github.com/LuizDanielOliveira/MaWall/blob/9373a79cf9d19d72651df1917e513be1ea02b870/restaurant-os/apps/menu/src/courier/sync.ts
https://github.com/LuizDanielOliveira/MaWall/blob/9373a79cf9d19d72651df1917e513be1ea02b870/restaurant-os/apps/menu/src/courier/patch.ts

[R06] Conclusão física e consumidores
https://github.com/LuizDanielOliveira/MaWall/blob/9373a79cf9d19d72651df1917e513be1ea02b870/restaurant-os/services/api/src/delivery/physical-completion.ts
https://github.com/LuizDanielOliveira/MaWall/blob/9373a79cf9d19d72651df1917e513be1ea02b870/restaurant-os/services/api/test/delivery-v3-consumers.e2e-spec.ts

[R07] Matriz e especificação herdadas (230 critérios)
https://github.com/LuizDanielOliveira/MaWall/blob/9373a79cf9d19d72651df1917e513be1ea02b870/restaurant-os/docs/reviews/entregas-v3-2026-09-27/criterios.json
https://github.com/LuizDanielOliveira/MaWall/blob/9373a79cf9d19d72651df1917e513be1ea02b870/restaurant-os/docs/reviews/entregas-v3-2026-09-27/roteiro-v3.md
```

## C.2 Documentação oficial

Consulte as APIs na versão efetivamente instalada. As fontes explicam contratos e práticas; não mandam atualizar todo o projeto. Documentação de SDK, navegador e Codex pode mudar. O roteiro não depende de modelo específico nem de flag de execução sem aprovação.

```text
[T01] OpenAI — instruções de projeto para Codex
https://developers.openai.com/codex/guides/agents-md

[T02] OpenAI — tarefas longas com especificação e marcos verificáveis
https://developers.openai.com/blog/run-long-horizon-tasks-with-codex

[T03] Google Maps — URLs de navegação
https://developers.google.com/maps/documentation/urls/get-started

[T04] Waze — deep links oficiais
https://developers.google.com/waze/deeplinks

[T05] W3C — contraste de texto
https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html

[T06] W3C — contraste não textual
https://www.w3.org/WAI/WCAG22/Understanding/non-text-contrast.html

[T07] W3C — tamanho de alvo aprimorado
https://www.w3.org/WAI/WCAG22/Understanding/target-size-enhanced.html

[T08] W3C — foco não encoberto
https://www.w3.org/WAI/WCAG22/Understanding/focus-not-obscured-minimum.html

[T09] W3C — reflow
https://www.w3.org/WAI/WCAG22/Understanding/reflow.html

[T10] web.dev — animações de alto desempenho
https://web.dev/articles/animations-guide

[T11] W3C — mensagens de estado acessíveis
https://www.w3.org/WAI/WCAG22/Understanding/status-messages.html

[T12] TanStack Query — otimização de renderização
https://tanstack.com/query/latest/docs/framework/react/guides/render-optimizations

[T13] MDN — requestAnimationFrame e suspensão
https://developer.mozilla.org/en-US/docs/Web/API/Window/requestAnimationFrame

[T14] Mapbox — desempenho, fontes e dados dinâmicos
https://docs.mapbox.com/help/troubleshooting/mapbox-gl-js-performance/

[T15] Chrome DevTools — diagnóstico de memória
https://developer.chrome.com/docs/devtools/memory-problems

[T16] web.dev — Interaction to Next Paint
https://web.dev/articles/inp
```

---

**Instrução final ao Codex:** execute a implementação, integre e teste. Preserve a V3 e faça o portal mudar de qualidade na prática: tarefa clara, menos decisões, conclusão coordenada, problemas resolvíveis, retorno/recibo coerentes e resposta rápida. Não entregue apenas este roteiro recontado nem uma troca superficial de CSS.
