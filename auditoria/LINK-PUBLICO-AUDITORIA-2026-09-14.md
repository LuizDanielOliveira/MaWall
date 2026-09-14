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
| Recibo em `PENDING_REVIEW` diz na trilha que a loja confirmou | Cliente recebe informação incompatível com o título e com o estado persistido | Exibir “Aguardando confirmação” enquanto a etapa está atual; reservar a confirmação concluída para depois do aceite |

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

A composição usa o contrato existente de alvos de 44 px, foco visível e cores derivadas dos tokens da filial; o novo botão de favorito também declara 44 × 44 px. A medição de todos os controles e combinações de tema pertence à matriz de navegador do candidato. O diálogo conserva seu ciclo de foco e saída. Vídeo, retorno à foto e remoção de favoritos têm testes montados de teclado; as mesmas interações também precisam de inspeção em navegador real.

## Matriz das funções do cliente

“Preservado” identifica uma capacidade que já existia na base; “alterado” identifica trabalho desta branch. Nenhum dos dois termos, isoladamente, significa que houve uma transação real em produção. A revisão documental confrontou o diff desde `2420204e` com o código local em 14/09/2026. A fonte foi consolidada em `ab1ef537b20dff1f7193ebb933b212f9299c26f5` ao encerrar esta atualização; CI, merge e publicação continuam aguardando evidência.

| Tarefa do cliente | Situação na branch | Condição ou limite que precisa permanecer explícito |
| --- | --- | --- |
| Reconhecer restaurante, horário e modalidade | Alterado: cabeçalho compacto; entrega/retirada e situação da loja preservadas | Exibir somente as modalidades habilitadas; disponibilidade antiga ou desconhecida não autoriza envio |
| Percorrer categorias e buscar produto | Preservado, com composição visual alterada | Busca existente trata acentos; navegação e sacola continuam acessíveis em diferentes larguras |
| Filtrar e comparar opções | Novo: disponíveis, favoritos, preparo até 15 minutos; ordem da casa, menor preço e menor tempo | Filtros se combinam; preço inclui complementos obrigatórios; tempo desconhecido fica fora do filtro rápido e no fim da ordenação por tempo |
| Salvar uma escolha habitual | Novo: favorito local por loja, até 100 identificadores | Não exige conta nem grava ao abrir; falha de armazenamento conserva a sessão e mostra aviso; outra aba não rouba foco |
| Entender fotos, descrição e detalhes | Alterado: destaques com mídia maior e descrição fora do player | Imagem ausente/quebrada mantém fallback; preço, observações e opções não dependem de assistir vídeo |
| Assistir ao produto | Novo: vídeo explícito no detalhe, com controles e retorno à foto | Depende de URL HTTPS direta válida, host acessível e codec suportado; vídeo não é baixado antes da ação |
| Escolher adicionais, observações e quantidade | Preservado | Limites de seleção e preço seguem contratos existentes; indisponibilidade e bloqueio de envio impedem nova inclusão |
| Adicionar, corrigir e retirar itens da sacola | Preservado; CTA de agenda ajustado | Produto simples pode usar adição rápida; configurável conserva edição; atualização de preço/disponibilidade pode exigir reconciliação |
| Comprar agora ou agendar | Corrigido: loja fechada por horário pode permitir montar sacola e depois escolher agenda | Só com próxima abertura confiável; pausa/estado incerto continuam bloqueados; horário é revalidado antes do envio e pela API |
| Informar entrega, localização e alternativa de retirada | Corrigido: ausência de mapa compacta, resposta tardia descartada, alternativa condicionada | Fora da área não pode sugerir retirada desabilitada; localização e capacidade vigentes precisam concordar |
| Aplicar ou retirar cupom | Corrigido: benefício automático separado do código, mínimo e atualização de regra visíveis | Código privado não é publicado como campanha; desconto depende de cotação, sacola atual e validação do servidor |
| Escolher pagamento no recebimento | Preservado, com disponibilidade e texto corrigidos | Dinheiro, cartão, Pix e vale dependem da filial; não se anuncia bandeira de vale sem informação verificada |
| Escolher Pix/cartão online | Preservado, com política de exigência/indisponibilidade corrigida | Conta, capacidade e processador precisam estar habilitados; campo/cartão desenhado não prova pagamento aprovado |
| Revisar total e enviar | Corrigido: bloqueio antecipado sem pagamento ou desconto comprovável; revalidação da agenda | Valores finais e confirmação seguem o servidor; resultado incerto não pode ser tratado como sucesso local |
| Acompanhar, cancelar e repetir pedido | Fluxos preservados; texto da etapa de confirmação corrigido | `PENDING_REVIEW` significa aguardar aceite, não confirmação concluída; cancelamento depende do estado e recompra usa catálogo/preços atuais |
| Usar teclado, movimento reduzido e tela estreita/larga | Alterado: foco de mídia/favoritos, IDs próprios por card e novas regras responsivas | Testes montados não medem geometria; Chromium não certifica Safari; rolagem intencional da coleção não deve virar overflow da página |

