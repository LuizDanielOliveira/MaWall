# Divulgação: cardápio e campanhas

Implementação de 26/10/2026, na branch `codex/marketing-studio`. A área fica em
`/app/marketing`, no menu de gestão, e tem uma entrada pela Sinapse. O trabalho
principal funciona sem créditos de IA; apenas o refinamento editorial opcional
usa o provedor configurado na Sinapse.

## Para o dono da loja

1. Abra **Divulgação** e escolha uma intenção: destacar um produto, divulgar um
   cupom, movimentar um horário, apresentar uma novidade, mostrar um combo ou
   convidar o cliente a voltar.
2. Escolha um produto já cadastrado. Preço e condições vêm do cardápio da filial.
   Combos precisam existir no cadastro; promoção utiliza um cupom real elegível.
3. Confira canal, tom, período e observações. Salve o rascunho. A quantidade
   informada serve para planejamento: não reserva estoque nem limita o checkout.
4. Revise textos, preço, condições e a arte. Marque a revisão e prepare o kit.
5. Escolha composição e formato. Baixe PNG para Story, Quadrado, Retrato ou Banner, copie
   legenda, mensagem e link, e publique pelo canal que você utiliza.
6. Em **Meus kits**, retome, duplique ou arquive. **Resultados** mostra pedidos
   associados ao link quando sua conta tem permissão para consultar relatórios.

Salvar ou preparar o kit não publica em redes sociais, não envia mensagens e não
compra anúncios. Confira a disponibilidade do produto antes de divulgar. Artes
já baixadas não podem ser recolhidas pelo sistema quando o cardápio muda.

### Escolher e ajustar a arte

A etapa do kit abre uma bancada com a prévia e os comandos de exportação ao
lado do painel **Modelos / Ajustes / Textos**. O cabeçalho reúne nome, status,
preço e os caminhos para Meus kits e uma nova criação. A revisão dos fatos
comerciais continua obrigatória antes de liberar o uso do kit. Em **Textos**,
**Ajustar conteúdo** leva diretamente a produto, canal, tom e condições.

No desktop, a bancada usa a altura disponível depois do cabeçalho do aplicativo:
formatos e exportação ficam no painel da prévia, e a biblioteca tem rolagem
própria. Avisos expandidos e janelas baixas podem exigir rolagem local para manter
todo o conteúdo acessível. No celular, tocar em **Modelos / Ajustes / Textos**
revela o painel escolhido; **Ver arte** retorna à prévia. Esses movimentos não
rolam a página externa e respeitam movimento reduzido. Em **Textos**, alterne
entre legenda e mensagem curta; link e refinamento opcional ficam recolhidos.

Na escolha do produto, uma busca sem resultados pode ser limpa no próprio fluxo.
**Salvar e ver arte** salva o rascunho e abre a bancada; o botão não aprova nem
publica o material.

As 36 composições pertencem a quatro famílias: editorial, fotográfica, gráfica e
tipográfica. A biblioteca oferece sugestões conforme a intenção da divulgação
e permite explorar o restante. As miniaturas são renderizadas pelo mesmo motor
da arte final: não são imagens genéricas de modelos.

Story tem 1080 × 1920 pixels; Quadrado, 1080 × 1080; Retrato, 1080 × 1350;
Banner, 1200 × 628. O formato
altera a composição, preservando nome da loja, texto, preço, condições e o QR
quando houver um link liberado. A paleta é independente do tema claro/escuro do
painel. Há seis paletas; **Cores do modelo** recupera a combinação indicada para
a composição. Ajustar o foco da foto muda o enquadramento da imagem cadastrada,
sem alterar o produto ou gerar outra fotografia. A opção **Incluir QR code na
arte** pode ser desligada; o link continua disponível em **Textos**. O QR
só aparece quando existe um link aprovado, mesmo que a opção esteja marcada.

**Para este kit** mostra três sugestões com miniaturas reais e um motivo curto.
São regras locais de composição: consideram intenção, existência de foto,
formato, comprimento do título e condições. As três direções dão destaque ao
produto, à leitura do preço ou à mensagem, com curadoria por proporção e
preferência por famílias e molduras diferentes. Uma alternativa sem foto usa
composições preparadas para texto e formas. Não usam créditos, não preveem vendas e não
garantem que o conteúdo caiba; a prévia continua verificando a leitura. Aplicar
uma sugestão troca modelo e paleta juntos. Em **Todos** e **Favoritos**, escolher
outro modelo preserva a paleta personalizada.

**Desfazer / Refazer** guarda até 30 passos visuais nesta sessão. Movimentos
do mesmo gesto de enquadramento formam um único passo; outro arraste e o comando
de centralizar ficam em passos independentes. Esse histórico nunca contém
preços, mensagens, fotos, credenciais ou aprovações comerciais; trocar a campanha
reinicia o histórico. **Ampliar prévia** abre a mesma imagem válida em um diálogo,
com Escape e retorno de foco, sem solicitar outra renderização.

