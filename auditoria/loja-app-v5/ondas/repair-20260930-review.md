# Correções após uso real da Design

Em andamento em 30/09/2026. Este documento distingue a correção urgente já
publicada dos reparos de interface/conta ainda locais. Os recibos anteriores
da PR399 continuam históricos; não provam as mudanças aqui descritas.

## Erro 503 publicado

A PR401 corrigiu a identificação do protocolo em DTOs transformados: a
propriedade opcional `orderProtocol: undefined` não representa um chamador v5
incompatível. `null`, contexto indevido e versões incompatíveis continuam
recusados. Os 115 testes dirigidos exercitam também o pipeline HTTP real.

Runtime `0afce5fb0b301ddf0a731dc534109e071f308241`: sete deployments SUCCESS,
ready/version da API e versões dos dois frontends confirmados. Quatro sondas
do monitor mais o roster pós-retag saudáveis em 22:30 UTC. No navegador de
produção, CEP/número do endereço público do restaurante produziram taxa de
entrega de R$ 5,00. Isso é cotação real; nenhum pedido/cobrança foi enviado.

## Reparos visuais e administração

- Capa ocupa o hero inteiro. Modalidades precedem último pedido/pedido ativo.
- Mais pedidos mostra duas unidades e parte da seguinte; barras horizontais
  ficam ocultas sem remover rolagem. Categorias ficam abaixo do topo compacto.
- Endereço abre em painel sobre o checkout, preserva a sacola e retorna sem
  empilhar uma segunda entrada ao fechar. Privacidade é acessível por painel,
  com aceite explícito. Desfazer remoção aparece junto ao item.
- Crédito abre diretamente o formulário seguro. O resumo volta ao checkout;
  o editor permanece montado para preservar os iframes do provedor.
- Configuração guiada em cinco passos, opções avançadas recolhidas, progresso
  baseado nos quatro requisitos essenciais e funções opcionais identificadas.
  A navegação geral das configurações também é recolhível em celular.

Configuração real aplicada à Design: tema claro, três banners, seis stories,
quatro sugestões da sacola, categoria Pratos da casa em destaque, sete dias
11:00–23:00 e avaliações com nota pública após dez avaliações. O BEMVINDO10
existente mantém 30% e mínimo R$ 20; publicado como primeiro pedido/boas-vindas,
uma utilização por telefone, limite 200, validade 31/10/2026 23:59 local. Os textos
dos banners respeitam essas condições e os produtos realmente cadastrados.

## Conta preparada; SMS desligado

**Atualização posterior:** o usuário escolheu telefone + senha e e-mail de
recuperação. O texto sobre OTP abaixo descreve a preparação anterior, preservada
com a flag desligada. O candidato agora acrescenta Argon2id, conta única por
tenant/telefone, sessão opaca, confirmação de e-mail e recuperação por token
descartável; não afirma que telefone foi verificado. SMS continua OFF.

O acesso por senha usa uma flag independente, `PUBLIC_CUSTOMER_PASSWORD_LOGIN`,
com CAPTCHA real obrigatório. A variável foi preparada como `false` na API,
worker crítico, outbound, analytics e consumer com `--skip-deploys`, sem novo
deploy. O inventário e os manifests locais contêm as 20 capacidades.

## Comparação direta com o design autenticado

O canvas do link solicitado foi inspecionado novamente por CUA; não houve
importação pelo MCP Claude Design. O HTML versionado permanece fonte consultável,
e as medidas abaixo vieram do DOM renderizado no projeto original.