O cadastro administrativo de vídeo completa o caminho do cliente: salvar/remover `videoUrl` → persistir produto → projetar no contrato público → indicar no card → reproduzir somente no detalhe. O upload de arquivos de vídeo e uma central pública de promoções não foram implementados e não aparecem como opções prontas para o cliente.

## Validação e limites

As verificações são registradas por camada: funções puras, componentes React montados, API, Prisma, build, navegador com respostas controladas, CI e eventual publicação. Uma prova de navegador com resposta HTTP controlada confirma o comportamento do cliente, não uma transação real no processador.

O levantamento funcional evoluiu de 560 para 562 testes do menu aprovados antes da adição de nove casos montados do recibo. A suíte separada de mídia/favoritos tem 14 casos aprovados. Esses números são checkpoints, não substituem o resultado do candidato final. A sondagem de mídia/descoberta cobriu 320, 390, 768, 1366 e 1920 px, incluindo tema escuro. Em seis casos não houve overflow horizontal da página, IDs duplicados ou erro de runtime; nenhum vídeo foi requisitado antes da ação e o WebM local foi decodificado. SVG e vídeo dessas sondas são fixtures sintéticas explicitamente identificadas, não fotos ou gravações do restaurante.

| Camada | Checkpoint já executado | O que essa evidência permite afirmar |
| --- | --- | --- |
| Menu | Checkpoint inicial 560/560; posterior 562/562, antes dos nove casos novos de recibo | Regressão local no estado exercitado; a execução completa após os últimos testes e ajustes ainda precisa ser consolidada |
| React montado | 14 casos aprovados em `product-experience.behavior.test.ts`, Node 22.23.1 | Foco no player/retorno/erro, não roubar foco em erro tardio, pausa/limpeza em aba oculta, fallback, IDs únicos, favoritos sem escrita no mount, toques no mesmo commit, falha de storage, troca de loja e remoção do último favorito |
| Mídia e descoberta no navegador | 6/6 cenários em `.tmp/link-publico/discovery-final/results.json` | Mídia explícita, retorno de foco, favoritos, disponibilidade, ordenação de preço e geometria pontual; não prova compatibilidade de todo arquivo remoto ou a matriz oficial completa |
| Checkout no navegador | 10/10 cenários informados pelo responsável em `.tmp/link-publico-checkout/final-receipt/results.json` | Fluxos com build copiado e HTTP controlado. Na leitura documental, o texto capturado ainda continha a confirmação antiga da trilha; esse artifact não comprova a correção posterior de `DoneScreen` |
| Jornada e recibo | 30 casos focados aprovados, incluindo nove montados novos em `receipt-progress.behavior.test.ts`, informados pelo responsável | Regressão da cópia de confirmação conforme o estado; a correção deve ser confirmada também no build final do navegador |
| API focada | Checkpoint de 95 testes; outros recortes posteriores, incluindo 57, informados pelo responsável | Recortes sobrepostos, sem soma. O encerramento deve registrar comandos, suítes, SHA e relatório antes de tratá-los como prova do candidato |
| Revisão independente | 142/142 verificações focadas informadas pelo revisor; sem achado P1/P2 naquele recorte | Não equivale à certificação integral do sistema ou à execução de todos os gates |

As contagens não são aditivas: suíte montada, testes do menu e cenários de navegador são recortes distintos e podem se sobrepor. Nesta revisão documental não foram executados novamente gates, migrações, testes ou ações de publicação.

