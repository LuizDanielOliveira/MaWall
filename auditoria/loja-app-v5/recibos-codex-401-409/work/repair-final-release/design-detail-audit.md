# Conferência adicional solicitada pelo usuário

30/09/2026, depois do fechamento dos gates locais. O usuário pediu confirmação
explícita das telas e animações de pagamento, acompanhamento/avaliação e dos
produtos. O merge foi retido para conferir e corrigir esses detalhes. Os
recibos anteriores continuam válidos para seus snapshots; não representam o
novo delta visual que está sendo preparado.

## Achados concretos

- Produto PAGE e SHEET já existiam, configuráveis no painel. A folha tinha o
  cabeçalho absoluto sem um painel posicionado, e não reproduzia a sobreposição
  arredondada sobre a imagem. Correção restrita ao produto; galeria e vídeo não
  podem ficar cobertos pela sobreposição.
- Badge de quantidade herdava texto `N no pedido`, quebra de linha e geometria
  de versão anterior. Foto dos destaques também perdia a regra de largura para
  a regra genérica mais específica. Ajustados `N na sacola`, linha única,
  contraste em tinta, fotografia completa e separação do botão de adicionar.
- Contagem: teste usa o hook real de sacola e MenuScreen, com o mesmo produto
  no destaque e categoria; verifica adicionar, dois toques, configuração
  diferente, editar quantidade, remover, desfazer e esvaziar. 24/24 na suíte
  de experiência de produto; gates CSS/contrato e comportamento anteriores
  passaram 36/36. Prova geométrica CUA do novo build ainda pendente.
- Checkout em três etapas e revisão já existiam. A auditoria adicional do
  cartão encontrou confirmação sem validade de todos os campos seguros,
  metadados de cartão salvo não projetados e ordem dos campos diferente do
  design. O agente de loja está corrigindo, preservando PAN/CVV no PSP.
- Backend de cartão já usa 3DS optional e só aprova por estado real do PSP.
  Challenge é efêmero e contém URL/creq para iframe seguro; cliente precisa
  ocultá-lo após estados terminais e mostrar o tratamento visual correto.
- Acompanhamento/avaliação já usam status e elegibilidade reais. Falta conferir
  posição e apresentação da notificação no acompanhamento; nenhum estado de
  entrega/pagamento ou crédito de pontos será simulado no produto.

## Estado de publicação

Nenhum commit/PR/merge/deploy deste lote adicional. Flag de senha foi preparada
com `--skip-deploys` e lida de volta como true nos cinco processos; SMS, mesa
e carteira continuam false por configuração/default. Este preparo é
control-plane e ainda não prova recarga dos processos. Recibo:
`password-activation-prepared.json`.

O lint canônico da API encerrou exit0 com dívida880 e sem elevar tetos.
Semgrep cobriu174 arquivos JS/TS do index anterior, sem achados/erros. Os seis
achados não verificados do TruffleHog correspondem exatamente ao ID público
Railway na documentação, classificados por hash; sem credencial encontrada.
Os deltas novos exigem gates afetados e revisão do snapshot antes do merge.

## Reabertura: resultados posteriores

- CUA no build intermediário, 390x844: destaque e categoria mostraram a mesma
  quantidade; mais dois itens configurados elevaram a sacola de R$17 para
  R$101. PAGE e SHEET conferidos visualmente, sem colisão entre foto,
  cabeçalho, conteúdo e rodapé. Capturas `detail-quantity-390.png`,
  `detail-product-page-390.png` e `detail-product-sheet-390.png`.
- Cartão: os três campos da fixture segura receberam somente `TESTE`. Focar
  CVV virou a ilustração; focar CPF voltou a frente. Confirmar permaneceu
  bloqueado até os campos válidos e o documento de teste. Nenhum dado real
  de cartão foi inserido. A aplicação recebe estado de validade/foco/edição,
  não PAN/CVV dos iframes. Revisão independente:56/56 PASS.
- CUA encontrou submissão implícita ao mudar da etapa2 para3: o botão mudava
  para submit durante o mesmo clique. Corrigido com preventDefault e reset
  do scrollport na mudança de etapa/cartão; regressão usa HTMLElement.click
  real e verifica ausência de submissão e scroll618→0. 24/24 PASS; repetir
  no build final.
- Aprovação fictícia: somente a mudança do servidor local PENDING→PAID abriu
  Pagamento aprovado, totalR$101, confetes e avanço automático para o mesmo
  acompanhamento. PRONTO também atualizou a jornada. Isso não é homologação
  de uma cobrança ou autenticação bancária real.
- A ausência inicial do sheet bancário foi diagnosticada como interferência
  no controle da fixture: outro agente havia redefinido challenge=off.
  Nenhuma conclusão de defeito do produto foi tirada desse cenário inválido.
  Nova ordem com challenge=on e fonte final ainda deve ser conferida.
- Pin de card-tokenization atualizado após revisão independente, mantendo
  a rotina de tokenização:2736ce36a06896a9eed47f162c374bc3fa1ccd344c4745064e357419839c76e5.
  Gate de congelamento6/6 PASS. Build intermediário e orçamento3/3 PASS:
  Home91863, entrada+preloads116817, total240215 bytesBrotli.
- Avaliação agora grava review/agregado/bônus em uma transação. GET antigo
  mantém contrato fechado; novo opt-in receipt=points retorna delta real do
  ledger, inclusive ao reabrir. Não promete o bônus configurado antes de
  conferir regras/teto diário.61 API+13menu PASS; prova concorrente PG em curso.