A estrela guarda apenas IDs genéricos dos modelos favoritos neste navegador.
Se o armazenamento estiver bloqueado, a seleção continua disponível na visita e
a tela informa a limitação. As transições de painel, seleção e revelação da arte
respeitam a preferência do dispositivo por movimento reduzido.

Sem foto, a alternativa tipográfica usa o conteúdo real do kit. Uma imagem
inacessível não é substituída silenciosamente. Quando o texto excede a área
legível, o editor informa a falha; não corta condições para permitir o download.
As escolhas visuais do kit ficam nesta sessão do editor e não representam uma
nova versão persistida da campanha no servidor; os favoritos são a exceção local
descrita acima. Falha no carregamento de fontes tem prazo de 12 segundos e uma
mensagem de nova tentativa, sem substituir silenciosamente a tipografia.

### Trazer um cardápio existente

Use **Trazer meu cardápio** para colar texto, abrir CSV ou ler uma foto PNG, JPEG
ou WebP. A leitura de imagem ocorre no próprio navegador. O modelo de português
é baixado da mesma origem do sistema somente quando a leitura é solicitada.

Confira cada linha: nome, categoria e preço. Valores ambíguos, itens repetidos e
linhas sem preço exigem revisão. A importação monetária aceita BRL; outras moedas
ficam bloqueadas para não reinterpretar reais como valores de outra moeda.
Pizza com tamanhos, sabores e adicionais precisa de configuração posterior.

Os produtos importados ficam **inativos e indisponíveis**. Use **Conferir e ativar
no Cardápio** para completar fotos, ingredientes, adicionais e disponibilidade.
Uma falha de rede permite retomar a tentativa com a mesma chave, sem criar outra
operação. Se o navegador não puder guardar esse registro, o envio é bloqueado
antes de criar produtos.

Limites iniciais da leitura: uma imagem, 8 MiB, 12 milhões de pixels e 90 segundos.
PDF não é aceito neste fluxo; exporte sua página como imagem. OCR pode errar e
nunca publica automaticamente o que reconheceu.

Tipo, tamanho e dimensões do cabeçalho são verificados antes de criar a URL da
prévia, para que o próprio elemento de imagem não decodifique um arquivo já
recusado pelo OCR. Cancelamento, troca de arquivo ou de autorização invalidam
inspeções pendentes; uma falha de reconhecimento remove e revoga a prévia.

O registro de tentativas usa uma identidade persistente por operador, tenant e
filial. No suporte, também distingue sessão, ator e sujeito. Renovação do token
e recarga não mudam essa identidade. As chaves antigas sem ator não são
reutilizadas, porque não permitem comprovar a qual operador pertenciam.

### Quando a Sinapse estiver disponível

**Refinar com a Sinapse** solicita uma sugestão editorial. Sem saldo, com o
recurso desligado, resposta inválida ou falha do provedor, o kit básico continua
utilizável. Uma sugestão bem-sucedida volta para rascunho e exige nova revisão.
Os filtros de texto não são prova de veracidade: confira qualquer alegação
antes de aprovar. Preços, janelas e condições são compostos separadamente pelo
servidor a partir dos cadastros.

**Conversar sobre esta divulgação** abre a Sinapse e acrescenta o contexto do
kit ao rascunho, preservando texto já digitado. Esse caminho não envia uma
mensagem nem consome créditos automaticamente. O contexto fica apenas em
memória, é consumido uma vez e não atravessa mudanças de identidade,
autorização ou sessão. Uma resposta em andamento não é interrompida.

## Contratos de segurança e operação

- Acesso: `branch.manage` e `product.view`. Importar exige também
  `product.manage`; consultar resultados exige `report.view`.
- Campanhas, produtos e cupons são restritos ao tenant e à filial. Relações
  compostas no PostgreSQL reforçam esse isolamento.
- Mutação usa idempotência, auditoria e versão. Uma edição simultânea retorna
  conflito em vez de sobrescrever o rascunho de outra pessoa.
- Alterar fatos comerciais, editar ou refinar revoga a aprovação anterior.
  Copiar e exportar revalidam a campanha no servidor. Links de aprovação antiga
  deixam de associar novos pedidos após rotação do token.
- A disponibilidade efetiva da loja pública e dos cupons também é conferida.
  Um cadastro ativo na filial não supera um recurso desligado no ambiente.
- Trocar filial, usuário ou autorização invalida dados e operações pendentes.
  Trocar de tela com edição pendente apresenta a confirmação de descarte.