O checkpoint de checkout passou de seis para dez cenários com build copiado e HTTP controlado: agenda fora do expediente, entrada no catálogo fechado sem sacola prévia, ausência de meios de pagamento, exigência de pré-pagamento sem conta, indisponibilidade da capacidade, cupom inválido com frete automático, entrega fora da área sem retirada e os recortes adicionais de pausa/cupom. Essa cobertura não confirma pagamento externo. A inspeção visual também motivou a correção de dois overrides da camada de acessibilidade que limitavam a largura no desktop e deformavam a foto de destaque em 320 px; o último ajuste de foto regular ainda exige o vínculo com o build final.

Não se declara teste de pagamento, pedido ou impressão reais em produção, nem certificação de Safari/iOS a partir de Chromium/JSDOM. A projeção oficial de Program Truth foi atualizada para registrar o escopo de cupom/vale e a identidade da branch. Ela mantém `NO_GO`, 26 P0 e 22 bloqueadores abertos: atualizar a âncora e o digest não certifica o sistema globalmente nem conclui REL-00.

## Liberação de cupons e vale na entrega

A investigação em produção identificou uma segunda causa além da interface: `PUBLIC_COUPON` e `PUBLIC_VOUCHER_ON_DELIVERY` eram bloqueados em código mesmo quando a filial aceitava vale. Esta entrega remove somente esses dois impedimentos de compilação e mantém os defaults globais `false`, a dependência do storefront e o opt-in local de vale. Os testes de configuração exercitam `NODE_ENV=production` com os casos habilitado e bloqueado; o CI inclui os percursos condicionais de cupom aplicado, cupom recusado e vale junto ao perfil online, vinculados ao SHA do candidato.

Uma integração PostgreSQL adicional percorre os serviços reais de criação, aceite, registro manual de vale e fechamento da conta, incluindo retirada, entrega, repetição e desligamento de novos pedidos. Vale no recebimento é registro de recebimento presencial; não cria provedor, credenciamento, liquidação externa ou bandeiras aceitas fictícias.

O inventário somente leitura de 14/09/2026, às 06:59:42 UTC, encontrou 14 filiais, seis links públicos e nenhuma campanha de cupom ativa nesses links. Vale estava habilitado localmente em três filiais, incluindo a loja pública `Design` (`/pedir/design`), mas a flag global estava desligada. A consulta usou transação `READ ONLY`, timeouts e `ROLLBACK`; não leu códigos de campanhas, clientes, pedidos ou resgates. Evidência local: `.tmp/link-publico-release/production-capability-inventory.json`, SHA-256 `59ed204db0bb9164a5d3147501f04765d234713fc031398fe98d47529a4a8daf`.

A ativação global exige primeiro o candidato aprovado e implantado com as flags ainda desligadas. Depois, somente essas duas flags poderão mudar, com fingerprints previstos derivados do helper oficial e verificação da frota. Não serão criados descontos, campanhas ou meios de pagamento locais: a operação preserva as escolhas já cadastradas pelas filiais. Resultados de CI, publicação e ativação ainda devem ser registrados no encerramento do PR.

## Correção financeira encontrada na validação do vale

A integração adicional expôs uma divergência anterior ao redesign: o aceite usava a existência de coordenadas para decidir se acrescentava a taxa de entrega à conta. Com mapa desligado, o ticket conservava o endereço e o total cotado, mas `Order` e `Bill` podiam perder o frete. A validação interna ainda tolerava essa diferença. A correção preserva a taxa confirmada no ticket em toda entrega e exige igualdade do total interno, independentemente da criação de corrida automática. A ausência de coordenadas continua explícita em `deliveryCreated=false` e nos alertas operacionais; nenhum destino é inventado.

A regressão cobre entrega com mapa e sem mapa, recebimento manual por vale, conta quitada/fechada e replay, além da retirada e dos bloqueios global/filial. Pedidos antigos já aceitos não são reescritos. Novos aceites de tickets legados sem coordenadas também preservam o valor que o cliente confirmou; retirada continua sem frete.

O snapshot público da Design possui `paymentFirst=true` e Pix/cartão online oferecidos. Liberar globalmente a capacidade de vale não altera essa exigência: a interface deve continuar mostrando apenas meios elegíveis pela política da loja. A ativação não modifica `paymentFirst`, a conta do processador ou meios locais.
## Reconciliação das medições históricas de entrega

