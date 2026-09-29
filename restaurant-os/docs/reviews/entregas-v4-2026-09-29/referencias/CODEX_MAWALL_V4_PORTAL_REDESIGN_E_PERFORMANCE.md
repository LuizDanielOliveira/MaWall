# MaWall — roteiro para o Codex
## Portal do entregador: redesign completo do fluxo + fechamento das pendências de desempenho

**Repositório:** `LuizDanielOliveira/MaWall`  
**Workspace:** `restaurant-os`  
**Base reconferida na preparação:** `9373a79cf9d19d72651df1917e513be1ea02b870` (`main`)  
**Natureza:** instrução de implementação, integração, design e validação. Não é uma auditoria concluída, um shell script nem uma autorização de produção.

> **Execute mudanças reais. Preserve a V3 e transforme a experiência inteira do portal. O resultado não pode ser apenas a tela atual com outras cores, bordas ou ícones.** O funcionário continua despachando e recolhendo uma vez por corrida normal. O entregador encontra o destino, navega, atende, conclui, resolve exceções e retorna sem burocracia redundante. Os demais consumidores recebem os fatos corretos. A interface e o mapa não podem impedir essa operação nos perfis de referência.

---

## 1. Mandato, alcance e modo de trabalho

Você é o responsável pela implementação completa desta evolução no código real do MaWall. Trabalhe como engenharia de produto: frontend, backend quando necessário, integração, acessibilidade, design de interação e testes. Planeje brevemente, reproduza os problemas e implemente; não encerre entregando outra lista de sugestões.

Há duas entregas igualmente obrigatórias:

1. **Redesign profundo do portal do entregador:** arquitetura da informação, navegação, primeira abertura, tarefa atual, atendimento, código, pagamento, ocorrências, próxima parada, retorno, recolhimento, histórico, ganhos, localização, estados de rede e transições.
2. **Fechamento das pendências concretas da última revisão:** feedback do despacho/recolhimento, custo no estresse, geometria estável repetida, investigação de memória, comprovação de contadores/busca e validações externas pendentes.

O redesign não fica para uma fase futura depois da performance. A performance não vira justificativa para entregar uma interface pobre. Faça incrementos verticais que conservem os contratos da V3.

**Não está no escopo:** refazer o MaWall, trocar a stack do portal, criar aplicativo nativo, construir navegação curva a curva própria, acrescentar chat/IA genérica ao motoboy, mudar políticas contábeis ou inventar capacidades de rastreamento. A Sinapse existente deve ser preservada e revalidada nos consumidores afetados, não reconstruída.

Leia `AGENTS.md`, instruções mais específicas das pastas e os guias existentes. Não substitua `AGENTS.md` por este documento nem altere regras do agente para contornar restrições. Confira os comandos nos `package.json`, runners e documentação do workspace. As orientações oficiais sobre instruções do Codex estão em [T01].

Preserve alterações locais e trabalho de terceiros. Use o ambiente/worktree atribuído à tarefa. Não use limpeza destrutiva, `reset --hard`, force-push, desativação de segurança, snapshots aceitos em massa ou aumento de orçamento para obter verde. Não exponha secrets, tokens, código da porta, dados pessoais ou URLs assinadas nas evidências.

**Sem autorização específica desta execução:** não fazer merge, push na `main`, deploy, migração de produção, cobrança, estorno nem contratação de logística externa. Uma autorização antiga presente em comentário/PR/documento não autoriza esta entrega. Testes externos com custo exigem credenciais e limites autorizados. Um PR de revisão, quando suportado e permitido na sessão, não é autorização de merge.

Não peça ao usuário que decida detalhes triviais de cor, espaço ou organização: a direção abaixo é suficiente. Tome decisões compatíveis com o produto, registre as relevantes e execute. Pergunte apenas por informação realmente indispensável que código, configuração e ambiente não resolvam.

## 2. Partida: conferir o HEAD e aproveitar o que já está certo

A referência `9373a79` é uma âncora de leitura, não ordem de rollback. Se o HEAD avançou, compare os caminhos e marque cada achado como ainda existente, já corrigido, hipótese não reproduzida ou bloqueado de validar. Não reintroduza código antigo.

Leia primeiro os documentos existentes em `docs/reviews/entregas-v3-2026-09-27/`: `retomada.md`, partes finais de `performance.md`, `criterios.json`, `rastreabilidade.md`, `rollout.md` e `sinapse-chegada-v3.md`. Consulte o roteiro V3 para o detalhe dos requisitos herdados. Referências de partida: [R01–R11].

### 2.1 Preservar explicitamente

Na base examinada já existem conclusão física canônica, identidade/progresso de corrida no servidor, recolhimento idempotente, declarações e ocorrências, replanejamento, revisão do portal, canal privado de mudanças, atualização localizada de DOM e recibo canônico. Confirme sua integração e **reutilize-os**.

Não volte a usar `settledAt` para avançar a moto. Não volte a agrupar corridas novas apenas por entregador + horário. Não substitua a revisão do servidor por ordem de chegada HTTP. Não elimine o canal privado para simplificar o frontend. Não volte a calcular recolhimento independentemente em cada tela.

### 2.2 Pendências relatadas, a revalidar

| Item | Situação registrada na última revisão | Resultado exigido nesta execução |
|---|---|---|
| `V3-PER01` / `V2-P04` | Feedback p95 de alguns comandos acima de 100 ms; render amplo associado a `isPending` | Estado transitório localizado e nova medição dentro do orçamento |
| `V2-P11` | No estresse, maior tarefa longa registrada em 306 ms | Reduzir a causa, com controles e dados preservados; não apenas esconder o mapa |
| `V2-P23` | Geometria estável enviada em releituras gerais | Contrato leve de metadados + geometria versionada ou mecanismo equivalente |
| `V3-PER03` | Prova dedicada de contadores/busca no estresse incompleta | Teste contra conjunto completo, inclusive resultados fora da janela renderizada |
| `V3-PER04` / `V2-P05` | Permanência inconclusiva, com degrau de recursos no minuto 28 | Investigar retenções em estados equivalentes, com janela de ao menos 60 min |
| GPU/Mapbox/aparelho/parceiro | Provas externas específicas pendentes | Executar onde autorizado/disponível; manter bloqueios reais quando não houver ambiente |
| Código + conclusão | Formulário “Conferir” seguido de outro gesto para entregar | Uma intenção explícita de concluir com orquestração segura |
| Navegação | Links paralelos Google Maps/Waze | CTA Navegar com preferência e troca acessível |
| Linguagem | Mistura entre “Entreguei” e “Concluir entrega” em fluxo/ajuda | Texto consistente com o estado e com o controle real |
| Portal inteiro | Melhorias funcionais maiores que a evolução da experiência | Nova hierarquia e fluxo móvel completos, não somente retoque |

Os números são resultados históricos registrados pela execução anterior, não medições desta sessão. “217 aprovados de 230” não é percentual de qualidade do sistema, nem razão para aprovar automaticamente a experiência redesenhada [R02, R03].

## 3. Inventário funcional e baseline visual antes de editar

Mapeie cada entrada e saída do portal. Para toda ação, registre: tela/origem → intenção → endpoint → guard → transação/efeito → evento/revisão → consumidores → próximo estado visível. Procure também consumidores fora da pasta `delivery`.

Inspecione ao menos estes caminhos, ajustando nomes se foram movidos:

```text
apps/menu/src/courier/
  app.ts, state.ts, render.ts, patch.ts, sync.ts
  api.ts, model.ts, strings.ts, navigation.ts, storage.ts, position.ts
  courier.css, journey-view.ts e os testes correspondentes
services/api/src/delivery/
  courier-link-public.controller.ts, courier-link.service.ts
  courier-portal-changes.ts e contratos de revisão/comandos/ocorrências
  physical-completion.ts, delivery-run.service.ts
  delivery-run-replan.service.ts, run-progress.ts e leitores
apps/web/src/components/delivery/
  RoutesDeliveries.tsx, geo-sim.ts, motores do mapa, cartões e inspetores
  run-receipt/ e painéis de ocorrência/replanejamento
apps/web/src/realtime/ e consumidores operacionais afetados
services/api/test/delivery-v3-consumers.e2e-spec.ts
scripts/ e docs/reviews/entregas-v3-2026-09-27/
```

Capture o portal atual com dados sintéticos determinísticos: primeira entrega, segunda parada, código, dinheiro, cartão, dividido, problema, retorno, acerto pendente e histórico. Use os mesmos viewports/temas do depois. Não copie cliente real para fixture.

Meça o baseline com build de produção isolado. Registre SHA, navegador, máquina, GPU/software rendering, viewport, DPR, dataset, seed, flags, temperatura/energia quando disponíveis, latência injetada e roteiro de interação. Grave profiling e vídeo em execuções separadas quando alterarem o resultado.

Não passe horas criando documentos sem editar o produto. Use um diretório V4 enxuto, com `execucao.md`, `ux-fluxos.md`, `performance.md`, `criterios.json` e `retomada.md`, ou equivalentes coerentes. Uma imagem por estado relevante e um índice explicativo são melhores que dezenas de arquivos repetidos.

## 4. Regras que nenhuma mudança visual pode violar

**Entrega física, declaração de pagamento, confirmação do provedor, recebimento da loja, presença e remuneração são eixos diferentes.** A interface pode simplificá-los, mas nunca fundi-los indevidamente.

`DeliveryPhysicalCompletion` continua sendo a autoridade dos efeitos físicos aplicáveis. `ON_ITEM_DELIVERED` não espera recolhimento; `ON_BILL_CLOSED` não é antecipado apenas porque o cliente recebeu. A mesma tentativa não gera dois consumos. A origem/autoridade do canal permanece respeitada.

