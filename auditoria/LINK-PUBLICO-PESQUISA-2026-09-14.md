# Experiência do link público de pedidos

O link público deve permitir reconhecer o restaurante, encontrar uma refeição, compreender suas opções e concluir o pedido com confiança. A direção recomendada combina um cardápio visual e fácil de percorrer com personalização progressiva, carrinho editável e pagamento de intenção explícita. Fotografias, vídeo e animações devem apoiar essas tarefas sem disputar atenção com preço, disponibilidade ou confirmação.

As doze recomendações abaixo registram a proposta de produto para o MaWall. Os fatos citados vêm de documentação oficial das plataformas, pesquisa original de usabilidade e documentação técnica. Critérios de aceite e escolhas de composição são julgamentos de projeto; não representam resultados já medidos no sistema. A seção “Aprendizado aplicado nesta branch” confronta essa proposta com o código implementado; a [auditoria funcional](LINK-PUBLICO-AUDITORIA-2026-09-14.md) separa os checkpoints de teste das provas ainda pendentes.

## Base de evidência

A pesquisa setorial de Baymard publicada em 2022 reuniu mais de 90 sessões qualitativas moderadas com restaurantes próprios e agregadores. Os problemas descritos incluem localizar refeições habituais, editar personalizações no carrinho, usar a navegação de retorno e concluir o atendimento. Isso aproxima a evidência do contexto de pedidos de comida, embora não constitua um experimento de conversão com consumidores brasileiros. [Pesquisa de Food Delivery & Takeout](https://baymard.com/blog/food-delivery-takeout-launch).

O benchmark de 2024 avaliou oito serviços móveis e aplicativos em mais de 400 parâmetros, incluindo DoorDash, Uber Eats, Deliveroo, Just Eat e redes de restaurantes. A parte pública descreve abrangência e metodologia; os detalhes completos exigem acesso ao produto de pesquisa. Não há base aqui para declarar uma interface universalmente superior. [Benchmark de Food Delivery & Takeout](https://baymard.com/blog/food-delivery-and-takeout-2024-benchmark).

| Referência | Padrão documentado relevante | Aplicação proposta | Limite da comparação |
|---|---|---|---|
| Toast | Personalização e disponibilidade dependem das capacidades de cada canal; recompra usa informação atual do item. | Expor opções suportadas e revalidar itens ao recomprar. | Documentação funcional; não mede preferência visual. |
| Square | Perfil de marca, horários de cardápio, entrega/retirada, descontos e populares apoiados em vendas. | Concentrar contexto da loja e manter destaque comercial verificável. | Recursos e pagamentos variam por país e configuração. |
| DoorDash | Categorias, descrições e imagens facilitam encontrar e compreender refeições. | Cardápio com hierarquia clara e informação suficiente antes do detalhe. | Alegações comerciais da plataforma não provam causalidade local. |
| Uber Eats | Fotografia deve permitir reconhecer ingredientes e porção. | Imagem fiel, recorte controlado e preço separado da imagem. | Guia de fotografia, não estudo de checkout. |
| Deliveroo | Imagens centradas no produto, fundo limpo e enquadramento adequado. | Consistência de mídia sem inventar representação do prato. | Regras editoriais da plataforma não são obrigações do MaWall. |
| Baymard e NN/G | Fricção do carrinho, descoberta de checkout de visitante, formulários e feedback. | Reduzir decisões desnecessárias e tornar mudanças perceptíveis. | Evidência qualitativa ou de ecommerce amplo; requer validação contextual. |
| W3C, web.dev e MDN | Semântica, foco, tamanho de controles, movimento e carregamento de mídia. | Critérios técnicos verificáveis em navegadores reais. | Orientação técnica não substitui testes de tarefa. |

As fontes específicas para cada linha estão vinculadas às recomendações e inventariadas ao final.

## Doze recomendações aplicáveis

### 1. Entrada centrada no restaurante e na possibilidade de pedir

**Evidência.** Square documenta marca, horários de cardápio e formas de atendimento no perfil público. Toast separa horários de pedidos online dos horários gerais de funcionamento. [Square: perfil de pedidos](https://squareup.com/help/us/en/article/8566-set-up-an-online-ordering-profile), [Toast: configuração de pedidos](https://support.toasttab.com/en/article/Getting-Started-Online-Ordering).

**Proposta.** Usar um cabeçalho breve com nome, identidade da loja, atendimento disponível e acesso a informações. Mostrar entrega/retirada como decisão operacional identificável. O primeiro produto ou categoria deve aparecer cedo, sem depender de fechar propaganda ou completar cadastro. Quando fechado, explicar quando será possível pedir e oferecer agendamento apenas se o servidor o permitir.

**Aceite.** Em 320 px e 1366 px, identificar loja e modalidade sem rolagem horizontal; mudar modalidade não apaga o carrinho; loja fechada não oferece confirmação imediata incompatível com o estado real.

### 2. Categorias e busca como caminhos complementares

**Evidência.** DoorDash recomenda categorias compreensíveis, inclusive por tipo de refeição, e contexto textual que facilite navegação em telefones. [DoorDash: organização do menu](https://merchants.doordash.com/en-us/learning-center/maximize-your-menu).

**Proposta.** Manter busca identificável e categorias em uma faixa compacta. A categoria ativa deve acompanhar a navegação sem reposicionar involuntariamente a leitura. Busca deve tolerar acentos e maiúsculas, apresentar quantidade de resultados e oferecer limpeza explícita. Categorias nunca podem ser o único caminho para um produto. Evitar várias faixas horizontais que exijam gestos diferentes para descobrir o mesmo catálogo.

**Aceite.** Encontrar um prato pelo nome com e sem acento; limpar busca restaura o contexto; categorias longas são alcançáveis por teclado; estado sem resultados explica como continuar.

### 3. Produtos reconhecíveis antes de abrir o detalhe

**Evidência.** Uber Eats recomenda imagens que tornem ingredientes e tamanho da porção compreensíveis, evitando aproximação excessiva. Deliveroo orienta um prato centrado, iluminação adequada e pouco ruído visual. [Uber Eats: fotografia](https://merchants.ubereats.com/us/en/restaurant-submitted-photos/), [Deliveroo: imagens de menu](https://help.deliveroo.com/en/articles/3295699-how-to-upload-your-own-photos-in-menu-manager).

**Proposta.** Cada produto deve apresentar nome, descrição curta, preço e mídia consistente. Separar visualmente preço, desconto e ação. Uma imagem ausente ou quebrada deve produzir uma composição digna, sem área vazia dominante nem fotografia de outro prato. A identidade visual pode vir de tipografia, espaçamento e tratamento cromático; não depende de acrescentar bordas e painéis a todos os elementos.

**Aceite.** Nome longo continua identificável; preço permanece legível nos dois temas; item sem foto preserva hierarquia; mídia não causa salto de layout; indisponibilidade não depende somente de cor.

### 4. Personalização com regras visíveis e preço compreensível

**Evidência.** A matriz oficial da Toast mostra diferenças reais de suporte a modificadores, aninhamento, padrões e preços por canal. Isso impede tratar toda opção interna como automaticamente válida no pedido público. [Toast: compatibilidade de menu e canais](https://support.toasttab.com/en/article/Menu-Functionality-and-Digital-Ordering-Platforms).

**Proposta.** No detalhe, apresentar grupos com rótulos claros: obrigatório/opcional, quantidade mínima/máxima, escolha atual e acréscimo. Mostrar o valor resultante próximo de “Adicionar ao pedido”. Uma tentativa incompleta deve explicar o grupo pendente e conduzir o foco até ele. Observação livre complementa as opções estruturadas; não deve substituir regras de preço ou disponibilidade.

**Aceite.** Validar nenhum adicional, obrigatório incompleto, limite atingido, opções indisponíveis e quantidades repetidas quando permitidas. O resumo do carrinho deve reproduzir as escolhas e o servidor deve rejeitar combinações inválidas sem descartar as válidas.

### 5. Destaques e recompra apoiados em informação verdadeira

**Evidência.** Square calcula populares a partir de pedidos recentes. Toast documenta populares por atividade de 30 dias e recompra com preço/imagem atuais, modificadores anteriores e exclusão de itens indisponíveis. [Square: populares](https://squareup.com/help/us/en/article/8566-set-up-an-online-ordering-profile), [Toast: recompra e populares](https://support.toasttab.com/en/article/Online-Ordering-FAQ).

**Proposta.** Usar “Mais pedidos” somente quando existir uma fonte real de popularidade. Para seleção manual, preferir “Destaques da casa”. Exibir “Pedir novamente” quando houver histórico legitimamente disponível, com revisão das opções atuais. Recomendações devem ser poucas e relacionadas ao contexto; não interromper a confirmação com ofertas sucessivas.

**Aceite.** Loja nova não recebe números inventados; recompra com preço alterado mostra o preço atual; produto removido não volta por histórico; preço anterior não é tratado como autorização para cobrar valor obsoleto.

### 6. Carrinho editável, persistente e sempre localizável

**Evidência.** Nos testes setoriais de Baymard, a dificuldade de editar personalizações no carrinho e a perda do pedido ao voltar causaram hesitação e desistência. [Baymard: problemas de carrinho e navegação](https://baymard.com/blog/food-delivery-takeout-launch).

**Proposta.** Disponibilizar “Editar” por item e reabrir suas escolhas preenchidas. Em telas estreitas, uma única barra de carrinho pode mostrar quantidade, total e ação; em monitores, um resumo lateral pode cumprir a mesma função. O controle de quantidade deve dar retorno imediato e preservar a intenção mais recente. Voltar do checkout não deve reiniciar a compra.

**Aceite.** Editar adicional sem remover o item; adicionar dois itens diferentes sem duplicação acidental; voltar/avançar mantém o carrinho; remoção tem resultado perceptível; barra fixa não cobre o último produto nem um campo focado.

### 7. Cupom discreto, benefício explícito e erro recuperável

**Evidência.** Baymard observou participantes saindo do checkout ao encontrar um campo de cupom ostensivo e recomenda recolher esse campo atrás de um acesso. Sua pesquisa distingue a exceção de códigos promocionais do uso desnecessário de botões “Aplicar” em outros campos. [Baymard: campos do checkout](https://baymard.com/blog/checkout-flow-average-form-fields), [Baymard: botões Aplicar](https://baymard.com/blog/checkout-usability-apply-buttons).

**Proposta.** Exibir “Tenho um cupom” sem competir com a compra. Ao abrir, oferecer campo, ação de aplicar, progresso, erro específico e remoção. Depois de aplicado, manter nome do benefício e valor descontado no resumo. Mostrar condições conhecidas — modalidade, mínimo, validade — antes de exigir tentativas. Desconto automático elegível deve ser identificado como tal, nunca como um cupom que o cliente precisa descobrir.

**Aceite.** Aplicação e recusa têm estados claros; validade, modalidade e limites são respeitados sem expor motivos internos que permitam enumerar campanhas privadas. Alteração do carrinho revalida elegibilidade; erro mantém o texto; respostas atrasadas não restabelecem um cupom já removido.

### 8. Checkout de visitante com campos progressivos

**Evidência.** Baymard recomenda tornar a compra como visitante fácil de perceber e reduzir campos que não atendem ao caso atual. Toast oferece compra sem criar conta. [Baymard: checkout 2025](https://baymard.com/blog/current-state-of-checkout-ux), [Toast: conta e visitante](https://support.toasttab.com/en/article/Creating-an-Online-Ordering-Account).

**Proposta.** O caminho normal deve concluir o pedido com os dados necessários ao atendimento. Retirada não deve pedir endereço de entrega. Informações opcionais devem ser identificadas; telefone deve explicar seu propósito quando obrigatório. Usar preenchimento automático e teclado apropriado sem formatos excessivamente restritivos. Etapas podem existir, desde que progressão, edição e retorno sejam claros.

**Aceite.** Concluir sem conta; alternar modalidades sem perder nome/contato; teclado não encobre erro ou ação; campos preservados após falha recuperável; erros indicam correção concreta e permanecem junto ao campo.

### 9. Total completo e compromisso explícito no pagamento

**Evidência.** Baymard recomenda resumo acessível, total com taxas antes dos dados de pagamento, escolha deliberada do método e botão que explique o próximo passo. Toast mostra ao cliente somente meios habilitados para aquele canal. [Baymard: experiência de pagamento](https://baymard.com/learn/payment-ux), [Toast: opções de pagamento](https://support.toasttab.com/en/article/Getting-Started-Online-Ordering).

**Proposta.** Exibir subtotal, desconto, entrega/taxas e total com a mesma origem de cálculo. Separar pagamento online de pagamento na entrega/retirada. O botão deve comunicar a ação real, por exemplo continuar para revisão, gerar cobrança ou confirmar pedido. “Pagamento confirmado” exige confirmação correspondente; pedido recebido ou QR Code gerado não bastam. Em resposta incerta, manter contexto e reconciliar antes de oferecer nova tentativa capaz de duplicar a operação.

**Aceite.** Total idêntico entre resumo e confirmação; meio indisponível não oferece fluxo vazio; clique repetido não duplica pedido/cobrança; sucesso, pendência e falha têm textos e próximas ações distintos. Os mecanismos de reconciliação são requisitos de engenharia, não conclusões do estudo visual.

### 10. Vídeo como demonstração opcional do produto

**Evidência.** NN/G destaca controle do usuário e alternativa textual; vídeo é sequencial e não substitui informação que precisa ser lida rapidamente. MDN documenta controles nativos, poster e comportamento de reprodução. [NN/G: usabilidade de vídeo](https://www.nngroup.com/articles/video-usability/), [MDN: elemento video](https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Elements/video).

**Proposta.** Usar imagem estática no catálogo e ação explícita “Ver vídeo” no detalhe quando houver mídia. Manter nome, ingredientes, porção e preço acessíveis sem assistir. Oferecer pausar/retomar, controles de áudio, reprodução inline e saída clara. Fechar o detalhe ou ocultar a página deve interromper reprodução desnecessária. Falha de mídia deve devolver poster e informação textual sem impedir a compra.

**Aceite.** Nenhum som inesperado; abertura do catálogo não inicia vários vídeos; teclado opera o player e fecha o detalhe; um vídeo com fala relevante tem alternativa acessível adequada; erro de arquivo não quebra o carrinho.

### 11. Animações que expliquem ações e respeitem preferências

**Evidência.** NN/G recomenda movimento breve e discreto para feedback e mudança de estado. WCAG 2.3.3 trata desativação de movimento não essencial iniciado por interação, no nível AAA; o critério 2.2.2, nível A, trata conteúdo automático em condições específicas. A preferência de movimento reduzido é exposta por CSS. [NN/G: função do movimento](https://www.nngroup.com/articles/animation-purpose-ux/), [W3C: animação por interação](https://www.w3.org/WAI/WCAG22/Understanding/animation-from-interactions.html), [W3C: pausar, parar, ocultar](https://www.w3.org/WAI/WCAG22/Understanding/pause-stop-hide.html), [MDN: movimento reduzido](https://developer.mozilla.org/en-US/docs/Web/CSS/Reference/At-rules/@media/prefers-reduced-motion).

**Proposta.** Animar resposta de adicionar/remover, entrada/saída do detalhe e mudança do resumo. Começar com transições de 160–240 ms, como escolha de projeto a validar, sem atrasar estado ou rede. Evitar pulsação permanente, parallax e animação de números monetários. Movimento reduzido deve manter feedback textual/visual estático equivalente. Movimento automático prolongado não pode exigir que a pessoa abandone sua tarefa para conseguir pará-lo.

**Aceite.** Operação funciona com animações desligadas; cliques rápidos não acumulam efeitos; itens removidos não deixam controles focáveis; abrir/fechar repetidamente não prende foco; estado final aparece mesmo se a animação for cancelada.

### 12. Responsividade e orçamento de mídia como requisitos da composição

**Evidência.** web.dev recomenda dimensões explícitas, imagens responsivas e carregamento adiado fora da área inicial; a imagem importante para LCP deve ser priorizada com cuidado. Vídeo com autoplay pode iniciar transferência fora da tela. WCAG 2.5.8 estabelece mínimo de 24 × 24 CSS px com exceções; foco não deve ficar inteiramente oculto por conteúdo criado pela página. [web.dev: imagens responsivas](https://web.dev/learn/design/responsive-images/), [web.dev: desempenho de vídeo](https://web.dev/learn/performance/video-performance), [W3C: tamanho mínimo](https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html), [W3C: foco não oculto](https://www.w3.org/WAI/WCAG22/Understanding/focus-not-obscured-minimum.html).

**Proposta.** Reservar proporção da mídia antes de carregar; usar tamanhos reais adequados ao espaço. Adiar vídeos até intenção explícita, com poster e preload conservador. Usar 44 px como meta de produto para ações principais e quantidade, acima do mínimo AA. Manter uma coluna confortável em celulares, mais espaço de comparação em monitores e resumo de carrinho adaptativo. A API recente de lazy loading de vídeo deve ser melhoria adicional, não única defesa de desempenho sem testar compatibilidade.

**Aceite.** Sem rolagem horizontal global em 320, 360, 390, 430, 768, 1024, 1366 e 1920 px; foco visível com rodapé fixo; zoom não elimina ações; mídia fora da tela não disputa a carga inicial; teclado móvel e rede lenta permanecem utilizáveis.

## Direção visual proposta

O restaurante deve ocupar o primeiro nível de identidade e os alimentos o primeiro nível de descoberta. Uma área de apresentação curta, tipografia nítida e poucas superfícies permitem dar personalidade sem empilhar cartões. Categorias funcionam como orientação; cada produto mantém nome, descrição, preço e imagem alinhados. O detalhe recebe mais espaço para imagem e personalização, enquanto o carrinho permanece reconhecível durante a compra.

No telefone, o fluxo recomendado é catálogo → detalhe opcional → carrinho editável → atendimento/contato → pagamento/revisão → confirmação. Em monitor largo, catálogo e carrinho podem coexistir, mantendo a mesma ordem lógica e as mesmas ações. A quantidade de colunas deve responder ao conteúdo disponível; não se deve esticar linhas e formulários somente para ocupar a tela.

A originalidade deve vir de composição, fotografia do restaurante, ritmo tipográfico e feedback coerente. Elementos promocionais entram quando carregam informação real. Descontos e meios de pagamento não precisam ser apresentados como uma sequência de selos decorativos.

## Prioridade de implementação e validação

| Ordem | Entrega | Evidência de aceite |
|---|---|---|
| 1 | Modalidade, disponibilidade, preço e confirmação coerentes | Casos de servidor e navegador para loja fechada, mudança de modalidade, preço atualizado e resposta incerta. |
| 2 | Catálogo, personalização, edição do carrinho e retorno | Jornada real com produto simples, produto configurável, duas unidades diferentes e correção antes de confirmar. |
| 3 | Cupom e checkout progressivo | Código inválido/válido/removido, mínimo alterado, visitante e campos condicionais. |
| 4 | Mídia e movimento | Imagem quebrada, vídeo ausente/inválido, reprodução explícita, movimento reduzido e ações repetidas. |
| 5 | Matriz visual e desempenho | Temas, viewports, teclado, zoom, conectividade degradada e medição antes/depois. |

Critérios técnicos são necessários, mas a avaliação deve incluir tarefas completas: encontrar uma refeição desconhecida; repetir um item habitual quando disponível; trocar um adicional no carrinho; aplicar um benefício; corrigir endereço; retomar após falha. Para medir o resultado, acompanhar sucesso da tarefa, tempo até primeira adição, correções, perdas de estado e falhas de confirmação. Medidas comerciais precisam considerar tráfego, preço, cardápio, disponibilidade e promoções, evitando atribuir toda mudança ao desenho da interface.

## Aprendizado aplicado nesta branch

A revisão abaixo considera o diff da branch `codex/link-publico-experiencia-20260914` contra `2420204e971d4242d1ba126d2ef2c9aa7bd4b262`, examinado em 14/09/2026 e consolidado na fonte `ab1ef537b20dff1f7193ebb933b212f9299c26f5` ao encerrar esta atualização. CI, merge e publicação ainda aguardam evidência; esse identificador não é apresentado como versão já certificada em produção. As referências orientaram decisões concretas, sem copiar a identidade visual de um agregador ou atribuir ao MaWall os resultados comerciais publicados por terceiros.

| Recomendação | Aplicação encontrada no código | Aprendizado e limite |
|---|---|---|
| 1. Identidade e possibilidade de pedir | `shop-experience.css` compacta a capa e a identidade no telefone; `App.tsx` e `store-availability.ts` permitem montar um pedido agendado quando o fechamento por horário tem próxima abertura confiável. | Exibir agenda só resolve a tarefa se o cliente também puder começar a sacola. Pausa, estado desconhecido e capacidade desabilitada continuam bloqueando a compra. |
| 2. Categorias e busca | `MenuScreen.tsx` mantém navegação por categoria e busca; acrescenta favoritos e um controle expansível “Filtrar e ordenar”. `menu-discovery.ts` combina disponibilidade, preparo até 15 minutos e favoritos. | A exploração avançada fica acessível sem ocupar permanentemente a primeira dobra. Tempo desconhecido não é rotulado como rápido; o texto distingue preparo de entrega. |
| 3. Produto reconhecível | Coleções e populares usam foto ampla; categorias comuns mantêm descrição, preço e tempo numa lista. Imagem ausente ou quebrada recebe fallback textual. | A composição destaca a comida real fornecida pela loja; não adiciona imagens geradas que possam sugerir porção ou ingrediente inexistente. Uma URL de imagem continua sendo a origem disponível: não foi criada uma cadeia nova de versões responsivas. |
| 4. Personalização compreensível | `ProductConfigurator.tsx` preserva grupos, limites, observações, quantidade e confirmação; o detalhe separa descrição da mídia. A ordenação por preço usa `priceFloorOf`, incluindo escolhas obrigatórias. | Comparar só o preço base criaria uma promessa de economia enganosa. A apresentação não altera o cálculo canônico ou as opções efetivamente vendidas. |
| 5. Destaques e hábito | Coleções configuradas e ranking real são preservados; favoritos são locais, separados por loja, com limite de 100 e aviso se não puderem ser gravados. Recompra existente permanece. | Favoritar não equivale a reservar disponibilidade, fixar preço ou sincronizar uma conta. Não se inventam vendas, avaliações ou escassez. |
| 6. Sacola e retorno | Mantidos carrinho editável, personalizações, painel lateral em tela larga e acesso inferior em tela estreita; o CTA informa “Agendar pedido” quando necessário. | Conservar o trabalho já feito tem prioridade sobre criar etapas novas. Esses caminhos existentes precisam continuar na regressão da jornada completa. |
| 7. Cupom recuperável | O checkout distingue código solicitado de benefício automático, explica mínimo e solicita atualização se uma regra de desconto não puder ser comprovada. A API retorna `PUBLIC_COUPON_UNAVAILABLE` para recuperar no cupom. | Frete automático pode ser válido mesmo quando o código digitado foi recusado. A resposta de erro precisa levar à decisão correta, não à edição indevida do endereço. Não foi criada uma vitrine de códigos privados. |
| 8. Checkout progressivo | O fluxo de visitante e os campos condicionais permanecem. Sem mapa, o endereço recebe confirmação textual compacta; fora da área, retirada só aparece quando permitida. | Recuperação útil precisa ter suporte operacional. Retorno tardio de localização é descartado se a capacidade foi revogada. Não há nova exigência de conta para comprar. |
| 9. Pagamento e confirmação explícitos | `PaymentSelector.tsx`, `online-payment.ts` e contratos públicos distinguem modalidade, exigência e indisponibilidade; ausência total de meios ganha mensagem e bloqueio antecipado. O rodapé explica pagamento online ou no recebimento. `DoneScreen.tsx` distingue recebimento do pedido de aceite pela loja. | Uma escolha visível não prova habilitação do processador. Receber um pedido em análise não permite afirmar que a loja já o confirmou; a trilha agora informa “Aguardando confirmação” nessa etapa. |
| 10. Vídeo opcional | Campo administrativo removível, coluna nullable e projeção pública; `ProductMedia.tsx` só monta o player depois do toque, com controles, retorno à foto, pausa em aba oculta e fallback. | Demonstração não deve cobrar tráfego de vídeo de todo visitante. MP4/WebM HTTPS direto não significa upload, transcodificação, verificação de tamanho/duração ou disponibilidade garantida do host. |
| 11. Movimento útil | Respostas dos favoritos, abertura de filtros e entrada da mídia somam-se às transições já existentes; o CSS respeita movimento reduzido. Foco acompanha player, retorno e remoção explícita de favorito. | A mudança visual comunica um estado já decidido pelo sistema. Os testes de foco encontraram e motivaram correções reais; uma animação não deve esconder uma falha de escrita ou roubar foco por resposta assíncrona. |
| 12. Responsividade e desempenho | Layout de largura limitada, controles com quebra de linha, coleções de uma, duas ou três larguras visíveis conforme o espaço, mídia com área reservada e carregamento sob demanda. | A rolagem horizontal intencional das coleções é diferente de overflow da página. Sondas pontuais não equivalem à matriz completa nem a ganho medido de LCP/INP/CLS. |

Os checkpoints evoluíram de 560 para 562 testes do menu antes da adição de nove casos de recibo; estes passaram numa execução focada com 30 casos de jornada/recibo. Também há 14 casos montados de mídia/favoritos, seis cenários Chromium de mídia/descoberta, dez cenários Chromium de checkout e checkpoints focados de API, inicialmente 95 testes. São escopos diferentes, com sobreposição; não devem ser somados ou apresentados como aprovação do candidato final. As verificações de mídia usam arquivos sintéticos e HTTP controlado. A [auditoria funcional](LINK-PUBLICO-AUDITORIA-2026-09-14.md) registra os limites, incluindo a necessidade de atualizar a prova de navegador da cópia de confirmação do recibo. O encerramento ainda deve vincular cada execução ao código, build e ambiente que realmente exercitou.

Permanecem como avaliação posterior: tarefas com consumidores reais, comparação de sucesso/tempo/abandono antes e depois, métricas de campo de carregamento e interação, e reprodução em dispositivos Safari/iOS reais. A pesquisa fundamenta a solução; somente essas medições poderiam sustentar alegações de melhoria de conversão, rapidez percebida ou preferência do público local.

## Limites e conflitos de evidência

- Os números de crescimento publicados por marketplaces são afirmações comerciais ou associações em suas próprias populações. Não foram adotados como metas de conversão do MaWall.
- As observações de checkout geral vêm principalmente de ecommerce dos Estados Unidos e Europa. Pix, pagamento na entrega, endereço brasileiro e atendimento local precisam de contratos e validação próprios.
- A pesquisa pública setorial de 2022 continua útil para fricções de tarefa; o benchmark de 2024 amplia a comparação, mas não torna públicos todos os achados e notas. Este relatório não atribui acesso ao conteúdo fechado.
- Toast e Square são referências de capacidades documentadas, não prova de que cada composição visual de seus produtos deva ser reproduzida. Formas de pagamento estrangeiras não justificam novos métodos sem integração existente.
- Deliveroo proíbe imagens geradas por IA em sua plataforma. Essa é uma regra específica do serviço. A recomendação transferível é representar fielmente o prato vendido; não se infere uma regra universal de publicação.
- NN/G sobre vídeo é de 2014 e sobre motion é de 2020. Seus princípios de controle e feedback foram combinados com documentação técnica atual; durações de animação e decisões de layout continuam sendo escolhas a testar.
- Documentos “Understanding” do W3C são explicativos. Os níveis A, AA e AAA são distintos: adotar movimento reduzido e metas maiores de toque melhora o produto, mas não autoriza afirmar conformidade integral sem auditoria dos critérios aplicáveis.

## Fontes

Todas as páginas abaixo foram verificadas em 14 de setembro de 2026. Quando a página não oferece uma data estável, isso está indicado; data de acesso não é data de publicação.

| Fonte | Publicação ou atualização indicada | Conteúdo utilizado |
|---|---|---|
| Baymard, Edward Scott — [3 High-Level UX Takeaways from 1100+ Hours of Testing Leading Food Delivery and Takeout Sites](https://baymard.com/blog/food-delivery-takeout-launch) | 29/03/2022 | Estudo qualitativo setorial, edição do carrinho e preservação da navegação. |
| Baymard, Anders Nielsen — [Food Delivery & Takeout UX Benchmark](https://baymard.com/blog/food-delivery-and-takeout-2024-benchmark) | 19/06/2024 | Escopo de oito serviços móveis/apps; limite do conteúdo público. |
| DoorDash, Merchant Learning — [11 Tips to Design a High Performing DoorDash Menu](https://merchants.doordash.com/en-us/learning-center/maximize-your-menu) | 26/07/2024; conteúdo inclui referências posteriores | Categorias, descrições, imagens e contexto de refeição. |
| Square — [Set up and manage your online ordering profile](https://squareup.com/help/us/en/article/8566-set-up-an-online-ordering-profile) | Data estável não indicada | Perfil, atendimento, horários, promoções e populares por dados. |
| Toast — [Menu Functionality and Digital Ordering Platforms](https://support.toasttab.com/en/article/Menu-Functionality-and-Digital-Ordering-Platforms) | Atualizado 07/08/2026 | Capacidades e limites de modificadores/preços por canal. |
| Toast — [Get Help With Toast Online Ordering](https://support.toasttab.com/en/article/Online-Ordering-FAQ) | Atualizado 07/07/2026 | Recompra com dados atuais, disponibilidade e populares. |
| Toast — [Get Started With Online Ordering](https://support.toasttab.com/en/article/Getting-Started-Online-Ordering) | Atualizado 10/09/2026 | Horários online, atendimento e meios de pagamento habilitados. |
| Toast — [Create an Online Ordering Account](https://support.toasttab.com/en/article/Creating-an-Online-Ordering-Account) | Atualizado 07/07/2026 | Possibilidade de comprar como visitante. |
| Uber Eats — [Restaurant menu photography guidelines](https://merchants.ubereats.com/us/en/restaurant-submitted-photos/) | Data estável não indicada | Porção, ingredientes, ângulo e fidelidade da foto. |
| Deliveroo — [How to upload your own photos in Menu Manager](https://help.deliveroo.com/en/articles/3295699-how-to-upload-your-own-photos-in-menu-manager) | Página informa atualização relativa, sem data estável | Enquadramento, fundo e representação autêntica; regras próprias da plataforma. |
| Baymard, Edward Scott — [Checkout Optimization: 5 Ways to Minimize Form Fields in Checkout](https://baymard.com/blog/checkout-flow-average-form-fields) | 26/06/2024 | Complexidade percebida e cupom recolhido. |
| Baymard, Lars Söderlund — [Checkout UX: Avoid Apply Buttons for Most Fields](https://baymard.com/blog/checkout-usability-apply-buttons) | Atualizado 14/05/2025; publicado 11/07/2012 | Exceção de cupons e campos que não deveriam exigir aplicação separada. |
| Baymard, Kathryn Reeves — [Checkout UX 2025: 10 Pitfalls and Best Practices](https://baymard.com/blog/current-state-of-checkout-ux) | Atualizado 25/11/2025; publicado 13/11/2024 | Visitante, formulários, validação e escopo EUA/Europa. |
| Baymard — [Payment UX: Research-Backed Standards for Ecommerce Checkouts](https://baymard.com/learn/payment-ux) | Data estável não indicada | Total completo, resumo, métodos e intenção do botão. |
| Nielsen Norman Group, Amy Schade — [Video Usability](https://www.nngroup.com/articles/video-usability/) | 16/11/2014 | Controle, alternativa ao vídeo e descoberta do conteúdo. |
| Nielsen Norman Group, Page Laubheimer — [The Role of Animation and Motion in UX](https://www.nngroup.com/articles/animation-purpose-ux/) | 12/01/2020 | Movimento como feedback, limitado e perceptível. |
| W3C/WAI — [Understanding SC 2.3.3: Animation from Interactions](https://www.w3.org/WAI/WCAG22/Understanding/animation-from-interactions.html) | Documento explicativo de WCAG 2.2; data estável não usada | Movimento não essencial por interação; nível AAA. |
| W3C/WAI — [Understanding SC 2.2.2: Pause, Stop, Hide](https://www.w3.org/WAI/WCAG22/Understanding/pause-stop-hide.html) | Documento explicativo de WCAG 2.2; data estável não usada | Controle de movimento e atualização automática; nível A. |
| W3C/WAI — [Understanding SC 2.5.8: Target Size Minimum](https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html) | Documento explicativo de WCAG 2.2; data estável não usada | Mínimo de toque e exceções; nível AA. |
| W3C/WAI — [Understanding SC 2.4.11: Focus Not Obscured Minimum](https://www.w3.org/WAI/WCAG22/Understanding/focus-not-obscured-minimum.html) | Documento explicativo de WCAG 2.2; data estável não usada | Foco e sobreposição de barras fixas; nível AA. |
| web.dev — [Responsive images](https://web.dev/learn/design/responsive-images/) | Data estável não indicada no conteúdo usado | Dimensões, srcset/sizes, lazy loading e prioridade. |
| web.dev — [Video performance](https://web.dev/learn/performance/video-performance) | Data estável não indicada no conteúdo usado | Poster, preload, formatos e custo de autoplay. |
| MDN contributors — [prefers-reduced-motion](https://developer.mozilla.org/en-US/docs/Web/CSS/Reference/At-rules/@media/prefers-reduced-motion) | Modificado 10/06/2026 | Preferência do sistema e alternativa ao movimento. |
| MDN contributors — [video element](https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Elements/video) | Documentação corrente; suporte varia por atributo | Controles, poster, autoplay e reprodução inline. |