| Estado | Detalhe do design que orienta o reparo | Diferença/aceite pendente |
| --- | --- | --- |
| 1j, receber | Card branco, raio24px, padding18px; título Space Grotesk17/700; selo26px, gap10px. Modalidades em faixa papel, pill selecionada branca | O candidato antigo usava seleção preenchida pela marca e texto maior que quebrava a320px |
| 1j, entrega | Casa/Trabalho dentro do card, radio à esquerda, endereço/distância abaixo e `+ Novo endereço` tracejado | Ligar à agenda da conta e recotar filial; não entregar usando resumo mascarado |
| 1j, quando | Dois cartões separados: Agora/20–40min e Agendar/Escolha dia e hora | Remover o controle segmentado divergente |
| 1v–1w, cartão | Face3D com gradiente, marca d'água, chip, verso, campos brancos, validade/CVV lado a lado, parcelas e guardar cartão | Manter campos do PSP, PAN/CVV fora da aplicação; exibir somente metadados permitidos |
| 1n, revisão | Card4 com perfil/Alterar, itens, desconto, taxa e total | Conferir a hierarquia e evitar dados duplicados em blocos distantes |
| 1o, Pix | Badge expiração, valor grande, QR em card branco, código e botão preto, instruções numeradas, ação inferior e status do banco | Tempo/QR/status vêm do servidor; a ação consulta, não aprova pagamento |
| 1t, Clube | Cartão de pontos, progresso e recompensas reais, seguido de endereços/pagamentos/preferências | Resgate persistente ligado ao produto e conta; carteira em integração |

Capturas de referência: `reference-checkout-delivery.jpg`,
`reference-card-front.jpg`, `reference-pix.jpg` e medidas em
`reference-checkout-metrics.json`, sob `work/repair-public-proof/`.
O confronto a320px também registrou CTA antigo quebrando ação/valor em duas
linhas. Captura e teste unitário não substituem a reinspeção após rebuild.

### Reinspeção CUA do candidato reconstruído

Prévia local isolada, `127.0.0.1:3076`, viewport medido de320×740; respostas
de conta/CAPTCHA/pedidos são fixtures locais, sem SMS, e-mail ou cobrança.

- Checkout: título curto e CTA ação/valor sem quebra confirmados; tipografia do
  bloco17px/24,65px, raio24px e padding18px coincidem com a referência. Restam
  corrigir seleção dourada do modo (referência branca) e15px de largura perdidos
  para a barra do scrollport.
- Conta: login por telefone/senha, cadastro de Trabalho sem sacola, recarga e
  restauração de Casa/Trabalho confirmados na interface. O visitante ainda
  anunciava SMS incorretamente; correção encaminhada. O checkout precisa obter
  nome/telefone da própria conta ao restaurar, sem usar telefone mascarado.
- Entrega: seleção de Trabalho recuperou número/complemento e nova taxa deR$5.
  Achado: partir da home vazia terminava no checkout de0itens com taxa; retorno
  deve preservar origem. A lista de endereços deve preceder o formulário novo.
- Clube: resgate funcional tem revisão separada abaixo. Comparação visual
  encontrou pontos pequenos, progresso nativo fino e altura excessiva; ajustar
  número52px/unidade16px, barra8px e composição escura com destaque da marca.
- Stories: abertura, pausa, próximo mantendo pausa e CTA para o produto correto
  passaram. Árvore AX isolou o viewer; produto final Isca de tilápia,R$28.

Capturas locais: `candidate-checkout-1j-320-first.jpg`,
`candidate-account-club-320.jpg`, `candidate-story-paused-320.jpg`.
Referência adicional: `reference-account-club.jpg`. Não são provas de produção.

### Turnstile: configuração preparada, ativação ainda não provada

Usuário abriu a sessão Cloudflare e autorizou a configuração. Foi encontrado o
widget existente **MaWall Loja Publica - Checkout v5**, modoManaged, sem
pre-clearance, com `pedir.mawall.com.br` e
`storefront-production-aa20.up.railway.app`; nenhum widget duplicado foi criado.
O segredo existente foi capturado sem impressão e aceito pelo siteverify no
teste negativo controlado (`invalid-input-response`, sem `invalid-input-secret`).

As seis variáveis `PUBLIC_CHECKOUT_CAPTCHA_*` foram preparadas nos cinco
processos Railway com `--skip-deploys`; leitura posterior confirmou valores
coerentes, `SEND_IP=false`, SMS=false e senha=false. Nenhum processo foi
reiniciado por essa preparação. Faltam publicar o candidato e provar token real
no handler protegido e recusa de replay. Não confundir validação da chave com
validação ponta a ponta do CAPTCHA.

## Clube: fidelidade funcional adicionada