O motoboy não recebe JWT fabricado de funcionário nem permissão de caixa. O portal declara fatos sob credencial restrita. A central recolhe pelo núcleo financeiro existente, sobre resumo/versionamento vistos pelo funcionário. Recolher não deve virar segunda venda, confirmar comida novamente ou repetir o estoque.

Tempo, GPS, animação, `transitionend`, retorno do aplicativo de mapas e sexto dígito de código **não concluem automaticamente** entrega, pagamento, retorno físico ou recolhimento.

Preserve `runId`, tentativa, revisão do plano, revisão operacional, origem dos horários e idempotência. Uma nova corrida não herda rascunho, comando ou confirmação da anterior. Um token duradouro autoriza uma pessoa, não todos os atos de todas as tentativas.

A política de dados precisa sobreviver ao redesign: autorização no servidor, escopo tenant/filial, revogação, resposta pública limitada e logs redigidos. Cache privado não pode continuar visível para outra pessoa após troca de sessão. Mapa do cliente não revela outras paradas.

---

## 5. Direção de design: uma ferramenta de trabalho móvel, não um painel encolhido

### 5.1 Conceito principal

A tela deve responder, em poucos segundos de leitura, a quatro perguntas: **para onde vou, o que preciso fazer, o que preciso receber e qual é minha próxima ação?** A métrica não é quantos blocos cabem na página; é quanta interpretação e rolagem desnecessária foi removida.

Faça uma evolução visual evidente: composição, escala tipográfica, hierarquia, áreas de toque, progressão entre tarefas, estado de conexão e tratamento de exceções. Preserve a identidade do MaWall/loja, mas não preserve um layout ruim só porque já existe. Não use um template genérico de dashboard.

A aparência desejada é limpa, profissional e consistente: superfícies predominantemente sólidas, uma cor de ação derivada da marca, bordas discretas, contraste forte, ícones do conjunto existente e muito menos blocos competindo por atenção. Não importar dourado da central, gradiente roxo ou glassmorphism pesado sem relação com o sistema de design.

Crie dois esboços de composição de baixo custo no ambiente de trabalho, compare a hierarquia e escolha uma direção para implementar. Isso é uma decisão interna de design, não uma entrega de duas versões desconectadas para o usuário escolher. Não pare no esboço.

### 5.2 Sistema visual

Use tokens existentes; crie apenas os papéis semânticos que faltam, limitados ao portal. Documente diferenças em ambos os temas. Direção inicial de produto, ajustável pelos tokens e testes:

| Papel | Direção |
|---|---|
| Texto de uso/campos | Por volta de 16 CSS px, legível sem zoom; não reduzir para forçar encaixe |
| Endereço da tarefa | Aproximadamente 22–28 CSS px conforme espaço; número/complemento legíveis |
| Valor principal | Escala suficiente para leitura rápida, números tabulares e moeda inequívoca |
| Informação secundária | Em geral 14–16 CSS px; nunca esconder conteúdo essencial em texto microscópico |
| Alvos principais | Pelo menos 48 CSS px, preferencialmente 52–56 quando fizer sentido |
| Espaçamento | Ritmo consistente de 4/8; margens laterais em torno de 16–20 CSS px |
| Cantos/superfícies | Poucos níveis consistentes, sem cartão dentro de cartão por padrão |
| Estado | Cor + texto + ícone quando útil; não só cor, borda ou bolinha |
| Destaque | Um CTA visualmente principal por contexto de tarefa; ações secundárias presentes sem competir |

Esses tamanhos são metas desta experiência, não transcrição de uma norma. Verifique contraste, reflow e foco por critérios de acessibilidade aplicáveis [T06, T07]. Estados de sucesso/aviso/erro não devem se confundir com a cor da marca.

Evite cápsulas de cinquenta palavras, excesso de linhas divisórias, cinco botões com o mesmo peso, ícones sem nome e telas que só parecem boas com endereço curto. Não estilize tudo em caixa alta. Não use borda colorida grossa como única hierarquia.

### 5.3 Nova arquitetura de navegação

Implemente três áreas claras: **Agora**, **Corridas** e **Ajustes**. No celular, prefira navegação inferior compacta com ícone + texto e posição estável. Ajuste em paisagem/telas maiores sem manter duas barras redundantes.

- **Agora:** trabalho atual, próxima tarefa, ocorrências/instruções, retorno e resumo pertinente.
- **Corridas:** histórico, períodos já suportados, detalhes e ganhos calculados, separados da custódia.
- **Ajustes:** aplicativo de navegação, localização/privacidade, aparência e ajuda/contato existentes.

Reutilize o router/estado do portal. Preserve links antigos: `#agora` mantém a tarefa; `#hoje` pode ser alias do período atual em Corridas; `#posicao` deve abrir a área de localização, não quebrar link existente. Troca de aba não reinicia corrida, canal, relógio ou formulário em envio. Não carregar dados de 30 dias na primeira abertura de Agora só para sustentar a navegação.

Não transformar “Posição” em uma etapa obrigatória da corrida. Compartilhamento é um estado compacto com acesso às configurações. Não confundir preferência visual com flag de negócio.

## 6. Anatomia da tela Agora

### 6.1 Cabeçalho compacto

Mostre loja/filial, identidade curta da corrida quando existir e conexão atual. O nome do motoboy fica secundário; não deve ser o maior título enquanto ele precisa ler um endereço. Não exibir UUID bruto como número de corrida.

Contato da loja deve ser encontrável a partir da tarefa e do problema. Diferencie “canal conectado” de “dados atualizados”. Conexão saudável pode ocupar uma linha discreta; falha que compromete o envio precisa de estado claro e ação de recuperação, não apenas uma cor.

### 6.2 Destino como protagonista

Na parada atual, destaque rua/número e complemento/referência de acesso; abaixo, cliente e código do pedido. Se a API entrega endereço como string única, não invente um parser que separe prédio, número e bairro de modo incorreto: apresente a informação completa e só estruture campos que tenham origem confiável.

Localize “Ligar” e “Copiar endereço” junto do destino, com alvos confortáveis. Referências operacionais relevantes não podem ficar no décimo acordeão. Lista de itens e detalhes extensos ficam em divulgação progressiva, acessíveis sem impedir a ação principal.

Mostre progresso da corrida de forma compacta: “Parada 2 de 3”, etapas concluídas, atual e próximas. Cancelada, devolução autorizada e entregue têm aparências e rótulos diferentes. Não conte cancelamento como entrega realizada.

### 6.3 Área de ação contextual

Em deslocamento, Navegar tem maior destaque. Concluir entrega continua acessível sem exigir Cheguei como ritual. No atendimento, a mesma área prioriza pagamento/código e Concluir entrega. “Cheguei” é secundário útil; não é pré-requisito universal.

Uma barra inferior contextual pode facilitar o polegar. Não deixe barra de navegação + barra de ação + banner de rede cobrirem metade da tela. Sob teclado, adapte a barra para preservar campo, erro e ação. Em telas curtas, aceite rolagem vertical natural em vez de cortar endereço ou reduzir texto.

Evite duplicar dois botões de conclusão semanticamente iguais, com chaves/estados diferentes. Se houver representação sticky e inline do mesmo comando, tenha uma autoridade de intenção e prove ausência de ativação duplicada; prefira uma só ação principal.

### 6.4 Wireframes conceituais de referência

São esquemas de conteúdo, não arte final, screenshot nem dados reais:

```text
AGORA — DESLOCAMENTO
Loja / corrida                  Atualizado
Parada 1 de 3

Rua das Acácias, 742
Bloco B · apartamento 23
Cliente · pedido #1045

[ Navegar · Waze ]              [ Ligar ]

Na entrega: receber R$ 70,00
Combinado: dinheiro · troco para R$ 100,00
Referência de acesso que realmente veio do pedido

Atendimento / Concluir entrega
Tive um problema
Próximas paradas (compactas)

Agora                Corridas                Ajustes
```

```text
AGORA — ATENDIMENTO
Parada 1 de 3 · endereço e pedido ainda identificáveis

Recebimento informado: R$ 70,00 em dinheiro
Nota recebida / troco, quando necessários
Pagou de outra forma

Código de entrega, quando exigido
[ campo numérico único, com colagem e erro local ]

Ao concluir, você informa a entrega e o recebimento acima.
[ Concluir entrega ]
Tive um problema
```

Não escreva “Recebimento informado” antes de existir uma declaração/preparação explícita do usuário; no caso apenas esperado, rotule “Combinado no pedido”. Não promova expectativa a comprovação por causa do wireframe.

## 7. Redesenhar todas as etapas, não só a parada ativa