A matriz completa identificou quatro contagens de entrega ainda sem o aceite de privacidade. Essa pendência estava declarada desde o commit `3feeb1eb9` (03/09/2026) na decisão `privacy-notice-consent-2026-09-03`. A comparação com o candidato `dd3d8891` confirmou exatamente uma interação ausente em cada vetor. Foram reconciliados somente esses quatro contadores (+1) e suas evidências. Consentimento, escolha de troco, comparadores, limites de desempenho, contraste e cobertura de controles foram preservados. Os controles cobertos pela barra inferior são tratados na interface, sem aumentar a tolerância do teste.
## Riscos e trabalho de verificação restante

| Risco ou limite | Proteção implementada | Verificação restante ou responsabilidade operacional |
| --- | --- | --- |
| API e cliente publicados em momentos diferentes | Campo novo opcional no parser e coluna nullable; produtos antigos continuam com foto | Aplicar migração antes da API que projeta `videoUrl`; conferir cadastro/remoção e leitura pública no ambiente publicado |
| Arquivo de vídeo remoto pesado, removido ou incompatível | Reprodução explícita, `preload="none"`, pausa e fallback | URL/extensão não inspecionam tamanho, duração ou conteúdo; estabelecimento mantém hospedagem; 15 s/8 MB são orientação, não limite validado |
| Conteúdo audiovisual com informação essencial só no áudio | Descrição e opções continuam fora do vídeo | Não há cadastro novo de faixa de legendas; material publicado precisa conservar informação essencial em texto e ter acessibilidade avaliada conforme seu conteúdo |
| Mudança de disponibilidade, capacidade ou cotação durante a compra | Revalidação no envio, descarte de respostas incompatíveis e código de erro recuperável | Executar jornada desde sacola vazia na loja fechada, mudanças durante cupom/localização e falhas de rede no candidato final |
| Pagamento obrigatório sem meio realmente disponível | Política pública separa exigência e indisponibilidade; checkout bloqueia ausência de escolha válida | Validar a configuração e o processador no ambiente alvo; não confundir HTTP controlado com liquidação financeira |
| Regressão visual nos tokens e larguras menos comuns | CSS em camadas, área de mídia reservada e regras de movimento reduzido | Matriz oficial beta/online, contraste, foco não encoberto, zoom e temas; amostras visuais não bastam para afirmar conformidade WCAG completa |
| Favoritos em armazenamento bloqueado ou catálogo alterado | Estado da visita, limite e aviso; filtro usa catálogo atual | Favoritos não são backup ou sincronização entre aparelhos e não garantem que um produto continuará à venda |
| Alegação de velocidade ou conversão sem medição | Carregamento de vídeo sob demanda e preservação de fluxos existentes | Ainda faltam métricas de campo e estudo de tarefas com clientes; não publicar percentuais de melhoria sem esses dados |

## Gates e publicação: roteiro encontrado no repositório

Esta seção registra comandos e requisitos por leitura dos scripts e workflows; não declara sua execução. O diretório de trabalho dos comandos é `restaurant-os`, com Node **22.23.1** e pnpm **11.9.0**.

| Etapa | Comando ou contrato existente | Limite |
| --- | --- | --- |
| Gate local obrigatório | `pnpm gate:local -- --required --fail-fast` | Não inclui banco, E2E, Kafka ou matriz de navegador por padrão; `--com-banco` exige `TEST_DATABASE_URL` e `REDIS_URL` de teste |
| Menu no Chromium | `pnpm check:menu:browser`; repetir com `--include-conditional-online-payment` | Workflow guarda relatórios por `CANDIDATE_SHA`; a versão do build exercitado precisa ser conhecida |
| CI automático | `.github/workflows/ci.yml`: `Static checks and test suites` e `Full static, database and integration suite`; `.github/workflows/security.yml`: `Portable Semgrep SAST` | O job integral já inclui build, suites de banco e os dois perfis do menu; verde local não substitui o resultado remoto |
| Matriz completa do painel e segurança ampliada | Marcador `<!-- mawall-full-ci -->` no corpo do PR | Aciona oito shards Chromium do painel e lanes adicionais de segurança; não substitui os perfis específicos do menu |
| Candidato integral de release | `pnpm release:verify --candidate-sha=<SHA completo> --candidate-branch=<branch exata>` | Exige identidade, checkout e evidência íntegros; Program Truth e dependências externas mantêm seus próprios bloqueios |
| Migração | API Railway executa `pnpm --filter api db:migrate:deploy` em `preDeployCommand` | Conferir log e saúde antes de usar o campo novo; a presença do comando no arquivo não prova que executou |
| Identidade publicada | `pnpm check:published-sha:strict --sha=<SHA publicado>` | Modo estrito verifica origens e frota; a sonda informativa sem `strict` não é aprovação de promoção |
| Smoke publicado | `pnpm release:smoke --env production --base-url <storefront> --admin-url <admin> --api-url <api> --expected-sha <SHA publicado>`; `pnpm check:prod:headers` | Registrar origens efetivamente usadas e resultados; não equivale a exercer compra ou pagamento reais |