O resgate agora congela `Coupon.rewardProductId` junto da conta. A cotação exige
o produto na sacola e o envio recalcula o teto contra o preço base atual do
catálogo: uma unidade, sem adicionais nem entrega. Alterar a recompensa no painel
não troca o produto de um cupom já resgatado. FK composta impede produto de outra
filial; CHECK impede transformar o benefício em cupom público. Cupons comuns e
recompensas antigas sem esse campo preservam a regra anterior.

A Conta consulta pontos disponíveis e cupons privados no servidor, confirma
resgate e conserva a mesma chave de comando após resposta perdida/F5. Uma
resposta antiga não altera outra conta. Tokens de endereço agora carregam o
accountId autenticado; o reaproveitamento não cruza contas nem reutiliza uma
recompensa sobre uma sacola alterada.

Provas locais novas: 70 testes em três suítes de Clube/cupom/cotação, 7 do
componente/journal, 6 do inventário de capacidades; 4 cenários PostgreSQL16.15
com 290 migrações aplicadas (concorrência, vínculo produto/conta, mudança de preço,
catálogo e recusa de FK/check). Banco descartado e processo local encerrado.
Lint dirigido passou e isolamento público permaneceu com zero violações.
Essas provas ainda não são ativação do Clube nem compra real em produção.

## Preparação OTP anterior (histórico preservado)

A última instrução direta é **SMS desativado por enquanto**. Nenhum segredo
Twilio foi configurado e nenhuma mensagem foi enviada. Digitar telefone serve
ao perfil do aparelho e contato do pedido; não autentica nem importa histórico.

A conta preparada usa identidade canônica do servidor após OTP, restauração
por `/me`, histórico vinculado à conta e token opaco somente em sessionStorage.
Falha de restauração/expiração exige entrar, tentar novamente ou escolher
visitante. Respostas antigas de login/logout/ações não substituem conta nova.
O marcador de expiração persiste após F5 sem conter dados pessoais.

O adapter Verify é opt-in. O provider aprovado deve corresponder a telefone,
serviço, SID e canal da tentativa. Não existe fallback local de código Verify.
A migration aditiva conserva o provider LOCAL anterior; strict de API/workers
verifica migration/checksum, quatro colunas e CHECK antes de subir.

## Continuidade do pagamento: revisão das costuras

Autorização direta do dono em 30/09/2026: “quando eu disse pagamento congelado,
nao mexer eu quis dizer para nao mexer na função do pagamento para ele nao parar
de funcionar! ele precisa continuar funcionando”. A conta real foi solicitada
expressamente depois; sua ativação SMS está adiada, sem remover a preparação.

Revisão root do diff de App, api-customer, api-order-context e CardPaymentForm,
mais revisão independente do agente de administração:

- `sendFrozen` confere a identidade congelada antes/depois do CAPTCHA e envia
  prova da mesma conta; resposta401 tardia não expira uma sessão mais nova.
- `submit` barra restauração pendente, captura a identidade e a revalida antes
  de persistir; o snapshot autenticado acrescenta protocolo/contexto opaco.
- `recoverOrder` transporta a identidade da conta na consulta TABLE.
- Comando visitante conserva seu corpo/credencial mesmo após login. Retomada
  autenticada exige a mesma conta, nunca migra o comando para outra pessoa.
- Chave idempotente, journal durável, valores, cálculo, PSP, tokenização,
  tratamento de desfecho incerto e arquivos financeiros congelados preservados.
  Provas efêmeras de cartão/CAPTCHA/QR/Bearer não entram no journal.

Pins revisados após estabilização das três costuras (SHA-256, normalização LF):

| Bloco | Anterior | Revisado |
| --- | --- | --- |
| sendFrozen | `f785bd5e0da36640848409fc9647030a572706ceb9ca6e745449fe38f5d5add5` | `3c59cd38f049c88a770f97a081b85f880fd6acc2024c899b5c084d8ef988e648` |
| recoverOrder | `a1e96879848cf40b692536f7837b01be107bbd6a49110fa978efb5c1fe3f184a` | `c38947f0a36a0db261c59a75b8970e21c564c2f6dacf462dac812086f8439c26` |
| submit | `2edd727aff269e9ec226034fcaf9f07c485c1d4c5ecaed453e1bc817165a4cf5` | `96b2cf13ebf99a1b86e1a77f379fe2b3bae793d8cb11039d6eae0bf573630937` |