| Momento | Experiência obrigatória |
|---|---|
| Primeira abertura | Carregamento estável, loja e estado confiáveis; nenhum zero falso; sem onboarding longo |
| Sem corrida | Estado de espera real, contato da loja e informação sobre como a corrida aparece; sem botão falso de atualizar infinitamente |
| Nova saída reservada | Separada da viagem ativa; não convidar a navegar para um pedido que ainda está na loja |
| Corrida despachada | Próxima tarefa e composição corretas sem aceitar novamente o que já foi despachado |
| Deslocamento | Destino, Navegar, contato, contexto de cobrança e acesso ao atendimento |
| Na porta | Foco no que precisa conferir/declarar; itens e referência acessíveis |
| Concluir com código | Código e recebimento no mesmo contexto, um gesto explícito de conclusão |
| Envio em andamento | Feedback local, sem sumir com endereço/contato e sem congelar toda a aplicação |
| Resultado incerto | Mensagem honesta, contexto preservado e reconciliação da mesma intenção |
| Entrega aceita | Próximo destino atualizado imediatamente; feedback curto sem tela de parabéns obrigatória |
| Ocorrência | Registro e instrução persistentes na mesma tarefa, com status verdadeiro |
| Replanejamento | “Rota atualizada pela loja”; próxima tarefa e destino corretos; histórico preservado |
| Última entrega | Retorno à loja e resumo canônico pertinente; não aguardar baixa financeira |
| Retorno informado | “Aguardando recolhimento”; nenhuma nova confirmação da entrega |
| Recolhido com pendência | Pessoa na loja, acerto pendente explícito e próximo passo do responsável |
| Corrida encerrada | Resumo/recibo consultável e acesso à próxima corrida, sem obrigar fechar modal |
| Link revogado/vencido | Limpeza de dados privados, identificação da loja permitida e caminho de contato |

Faça o fluxo com duas e três paradas, entrega fora de ordem, cancelamento intermediário e retorno com mercadoria. Não assuma que a próxima etapa é sempre a próxima posição do array.

---

## 8. Uma única intenção de concluir — inclusive com código

### 8.1 Resultado de UX obrigatório

No caminho saudável, depois de preencher código/declaração necessários, **um toque em Concluir entrega** deve concluir a intenção. Não pedir Conferir → esperar → procurar outro botão → Entreguei. Entrada de dados e escolha de meio não contam como confirmações redundantes; o que deve desaparecer é o ritual de confirmar a mesma conclusão várias vezes.

Não concluir por colagem, último dígito, `blur`, geocerca ou abertura de mapas. Enter, quando usado, precisa estar ligado a um formulário cujo botão/objetivo explícito seja concluir. Uma verificação avulsa mantida para compatibilidade não autoriza entrega.

### 8.2 Orquestração segura

Prefira aproveitar endpoints e recibos da V3. Crie um coordenador de intenção visível acima das operações, não uma segunda regra de dinheiro/estoque. Um endpoint combinado só é necessário se demonstrar benefício e preservar o kernel; não o crie por reflexo.

Ao acionar Concluir:

1. Capture de forma imutável escopo, corrida, parada/tentativa, revisão pertinente, base monetária e declaração aprovada. Gere identidade da intenção e identidades das suboperações no mecanismo existente.
2. Valide localmente formato/obrigatórios, sem deduzir autorização do servidor. Marque o comando no alvo certo e apresente feedback local.
3. Se a tentativa exige código, execute a verificação com sua própria semântica de idempotência e limites.
4. Depois de sucesso comprovado, confira a visão/revisão aplicável e se a intenção continua válida. Mudança de saldo, tentativa, vínculo ou cancelamento interrompe para revisão no mesmo contexto; não ajusta automaticamente o que foi declarado.
5. Se ainda válida, envie a conclusão da intenção já expressa, sem pedir um segundo clique no caminho normal.
6. Conclua visualmente somente com recibo/estado canônico aceito. Atualize próxima tarefa pelo servidor e propague sem esperar a animação.

A operação de código e a de conclusão precisam de subidentidades estáveis diferentes. Repetir a verificação incerta não gasta outra tentativa; uma nova entrada legítima após erro definitivo não fica presa no recibo do primeiro erro. O código não entra em fingerprint armazenado que permita testar as seis casas por força bruta offline, nem em log, URL, analytics ou storage. Reuse as proteções atuais.

Se o código passou e a conclusão ficou incerta, mostrar **“Código conferido · confirmando a entrega”** ou **“Código conferido · falta confirmar o envio”**, conforme o fato. Não informar “entrega falhou” quando pode ter commitado. Reconcilie/reenvie a mesma intenção, não gere chave nova por timeout.

Depois de F5/bfcache, reconstrua os fatos aceitos do servidor. Sem evidência durável da intenção ainda não enviada, não autoexecute uma conclusão baseada em estado perdido; uma confirmação recuperável é exceção legítima. Não persistir código/endereço indiscriminadamente para alcançar a promessa artificial de “sempre um clique”.

### 8.3 Proteção do gesto e da próxima parada

Teste pagamento novo entre `pointerdown` e `click`, toque duplo, Enter repetido e resposta durante troca de tarefa. Capture alvo de forma estável também para teclado/acessibilidade, não só ponteiro. Um toque iniciado em A nunca deve terminar como conclusão de B porque A saiu da tela.

Uma resposta aceita da intenção A pode chegar quando o usuário consulta outra área. Atualize o fato e anuncie A; não navegue forçadamente para B em cima do histórico/ocorrência sem contexto. Evento de fundo não toma foco. Continuação automática entre suboperações deve parar com revogação, mudança de tentativa ou cancelamento explícito anterior ao envio; abortar HTTP não prova rollback.

Limpe o segredo da memória quando sua verificação não precisar mais dele. Comandos resolvidos devem ter retenção limitada e não acumular códigos em arrays ao longo do turno.

## 9. Pagamento: compacto no normal, completo na exceção

Reutilize `doorV2`, base monetária, parcelas e os comandos existentes. A estética não pode trocar a origem do valor por soma local divergente.

Apresente separadamente o combinado no pedido, o saldo canônico atual e o que o motoboy informa ter recebido. “Já pago” exige evidência válida. Uma seleção de Pix online não liquidado continua pendente. Quando houver conta sob autoridade do parceiro, mantenha o contrato correspondente.

### 9.1 Caminhos de interface

| Caso | Apresentação e gesto |
|---|---|
| Pré-pago comprovado/cortesia | Informação curta e Concluir entrega; nenhum campo monetário inventado |
| Dinheiro combinado | Saldo e troco combinados visíveis; campo da nota quando necessário; declaração junto da conclusão |
| Cartão sem crédito/débito definido | Escolha compacta e um único CTA de conclusão; não dois botões de finalizar concorrentes |
| Outra forma | Ação secundária revela apenas meios permitidos, preservando saldo e identificação da parada |
| Dividido | Parcelas e soma/pendência claros; campos só quando solicitado; centavos inteiros |
| Parcial | Recebido e restante explicitamente diferentes; motivo/ocorrência pertinente |
| Não recebido | Concluir sem receber com significado explícito; ocorrência e saldo permanecem |
| Incerto | Declaração aprovada preservada; sem edição do corpo já em voo |
| Correção posterior | Revisão auditada, limite de autoridade e estado de correção visíveis |

O CTA pode ser curto (“Concluir entrega”) desde que o resumo imediatamente associado declare inequivocamente o compromisso financeiro. Não esconda “informar que recebeu” numa nota quase ilegível. Use descrição acessível consistente. Alternativamente, use rótulo contextual curto, mas sem cortar valor ou obrigar o botão a virar um parágrafo.

Não crie campos para valor que o sistema já conhece. Não transforme nota combinada em nota recebida sem intenção explícita. Não coloque zero para forma desconhecida. Se um Pix chegar depois de o dinheiro ter sido recebido na porta, preserve o fato relatado e encaminhe à conciliação; não apague o recebimento para fazer a conta parecer simples.

**Fixture de custódia obrigatória:** fundo de troco R$ 30; pedido A R$ 70, nota recebida R$ 100, troco entregue R$ 30; pedido B R$ 50 já pago online. Espécie esperada na volta: R$ 100 = R$ 70 de venda + R$ 30 de fundo. Não registrar R$ 100 de receita, não recolher B novamente e não descontar automaticamente diferença da remuneração.

## 10. Navegar com uma preferência, sem depender de GPS obrigatório

Crie um CTA principal **Navegar**. No primeiro uso, ofereça escolha curta dos aplicativos já suportados, com fallback web. Nos próximos, use a preferência e mostre como trocar. Guarde apenas a preferência não sensível no armazenamento adequado; se storage estiver bloqueado, o portal continua funcionando.

Reutilize `navigation.ts`, validando os contratos atuais dos links [T08, T09]. Não copie parâmetros sem conferir suporte por plataforma/região. Pedir perfil de duas rodas não comprova que todo aparelho recebeu navegação específica para moto.

Não detectar aplicativos instalados por timeout frágil nem abrir várias janelas para “tentar tudo”. A abertura deve decorrer do gesto explícito e manter fallback/cópia do endereço quando o navegador não cooperar. Preferência não precisa de login novo.

Na segunda parada, o destino é B e a origem da navegação externa deve permitir a posição corrente, não forçar a loja. No retorno, destino é a loja correta. Endereço corrigido/replano altera o destino preparado; não preserve URL antiga capturada numa closure. Explicite que um mapa externo já aberto não recebe a nova rota magicamente: ofereça reabrir navegação quando o usuário estiver parado.

Não envie o token do portal como referrer, parâmetros adicionais, texto de compartilhamento ou analytics. Coordenadas necessárias à navegação devem ser tratadas conforme a função e a política; a chamada externa não precisa de dados de outros clientes.

Ao voltar do navegador externo, recupere revisão/tarefa atual sem F5, sem repetir comando e sem criar segundo canal. Localização opcional não impede navegação por endereço nem conclusão autorizada.

## 11. Ocorrências: sair do problema dentro da mesma jornada

Preserve tipos e ciclo da V3. Redesenhe a apresentação de **Tive um problema** para ser clara e encontrável, não uma lista técnica enorme ou um conjunto de acordeões aninhados.

Na parada ativa, ofereça categorias curtas. Revele motivo/observação apenas quando necessários. Um painel contextual em folha inferior/tela de detalhe pode servir, desde que haja um só nível modal, título da parada, saída clara e teclado usável. Não exigir foto/GPS/gravação como padrão.