- A altura da bancada é contida pela cadeia real de `AppShell` e `SectionSwap`,
  somente quando `data-active-section="marketing"`. Frames retidos e ocultos
  não recebem o layout ativo. A navegação entre painéis no celular rola apenas
  `.mkt-studio`, preserva foco nas abas e oferece retorno explícito à arte.
- Fotos e logos não são enviados a um gerador externo. Falha de imagem/CORS tem
  recuperação explícita. O desenho usa Canvas, sem executar HTML do cadastro.
  Condições comerciais nunca são truncadas silenciosamente para caber na arte.
- A associação opcional é enviada após a confirmação do pedido, por endpoint
  separado. Usa a credencial de acompanhamento somente no corpo, consulta por
  hash e tenant/filial e conserva a primeira associação. Não altera o comando de
  pedido ou pagamento, seus valores ou sua confirmação.
- O resultado é observacional. Pedido aceito não comprova pagamento ou entrega.
  Não há promessa de receita incremental, lucro, visitas ou taxa de conversão.
  Custos, margem e capacidade da cozinha não são certificados por esta função.

## Implantação e compatibilidade

Há três migrations aditivas de MarketingCampaign/atribuição. A coluna em
PublicOrderTicket é nullable; o índice dessa tabela é criado de forma concorrente
e a FK é validada em etapa separada. Aplicar a cadeia pelo runner normal de
migrations antes de disponibilizar a nova API. Ela foi exercitada em PostgreSQL
descartável com a cadeia completa do projeto.

Implantar API e admin; implantar também a vitrine para obter associação de
pedidos. A vitrine antiga continua comprando sem a associação. A nova vitrine
só envia a associação quando a API declara a capability correspondente. Não há
mudança do trilho congelado de pagamento. Workers e integradores existentes não
ganham um novo processo para esta função.

Os assets de OCR são copiados pelo predev e antes da compilação do build; o build falha se a
versão não corresponder. Eles e o chunk de OCR ficam fora do precache do PWA.
Não se deve publicar nenhum harness de teste de `.local/dev`.

O runtime usa `tesseract.js` 7.0.0 e `tesseract.js-core` 7.0.0 (Apache-2.0),
com `@tesseract.js-data/por` 1.0.0, modelo `4.0.0_best_int`. O pacote do modelo
declara MIT; o upstream `naptha/tessdata` informa Apache-2.0. NOTICE, licenças
dos runtimes e manifest com hashes acompanham os assets. O primeiro uso baixa
4.448.168 bytes de worker/core/modelo, sem contar cabeçalhos HTTP; a imagem
do usuário permanece no navegador.

### Ativação local realizada

Em 26/10/2026, foi criado um snapshot `pg_dump` de 23.734.909 bytes do PostgreSQL
local, validado por leitura completa com `pg_restore --file=/dev/null`, sem
restauração. SHA-256:
`112ec976aac67f133cded44eefbd21a207ca3eeab483c9f61e5c9eb1b717b967`.
As três migrations foram então aplicadas somente em
`localhost:5432/restaurant_os`: 344 migrations concluídas, zero pendências ou
falhas, mesmos dez tenants. O recibo e o backup estão em
`.local/dev/marketing-local-activation/`. Esta validação do arquivo não é um
ensaio de restauração nem uma certificação financeira.

O compilador da API ultrapassou o heap de 2 GiB durante a reinicialização
completa. O supervisor local passou a reservar um limite de 4 GiB para essa
etapa de compilação, sem alterar o limite do runtime ou o ambiente de produção.

As flags de vitrine do ambiente local continuam desligadas. A tela e o
importador estão disponíveis, mas liberar kits com links exige
`PUBLIC_STORE_ENABLED` e `PUBLIC_STOREFRONT` efetivos, além da loja ativa na
filial. Promoções com cupom exigem também `PUBLIC_COUPON`. Essas configurações
não foram habilitadas automaticamente nem modificadas em produção.

## Evidências locais

As evidências automatizadas separam a interface com dublês das operações reais:

Fechamento da primeira versão, anterior à expansão da bancada: **5.638 testes do painel e 1.592 da vitrine aprovados**, sem
skips; 133 unitários do módulo/API, 30 de associação pública e freeze, e 12
integrações PostgreSQL aprovados. As cinco falhas da primeira rodada ampla do
painel foram corrigidas; a segunda rodada completa passou. Builds, typechecks,
lint focado, gates de isolamento, acessibilidade estrutural, design, i18n,
tokens e limites de bundle foram verificados. A auditoria das dependências de
produção não encontrou vulnerabilidades conhecidas na consulta realizada.

Isso é validação de desenvolvimento, não atestação do repositório inteiro nem
homologação de produção. A revisão humana do catálogo geral de ajuda continua
pendente conforme o status existente `STRUCTURALLY_COMPLETE_CONTENT_BLOCKED`.