`completePlacement` conserva `0e23eb0621c997697ced3bd7f3fad1a05d05f209cb0784be1536e3f4a47f36fe`.
Os demais blocos/arquivos conservam seus pins. A aprovação abrange continuidade
funcional e identidade; não representa uma homologação de cobrança real.

## Evidências da etapa OTP anterior (histórico, não é o candidato final)

- API: 717 suítes/10.003 testes unitários, exit 0. Execução iniciou antes do delta
  strict; guard final 34 testes unitários e 34 integrações PostgreSQL em duas
  suítes, incluindo CLI real e negativas de ledger/colunas/CHECK. Build e
  typecheck da fonte final passaram. Provider SMS dessas provas é simulado.
- Painel: 3.837 testes completos, sem falhas/skips, build/PWA, TypeScript,
  lint e sete gates estáticos aprovados. Nenhum teto ou baseline ampliado.
- Revisão independente: 43 testes de conta/coordenador e 76 dirigidos do painel
  passaram. Root executou mais 45 testes de freeze/dispatch/transportes/sessão
  após revisar os pins, todos aprovados. Há sobreposição entre os conjuntos;
  as contagens não representam testes distintos somáveis.
- Conta nova do sistema: 40 invariantes em 40 chamadas HTTP reais contra
  PostgreSQL/Redis descartáveis passaram. Isso não é login OTP da loja nem SMS.
- CUA local 390/320 px: produto/observação, sacola, remover/desfazer, endereço em
  painel, cartão/editor/resumo, privacidade/Escape e envio simulado chegaram
  ao acompanhamento. A fixture inicial de tracking tinha total fixo R$ 30;
  portanto esse envio não certifica a igualdade de totais nem cobrança real.
- Browser Linux canônico e salão 3D não foram repetidos nesta revisão; a
  automação de interface desta sessão usa exclusivamente CUA. Não reutilizar
  o antigo 53/53 ou 25/25 como resultado deste candidato.
- TABLE piloto, SMS/Clube, CAPTCHA e compra real ainda têm limites próprios;
  não foram habilitados por existir código. R2 existente foi preservado.

Recibos/logs provisórios no workspace da conversa `work/repair-p0-release`,
`work/repair-public-proof`, `work/backend-verify-handoff.json` e
`work/repair-admin-preview-20260930`.

## Continuação: conta com senha, montador, Clube e carteira

A decisão posterior do usuário substituiu a entrada por telefone sem prova por
**telefone + senha, com e-mail para recuperação**. O SMS continua desligado.
O telefone é identificador único dentro do restaurante; não é apresentado como
posse verificada e não importa pedidos ou contatos por coincidência de número.

Na nova revisão CUA local, o montador confirmou G119,90 + maior metade28,80 +
acompanhamento6 =154,70; a terceira escolha substituiu a segunda e preservou o
maior adicional. Trocar para P produziu93,90. A sacola e a edição restauraram as
escolhas e mantiveram uma linha ao voltar para G154,70. O fixture não inclui
fotos dos sabores; isso limita a comparação visual da imagem circular.

O Clube mostrou150 pontos, confirmou resgate de100, ficou com50 e recuperou
o cupom privado apósF5. Conta e Clube dessas capturas usam servidor de fixture
local: não houve débito de pontos ou pedido na produção. O cartão de pontos
passou à tipografia52px, unidade16px e progresso8px da referência.

Achados de interface corrigidos e repetidos via CUA no candidato final: retorno
da sacola após editar, título de montador com prefixo repetido e endereço salvo
que exibia o formulário novo simultaneamente à lista. Selecionar Casa agora
retorna à home com o endereço escolhido e a sacola visível. Checkout em 320px
tem scrollWidth de 320px; nome e telefone da conta restaurada aparecem no resumo.
As capturas locais não representam publicação ou compra real.

