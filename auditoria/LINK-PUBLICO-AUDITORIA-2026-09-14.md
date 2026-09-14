# Link público: auditoria e evolução da experiência

## Escopo e referência

Esta entrega parte de `2420204e971d4242d1ba126d2ef2c9aa7bd4b262`, a versão que integrou os PRs 247, 248 e 249. O checkout é `C:\Users\Luiz\Documents\GitHub\MaWall`, branch `codex/link-publico-experiencia-20260914`. Os worktrees anteriores não participam desta alteração. O pedido abrange o cardápio público, apresentação de produtos, animação, opções do cliente, descontos, formas de pagamento e correção do fluxo de compra.

O levantamento de mercado e seus limites estão em [Pesquisa do link público](LINK-PUBLICO-PESQUISA-2026-09-14.md). A aplicação das recomendações considera as capacidades efetivas do restaurante. Uma opção desenhada sem suporte no pedido ou no processador não é tratada como funcionalidade entregue.

## Sistema encontrado

O link público é uma aplicação React independente em `restaurant-os/apps/menu`. O catálogo, disponibilidade, sessão de carrinho, cotação e acompanhamento vêm de contratos públicos validados em runtime. A API recalcula valores com o Money Core, controla complementos, cotação, cupom, janela de agendamento e estado dos pedidos. O carrinho preserva escolhas localmente, mas não substitui o preço, a disponibilidade ou o resultado financeiro do servidor.

Já existem retirada e entrega, observações por produto e pedido, complementos obrigatórios/opcionais, pedido mínimo/máximo, agendamento, cotação de frete, acompanhamento, cancelamento conforme estado e recompra. As seis intenções implementadas são dinheiro, cartão no recebimento, Pix no recebimento, vale no recebimento, Pix online e cartão online. A disponibilidade depende da filial, capacidades e conta de pagamento. Cartão online tem infraestrutura de tokenização, parcelas e 3DS; isso não prova que toda loja está habilitada ou que uma transação real foi exercitada nesta auditoria.

Cupons percentuais, de valor fixo e de frete grátis já têm regras no servidor. Não havia consentimento administrativo para publicar códigos privados como ofertas abertas. Por isso, esta entrega melhora aplicação e explicação das condições sem divulgar códigos. Uma lista pública de campanhas exigiria configuração explícita adicional.

Produtos tinham uma URL de foto e nenhum campo de vídeo. A infraestrutura de mídia R2 atual atende imagens; não possui a verificação completa de conteúdo, duração, associação e ciclo de vida necessária para apresentar um upload de vídeo como pronto. O novo caminho é uma URL de vídeo hospedado pelo estabelecimento, sem instalar processador ou gerar custo de transcodificação automaticamente.

## Problemas encontrados e decisões

| Problema | Consequência para o cliente | Tratamento nesta entrega |
| --- | --- | --- |
| Checkout permite selecionar agenda, mas a validação posterior exige loja aberta | Pedido para horário futuro é recusado apesar de a interface permitir | Separar compra imediata de agendamento; revalidar situação e janela antes do envio |
| Loja fechada por horário bloqueia inclusive a escolha inicial dos produtos | Quem chega sem carrinho não alcança o agendamento | Permitir montagem somente com fechamento por horário e próxima abertura confiável; pausa e estados incertos continuam bloqueados |
| Todas as formas de pagamento desligadas produzem escolha indefinida | Lista vazia e falha tardia no envio | Ausência de opções explícita, orientação e bloqueio antecipado |
| Exigência de pré-pagamento confundida com disponibilidade do Pix | Dinheiro/cartão no recebimento parecem aceitos, mas a API recusa | Projetar exigência e indisponibilidade separadamente; manter autoridade da API |
| Rodapé promete processamento seguro em dinheiro/recebimento | Informa uma operação que não ocorrerá online | Explicar quando e com quem o pagamento é feito |
| Vale anuncia bandeiras sem configuração correspondente | Promessa sem evidência da aceitação da loja | Texto genérico e confirmação com o estabelecimento |
| Cupom digitado inválido se confunde com promoção automática de frete | A interface diz que o código foi aceito | Comparar o código solicitado com a promoção retornada; conservar o benefício automático e explicar a recusa |
| Recusa de cupom usa 422 sem código próprio | Cliente é enviado à edição do endereço | Código específico e recuperação no campo de cupom |
| Cotação degradada perde regra do cupom | Mudança posterior da sacola pode conservar desconto incompatível | Preservar regras conhecidas e impedir confirmação de total sem prova |
| Mapa ausente ocupa um grande painel vazio | Endereço e taxa ficam separados por espaço sem função | Confirmação textual compacta e honesta |
| Resposta tardia de localização pode chegar após retirada de capacidade | A tela apresenta uma ação revogada | Descartar resultado incompatível com a capacidade vigente |
| Fora da área oferece retirada em filial que não permite retirada | Recuperação leva a uma opção impossível | Oferecer somente alternativa habilitada |
| Mesmo produto aparece no ranking e na categoria com IDs repetidos | Referências acessíveis apontam para a instância errada | IDs próprios por instância e teste com os dois cards no mesmo DOM |
| Mudança foto/vídeo remove o controle focado | Navegação de teclado perde sua posição | Transferir foco ao player e restaurá-lo ao voltar; erros tardios não roubam foco de outro campo |
| Remover favorito faz o card focado desaparecer | Teclado volta ao corpo da página | Focar próximo favorito ou controle de favoritos quando a lista esvazia |