| Fronteira | Prova |
| --- | --- |
| Interface e Canvas | Chromium isolado, desktop, 320/375 px, claro/escuro, teclado, revisão, conflitos, indisponibilidade e exportação PNG. API/autenticação e resultado do provedor simulados. |
| OCR | Worker, WASM e modelo reais, imagem sintética legível; requisições conferidas para garantir origem local e ausência de download antes da ação. |
| Persistência | PostgreSQL descartável: migrations, FKs, isolamento, auditoria/idempotência, conflitos concorrentes e associação temporal. |
| Segurança e regressões | Testes focados de permissões, importação, validação de preço/cupom, refinamento tardio, tokens públicos e freezes de pagamento. |
| Provedor pago | Não houve chamada real ao Claude para esta entrega; sucesso e falta de crédito foram simulados nos testes. |

Recibos e capturas ignorados pelo Git ficam em `.local/dev/marketing-20261026/`,
`.local/dev/marketing-2026-10-26/` e
`.local/dev/marketing-import-browser-proof.json`. A existência desses recibos
não comprova publicação em produção: versão e saúde publicadas precisam de uma
verificação de deploy separada.

O resumo dessa primeira versão está em `.local/dev/marketing-final-verification.json`.
Seus recibos descrevem aquele checkpoint e não certificam alterações posteriores
na bancada de criação. As rodadas de ampliação ficam em `.local/dev/marketing-v3-qa/`
e `.local/dev/marketing-v4-qa/`, separadas do build e da suíte integral do painel.
Naquele checkpoint de desenvolvimento, as alterações estavam sem commit na
branch de trabalho; o recibo não representa PR, merge ou deploy.

### Bancada de criação V4

A revisão final de navegador está em
`.local/dev/marketing-v4-qa/final-contract-fix/summary.json`: 59 verificações de
fluxo, 11 de integração com os estilos reais do shell, 12 de navegação móvel e
três de preservação da posição no desktop. A galeria tem 20 testes aprovados.
As capturas usam dados e autenticação de demonstração; o Canvas e os PNGs são
reais. As fotos de hambúrguer e pizza usadas na demonstração foram geradas por
IA e não representam produtos cadastrados ou publicados.

As 636 renderizações da matriz anterior continuam aplicáveis porque os quatro
arquivos do motor e os 21 tokens de suas paletas permaneceram idênticos. Essa
reutilização é registrada separadamente da nova rodada de interface. Os testes
focados finais passaram em 112 casos, incluindo curadoria local, histórico,
galeria, exportação, fronteiras remotas e os contratos de CSS e tratamento de
erros.

A primeira suíte integral desta revisão identificou dois desvios estruturais:
três seletores de CSS excediam o limite da categoria e a prévia classificava
mensagens de erro diretamente no componente. Os seletores foram substituídos
por alvos explícitos equivalentes; a classificação passou para uma função
limitada a códigos conhecidos, sem exibir mensagens brutas. Nenhum teto ou
allowlist foi ampliado para resolver essas falhas.

O fechamento da V4 passou na segunda suíte integral do painel: **5.689 testes
aprovados, zero falhas, cancelamentos ou skips**. O build oficial foi refeito
antes dessa rodada. Os recibos de web e vitrine foram comparados com os arquivos
atuais e com os hashes dos artefatos; ambos correspondem ao candidato local.
A suíte de 1.592 testes da vitrine citada acima pertence à primeira versão, e
não foi repetida nesta revisão de interface.

Os limites de carregamento passaram sem exceções adicionais: entrada do painel
164,78 KiB de gzip para um teto de 165 KiB; rota Divulgação 330,93 KiB na métrica
Brotli com cabeçalhos do contrato, para um teto de 400 KiB. A API respondeu 200
em `/api/health/ready` e o painel local respondeu 200. O servidor e os navegadores
isolados de QA foram encerrados; os serviços locais oficiais foram preservados.

O recibo desta revisão está em `.local/dev/marketing-v4/final-verification.json`,
com logs do build, orçamento e suíte no mesmo diretório. Ele registra os hashes
verificados e mantém explícito o estado daquele checkpoint: alterações locais,
anteriores ao commit e sem deploy de Marketing. As flags de vitrine continuam
como descritas na ativação local.

### Promoção para a main

O protocolo de `CONTRIBUTING.md` exige atestação do candidato commitado em uma
árvore limpa: instalação imutável, as 53 etapas do gate requerido, banco e Redis
de teste e as faixas de segurança aplicáveis. Os recibos de desenvolvimento
acima não substituem essa atestação. A evidência formal de um candidato aprovado
fica em `docs/releases/evidence/gate/`; a auditoria da main verifica seu vínculo
com a árvore efetivamente integrada. Publicação e saúde de produção exigem
verificação posterior do runtime.