Os testes de PostgreSQL16 da carteira e strict passaram25/25 com291 migrações;
os de preferências/Clube passaram36/36 e o programa pausado preservou recibos
em mais4/4. As provas usam PSP simulado. Os três contratos de configuração
atualizados para a capacidade de senha passaram124/124.

A revisão financeira independente exigiu impedir cartão salvo no protocolo
legado sem identidade autenticada, conservar a convergência de cobranças já
pagas antes de validar novamente o token e impedir que perfis pendentes de
limpeza bloqueiem os lotes seguintes. A carteira permanece uma capacidade
separada, desligada até prova controlada com o PSP. Cartão novo e Pix seguem
pelos mesmos mecanismos de cobrança e conciliação. Os pins financeiros foram
atualizados após a revisão descrita abaixo; não representam homologação de
cartão salvo em produção.

### Pins da extensão de carteira e cupom por produto

Root revisou a extensão final e a revisão independente conferiu identidade,
merchant, replay e limpeza. O contexto v5 e o dono do ticket são obrigatórios
antes do kernel no cartão salvo. No caminho de cobrança, PAID/SETTLED/FAILED
e valor já divergente convergem antes da consulta da carteira. A prova do PSP
determina customer, meio, issuer e e-mail; não há fallback do issuer nulo para
o informado pelo navegador. Valor, parcelas e chave são os da reserva. A
verificação adicional após reserva fica dentro do tratamento de resultado
incerto, sem declarar recusa de uma tentativa que talvez já tenha ocorrido.

| Proteção | Novo SHA-256 LF |
| --- | --- |
| API cobrarCartaoSeNecessario | `fa68b1c35b38ff50b5812a8d6d66efda321ae2cf1d3308faf398914ba4be9d7b` |
| API dto:card | `da274591ce9ee1784b1926ef5ebbec26eb611f43c0e5f7ffe82244bcba32ec3e` |
| Manifesto payments,46 arquivos | `c91900ce303df147c4ee6f538dc0a7499dfc31f5061bd35bbd1babcc607fdb5c` |
| Menu submit | `3528b62c315aef644b813b659bc67dff3ec62cbe5ee27918fc660519d5fd3c91` |
| Menu api:payment-types | `96b4699fe5cc6404decd823ad864f111752518b2e5514698d7dbc5b262f23220` |

O primeiro pin anterior da tabela submit é histórico. Este novo delta adiciona
somente itens à cotação do cupom de produto. O DTO/tipo do cartão acrescenta
savedCardId opcional; PAN/CVV continuam em campos seguros do PSP. O manifesto
acrescenta o cliente de carteira e a passagem opcional de customer comprovado.
Os demais pins permanecem. FreezeAPI23/23 e freezeMenu6/6 passaram após revisão.

A carteira exige consentimento explícito. O token de salvar é distinto do token
de cobrar; uma resposta incerta ao salvar não começa a cobrança. A exclusão
mantém a referência do PSP até confirmar sua remoção. A purga rotaciona lotes
de100 para que uma referência pendente não bloqueie as seguintes. Continua
pendente a reconciliação externa de create sem ID confirmado; essa limitação
e a prova real do PSP impedem ativar a carteira neste rollout.

### Fechamento local do candidato — 30/09, 21h30

- Loja: suíte final **1.279/1.279**, sem skips; build, typecheck, três gates de
  artefato e seis pins financeiros passaram. Home91.839B/93.715B; total238.499B/
  246.525B Brotli. O ajuste do teto total foi revisado por escopo adicional de
  conta/senha/Clube/carteira; a entrada e o carregamento sob demanda preservam
  seus limites. Ver `apps/menu/DESIGN-PARITY-REPAIR.md`.
- Painel: build, typecheck, lint, i18n, tokens, design, acessibilidade, bundle e
  segredos passaram. Suíte ampla3.838/3.839; o seletor antigo do único teste
  vermelho foi corrigido e a suíte afetada passou21/21. Normalização da nova
  capacidade22/22 e paridade API/painel2/2 passaram depois.