Depois do envio, a ocorrência permanece na tarefa com status e a instrução da loja. Diferencie enviado, notificado, visto e resolvido. Um socket transmitido não significa que a loja leu. Uma instrução nova merece destaque curto e “Entendi” somente se o contrato realmente usa ciência; isso não se torna condição para registrar outro fato legítimo.

Para retorno com mercadoria, mostre qual pedido volta, por quê e o que apresentar à loja. Não pedir Entregue para liberar a volta. Cliente reapareceu depois de retorno autorizado: use o desfecho permitido pelo domínio, sem inventar uma regra visual paralela.

Endereço corrigido deve atualizar texto, navegação e revisão de percurso nos consumidores pertinentes. Pedido cancelado não pode desaparecer sem instrução sobre a sacola a bordo. Não marcar automaticamente venda cancelada, estoque devolvido ou dinheiro estornado a partir de uma ocorrência logística.

## 12. Próxima parada, retorno, recolhimento e histórico

### 12.1 Transição entre paradas

Depois do aceite físico de A, B vira a tarefa atual e a estimativa A→B usa o horário canônico de A. Nenhuma baixa do funcionário é necessária. Não mostrar uma tela de sucesso que precise ser fechada para ver B. A confirmação cabe numa faixa curta ou mudança local de estado.

O endereço de B precisa ficar acessível imediatamente, mesmo com movimento reduzido, animação interrompida ou aba que foi suspensa. O percurso observado, se existir, não se mistura à simulação. Cancelamento/ordem real diferente seguem o progresso e a revisão do servidor, não `index + 1` do frontend.

### 12.2 Retorno e fechamento

Após a última parada terminal pertinente, priorize endereço/Navegar para a loja. Retorno estimado não comprova chegada. O relato de presença, quando disponível, é “Cheguei à loja” ou equivalente coerente; não se torna requisito extra para o funcionário conseguir recolher quem está fisicamente à sua frente.

A central mantém um gesto normal de **Recolher** sobre o resumo canônico. O portal mostra o resumo limitado: esperado, fundo, valores informados, pendências e depois o que a loja contou. Remuneração é bloco separado. Não construir uma calculadora nova no celular.

No encerramento, mostrar “Corrida recolhida”, “Acerto pendente” ou o estado correto, nunca “tudo pago” por padrão. Próxima reserva continua distinta de despacho. Não prender o usuário num recibo obrigatório antes da próxima viagem.

### 12.3 Corridas e ganhos

Redesenhe a consulta com resumo legível por período já suportado, lista paginada, detalhes por corrida e retorno fácil à tarefa. Preservar a seleção do período e posição de leitura quando útil, sem reter dados entre pessoas/filiais.

Indicar “calculado”, “estimado”, “parcial” ou “pago” só conforme a fonte. Se não há registro de transferência, não inventar “saldo disponível para sacar”. Não somar custódia ao ganho nem criar desconto automático por diferença.

Estados sem corridas, falha de consulta e remuneração sem configuração têm mensagens diferentes. Histórico não pode inflar a leitura operacional nem criar mapa pesado por linha.

## 13. Ajustes, localização e ajuda sem onboarding obrigatório

Organize preferência de navegação, aparência/movimento quando existentes, compartilhamento de localização e contato/ajuda em área secundária. Não criar opção sem implementação, toggle fictício ou benefício não suportado.

Localização precisa mostrar ligado/desligado, consentimento, última observação e indisponibilidade de permissão. Revogar para a coleta no aparelho imediatamente e confirma no servidor pelo caminho existente; se a confirmação remota falha, explicar as duas condições sem dizer que continuam idênticas.

Na versão web, alternar para Waze/Maps, bloquear tela e ocultar a página pode interromper o trabalho conforme as políticas do navegador e do portal [T03]. Não prometer GPS contínuo por instalar uma PWA. Não usar hacks de áudio ou exigir tela permanentemente ligada como solução.

Ajuda deve usar os nomes atuais dos controles, conter instruções curtas do contexto e permanecer dispensável no fluxo normal. Não abrir tutoriais repetidos em cada corrida. Não incentivar interação enquanto dirige.

---

## 14. DOM, estado e interação: preservar a confiabilidade da V3

Mantenha o canal privado, revisão ordenável, geração de sessão e comandos independentes da leitura. Refetch/GPS não apaga erro de envio ainda não resolvido. Mensagens de sucesso têm ciclo próprio e não somem imediatamente por eco do canal.

Reutilize `patch.ts` ou o mecanismo adequado já instalado. Melhore granularidade sem instalar framework pesado só para redesenhar. Atualizar apenas conexão, clock ou posição não deve reconstruir todos os componentes, mesmo se o DOM final parecer igual. Meça geração de strings, parsing e diff, não só número de nós substituídos.

Use identidade estável por corrida/parada/tentativa. Preserve input, seleção, caret, composição IME, `<details>` aberto pelo usuário e foco. Conteúdo crítico pode atualizar enquanto há digitação. Formulário invalidado pelo servidor mostra motivo sem concluir outra intenção.

Se utilizar `<textarea>`, selects ou checkbox novos, teste propriedades vivas desses elementos no mecanismo de patch; a regra atual para `<input>` não prova comportamento correto para todos. Não escreva texto não escapado em HTML para acelerar. URL de servidor não vira atributo executável nem seletor CSS sem validação.

Separe: projeção operacional; estado visual da tarefa; preferência; rascunho; intenção/comando; histórico sob demanda. Não duplicar a corrida inteira em três stores. A camada visual deriva os fatos; um wizard não vira segundo estado de negócio.

Controle de concorrência deve bloquear apenas atos conflitantes. Navegar/ligar/ler referência continuam acessíveis durante envio. Não remova as proteções da V3 ao reduzir bloqueio global. Registre quais combinações são seguras; não liberar indiscriminadamente dois comandos diferentes sobre a mesma tentativa.

## 15. Movimento e transições com finalidade

Implemente um vocabulário pequeno de movimento, não uma animação diferente em cada componente. Texto e estado ficam corretos imediatamente; a decoração acompanha, sem atrasar o fato. Orientações de custo em [T05].

| Mudança | Tratamento | Limite de design proposto |
|---|---|---|
| Pressionar/focar | Ênfase local, sem deslocar alvo | 80–120 ms de transição visual, sem espera de envio |
| Envio | Estado local no botão e indicador discreto | Aparecer dentro do orçamento de feedback |
| Conclusão aceita | Check/realce curto do contexto | 120–180 ms |
| A → B | Troca de hierarquia e transição curta da tarefa | Até 220 ms, B já operável |
| Abrir pagamento/ocorrência | Revelação previsível, sem empilhar diálogos | 160–220 ms |
| Trocar seção | Continuidade de foco/posição, sem reentrada de tudo | 140–200 ms |
| Rota/instrução nova | Ênfase local única | Até 180 ms |
| Movimento reduzido | Troca direta ou opacidade discreta | Sem voo/deslocamento decorativo |

Essas durações são propostas de produto, não atrasos artificiais nem tempos de rede. Não condicionar fetch/mutação a `animationend`, `transitionend`, duplo rAF ou temporizador de decoração. Interromper animação não interrompe comando. Evento duplicado não repete som/vibração.

Prefira propriedades de baixo custo. Blur permanente, parallax, números financeiros contando gradualmente, particles e mapa 3D de fundo não entram. Efeito de entrada da tarefa só em mudança real, não a cada polling.

Sons/háptica são opcionais e dependem de suporte e preferência, nunca a única prova de sucesso. Não criar sequência de feedback que pressione velocidade na rua. Não tornar deslizar/segurar o único gesto de conclusão.

## 16. Acessibilidade, teclado e primeira dobra

A primeira dobra em 360×800 deve priorizar tarefa/destino, ação útil, contato e cobrança pertinente. Isso não autoriza esconder exceções necessárias, truncar endereço nem encolher texto para caber. Em estado com código/teclado, a prioridade muda para campo, resumo e ação.

Teste 320, 360, 390 e 430 CSS px; retrato/paisagem; teclado aberto; texto 130%/200%; zoom/reflow; ambos os temas. Na central, preservar os avanços de reflow e testar notebook baixo, tablet e zoom 200%. Não resolver com aviso global de “tela pequena demais” para controles textuais.

Barras fixas devem reservar espaço e não cobrir campo, foco, mensagens ou última linha. Verifique safe areas e mudanças do viewport. Não impor alturas que recortem texto quando a fonte aumenta [T06, T07].

Use HTML semântico, nome acessível de botões, rótulo persistente de campo, erros associados e foco visível. Um input numérico de código pode ser único com agrupamento visual; seis inputs exigem benefício e testes reais de colagem/backspace/acessibilidade. Prefira o único para reduzir atrito.

Não anunciar toda a corrida a cada leitura. Use região pequena e estável para resultado e próxima tarefa. Estado de GPS mudando segundos não vira narração contínua. Sucesso do gesto próprio pode mover foco para o contexto seguinte; atualização de fundo não tira o foco de onde a pessoa está lendo.

Modais/folhas têm foco contido quando realmente modais, título e fechamento claros, retorno ao controle correto e comportamento do botão Voltar. Não deixar foco em nó removido, não guardar corpo invisível clicável e não ocultar página acessível inteira sob overlay sem tratamento.

Teste automatizado de acessibilidade é uma camada, não certificado de uso com leitor de tela/aparelho. Na falta de dispositivo, marcar essa prova específica pendente.

---