## Apresentação do cardápio

Coleções destacadas pelo restaurante e rankings reais recebem cards com imagem ampla e recorte assimétrico. As demais categorias conservam uma lista de leitura rápida com descrição, preço e tempo. O ranking continua dependendo dos dados existentes; não se criam vendas, avaliações, urgência ou desconto fictícios.

O cabeçalho foi compactado no celular. A identidade permanece visível, mas o novo conjunto de controles não deve transformar a chegada ao cardápio em uma sequência de painéis. Favoritos aparecem diretamente; disponibilidade, preparo de até 15 minutos e ordenação ficam no controle “Filtrar e ordenar”. O tempo corresponde ao preparo estimado cadastrado, sem incluir entrega. Produtos sem tempo conhecido não passam pelo filtro rápido. Menor preço usa o menor preço efetivamente comprável, incluindo complementos obrigatórios.

Favoritos são identificadores locais por loja, limitados a 100. Não armazenam dados de pagamento nem criam conta. Abrir a página não grava favoritos; a gravação ocorre no gesto explícito. Falha ou bloqueio de armazenamento preserva a interação na visita e explica a limitação. Itens que saíram do catálogo não reaparecem a partir do histórico. A lista responde a alterações de outra aba sem roubar foco.

## Vídeo de produto

O cadastro aceita `videoUrl` opcional e removível, projetado até o cardápio público. A migração `20260914120000_product_video` adiciona uma coluna nullable e não reescreve produtos existentes. A foto continua sendo a capa e o fallback. O parser tolera a ausência do novo campo em uma API anterior.

O contrato admite URL HTTPS direta MP4/WebM, até 2.048 caracteres após normalização. Não admite credenciais na URL, fragmentos, controles, hosts locais/IPs ou portas alternativas. Não incorpora iframe de rede social e não faz proxy ou download pelo servidor. A extensão identifica o tipo solicitado; disponibilidade e capacidade de decodificação são verificadas pelo player real, não presumidas a partir do endereço.

Na lista, o cliente vê foto e indicação de vídeo. O detalhe não monta `source` nem busca o arquivo antes da ação “Ver o produto em vídeo”. O player tem controles nativos e reprodução inline, pausa quando a página fica oculta e é encerrado no desmonte. Voltar restaura a foto. Erro de rede/decodificação conserva a descrição e o caminho para comprar.

Vídeos curtos e leves são recomendados no cadastro; os valores sugeridos de 15 segundos e 8 MB não são falsamente apresentados como limites já inspecionados pelo servidor. Não foi adicionado material que pretenda representar produtos reais da loja. Vídeos devem complementar a descrição e manter informações essenciais acessíveis em texto.

## Movimento e acessibilidade

A entrega preserva as transições existentes de etapas, sheets, sacola, quantidade e confirmação, acrescentando resposta visual dos favoritos, abertura dos filtros e apresentação de mídia. O movimento serve para orientar uma mudança de estado; não altera valor, quantidade ou instante de uma escrita. O modo de movimento reduzido continua respeitado. Vídeo é uma escolha explícita e não uma animação automática de todo o catálogo.

Os controles mantêm alvo mínimo de 44 px, foco visível e contraste derivado dos tokens da filial. O diálogo conserva seu ciclo de foco e saída. Vídeo, retorno à foto e remoção de favoritos têm testes montados de teclado; as mesmas interações também precisam de inspeção em navegador real.

## Validação e limites

As verificações são registradas por camada: funções puras, componentes React montados, API, Prisma, build, navegador com respostas controladas, CI e eventual publicação. Uma prova de navegador com resposta HTTP controlada confirma o comportamento do cliente, não uma transação real no processador.

O primeiro levantamento funcional aprovou 560 testes do menu e uma suíte montada de 14 casos para mídia/favoritos; esses números são checkpoints, não substituem o resultado do candidato final. A sondagem inicial de mídia cobriu 320, 390, 768, 1366 e 1920 px, incluindo tema escuro. Em seis casos não houve overflow horizontal, IDs duplicados ou erro de runtime; nenhum vídeo foi requisitado antes da ação e o WebM local foi decodificado. SVG e vídeo dessas sondas são fixtures sintéticas explicitamente identificadas, não fotos ou gravações do restaurante.

Seis cenários iniciais de checkout também passaram com build copiado e HTTP controlado: agenda fora do expediente, ausência de meios de pagamento, exigência de pré-pagamento sem conta, indisponibilidade da capacidade, cupom inválido com frete automático e entrega fora da área sem alternativa de retirada. A validação posterior deve incluir entrada no catálogo fechado sem carrinho prévio.

Não se declara teste de pagamento, pedido ou impressão reais em produção, nem certificação de Safari/iOS a partir de Chromium/JSDOM. O Program Truth global tem uma pendência histórica própria; esta entrega não reancora aquela auditoria nem equivale a certificação global REL-00.

## Sequência de integração

1. Revisão das correções e testes locais do candidato.
2. Migração aditiva e contratos compatíveis antes do uso do campo pelo cliente.
3. Validação CI, análise do diff e PR com fonte e evidências identificadas.
4. Publicação somente do candidato aprovado e conferência da identidade/saúde dos serviços.
5. Encerramento com distinção explícita entre teste local, CI e prova publicada.

As evidências finais e qualquer limite encontrado depois deste checkpoint devem ser acrescentados ao encerramento do PR, sem transformar resultados históricos em provas de uma versão posterior.