- API unitária:720suítes,711verdes e nove inicialmente vermelhas. Os nove
  arquivos estão cobertos por reruns verdes: quatro no lote151, três no lote124,
  freeze23 e catálogo2. Estes lotes se sobrepõem a outros testes; não somar
  seus números como cobertura distinta. Build/typecheck finais passaram.
- PostgreSQL16:291migrações aplicadas,144suítes/1.144testes. Resultado amplo:
  142suítes e1.141testes verdes; três falhas temporais em dois arquivos. Em
  cluster novo, as duas suítes completas passaram17/17 em26,48s, com as mesmas
  50requisições concorrentes, timeout5000ms e asserções. Nenhum limite foi
  elevado. Ambos os bancos descartáveis foram encerrados.
- Isolamento:190modelos,90relações compostas e177constraints; vitrine85arquivos/
  335queries/zero violações,32autotestes. Registro867specs em sete suítes e
  compilação876specs passaram, assim como os contratos de deploy e capacidades.
- CUA final: seletor de endereços sem formulário aberto, retorno à home com
  sacola, edição e retorno do montador, checkout320px sem overflow, conta
  restaurada, cartão com título antes dos chips e editor seguro preservado ao
  marcar Salvar. Pix local continuou pendente em Já fiz o pagamento; somente a
  resposta PAID da fixture abriu1y e levou ao acompanhamento com os mesmos
  R$177,70. O painel final mostrou os cinco passos e a orientação do montador.

As capturas `final-*.png` estão em `work/repair-public-proof` no workspace da
conversa. Não houve cobrança, criação de cartão, SMS ou e-mail real nessas
provas. Lint amplo final da API e SAST/varredura de segredos do index ainda
estão em fechamento neste carimbo; não usar este texto como recibo de merge
ou de publicação. O gate histórico53/53 não foi reaproveitado como prova deste
candidato, nem foram repetidas automações de navegador fora do CUA.

### Revisão adicional de acompanhamento, avaliação e bônus — 30/09, 22h05

Esta seção registra o delta pedido depois do fechamento local acima; os recibos
anteriores continuam históricos, sem implicar merge ou publicação deste delta.

- Acompanhamento: mantidos status, sequência de etapas, previsão, itens e total
  provenientes do pedido. O controle de avisos usa a preferência local já
  persistida pela loja e informa que funciona enquanto a loja estiver aberta
  nesse navegador. Não promete push, SMS ou WhatsApp. O aviso temporário pausa
  enquanto recebe foco de teclado ou hover e continua oculto sob diálogo ou
  pagamento. Nenhum aviso passa a gerar uma cobrança ou uma ação no pedido.
- Avaliação: a tela recupera as estrelas realmente gravadas após reabertura,
  conserva chave e corpo da tentativa incerta e acomoda o rodapé no fluxo quando
  teclado/texto ampliado reduz o espaço. Não anuncia um bônus fixo antecipado.
  A comparação CUA conduzida pelo root confirmou cinco estrelas, agradecimento
  e as mesmas cinco estrelas após recarregar, em fixture local sem pontos.
- Revisão independente do catálogo: a soma do badge inclui as configurações
  distintas do produto e permanece visível com a loja fechada. Foi encontrado
  um P2 no recorte arredondado da página: a margem negativa do conteúdo podia
  cobrir o botão de vídeo de um produto com uma foto e o aviso de falha de vídeo.
  O root ampliou a exceção de margem para `.shop-product-media__play` e
  `.shop-field__hint`; os controles e avisos conservam sua área visível.
- Bônus real: foi encontrada uma falha no caminho anterior: a avaliação podia
  confirmar antes de uma falha isolada no crédito, sem reconciliador posterior.
  Agora avaliação, agregado da filial, lançamento EARN_REVIEW e saldo usam a
  mesma transação. A ordem é trava consultiva da conta, trava de linha da conta,
  avaliação/agregado e crédito. Falha técnica reverte os quatro efeitos; o
  retry não cria duas avaliações nem dois créditos. Ausência de conta/programa,
  programa desligado e teto diário continuam produzindo zero conforme a regra.