## 17. Performance: corrigir a origem do `isPending` amplo

Reproduza despacho, recolhimento e abertura de planejador no perfil de pico, com mapa parado e em movimento. Use profiling separado para localizar por que um comando atualiza a central inteira. O relatório da base aponta esse custo; não copie o diagnóstico sem conferir [R03].

Mova a assinatura da mutação/estado transitório para o menor dono correto: botão, painel ou cartão de corrida. A página não precisa observar cada mudança de `isPending` só para bloquear uma ação local. Preserve atualização real dos contadores/filas depois do commit.

Revise callbacks, contextos, seleção do cache, objetos derivados e comparadores. Não ignorar versão, valor, permissão ou identidade no comparador para congelar a tela. Não usar closures antigas nem desativar lint para esconder dependência. Não trocar render amplo por request individual em centenas de cartões.

**Não adote como correção final apenas “mostrar spinner e enviar no próximo frame”.** rAF é mecanismo visual e pode ser pausado em abas ocultas [T02]. A intenção autorizada deve iniciar pelo caminho de comando, independente da animação e sem aguardar o mapa. Use feedback leve e retire o trabalho síncrono não essencial; valide input → paint e comando efetivamente enviado.

Não forçar `flushSync` por padrão, fingir sucesso antes do servidor ou colocar timeout para produzir número melhor no benchmark. Se usar agendamento/yield para cálculo não crítico, valide suporte e mantenha cancelamento/versionamento. Não atrasar pedido real para maquiar fluidez.

A assinatura de GPS já separada deve continuar assim. Um pagamento não regenera geometrias. Uma troca de tema não constrói outro mapa. Uma seleção não geocodifica novamente.

## 18. Geometria estável: leitura leve sem perder consistência

Feche `V2-P23`. Projete e implemente um contrato que não reenvie todos os vértices em cada consulta operacional. Exemplo de direção, a adaptar ao domínio existente:

- Snapshot leve com corrida, parada, estado, posição/progresso e referências/revisões de geometrias.
- Geometrias obtidas uma vez por revisão relevante, preferencialmente em lote para as corridas necessárias.
- Cache limitado por escopo + corrida + revisão/identidade de geometria, com limpeza de sessão e política explícita.
- Revalidação ou ETag privado depois de autorização; nunca cache público de percursos de clientes.

Não basta retirar `routeGeometry` do JSON e deixar o mapa sem trecho. A identidade deve mudar quando o conteúdo desenhável realmente muda, inclusive retorno e correção de destino. Se uma revisão não existe no cache, carregue-a com estado localizado; não misture metadados novos com linha antiga como se fossem o mesmo plano.

Deduplique requests e evite N+1 de consulta/chamada paga. A API deve servir geometria persistida quando correta, sem recalcular rota no provedor em toda releitura. Faça lote com limite e cancelamento. Rotas fora da tela podem carregar sob demanda sem perder busca/contagens e metadados da corrida.

Mantenha snapshot de reconciliação e tratamento de revisão removida/obsoleta. Eventos fora de ordem não fazem a moto andar numa geometria anterior. O modo legado só pode devolver o contrato antigo onde necessário à compatibilidade; novos clientes não devem pagar esse custo por padrão.

Mapbox: separe dados estáveis e pontos móveis; realce por recursos suportados e IDs estáveis. `feature-state` não altera posição geométrica. Verifique API/versão antes de assumir atualização incremental. Modelos de custo e recomendações estão em [T04]. Os mesmos invariantes valem no fallback.

Meça bytes de rede, parsing, construção de objetos, consultas, setData e render. Cache no frontend que evita redraw mas continua baixando tudo não encerra o requisito de transporte.

## 19. Estresse, busca, contagem e lista acessível

Reproduza o perfil de 1.000 paradas com dataset/seed comparáveis ao benchmark anterior. Contabilize também o número real de corridas/entregadores: não compare duas massas com mesma quantidade de paradas e composição diferente sem registrar.

Localize tarefas longas: derivação da lista, agrupamento, filtros, ordenação, stringificação, geometrias, markers, layout, callbacks, observer ou SDK. Otimize o gargalo medido. Não adicionar worker/biblioteca por padrão.

Use janela de renderização/virtualização ou paginação apropriada se a lista for o custo dominante. Busca, totais, filtros e seleção devem considerar o universo correto, não só o DOM montado. Resultado fora da janela precisa ser encontrável e navegável. Uma linha selecionada/focada não desaparece no meio do gesto.

Distinguir limite de apresentação de limite de consulta: se o servidor trunca, exponha esse fato e uma recuperação/paginação coerente. Não escrever “todas as entregas” sobre dados parciais. Não esconder motoboys ou desligar permanentemente o mapa para conseguir uma métrica verde.

Mantenha limite de marcadores ricos, camadas para volume, culling e geometria simplificada com âncoras. Um agendador por superfície, não um timer/rAF por cartão. Memória e caches limitados. Um resultado de worker atrasado não sobrescreve revisão nova.

**Prova específica:** buscar uma entrega sintética próxima do fim do conjunto, alterar seu estado por outra sessão, observar total/filtro corretos e abrir a mesma corrida — tudo sem exigir que a linha estivesse renderizada antes. Repita em Saídas, Na rua, Recolher e histórico aplicável.

## 20. Memória, lifecycle e localização em sessão longa

Investigue o crescimento gradual e o degrau observado no benchmark anterior; não declare vazamento só pelo gráfico e não declare resolvido só porque o heap final cabe na RAM.

Rode pelo menos 60 minutos em portal e central com eventos/interações controlados. Capture referências equivalentes após aquecimento, antes/depois da faixa do minuto 28 e ao terminar. Procure DOM destacado, listeners, callbacks, observers, timers, long-polls, AbortControllers, canvases, workers, buffers de métricas, caches, geometrias e entradas de comando encerradas.

Documente retenção legítima com limite/TTL e o plateau esperado. Número de listeners de telas finais diferentes não é comparação equivalente. GC forçado pode ajudar diagnóstico isolado; não pode ser uma “otimização” de produção nem critério único de aprovação.

Faça 20 ciclos de abrir/fechar central, inspetor, ocorrência, recibo e detalhe de viagem. Repita voltar de mapas, rotação, background/bfcache e troca de sessão. Depois da desmontagem, recursos próprios têm dono e cleanup. Não manter mapa invisível por visita histórica.

Ocultar a página interrompe trabalho visual dispensável e aplica a política de coleta existente. Na volta, ressincronizar primeiro a operação atual, sem replay de minutos de animação/GPS. `pageshow` não cria outra assinatura quando a anterior já está ativa.

## 21. Orçamentos e metodologia de prova

Preserve os orçamentos herdados; não relaxe números para fazer a V4 parecer concluída. São metas do MaWall para perfis declarados, não garantia universal para qualquer aparelho.

| Indicador | Exigência |
|---|---|
| Feedback visual inicial dos comandos | p95 ≤ 100 ms no perfil controlado |
| Interação crítica no laboratório | p95 ≤ 200 ms; medir separadamente de espera de rede |
| INP de campo, quando houver amostra | p75 ≤ 200 ms, sem rebatizar métrica de laboratório [T10] |
| Modo completo em referência de 60 Hz | Alvo próximo de 60 fps e p95 de intervalo ≤ 20 ms nas janelas definidas, com evidência adicional ao rAF |
| Modo leve em referência limitada | Alvo de 30 fps ou mais, sem sacrificar controles ou fatos |
| Trabalho próprio por frame | p95 ≤ 4 ms na referência desktop |
| Tarefas longas próprias após aquecimento | Nenhuma ≥ 100 ms; investigar todas ≥ 50 ms |
| Pausa perceptível no roteiro | Nenhuma ≥ 250 ms associada ao trabalho de mapa/aplicação; custo do SDK também pede mitigação |
| Fato aceito → superfícies ativas pertinentes | Até 2 s em ambiente saudável controlado |
| Mapa | Zero recriação por GPS, dinheiro, contador, seleção ou tema rotineiro |
| Geometria estável | Zero reenvio/reconstrução por mera releitura compatível, tick, GPS ou alteração financeira |
| Memória/recursos | Sem retenção sustentada não explicada em estados aquecidos equivalentes |
| Ausência de mapa | Fluxo textual e comandos válidos preservados; não substitui aprovar o motor normal |

Mantenha os tetos reais de bundle do repositório; leia-os antes do redesign. Não acrescente grandes dependências. Componentes raros entram sob demanda e com medição de primeira interação, para não transferir o travamento da abertura para o primeiro toque. Uma melhoria visual legítima pode exigir reorganizar imports existentes; não resolver retirando labels/estados importantes.

Faça cinco rodadas curtas por célula, warm-up e amostra suficiente de interações. Preserve build, seed, carga, viewport, máquina e modo na comparação. Relate mediana, percentis, dispersão e máximos com a mesma metodologia. Não comparar mediana antes com p95 depois.

Perfis: vazio; pequeno (10 paradas); operação (60); pico (250); estresse (1.000); histórico volumoso paginado. Registre composição de corridas/entregadores e mantenha entre os lados. Exercite latências de 0, 800 e 3.000 ms, mapa parado/em gesto, GPS e mutação concorrente.

rAF não prova sozinho frames apresentados pela GPU. Use trace/Event Timing quando suportados e explicite o marco de paint. Software rendering não emula GPU integrada de notebook. Screenshot não mede fluidez. JSDOM não valida teclado móvel.

Quando houver GPU/Mapbox/dispositivo/sandbox autorizados, execute as provas específicas pendentes. Sem eles, entregue scripts/cenários e bloqueio explícito; não interrompa as correções locais possíveis, não invente resultado e não declare “sem travamento” com o mapa stubbed.

