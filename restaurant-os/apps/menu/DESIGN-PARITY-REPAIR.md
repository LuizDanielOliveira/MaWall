# Loja App v5 — matriz de reparo de 30/09/2026

Referência: `docs/mockups/loja-app-v5/Loja App.dc.html`, índice `Loja App - Telas.dc.html` e capturas do original feitas pelo coordenador. Esta matriz registra implementação e prova, não certifica publicação ou pagamento real.

| Estado | Implementação e vínculo real | Prova / limite desta revisão |
| --- | --- | --- |
| 1a Capa | Hero ocupa toda a capa; atendimento abaixo; último pedido em fluxo; duas sugestões e parte da terceira | Coordenador verificou em CUA; regras dependem dos dados da filial |
| 1b Promo | Variante publicada de home; banners e categorias reais | Fonte existente; precisa manter amostra CUA da variante |
| 1c Boas-vindas | Popup com cupom real, desconto e mínimo vindos da API | CUA produção viu BEMVINDO10/30%/R$20; não usa o cupom fictício do desenho |
| 1d Filial | Lista real, filial preferida da conta e troca com revisão do carrinho | Contratos existentes; comparar estado carregado e indisponível |
| 1e Fechada | Horário da filial e agendamento somente quando aceito pela API | Testes de bloqueio e horário; prova visual pendente da variante |
| 1f Produto página | Opções obrigatórias, quantidades, observação opcional e preço canônico | CUA e testes existentes; imagem de cada produto é configuração comercial |
| 1g Produto gaveta | Configurador reaproveitado em Sheet com foco/retorno | Testes de composição; capturar variante na revisão final |
| 1h Montador | Papéis SIZE/HALVES explícitos; maior adicional × multiplicador do tamanho; demais adicionais fixos | CUA confirmou G=R$148,70 e +arroz=R$154,70; P=R$93,90; terceira metade substitui a segunda; edição restaura opções. Fixture, sem preço fictício em produção |
| 1i Sacola | Upsell sem scrollbar, edição, cupom, total e remoção com Desfazer inline | Coordenador comprovou soma/restauração e ausência de ilha sobre CTA |
| 1j Checkout único | Quatro seções; pill branca; cards Agora/Agendar; agenda da conta; endereço em Sheet | CUA confirmou opções salvas sem formulário aberto, retorno à home com endereço e sacola visíveis; 320px e aumento de texto na revisão final |
| 1k–1n Etapas/revisão | Mesmo rascunho e envio; não avança sem cotação, contato, cartão e aceite aplicáveis | Testes STEPS, continuidade, envio e consentimento explícito |
| 1o Pix | QR/copia e cola/expiração da cobrança real; Já fiz pagamento só consulta | Motor financeiro preservado; captura visual final e prova PSP real separadas |
| 1p Acompanhamento | ETA/timeline/mapa/contato conforme projeção real; sem simulação de status | Testes TABLE/PICKUP/DELIVERY, rótulos de pagamento e regressão temporal |
| 1q Avaliação | Elegibilidade e envio pelo token do pedido | Contratos existentes; nenhuma avaliação fictícia em produção |
| 1r Pedidos | Histórico autenticado por accountId; pedidos locais visitantes separados; repetir revalida cardápio | Testes de identidade/restauração; não associa histórico por telefone |
| 1s Cupons | Catálogo e recompensas vinculados à conta e aos produtos da sacola | Testes de recompensa com subtotal igual/produto diferente e validação de servidor |
| 1t Conta/Clube | Nome, endereços CRUD, cartões PSP, preferências, ajuda, filial e Clube real | CUA confirmou conta/endereço/reload e Clube150→resgate100→50, benefício persiste F5; resgate/journal testados pelo responsável do Clube |
| 1u Acesso | Telefone + senha; email de recuperação; marketing opcional; CAPTCHA | Desvio autorizado pelo usuário; SMS e WhatsApp desligados. Testes de credenciais/reset/resposta atrasada |
| 1v Cartão frente | Mesmo formulário e Secure Fields; reflexo decorativo mascarado; parcelas reais; salvar opcional | PAN/CVV nunca entram em React; cobrança e salvamento têm tokens diferentes |
| 1w Cartão verso | Foco de CVV vira cartão; campo continua no iframe do PSP | Testes de montagem/continuidade; validade do salvo vem do evento do PSP |
| 1x Banco | Espera/3DS somente se o motor/provedor exigir; nenhuma aprovação simulada no produto | Novo desenho preserva desafio e consulta; homologação PSP é prova externa |
| 1y Aprovado | Selo, confete com reduced-motion e CTA para acompanhar somente com PAID autoritativo | Teste PENDING não mostra, PAID mostra, CTA só muda apresentação |