- Anonimização passa a serializar contra crédito de pontos antes de ler o
  saldo.37 unitários PASS. Primeira prova PG teve40/43 por três problemas de
  barreira/sondagem no harness; preservada e repetida com os testes corrigidos,
  sem relaxar timeout, concorrência ou guard de tenant.

Nenhum dos resultados acima altera o estado de publicação: sem novo commit,
PR, merge ou deploy. Fonte final, CUA final, segurança do novo index e rollout
continuam pendentes.

## Fechamento da reabertura — 22h20

CUA final comprovou revisão2→3 sem envio antecipado e scrollTop0; largura320
com scrollWidth320; sheet bancário no cenário correto, consulta aindaPENDING,
PAID→aprovado→acompanhamento com dois itens/R$22 e sem desafio residual. A
janela externa não apareceu no inventário do IAB depois do gesto; não se
afirma homologação da janela/banco real. Vídeo teve overlap0, e a mensagem de
falha terminou14px antes do conteúdo. Último formulário compacto: campos de
82,89–83,27px, editor288px/scrollWidth288 em viewport320. Captura
`detail-card-compact-final-320.png`; nenhuma credencial real inserida.

Fonte congelada, revisão independente do P1/slots aprovada. Build/typecheck,
pins/orçamento9/9 PASS. Home91870, entrada+preloads116844, total240374 Brotli.
Suíte ampla adicional1279/1282 com três incompatibilidades de harness e
rerun dos arquivos afetados28/28; compactação25/25. API PG43/43, lint canônico
exit0/dívida880, registro868 e compilação880specs PASS.

Index226 arquivos antes do commit. Manifesto
exclui349 arquivos históricos/rootlock alheio. Semgrep197/197 fontesJS/TS,
zero achados/erros e canários positivos/negativos válidos. TruffleHog seis
ocorrências do mesmo ID públicoRailway na linha385 do CONTINUAR, todas
classificadas por hash/contexto, nenhuma credencial. Snapshot
`68146b2fd26f8bcdace2033d4cebe965fb0c74752bc096e85b772e3205f7b5e1`,
fonte/index sem divergência. A pasta `security-staged-final3` conserva apenas
a proposta anterior ao ajuste de uma linha em branco final da documentação;
o scan efetivo completo é `security-staged-final4`.

Com isso, implementação e gates locais estão liberados para commit/PR/merge.
Esta conclusão continua separada das provas de deploy e do PSP real.

## Merge e início da publicação — 22h22

PR #402 mesclado em 2026-10-01T01:22:08Z. Main e checkout
feat/loja-app-v5 estão em 0a7dcd073a73197028dad59885eab7f3a39df226.
Commit de implementação fad1d80fc9652ab6aca2137a601df30696817f8a;
manifesto conferido contra os blobs desse commit: 226 arquivos, PASS.
O diff completo do PR frente à main anterior contém 251 arquivos,
13.561 adições e 1.035 remoções. Os 349 arquivos locais históricos
excluídos continuam preservados, sem alterações versionadas pendentes.

Os autodeploys da loja e do painel foram pausados com baseline próprio;
restaurar ambos ao final. API e quatro workers publicam o SHA de merge.
A promoção dos frontends exige primeiro SUCCESS e prova strict do schema
nos cinco processos. Este registro não presume a conclusão da publicação.
GitHub registrou duas execuções startup_failure, sem evidência de CI remoto
aprovado; não houve dispatch ou retry de Actions.

Observação posterior da prova local: a aba de confirmação bancária apareceu
no inventário do navegador e foi lida. Ela declara explicitamente que é
simulação local, que nenhum banco foi chamado e que só o servidor de teste
pode mudar PENDING para PAID. Captura detail-bank-popup-observed.png.
Isso confirma a abertura local da janela; não homologa ACS/PSP real.

## Correção posterior de foco — prova local

Pedido do usuário: remover a segunda borda ao selecionar inputs.
Dois arquivos CSS alterados, sem tocar SDK/tokenização: shop-accessibility.css
(loja) e storefront-v5-blocks.css (configurações). Campos compostos desenham
um único contorno no wrapper; o controle interno fica sem outline/shadow.
Foco de teclado, erro e forced-colors continuam disponíveis.

CUA confirmou nome do titular com erro: input outline:none/box-shadow:none,
wrapper outline3px vermelho; busca e telefone: apenas wrapper outline3px.
No painel, campo simples com outline2px e shadow:none. A primeira conferência
de slug encontrou especificidade excessiva no seletor geral e contorno
interno residual. Corrigido com :not único, recompilado e repetido: slug e
número ambos input outline:none/shadow:none, wrapper outline2px/shadow:none.
Capturas single-focus-card-error.png, single-focus-admin.png e
single-focus-admin-slug-final.png em work/repair-public-proof.

Menu: CSS/acessibilidade/pins35/35, build/TS PASS, orçamento3/3;
Home92133 B, entrada+preloads117107 B, total240700 B. Painel: build completo
incluindo PWA PASS; acessibilidade68/68, design19/19, tokens/bundle PASS.
Esta correção ainda não foi commitada/publicada neste registro.

## Falha de rollout detectada — 22h33

Novo deployment0a7dcd07 falhou na inicialização de API/analytics/Kafka.
Frontends seguem pausados no baseline0afce5fb, que responde200 nas duas
version.json. API/health/ready também responde200/statusok. Os logs iniciais
mostram migrations aplicadas e preflight de config/schema PASS; diagnóstico
do erro posterior de bootstrap em andamento. Nenhum redeploy automático
manual foi disparado e os resultados de falha permanecem preservados.