---

## 22. Todos os destinos continuam fazendo parte da entrega

Revise a cadeia com os novos componentes. Uma aparência nova não justifica manter um consumidor antigo com outro significado de status.

| Fato | Consumidores a provar |
|---|---|
| Despacho | Central, portal, pedido, cliente, integração e plano: mesma corrida/composição |
| Código conferido/liberado | Campo/capacidade do portal e guard no servidor: mesma tentativa |
| Entrega física A | Pedido/itens/estoque no timing correto, cliente A, central, portal e histórico; antes de Recolher |
| Pagamento online durante atendimento | Saldo/versão no portal, resumo da central, conta e financeiro; sem dupla cobrança |
| Declaração dividida/parcial | Ocorrência quando pertinente, resumo, recibo e custódia coerentes |
| Problema/instrução | Portal e central ligados à mesma ocorrência, autor, estágio e resolução |
| Replano/correção/cancelamento | Destino, navegação, mapa/progresso e instrução sobre mercadoria, com histórico intacto |
| Última entrega | Retorno correto, sem baixa; origem não inferida da última posição do array |
| Recolhimento | Retorno, disponibilidade, caixa, recibo, portal e ganhos separados |
| Revogação/troca de sessão | Canal, DOM, cache e comandos sem dado anterior |
| Sinapse | Plano aplicado e resultados mantidos; redesign não liga ASSIST nem matriz paga por acidente |

Teste perfis distintos: central com suas permissões; cozinha sem `delivery.view`; financeiro sem acesso indevido a clientes; portal restrito; cliente público. Não ampliar salas para “fazer atualizar”. Publique sucesso depois do commit real, respeitando transação ambiente e recuperação durável.

Uma nova view de atendimento pode precisar de dados adicionais. Antes de criar endpoint, confira se já existem no contrato. Quando ampliar, faça DTO/parser/validação/consumidores/eventos/testes juntos. Não usar `any`, valores inventados ou request a endpoint administrativo pelo portal para acelerar a entrega.

## 23. Como avaliar se o redesign realmente melhorou

Não aceite como evidência suficiente “mudei CSS”, “todos os snapshots atualizados” ou “o teste encontrou o botão”. Revise o fluxo inteiro em navegador com interações reais. Produza antes/depois alinhados, mesma tarefa, dados, viewport e tema.

Avalie explicitamente:

| Dimensão | O que deve melhorar ou permanecer correto |
|---|---|
| Orientação | Destino e próxima ação ficam evidentes sem procurar entre blocos de mesma importância |
| Custo de ação | Redução de confirmações redundantes; código + conclusão com uma intenção saudável |
| Custo de leitura | Endereço/cobrança/instrução acima de metadados secundários; menor rolagem desnecessária |
| Continuidade | A→B e retorno sem tela de sucesso bloqueante, F5 ou intervenção da central |
| Exceções | Pagamento diferente, cliente ausente, nova instrução e retorno com mercadoria têm caminho claro |
| Confiabilidade percebida | Enviando, aceito, incerto e recusado são distinguíveis sem prometer sucesso |
| Acessibilidade | Texto/campo/CTA usáveis com ampliação, teclado e movimento reduzido |
| Acabamento | Tipografia/espaço/ícones/estados consistentes nos dois temas e em todos os painéis |
| Desempenho | Interações reais medidas; nenhum componente novo pesado no caminho normal |

Conte gestos de decisão/confirmação e rolagens no antes/depois para os mesmos cenários. Não cobrar que toda exceção seja um clique; dados desconhecidos exigem informação. Meta qualitativa de hierarquia precisa de captura e revisão, não só coordenada de bounding box.

Se houver participantes autorizados, faça um teste curto de tarefa com entregadores reais, sem coleta desnecessária de dados. Sem participantes, registre avaliação por cenário e não invente pesquisa/usabilidade validada em campo. Teste em mesa/ambiente seguro; não peça manipulação do celular em movimento.

**Critério de rejeição visual:** a versão nova continua com nome do motoboy dominando, endereço secundário, links concorrentes, ajuda desatualizada e Concluir abaixo de blocos irrelevantes. Trocar cantos/cores não passa.

## 24. Ordem de execução e encerramento

| Incremento | Entrega integrada | Evidência para seguir |
|---|---|---|
| 1 | Inventário, baseline, testes vermelhos das lacunas atuais | Causa reproduzida/escopo delimitado e referência visual/performance |
| 2 | Estrutura visual nova: Agora/Corridas/Ajustes, tarefa, navegação preferida, DOM estável | Parada real e estados principais operáveis, sem shell vazio |
| 3 | Conclusão em uma intenção, código/pagamento/rede | Endpoint/recibo/portal integrados, concorrência e erros testados |
| 4 | Ocorrência, próxima parada, retorno, resumo e histórico redesenhados | Jornada inteira e consumidores, não somente caminho feliz |
| 5 | `isPending` localizado, geometria versionada e estresse | Benchmark comparável e nenhum consumidor sacrificado |
| 6 | Movimento, acessibilidade, memória e regressão final | Capturas + comportamento + trace + matriz honesta |

Performance e contratos são acompanhados em todos os incrementos; o 5 é foco, não autorização para deixar a tela travando até o fim. Faça commits pequenos. Não distribuir `app.ts`, `state.ts`, DTOs ou renderers comuns para agentes independentes sem dono da integração. Paralelize apenas quando o ambiente permitir e os contratos estiverem definidos.

Mantenha os 230 critérios V2/V3 e o histórico de sua avaliação. Adicione os critérios V4 abaixo, ligados aos anteriores pertinentes. Não reaproveite um teste de segurança de código como aprovação da experiência “um toque”; as assertions precisam demonstrar o resultado pedido.

Atualize a matriz por dimensões separadas: implementação, integração, verificação, aceitação, evidência, bloqueio. Um gate completo de build/testes não apaga reprovação de performance ou ausência de prova física. O gate desta entrega não fica verde se houver consumidor faltando ou requisito obrigatório reprovado.

Se uma sessão chegar ao limite, registre SHA/worktree, arquivos, decisões, testes, comandos e próxima tarefa exata. Não anuncie 100% nem encerre com “resta só polish” quando o portal ainda não foi redesenhado. Não deixe processos/tarefas prometidos sem acompanhamento; execute o que cabe, aguarde o término ou documente interrupção.

### Comandos existentes a reconferir

São referências do repositório, não um instalador a executar cegamente. Rodar a partir do workspace correto, com banco descartável e ambiente autorizado; leia os parâmetros atuais antes:

```bash
pnpm gate:local -- --required --fail-fast
node scripts/check-delivery-v3-criteria.mjs
node scripts/check-delivery-v3-criteria.mjs --gate
pnpm --filter @restaurant-os/menu test
pnpm --filter @restaurant-os/menu typecheck
pnpm --filter @restaurant-os/menu build
pnpm --filter web build
node scripts/bench-delivery-scenarios.mjs --scenarios=comandos --latencies=0,800,3000 --runs=5
node scripts/bench-delivery-scenarios.mjs --scenarios=permanencia --soak-min=60
```

Integração, captura e benchmark adicionais devem usar os runners efetivos do workspace. Se criar comandos V4, implemente-os e execute-os; não entregar nomes fictícios. Não repetir gate de vinte minutos a cada cor alterada: testes direcionados por incremento e gate integrado no encerramento, sem pular a validação final.

---

# Anexo A — critérios adicionais desta entrega

As linhas abaixo são cenários de aceitação a implementar/verificar. Não afirmam que testes já existem ou passaram. Podem compartilhar fixtures, mas cada resultado deve ter assertions próprias. O conjunto herdado continua valendo; não copie as 230 linhas para criar outro cadastro divergente.

## A.UX — Interface e hierarquia do portal
| ID | Cenário | Resultado obrigatório |
|---|---|---|
| V4-UX01 | Primeira dobra, 360×800, tarefa ativa | Endereço, navegação e ação útil têm prioridade; nome/metadados não dominam. Comparação antes/depois no navegador. |
| V4-UX02 | Endereço/complemento/observação extensos | Conteúdo essencial legível e acessível, sem corte de número, valor ou fonte microscópica. |
| V4-UX03 | Navegação Agora/Corridas/Ajustes | Áreas funcionais, sem reset de corrida/canal e sem baixar histórico na abertura da tarefa. |
| V4-UX04 | Aliases de links antigos | #hoje e #posicao chegam ao conteúdo equivalente; botão Voltar mantém contexto coerente. |
| V4-UX05 | Sem corrida, carregando e falha | Três apresentações distintas; nenhum vazio/zero falso durante leitura pendente ou indisponível. |
| V4-UX06 | Atendimento com código | Código, informação de pagamento e ação de concluir no mesmo contexto; não exige outro botão de confirmar código no caminho normal. |
| V4-UX07 | Atendimento pré-pago | Informação comprovada e conclusão simples; nenhum campo monetário ou confirmação redundante. |
| V4-UX08 | Pagamento dividido/parcial | Campos progressivos, valor restante/soma claros, um CTA principal e erros no próprio contexto. |
| V4-UX09 | Ocorrência e nova instrução | Problema encontrável; acompanhamento e instrução permanecem ligados à tarefa sem modal empilhado. |
| V4-UX10 | A aceita → B atual | Próximo destino operável sem fechar tela de sucesso; foco coerente apenas no gesto próprio. |
| V4-UX11 | Retorno com acerto pendente | Pessoa/retorno, dinheiro e próxima ação da loja claramente distintos. |
| V4-UX12 | Corridas, recibo e ganhos | Histórico paginado e estados monetários corretos; voltar a Agora preserva a tarefa. |
| V4-UX13 | Teclado, IME, colagem e autofill | Nó/caret/valor correto preservados; campo, erro e CTA não encobertos por barras. |
| V4-UX14 | Temas, 320 px e texto ampliado | Contraste/reflow usáveis; sem bloqueio global por largura mínima de controles textuais. |
| V4-UX15 | Leitor de tela/teclado | Rótulos e foco corretos; anúncio curto de resultado, sem narrar cada polling/segundo. |
| V4-UX16 | Movimento normal e reduzido | Mesmo comportamento e dados; animação não atrasa conclusão, próximo destino ou retorno. |