## Conta e carteira

`/me` autenticado restaura nome e telefone de contato; endereço mascarado na lista é buscado integralmente antes da cotação. F5 não transforma falha de restauração em compra visitante: a decisão é explícita. O telefone sozinho não autentica.

O campo CVV do cartão salvo é criado com Secure Fields do Mercado Pago. `fields.createCardToken({cardId})` entrega somente token e referência do cartão; a API verifica vínculo com a conta/merchant. O salvamento usa consentimento explícito e idempotência estável. Em resposta incerta, a cobrança não começa. Após salvar, outro token é criado nos mesmos campos montados para a cobrança.

Referências oficiais consultadas: [cartões salvos](https://www.mercadopago.com.br/developers/pt/docs/checkout-api-orders/payment-management/improve-payment-approval/saved-cards) e [Secure Fields, eventos e métodos](https://github.com/mercadopago/sdk-js/blob/main/docs/fields.md).

Carteira indisponível ou email ainda não verificado mantém o pagamento por cartão novo e Pix conforme política da filial. Estes testes locais não habilitam a carteira nem provam cobrança/salvamento no PSP de produção.

## Evidências e gates

- Build intermediário em fixture HTTP local 3076; todas as mutações são respostas locais. Não é simulação de homologação de produção.
- Typecheck passou; testes dirigidos de sessão/conta/checkout/carteira/PAID passaram conforme logs do coordenador.
- `SealedCard.savedCardId` é a única extensão nova no bloco protegido de tipos; `sealCardIntoSnapshot` continua igual. `App.submit` ganhou contexto de itens para cupom de recompensa. Revisão e pins pertencem ao coordenador.
- O orçamento total foi revisto pelo coordenador para o medido final +8 KiB (246.525 B), em razão do escopo adicional autorizado. O limite inicial 93.715 B e os contratos lazy continuam preservados.
- Capturas e medidas do original/candidato ficam em `work/repair-public-proof` do workspace da tarefa. As divergências ainda observadas pelo coordenador devem ser resolvidas antes de declarar paridade final.


## Medição do candidato após os reparos

Artefato de 30/09: Home 92.065 B Brotli Q11 (limite da campanha 93.715); entrada+preloads 117.054 B; total 238.333 B (inclui courier 34.828 B intacto). O teto do fechamento anterior era 221.162 B (212.970+8 KiB); o coordenador autorizou 246.525 B (238.333+8 KiB) após revisar a ampliação explícita de escopo. Conta real com senha/email, agenda CRUD, carteira PSP e Clube foram completados após aquele fechamento.

A otimização concreta agrupou os dicionários secundários de conta/pedido, ambos carregados sob demanda: 2.789→2.527 B (-262). Nenhuma tela passou ao grafo inicial e cada tela principal conserva seu chunk. A revisão não reduz validações nem aumenta limites por conta própria.

Testes dirigidos finais: 44 de endereço/carteira/contrato visual e 2 de navegação passaram, incluindo endereços assíncronos, radio sem esconder sacola e Voltar após edição. A suíte anterior completa teve 1.270/1.273: pin pendente, limite total e contrato de overlay; os pins foram revisados pelo coordenador e o contrato foi corrigido, o orçamento foi revisto com base no escopo e no peso medido.

## Prova visual final em fixture local

O coordenador verificou por CUA, comparando com o HTML original:

- Endereços: lista de Casa/Trabalho aparece antes do formulário; escolher, cotar e confirmar retorna à home com endereço confirmado e sacola visível. Evidência: final-address-choices-390.png.
- Cartão1v: cabeçalho → cartões salvos/Novo → projeção3D → Secure Fields. Consentimento Salvar é opcional, mantém campos preenchidos, e verso/foco CVV funcionam. Evidência: final-card-front-390.png.
- Pix1o: QR ilustrativo inequivocamente simulado, instruções e cópia; Já fiz pagamento manteve PENDING. Evidência: final-pix-simulated-390.png.
- Aprovado1y: apenas após o controle do SERVIDOR LOCAL mudar para PAID; valor R$177,70 preservado e Acompanhar retorna ao mesmo pedido. Evidência: final-approved-simulated-390.png.

As capturas ficam no diretório work/repair-public-proof do workspace da tarefa. Não houve cartão, transferência Pix, SMS ou cobrança real nessa prova. A homologação PSP continua separada.

O lote completo passou 1.276/1.276, com courier, orçamento e pins; após ordenar os chips, os30 testes dirigidos passaram. O último guard de salvamento diferencia exclusivamente os4 erros400 que a API garante ocorrer antes da gravação; uma recusa permite corrigir os dados, resultado incerto mantém token/chave e impede cobrança. Os19 testes de carteira/formulário/pins passaram nesse delta.

Medição final após ordenar os chips e tratar recusas de salvamento: Home91.839 B; entrada+preloads116.828 B; total238.499 B. O teto aprovado246.525 B não foi novamente elevado (margem8.026 B). Os3 gates de artefato passaram.

Fechamento local do lote final: suíte completa1.279/1.279 PASS (nenhum teste ignorado), build/typecheck PASS, tamanho/lazy/CSS referenciado3/3 PASS e diff --check limpo. Nenhum envio ou pagamento real foi executado por esta frente.


## Reabertura: requisitos explícitos de pagamento e paridade (30/09)

O fechamento anterior de 1.279 testes não cobria todos os detalhes visuais pedidos depois. O merge foi pausado. Esta rodada compara novamente o HTML original1j–1y; não transforma testes anteriores em evidência das mudanças novas.

| Recorte | Achado na reabertura | Delta implementado |
| --- | --- | --- |
| Etapas1/2/3 e revisão | Fluxo já existia, mas revisão vinha após dados; cartão selecionado deixava seção de pagamento visível na etapa3 | Revisão recebe/quando/pagamento precede perfil; dados, itens e totais ficam no mesmo cartão; seções ocultas preservam os mesmos iframes montados |
| Adicionar cartão | CTA de cobrança aparecia antes de confirmar os campos | CTA Adicionar cartão até confirmação; visitante e conta recebem o mesmo estado de prontidão; número/validade/CVV inválidos não habilitam confirmação |
| Cartão3D | Nome/bandeira/parcelas reagiam; cartão salvo ignorava metadados; ordem dos campos era diferente | Número→nome→validade/CVV; campos em cartões brancos; foco SDK vira o verso, blur/outro campo retorna; feedback de preenchimento somente por booleanos; salvo usa last4/validade autorizados pela API |
| Processamento | Painel genérico pouco fiel | Fundo escuro, ilustração de cartão/shimmer e progresso indeterminado; nunca completa uma cobrança por tempo |
| Banco1x | Aviso/link simples continuava renderizado após status terminal | Sheet com confirmação real, abrir banco e consultar; apenas challenge recebido e null/PENDING sem falha; PAID/EXPIRED/REFUNDED/REFUND_PENDING removem o desafio |
| Aprovado1y | PAID correto, avanço apenas manual | Confete e avanço após3s; interação/teclado/foco pausa para leitura; reduced-motion permanece manual; limpeza do timer e ação única |
| Pix1o | QR/cópia/expiração/consulta já ligados ao motor financeiro | Preservado: botão Já fiz pagamento somente consulta; aprovação depende de PAID do servidor |

Diferenças deliberadas do protótipo: PAN e CVV nunca são espelhados ou lidos pelo JavaScript da loja; validade de cartão novo continua mascarada, com progresso validado pelo SDK. Nome/bandeira/parcelas reagem; os últimos4/validade de cartão salvo são metadados da carteira. CPF do titular continua necessário pelo PSP. O produto não afirma que enviou push do banco nem oferece trocar para Pix enquanto há desfecho financeiro incerto. Nenhum timer do produto produz PAID.

A ampliação de mountSecureFields é exclusivamente um callback opcional dos eventos documentados validityChange/focus/blur/change. Só flags booleanas saem; payloads e mensagens do provedor não são armazenados nem exibidos. prepareCardPayment, createCardToken, snapshot, journal e idempotência permanecem intactos. Revisão independente e repin pertencem ao coordenador.

Fonte primária dos eventos: [Mercado Pago SDK Fields](https://github.com/mercadopago/sdk-js/blob/main/docs/fields.md). O teste lê um payload com getter de valor que lança erro para comprovar que o adaptador não toca nos dados do campo; depois de destroy nenhum feedback é entregue.

Verificação desta rodada: typecheck PASS; lote focado86/87, única falha no registro de camada CSS corrigida sem alterar a cascata; rerun CSS/contrato29/29 PASS. Testes funcionais novos passaram para visitante Adicionar→Pagar, confirmação somente com3campos válidos, foco CVV, tokenização zero ao confirmar apresentação, campos montados uma vez, 3DS terminal, consulta pendente sem aprovação e avanço PAID com pausa/cleanup. Revalidação visual do novo artefato e medição final são do coordenador; não há prova de PSP real nesta rodada.

Fixture3076: controle local /fixture/scenario com product=PAGE|SHEET, checkout=SINGLE|STEPS, challenge=on|off, payment=pending|paid, journey=EM_PREPARO|PRONTO|ENTREGUE e wallet=available. O desafio local abre uma página declaradamente simulada, sem banco, sem credencial e sem mudar o status. Somente o controle de servidor da fixture muda o estado financeiro. Foco/validade são emitidos individualmente pelos campos simulados. Todas as mutações permanecem locais.


### Ajustes encontrados pela prova CUA desta reabertura

O coordenador identificou um defeito funcional ao avançar Pagar→Revisar: o mesmo botão DOM passava de button para submit durante o evento de clique e a ação padrão tentava enviar, levando o foco direto ao aceite de privacidade. O clique de Continuar agora cancela a ação padrão antes de mudar o passo. Uma regressão com HTMLElement.click() verifica preventDefault, nenhum envio/erro de consentimento e scrollTop618→0; a grade também volta ao topo ao entrar/sair do cartão.

A frente3D usa duas colunas (Nome/Validade), conforme1v; parcelas continuam no formulário e no resumo real. Salvar cartão é um slot dentro do mesmo editor, antes do aviso compacto de segurança e da confirmação. Esse rearranjo não desmonta os campos seguros, não altera consentimento e não emite tokens. Os24 testes dirigidos de checkout/cartão/carteira passaram após esses ajustes. A prova CUA do rebuild subsequente pertence ao coordenador.

### Recibo do candidato após o retorno CUA

A suíte ampla desta reabertura registrou 1.279/1.282 PASS. As três falhas foram isoladas: (1) receipt-progress ainda procurava o antigo botão de 3DS e mantinha a consulta pendente para sempre, portanto o botão novo permanecia corretamente desabilitado; o teste passou a selecionar a ação no Sheet e devolver PENDING autoritativo antes do clique, mantendo todas as verificações de chave efêmera/URL; (2) refund-pending não tinha loader para a nova folha CSS importada pelo componente de banco e não chegava a executar; (3) tracking-table não fornecia matchMedia ao testar a apresentação de aprovado. Os três arquivos foram corrigidos apenas no ambiente de teste e reexecutados: 28/28 PASS. Este rerun não é somado como testes distintos nem apresentado como nova execução da suíte completa.

Build/typecheck do candidato final passaram. Os seis pins de pagamento e os três gates do artefato passaram (9/9): Home91.921 B Brotli Q11 / limite93.715; entrada+preloads116.895 B; total240.391 B / limite246.525. A medição inclui as alterações finais de checkout, frente3D, recibo de avaliação e CSS de produto; não houve novo aumento de orçamento.

Logs locais reproduzíveis nesta máquina:
- `C:/Users/Luiz/AppData/Local/Temp/mawall-menu-final-parity-full.log` — execução ampla e seus três achados.
- `C:/Users/Luiz/AppData/Local/Temp/mawall-payment-full-fixes.log` — os três arquivos reexecutados, 28/28.
- `C:/Users/Luiz/AppData/Local/Temp/mawall-menu-final-parity-build.log` — build e TypeScript.
- `C:/Users/Luiz/AppData/Local/Temp/mawall-menu-final-parity-artifact.log` — pins e artefato, 9/9.

A fixture local final gera token por pedido e conserva o mesmo token no replay da chave; o acompanhamento recebe itens/preços selecionados e um prazo explicitamente identificado como simulado. A avaliação recupera recibo com zero pontos, pois a fixture não credita bônus. Um produto local de foto única e vídeo indisponível permite verificar o fallback sem alterar o catálogo de produção. Os parâmetros de cenário ficam sob controle exclusivo do coordenador durante a prova CUA.

### Compactação final dos campos de cartão

A prova CUA em 320px confirmou a transição2→3 sem envio prematuro, grade no topo e largura sem overflow. O desafio bancário apareceu apenas quando a fixture o retornou; consultar manteve PENDING, e PAID autoritativo removeu o desafio, mostrou aprovado e avançou ao acompanhamento com os mesmos itens e total. A abertura externa da janela bancária não foi observada no IAB; a ponte e a chave efêmera continuam cobertas por teste, sem alegar homologação real do PSP.

A última alteração reduz somente o espaço visual dos campos: padding vertical8px, gap2px e rótulo sem margem herdada, preservando iframe46px e alvos de toque. As instruções completas de CPF/e-mail permanecem ligadas por aria-describedby; sua explicação visual é recolhível em Sobre os dados do titular. Titular e opcional continuam no rótulo. Não foram alterados mounts, eventos do SDK, tokens ou validação. Os25 testes afetados de cartão/carteira/cascata passaram (`C:/Users/Luiz/AppData/Local/Temp/mawall-card-compact-focused.log`). O build compacto e suas medidas finais são registrados pelo coordenador fora deste snapshot.