- Recibo: GET com `receipt=points` e replay recuperam exclusivamente os pontos
  já registrados para aquela avaliação, ticket, filial, tenant e conta. Não
  consultam a regra atual para inventar crédito retroativo, nem expõem saldo,
  identidade ou comentário. O GET sem opt-in conserva o formato antigo
  `{rating}`, permitindo publicar API antes do menu. Avaliação histórica sem
  lançamento comprovado continua com zero; não foi criada migração ou dívida
  retroativa baseada na configuração atual.
- Concorrência com anonimização: a revisão independente alinhou a exclusão à
  mesma ordem de locks antes de ler saldo/PII. O crédito revalida `erasedAt`
  depois de esperar a trava. Uma exclusão que venceu não pode ser seguida por
  um crédito que ressuscite o saldo; o débito de exclusão corresponde ao saldo
  já confirmado, inclusive quando havia uma escrita concorrente.

Provas deste delta:

| Prova local | Resultado e recibo no workspace da conversa |
| --- | --- |
| API revisão/recibo/Clube, três suítes unitárias | 61/61; `work/repair-final-release/review-bonus-final-unit.log` |
| Menu avaliação, retry, avisos e parser | 13/13; `work/repair-final-release/review-bonus-menu.log` |
| Typecheck do menu | PASS; `work/repair-final-release/review-bonus-menu-typecheck.log` |
| ESLint dos seis arquivos API desta frente | PASS, exit 0; `work/repair-final-release/review-bonus-lint.log` |
| Isolamento público | 338 queries, zero violações e 32 autotestes; `work/repair-final-release/review-bonus-isolation.log` |
| PostgreSQL 16 real, três suítes completas | 43/43 em 36,032s: conta32, Clube8 e anonimização3; `work/review-bonus-erasure-postgres-rerun.log` e `.json` |

As quatro provas novas do Clube incluem falha depois do INSERT no ledger e do
incremento do saldo (rollback também da avaliação/agregado), retry/reabertura
com configuração posterior alterada, dois pools concorrentes e os casos de
programa desligado/teto diário. A resposta recuperada mostra o crédito original,
sem uma segunda escrita. A primeira execução combinada encontrou barreiras de
fixture desatualizadas e consultas de diagnóstico sem escopo; foram corrigidas
as fixtures, preservando asserções e timeouts. O rerun aplicou 291 migrações e
encerrou banco e cluster com exit 0. Não houve SMS, e-mail, cobrança ou mutação
de produção. SAST e demais provas do snapshot anterior devem ser atualizados
para o index final antes do merge.
### Conferência final dos detalhes pedidos — 30/09, 22h

Esta seção complementa os recibos anteriores, sem tratá-los como execução do
novo delta. O merge ficou retido durante a comparação adicional com o HTML.

- Produto e sacola: quantidade consolidada entre destaque/categoria, inclusive
  variantes com observações; teste real do hook percorre adicionar, editar,
  remover e desfazer. PAGE/SHEET conferidos em CUA. O botão de vídeo ficou
  integralmente acessível (sobreposição medida: zero); a mensagem de falha
  terminou antes do início do conteúdo. Galeria/vídeo não recebem a
  sobreposição decorativa reservada à foto simples.
- Checkout: corrigido envio nativo indevido no clique Pagar→Revisar. CUA no
  build final comprovou etapa3 sem envio, sem erro antecipado de privacidade,
  scrollTop0 e scrollWidth320/clientWidth320. Revisão independente aprovou
  preventDefault, reset do scroll e preservação dos campos seguros montados.
- Cartão: confirmação depende da validade dos três campos e do documento;
  CVV por foco vira a ilustração e outro campo retorna à frente. Nome e
  bandeira reagem, enquanto PAN/CVV/validade novos permanecem protegidos no
  PSP. Frente com duas colunas e formulário com informações auxiliares
  compactadas. Não se afirma espelhamento de dados que o SDK não expõe.
- 3DS/aprovação: sheet surgiu apenas com challenge da fixture. Consultar
  manteve PENDING; PAID do servidor local removeu o desafio, mostrou aprovado
  e levou ao acompanhamento, preservando dois itens e R$22. Outro fluxo
  também preservou R$101. A abertura da janela bancária não foi certificada
  no IAB, que não expôs uma nova aba após o gesto; os testes de ponte/chave
  opaca passaram. Isso não é prova de autenticação ou cobrança real no PSP.