## Sequência de integração

1. Revisão das correções e testes locais do candidato.
2. Migração aditiva e contratos compatíveis antes do uso do campo pelo cliente.
3. Validação CI, análise do diff e PR com fonte e evidências identificadas.
4. Publicação somente do candidato aprovado e conferência da identidade/saúde dos serviços.
5. Encerramento com distinção explícita entre teste local, CI e prova publicada.

As evidências finais e qualquer limite encontrado depois deste checkpoint devem ser acrescentados ao encerramento do PR, sem transformar resultados históricos em provas de uma versão posterior.

## Encerramento do candidato — aguardando responsável pela integração

| Informação final | Situação neste documento |
| --- | --- |
| SHA completo do candidato, PR e merge | Aguardando preenchimento com o resultado final |
| Gate local, suites finais e identidade dos builds | Checkpoints acima; consolidação final pendente |
| Relatórios oficiais de navegador beta/online e matriz do painel | Aguardando resultados e referência aos artifacts do candidato |
| CI obrigatório e segurança ampliada | Aguardando execuções finais do PR |
| Migração aplicada, saúde e identidade dos serviços publicados | Aguardando evidência da publicação |
| Pagamento real, dispositivos adicionais e métricas de usuário | Não comprovados por esta auditoria; registrar separadamente caso executados |

Após a aprovação local da matriz de 22 jornadas e 14 cenários do candidato `47b325efa95b0d28637ab6934b1540ab768e56f4`, a inspeção das capturas encontrou rolagem externa indevida no celular: documento de 1.057 px para viewport de 844 px, `scrollY=22` e cabeçalho em `y=-22`. O campo antirrobô com posição absoluta escapava do corpo rolável. A inclusão de `position: relative` nos corpos roláveis de checkout/endereço, em `checkout-experience.css`, corrigiu a referência de posicionamento. A sonda posterior em `.tmp/link-publico-checkout/scroll-contained-47b325ef/results.json` concluiu **10/10 casos**; nos **sete casos de checkout/endereço**, documento e viewport ficaram em 844 px, com `scrollY=0` e cabeçalho em `y=0`, sem erros de runtime. Catálogo e recibo mantêm rolagem natural e não integram essa asserção de altura. A prova usa Chrome 153 e backend local controlado, com hash de fonte registrado no artefato `3bf84c94d1fb8c164dc9ac5005dd35fff456a650cc1003ec0e2682c4b08c5d82`; o ajuste ainda deve compor um novo SHA para as verificações finais de CI e publicação.

A CI do checkpoint `c895017b5e68f83ea6321aeff0a89e9d1e38c839` concluiu 7.212 testes unitários, 734 integrações (incluindo seis ciclos financeiros de vale e quatro casos de resgate de cupom), 13 testes E2E, seis testes de Kafka e a matriz agregada de 356 casos do painel. A segurança também passou. Uma sonda visual adicional abriu o formulário de produto, caminho que a matriz geral não cobre: em 1366×768 e 768×1024, o botão flutuante da Sinapse interceptou respectivamente dois e três de cinco pontos de toque de Salvar produto. A correção recolhe esse launcher enquanto houver formulário inline de produto/categoria no workspace de cardápio, sem atribuir modalidade ao painel. O launcher retorna quando o formulário fecha. O novo candidato exige nova prova de geometria/retorno e nova CI; os resultados de `c895017b` permanecem identificados como checkpoint anterior. Nenhum produto foi salvo pela sonda.