## A.CMD — Conclusão única, prova e resultado incerto
| ID | Cenário | Resultado obrigatório |
|---|---|---|
| V4-CMD01 | Código correto e recebimento conhecido | Uma intenção explícita de Concluir coordena as suboperações e produz uma conclusão física; nenhum segundo clique normal. |
| V4-CMD02 | Código errado e nova entrada | Erro local, tentativa contada corretamente, nova entrada permitida; nenhuma entrega ou pagamento criado. |
| V4-CMD03 | Timeout de verificação após commit | Recuperação da mesma subintenção; não consome outra tentativa e não ignora prova. |
| V4-CMD04 | Código aceito e conclusão incerta | Estado intermediário honesto e reconciliação da mesma intenção, sem segredo retido desnecessariamente. |
| V4-CMD05 | Sexto dígito, colagem e blur | Nenhuma conclusão automática sem gesto explícito de submit/concluir. |
| V4-CMD06 | Saldo/forma permitida muda entre suboperações | Interrompe para revisão no contexto; não altera a declaração enviada nem conclui com valor diferente em silêncio. |
| V4-CMD07 | Dois cliques/Enter/dispositivos | Uma conclusão por tentativa; idempotência de comando e invariante de domínio, não só botão desativado. |
| V4-CMD08 | Mudança de tarefa entre pointerdown e click | Intenção continua vinculada a A ou é recusada com contexto; nunca entrega B por acidente. |
| V4-CMD09 | Código liberado pela loja durante digitação | Capacidade atualiza e prova correta é respeitada sem apagar campo à toa ou repetir verificação obsoleta. |
| V4-CMD10 | Troca de tentativa/credencial durante envio | Nenhum comando ou callback antigo age na tentativa nova; resposta volta ao alvo original. |
| V4-CMD11 | F5 com envio incerto | Leitura/recibo recupera fato aceito; ausência de intenção durável não dispara nova conclusão silenciosa. |
| V4-CMD12 | Animação cancelada e rAF suspenso | A intenção autorizada inicia pelo fluxo operacional; nenhuma mutação fica aguardando callback visual. |

## A.NAV — Navegação externa e preferência
| ID | Cenário | Resultado obrigatório |
|---|---|---|
| V4-NAV01 | Primeiro uso de Navegar | Escolha curta de aplicativo, com destino correto e sem onboarding obrigatório de GPS. |
| V4-NAV02 | Segundo uso | Preferência é reaproveitada; troca fácil, sem nova pergunta recorrente. |
| V4-NAV03 | Storage indisponível/preferência inválida | Fallback funcional, sem impedir navegação ou restante da corrida. |
| V4-NAV04 | A concluída → navegar para B | Destino B; não força origem na loja nem reaproveita endereço A. |
| V4-NAV05 | Retorno à filial | Destino é a loja correta do escopo; retorno não é registrado só por abrir o app externo. |
| V4-NAV06 | Destino corrigido/replano | URL preparada usa a revisão atual; o portal não afirma que o app externo já recebeu a atualização. |
| V4-NAV07 | Sem coordenadas/app indisponível | Endereço/fallback/cópia úteis; sem falso caminho calculado ou várias janelas abertas automaticamente. |
| V4-NAV08 | Volta de Maps/Waze/bfcache | Revisão e tarefa atuais; um canal; nenhum reenvio/acesso cruzado e nenhum token no link externo. |

## A.FLW — Fluxo operacional e consumidores
| ID | Cenário | Resultado obrigatório |
|---|---|---|
| V4-FLW01 | Concluir pedido público ON_ITEM_DELIVERED | Antes de Recolher, pedido/itens/consumo aplicáveis e cliente corretos; zero recebimento de caixa criado pelo portal. |
| V4-FLW02 | Dinheiro + eletrônico permitido | Parcelas chegam ao resumo/recibo sem reclassificação redundante; espécie e eletrônico não se somam como caixa físico. |
| V4-FLW03 | Entrega com pagamento não recebido | Fato físico e pendência/ocorrência preservados; não fecha conta ficticiamente. |
| V4-FLW04 | Pagamento online antes/depois do recebimento | Atualiza saldo e trata conflito sem cobrar de novo nem apagar fato relatado. |
| V4-FLW05 | Cliente ausente e instrução da loja | Mesmo registro e desfecho nos dois lados; enviado, visto e resolvido distintos. |
| V4-FLW06 | Retorno autorizado com mercadoria | Não exige declarar entregue; mercadoria e saldo pendentes exibidos corretamente. |
| V4-FLW07 | Cancelamento intermediário e última parada | Próxima tarefa e revisão de percurso corretas, sem origem fictícia nem visita inferida do cancelamento. |
| V4-FLW08 | Duas/três paradas e entrega fora de ordem | Uma corrida/veículo; tempo físico e origem operacional corretos; nenhuma dependência do recolhimento. |
| V4-FLW09 | Fixture fundo30/venda70/nota100/troco30/pré-pago50 | Custódia100, venda70 e fundo30 separados; nenhum lançamento duplicado ou abatimento indevido do ganho. |
| V4-FLW10 | Recolher e consultar em outras telas | Um gesto normal; mesmo recibo/horários/pendências em central, financeiro e projeção limitada do portal. |

## A.SYN — Sincronização e estabilidade de interação
| ID | Cenário | Resultado obrigatório |
|---|---|---|
| V4-SYN01 | GET antigo após POST novo | Revisão nova permanece; tarefa não regride. |
| V4-SYN02 | GET durante comando pendente | Leitura não limpa processamento nem libera nova intenção conflitante. |
| V4-SYN03 | Mudança entre snapshot e assinatura | Canal/revisão recupera a lacuna; nenhuma mudança perdida. |
| V4-SYN04 | GPS/conexão durante edição | Não reconstrói formulário ou apaga rascunho; revisão de posição não altera autoridade monetária. |
| V4-SYN05 | Cancelamento/pagamento durante edição | Informação crítica atualiza sem esperar blur; intenção inválida não é enviada sobre valor novo. |
| V4-SYN06 | Portal e consumidores com permissões distintas | Cada tela pertinente recebe seus dados/eventos sem ampliar salas ou privilégios. |
| V4-SYN07 | Replay, perda de socket e recuperação | Fatos recuperados, efeitos únicos e sem repetição de sucessos/sons/animações antigas. |
| V4-SYN08 | Abrir/fechar telas e retomada | Uma geração válida, um canal por sessão, listeners/timers limitados e foco/scroll coerentes. |

## A.PER — Desempenho, geometria e recursos
| ID | Cenário | Resultado obrigatório |
|---|---|---|
| V4-PER01 | Despachar/recolher/planejador no pico | Feedback p95 ≤100 ms e interação p95 ≤200 ms no perfil declarado; estado transitório localizado e prova de paint. |
| V4-PER02 | Disparo efetivo com mapa ocupado | A requisição não depende do mapa/rAF; reduzir render não congela contador legítimo nem autoriza ação incorreta. |
| V4-PER03 | Rajada de GPS | Mantém atualização pequena já implantada; zero reenvio/hashing de todas as geometrias e nenhum relatório por batida. |
| V4-PER04 | Releitura sem mudança de geometria | Snapshot leve e referências válidas; bytes da geometria não são enviados novamente ao novo cliente. |
| V4-PER05 | Nova revisão de rota e fetch atrasado | Descarta versão antiga; ausência de geometria tem estado local e não mistura linha antiga com plano atual. |
| V4-PER06 | Cache de geometria faltante/revogado | Recuperação em lote e sob autorização; limite de cache, limpeza de sessão e nenhum acesso cruzado. |
| V4-PER07 | Mil paradas e busca de item fora da janela | Busca/contadores completos, linha correta acessível, sem tratar o DOM visível como universo de dados. |
| V4-PER08 | Estresse sob gestos/eventos | Causa da tarefa longa corrigida dentro dos orçamentos; nenhum recurso essencial removido para aprovar. |
| V4-PER09 | Tema, dinheiro, seleção e hover | Sem recriação do mapa ou recálculo externo desnecessário; custo localizado. |
| V4-PER10 | Modo completo/leve/automático | Melhora do modo leve medida no mesmo perfil; fatos, comandos e busca equivalentes. |
| V4-PER11 | Sessão de 60 minutos | Retenções/degrau investigados por snapshots equivalentes; sem crescimento não explicado, no portal e na central. |
| V4-PER12 | 20 ciclos de superfícies/mapas | Recursos próprios liberados; histórico/inspetor não deixam mapas, listeners ou geometrias privadas abandonados. |
| V4-PER13 | Aba oculta e volta | Trabalho visual pausado, estado atual recuperado; sem replay de trajetória antiga nem nova assinatura duplicada. |
| V4-PER14 | SDK/WebGL/chunk/tiles falham | Fallback limitado e operação textual válida; nenhuma confirmação falsa ou oscilação infinita de motores. |
| V4-PER15 | Antes/depois, rede e observabilidade | Mesma metodologia; latência 0/800/3000 separada da responsividade; diagnóstico sem overhead oculto relevante. |
| V4-PER16 | Bundle e primeira interação sob demanda | Tetos reais preservados; lazy load não transfere congelamento para primeiro Navegar/Concluir/Problema. |