- Acompanhamento: mudanças PRONTO/ENTREGUE refletidas no navegador, aviso
  local de entrega e avaliação liberada. Envio5/5 e recarga preservaram as
  estrelas. Avisos dependem desta loja aberta no navegador; não representam
  push com aplicativo fechado. O crédito atômico e sua reconsulta são
  comprovados pelos testes API/PG descritos nesta revisão.
- Loja: execução ampla adicional1.279/1.282. Três incompatibilidades de
  harness (seletor/polling antigo, loaderCSS, matchMedia ausente) corrigidas;
  os três arquivos afetados passaram28/28. Não se apresenta a execução
  inicial como integralmente verde. Build/typecheck e pins/orçamento9/9
  passaram; ajuste final de espaçamento passou25 testes dirigidos.
- API: lint canônico final exit0, dívida880 preservada, sem elevar tetos.
  Typecheck/build, lint focado, registro868specs, compilação880specs e guard
  de queries por tenant passaram. PG16 adicional43/43 e descarte do cluster
  concluídos; recibos antigos de falhas de harness preservados.
- Pin adicional do adaptador seguro, após revisão independente56/56:
  `2736ce36a06896a9eed47f162c374bc3fa1ccd344c4745064e357419839c76e5`.
  O callback acrescenta apenas estado de foco/validade/edição, sem acesso ao
  valor PCI ou alteração da rotina de tokenização.

Capturas `detail-*.png` e recibos de lint/PG estão no workspace da conversa,
em `work/repair-public-proof` e `work/repair-final-release`. Dados e pagamentos
de CUA são fictícios e locais. SMS, mesa piloto e carteira permanecem
desligados; o schema preparado não é ativação. Segurança do index e publicação
têm recibos posteriores próprios: este texto não afirma merge ou deploy.

## Correções após o merge #402 — 30/09, 22h

O merge `0a7dcd073a73197028dad59885eab7f3a39df226` foi publicado no Git,
mas seus cinco deployments de backend falharam na inicialização. Migrações,
preflight de configuração e schema passaram antes da falha. Loja e painel
permaneceram pausados na promoção; os dois continuavam servindo `0afce5fb`,
e a API anterior respondia readiness200. Falha e recibos foram preservados.

Causa reproduzida com o mesmo fingerprint de produção: `validateEnv` converte
`PUBLIC_CHECKOUT_CAPTCHA_TIMEOUT_MS` para número, enquanto o leitor do CAPTCHA
chamava `.trim()` esperando texto. O leitor agora aceita os tipos escalares
validados; provider, segredo, sitekey e hosts continuam exclusivamente
textuais e falham fechados. Não houve mudança de variáveis, migração, SMS ou
rotina financeira. Testes pertinentes61/61, revisão independente58/58,
compilação/typecheck/lint e prova do dist pelo Nest passaram; ausência de
token foi recusada sem rede. O novo rollout ainda requer prova de sucesso.

A pedido do usuário, os inputs da loja e de suas configurações passaram a
usar um único contorno de foco. CUA verificou nome do titular com erro,
busca, telefone, campo simples, slug e número; erros e teclado permanecem
visíveis. O slug precisou de um ajuste adicional de especificidade, confirmado
no navegador após recompilar. Build de ambos os frontends e gates afetados
passaram. A lógica dos campos seguros não mudou.

Também foi identificada a barra de endereço atravessando o formulário da
gaveta. A folha agora pertence à tela de endereço; campos rolam em uma área
própria e o rodapé ocupa uma linha reservada. A reserva antiga de padding da
página, responsável por88px sob a barra, foi removida no contexto da gaveta.
A conferência visual final deste ajuste e os recibos da publicação ficam no
workspace da conversa, separados dos testes e da prova local.

A observação posterior do navegador encontrou a aba de confirmação bancária
local, explicitamente marcada como simulação. Isso corrige a limitação de
inventário anotada acima; não é homologação de ACS/PSP ou cobrança real.