## A.SEC — Autorização e compatibilidade
| ID | Cenário | Resultado obrigatório |
|---|---|---|
| V4-SEC01 | Tentativa antiga e nova corrida no mesmo link | Comando antigo recusado/recuperado corretamente; novo fluxo legítimo funciona. |
| V4-SEC02 | Código e envelope | Sem segredo em URL/log/storage/fingerprint vulnerável; subintenção certa no retry; limpeza após necessidade. |
| V4-SEC03 | Escopo/credencial revogada | Portal, canal, cache e comandos perdem acesso; dados privados não reaparecem por callback antigo. |
| V4-SEC04 | Dinheiro, estoque e presença | Design não altera permissões/políticas, não fabrica JWT nem usa GPS/tempo como prova de conclusão. |
| V4-SEC05 | Cliente antigo/nova interface | Contratos compatíveis ou atualização recuperável; não quebra corrida ativa e não duplica efeitos. |
| V4-SEC06 | Sinapse/integração/release | Mudança visual não ativa matriz paga/ASSIST/logística nem executa dinheiro, merge ou deploy sem autorização específica. |

## A.EVI — Evidências e aprovação
| ID | Cenário | Resultado obrigatório |
|---|---|---|
| V4-EVI01 | Antes/depois do fluxo inteiro | Capturas e roteiro de gestos comparáveis provam reorganização, não apenas nova cor. |
| V4-EVI02 | Acessibilidade/teclado/aparelho | Provas de cada ambiente distinguidas; emulação/JSDOM não declarados validação física. |
| V4-EVI03 | Motor real e parceiro | Executados quando autorizados; falta de GPU/credencial/sandbox mantém critério específico bloqueado, não verde por mock. |
| V4-EVI04 | Gate final e rastreabilidade | Preserva 230 critérios herdados, adiciona V4, liga consumidor/teste/evidência e não aprova requisitos medidos mas reprovados. |

---

# Anexo B — entregáveis e critérios finais

Entregue o código integrado e um resumo de revisão com:

- Fluxo antes/depois, decisões de interface e mapa de componentes realmente alterados.
- Prova da conclusão com código em uma intenção, incluindo erro, resultado incerto e concorrência.
- Capturas alinhadas de Agora, código, pagamento, problema, próxima parada, retorno, pendência e Corridas/Ajustes nos dois temas.
- Comparação de gestos/rolagem e revisão de hierarquia, legibilidade, foco e CTA com teclado.
- Matriz produtor → efeito → consumidor → teste para o diff, com momento físico e financeiro separados.
- Relatório de performance comparável, traces, bytes/queries/geometrias, memória de 60 min e limitações do ambiente.
- Resultado dos 80 cenários V4 e dos critérios herdados afetados, gate integrado e lista precisa de bloqueios.
- Compatibilidade de links/contratos, migração quando necessária, rollback seguro e próxima tarefa caso reste bloqueio real.

Não gerar cinquenta documentos para compensar uma interface não implementada. Não chamar todos os cenários de “testes passados” porque um arquivo de matriz foi atualizado. Resultado de teste, evidência visual, medição e aprovação são campos diferentes.

## Condição de encerramento

**O entregador consegue localizar a tarefa, navegar pelo app preferido, conferir os dados, concluir com código e recebimento numa intenção explícita, tratar uma ocorrência, seguir à próxima parada e retornar sem se perder entre confirmações. O funcionário despacha e recolhe no caminho normal. O portal acompanha a operação atual e o mapa não bloqueia seus consumidores nos perfis validados.**

A V3 correta permanece correta: pedido/estoque antes do recolhimento, dinheiro sem duplicação, revisão sem regressão, ocorrência com saída, identidade de corrida/tentativa e privacidade. A nova experiência é visivelmente melhor em tarefas reais, não somente numa screenshot vazia.

Se uma meta não foi atingida, diga qual, por quê, qual mudança ainda é necessária e qual evidência falta. Continue as correções que o ambiente permitir. Não elevar teto, esconder dados ou desligar funcionalidades para chamar o trabalho de concluído.

---

# Referências de partida

As referências do repositório identificam o recorte usado para preparar o roteiro. São fontes de implementação e de resultados históricos; a execução do Codex deve conferir o HEAD e produzir sua própria prova. Os caminhos abaixo não autorizam operações remotas. O roteiro anterior V3 e sua matriz permanecem no repositório e não precisam ser colados novamente em `AGENTS.md`.

```text
[R01] Referência da base
LuizDanielOliveira/MaWall
commit 9373a79cf9d19d72651df1917e513be1ea02b870
https://github.com/LuizDanielOliveira/MaWall/tree/9373a79cf9d19d72651df1917e513be1ea02b870

[R02] Estado da execução anterior e comandos de retomada
restaurant-os/docs/reviews/entregas-v3-2026-09-27/retomada.md

[R03] Medição histórica antes/depois, reprovações e permanência inconclusiva
restaurant-os/docs/reviews/entregas-v3-2026-09-27/performance.md
Seção: Medição final de tempo; conferir a matriz e os relatórios em bench-final/.

[R04] Apresentação do portal: navegação paralela, código e conclusão separados
restaurant-os/apps/menu/src/courier/render.ts

[R05] Revisão admitida, comandos e tentativa
restaurant-os/apps/menu/src/courier/state.ts

[R06] Coordenação da aplicação, intenção, recuperação e lifecycle
restaurant-os/apps/menu/src/courier/app.ts

[R07] Canal de mudanças e DOM localizado
restaurant-os/apps/menu/src/courier/sync.ts
restaurant-os/apps/menu/src/courier/patch.ts
restaurant-os/services/api/src/delivery/courier-portal-changes.ts

[R08] Links de navegação existentes
restaurant-os/apps/menu/src/courier/navigation.ts

[R09] Autoridade de conclusão física
restaurant-os/services/api/src/delivery/physical-completion.ts

[R10] Progresso/identidade e geometria do mapa
restaurant-os/apps/web/src/components/delivery/geo-sim.ts
restaurant-os/services/api/src/delivery/run-progress.ts
restaurant-os/services/api/src/delivery/delivery-run-replan.service.ts

[R11] Consumidores e compatibilidade
restaurant-os/services/api/test/delivery-v3-consumers.e2e-spec.ts
restaurant-os/docs/reviews/entregas-v3-2026-09-27/rollout.md
restaurant-os/docs/reviews/entregas-v3-2026-09-27/criterios.json
restaurant-os/docs/reviews/entregas-v3-2026-09-27/roteiro-v3.md
```

As referências técnicas são documentação primária consultada na preparação. Revalide a versão instalada e os contratos da plataforma antes de usar uma API. A composição visual, metas de gestos, durações de animação e orçamentos do MaWall são requisitos propostos/preservados neste roteiro; não são garantia dos fornecedores.

```text
[T01] OpenAI — instruções de projeto com AGENTS.md
https://developers.openai.com/codex/guides/agents-md/

[T02] MDN — requestAnimationFrame e pausa em páginas ocultas
https://developer.mozilla.org/en-US/docs/Web/API/Window/requestAnimationFrame

[T03] MDN — Page Visibility API
https://developer.mozilla.org/en-US/docs/Web/API/Page_Visibility_API

[T04] Mapbox — modelo de desempenho e separação de sources estáveis/dinâmicas
https://docs.mapbox.com/help/troubleshooting/mapbox-gl-js-performance/

[T05] web.dev — animações CSS de alto desempenho
https://web.dev/articles/animations-guide

[T06] W3C — reflow
https://www.w3.org/WAI/WCAG22/Understanding/reflow.html

[T07] W3C — foco não encoberto
https://www.w3.org/WAI/WCAG22/Understanding/focus-not-obscured-minimum

[T08] Google — Maps URLs
https://developers.google.com/maps/documentation/urls/get-started

[T09] Google — Waze Deep Links
https://developers.google.com/waze/deeplinks

[T10] web.dev — Interaction to Next Paint
https://web.dev/articles/inp

[T11] Playwright — comparações visuais e condições de captura
https://playwright.dev/docs/test-snapshots
```

## Mensagem de início para o Codex

```text
Leia integralmente CODEX_MAWALL_V4_PORTAL_REDESIGN_E_PERFORMANCE.md e implemente
esta evolução no MaWall. Confira AGENTS.md e os contratos atuais; preserve as
correções da V3. Não entregue somente uma auditoria ou uma proposta visual.

Priorize uma melhoria profunda da UI/UX de todo o portal do entregador:
Agora, navegação preferida, atendimento, código e pagamento numa intenção de
conclusão, ocorrências, próxima parada, retorno, recolhimento, histórico e
ajustes. Reorganize a experiência de verdade, não apenas cores e bordas.

Corrija também as pendências de feedback dos comandos, geometria repetida,
estresse, contadores/busca e memória. Mantenha todos os produtores e
consumidores coerentes, sem duplicar dinheiro/estoque e sem regredir a
sincronização. Implemente, rode testes e revise o resultado no navegador.

Compare antes/depois, preserve os critérios herdados e registre as provas
V4. Não afrouxe metas nem apresente validação física/GPU/parceiro que não
executou. Sem merge, deploy ou operação de produção sem autorização específica.
```
