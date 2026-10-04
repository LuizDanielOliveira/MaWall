# Auditoria funcional do design — montador e conta

Snapshot de fonte em 30/09/2026, anterior à nova implementação de Clube, carteira e preço por tamanho. Esta matriz é um diagnóstico: não é aceite final do produto. Fonte visual: `restaurant-os/docs/mockups/loja-app-v5/Loja App.dc.html`; índice `Loja App - Telas.dc.html`, estados 1h/1t/1v–1y. Os caminhos abaixo são relativos a `restaurant-os/` e as linhas referem-se ao snapshot examinado.

## Impedimentos de completude enviados ao coordenador

| Prioridade | Requisito do design | O que existe | Lacuna concreta e efeito | Evidência |
|---|---|---|---|---|
| P1 | Trocar pontos por recompensas na conta | Admin cadastra programa, níveis e recompensas; backend possui POST de resgate; conta mostra saldo/nível/próxima recompensa | Não havia GET público de recompensas nem IDs no resumo; menu não lista nem chama resgate. Mesmo com conta autenticada, o cliente não consegue usar os pontos | Design 876–883/1336; `apps/menu/src/screens/VerifiedAccountScreen.tsx:41`; `apps/menu/src/api-customer.ts:12`; `services/api/src/public-store/loyalty/loyalty.service.ts:554`; `public-loyalty.controller.ts:90` |
| P1 | Recompensa resgatada entra no próximo pedido | Backend emite cupom FIXED pelo preço do produto, preso à conta e filial | Cupom não adiciona nem exige o produto da recompensa; o código privado não tem lista própria recuperável após F5. Não é correto anunciar “produto grátis” e descontar qualquer cesta silenciosamente | Design1336; `loyalty.service.ts:628`, `loyalty.service.ts:666`, `loyalty.service.ts:691`; `apps/menu/src/screens/CouponsScreen.tsx:36` |
| P1 | Cartão salvo, escolher salvo/novo e usar CVV na próxima compra | PSP tokeniza cartão novo; apresentação 3D e resumo retornam ao checkout | Conta só abre checkout; não havia vínculo de carteira com PSP, listagem/remoção/seleção de cartão salvo ou consentimento para salvar | Design596–597/653–656/1371–1374; `VerifiedAccountScreen.tsx:45`; `apps/menu/src/strings-account.ts:38`; `api-customer.ts:51` |
| P1 | Preço de metade depende do tamanho | Grupos ADDITIVE/MAX_OF_SELECTED reais, base e adicional fixo por opção | Design G multiplica adicional do sabor por1,6; não há campo para isso. G+camarão=119,90+18×1,6=148,70; base69,90+tamanho50+sabor18 produz137,90. Não é resolvível só com visual | Design1259–1264; `services/api/prisma/schema.prisma:4082`; `apps/menu/src/state/modifiers.ts:101`; `services/api/src/orders/modifier-selection.ts:165` |
| P1 de configuração | Montador configurável sem depender da ordem dos grupos | Produto HALF_AND_HALF, grupo de maior preço, seleções e imagens | UI exige exatamente um MAX com max2, mas admin instrui máximo “pelo menos2”; max3 cai em produto comum. Primeiro grupo obrigatório max1 vira tamanho por heurística, podendo ser acompanhamento | `apps/menu/src/state/catalog-draft.ts:23`; `BuilderScreen.tsx:18`; `apps/web/src/components/modifiers/ModifierGroupForm.tsx:60`; `apps/web/src/i18n/locales/parts/pt-BR.menu.ts:17` |

Nenhum P0 identificado neste recorte. Os P1 acima impedem chamar a entrega de “tudo do design funcional”. Há implementação nova autorizada em andamento: backend/Clube/carteira, root/Clube UI, menu/checkout carteira e montador, este agente/modelagem/preço/configuração do montador. Até essa implementação passar pela nova prova, estes itens permanecem pendentes.

## Matriz dos caminhos existentes e limites

| Fluxo | Estado observado | Configuração real e limite | Evidência |
|---|---|---|---|
| Abrir montador pela home/produto/story | Implementado por builderKind; item ausente ou composição inválida recai no produto | O owner define HALF_AND_HALF no cadastro do produto | `apps/menu/src/App.tsx:866`; `apps/web/src/components/menu/ProductForm.tsx:286` |
| Uma ou duas metades, trocar a segunda | Implementado com modifierIds, remoção da escolha e substituição da segunda; quantidade de edição preservada | Regra min/max vem do grupo; min1 permite inteira, min2 exige duas | `catalog-draft.ts:33`; `BuilderScreen.tsx:25`; `BuilderScreen.tsx:51`; design1264/1267 |
| Tamanho e acompanhamentos | Existem seletores de grupos com preços reais; acompanhamentos extras seguem configurador comum | Antes da correção proposta, papéis inferidos; opções têm só preço fixo | `BuilderScreen.tsx:41`; `BuilderScreen.tsx:47`; `ModifierForm.tsx:77` |
| Imagens por sabor | Implementado; sem imagem usa gradiente/iniciais | URL validada e upload de PRODUCT_PHOTO no owner | `apps/menu/src/components/BuilderHalves.tsx:5`; `ModifierForm.tsx:113`; `modifier-groups.service.ts:231` |
| Sacola/edição/cálculo canônico | Reusa configurador e resumo de metades; servidor revalida IDs e congela preço nos modifiers | MAX cobra maior opção uma vez; não confia em preço enviado pelo cliente | `catalog-draft.ts:47`; `apps/menu/src/state/modifiers.ts:101`; `services/api/src/public-store/public-order.service.ts:1070`; `services/api/src/orders/direct-order.service.ts:241` |
| Pizza/travessa | Título/nome/imagens vêm do catálogo, sem fixar domínio do restaurante; duas metades funcionam | Sem presets claros e sem papéis explícitos, composição exige conhecer produto→grupo→vínculo; preço por tamanho pendente | `apps/menu/src/strings-catalog.ts:builder`; `ProductModifierGroupsPanel.tsx:61` |
| Combo família | Produto COMBO existe; grupos permitem escolhas reais e adicionais | Não foi provada configuração de composição/estoque de combo da conta Design. Não inferir funcionamento de componentes pelo simples enum COMBO | `ProductForm.tsx:363`; `schema.prisma:4051`; `apps/web/src/components/menu/ProductInspector.tsx:230` |
| Conta real privada | Verificação OTP, identidade por tenant, GET/me, logout e histórico vinculado à conta implementados e revisados | SMS está desligado por ordem do usuário. Perfil local de telefone não é autenticação e não libera conta de outra pessoa | `apps/menu/src/state/customer-session.ts:17`; `LoginScreen.tsx:14`; `api-customer.ts:53`; `public-customer.controller.ts:234` |
| Nome e filial preferida | Atualiza servidor com idempotência e proteção contra respostas de conta antiga | Filial precisa ser elegível na rede | `VerifiedAccountScreen.tsx:51`; `VerifiedAccountScreen.tsx:60` |
| Histórico entre aparelhos | Rota privada e tela existem; conta A não adota pedidos por telefone | Exige sessão verificada e pedido criado vinculado àquela conta; visitante permanece visitante | `apps/menu/src/screens/OrdersScreen.tsx:40`; `services/api/src/public-store/customer/store-customer-orders.service.ts:47` |
| Endereços salvos | Lista privada, busca completa porID, usa no pedido, salva de quote válido e remove | Até5; precisa confirmar entrega antes de salvar; não há edição direta de um endereço salvo. Fluxo é funcional, porém mais longo do que um formulário direto na conta | `VerifiedAccountScreen.tsx:21`; `VerifiedAccountScreen.tsx:53`; `VerifiedAccountScreen.tsx:57`; `store-customer-address.service.ts:59`; `public-customer.controller.ts:312` |
| Privacidade e sair | Conteúdo e logout reais; aceite não é inventado | Gateoff mantém perfil local; verified possui cleanup e guardas de revisão | `VerifiedAccountScreen.tsx:61`; `customer-session.ts:42` |
| Ajuda e notificações da conta | Perfil local possui contato e preferência de notificação no aparelho | Conta verificada não apresentava linhas Ajuda/Notificações do design. Não há entrega push/WhatsApp provada | Design1337; `apps/menu/src/screens/AccountScreen.tsx:46`; `VerifiedAccountScreen.tsx:42` |
| Configurar Clube | Nome, taxa, bônus de avaliação, teto diário, expiração, níveis, produto/foto/custo/ordem/ativação de recompensas reais | Owner da rede; programa exige login resolvido. Não ativa SMS por alterar formulário | `apps/web/src/components/settings/StorefrontLoyaltyBlock.tsx:52`, `:165`, `:197`, `:341` |
| Configurar link público | Nova sequência em5passos, campos originais preservados; catálogo de produtos fica no módulo Cardápio | Ainda faltava orientar composição do montador a partir da etapa Vitrine; abrir outro módulo sem instrução prejudica usuário leigo | `apps/web/src/lib/storefront-setup.ts:4`; `StorefrontPanel.tsx:1401`; `ProductModifierGroupsPanel.tsx:24` |

## Prova de aceite necessária após correções

1. Cadastrar pizza/travessa com papéis, duas opções de tamanho e pelo menos três sabores; conferir P e G, uma e duas metades, substituição da segunda e acompanhamentos. O preview, sacola, ticket e aceite devem ter o mesmo total em centavos.
2. Reabrir/editar/repetir pedido; opção indisponível, mudança de preço, grupo inválido e troca de filial não podem enviar escolhas invisíveis ou preço antigo.
3. Conta verificada de fixture: saldo elegível/insuficiente, lista de recompensas, resgate, replay da mesma UUID, contaA→B durante resposta, recuperação apósF5 e consumo do benefício no pedido correto.
4. Carteira: guardar somente identidade/referência de PSP e metadados permitidos; testar salvar/listar/remover/selecionar, tokenizar CVV no SDK, trocar de conta, revogar/expirar, retentar com UUID estável e continuar com Pix/cartão novo inalterados.
5. Owner configura tudo pela UI em viewport móvel e desktop, sem SQL, edição de código ou credencial na tela de loja. SMS permanece OFF até nova autorização específica.

Nenhuma alteração em produção, SMS ou cobrança foi realizada nesta auditoria. As referências do design descrevem intenção de produto; seus timers e toasts simulados não constituem comportamento de backend.

## Atualização após implementação e revisão adversarial — 30/09, 20h40

O snapshot acima fica preservado como diagnóstico anterior. As seguintes lacunas receberam código novo; isso não substitui a prova final do coordenador nem a homologação externa de pagamentos.

| Frente | Implementação e evidência atual | Limite de prova |
|---|---|---|
| Montador | Papéis STANDARD/SIZE/HALVES explícitos; Bps inteiro2500..100000, aplicado exclusivamente ao maior preço das metades; arredondamento half-up em centavos. Tamanho e adicionais continuam valores canônicos. API e web admin validados, incluindo G14870, com adicional15470, legado13790 e1centavo×1,5=2 | Nenhum preço comercial da produção foi criado por este agente; combinação precisa da prova final visual/configuração da loja |
| Configuração do montador | Admin identifica tamanho/metades, limita duas metades e protege composição; Vitrine orienta abrir o cadastro real de produtos/grupos. Produtos comuns preservam o contrato anterior | Não atribuir composição/estoque a um COMBO apenas porque possui esse enum |
| Clube | Catálogo privado, resgate e recuperação por conta; cupom vinculado ao produto/filial/conta, limitado ao preço de uma unidade sem adicionais. Revisão não encontrou bypass de escopo nessa ligação | Receita de PSP/compra real não foi testada por este agente |
| Stories | Viewer completo com progressos, pausa, segurar, swipe, navegação por teclado, reduced-motion, foto e CTA reais. Reusa Sheet e sua contenção de foco; temporizadores encerram no unmount |4testes comportamentais e typecheck passaram; coordenador confirmou viaCUA a320px, incluindo pause→next→CTA do produto correto |
| Conta | Telefone+senha e e-mail de recuperação (nova decisão explícita). SMS continua OFF. Preferência de marketing autenticada, reversível, salva no servidor e espelhada somente no CRM ligado explicitamente | Provedor de e-mail/carteira e prova externa são acompanhados pelos agentes responsáveis; este documento não os certifica |

### Defeitos do Clube encontrados e corrigidos

1. PUBLIC_COUPON=false permitia débito para benefício inutilizável. API agora exige a capacidade resolvida e o cliente desabilita novo resgate/uso; uma chave anterior ainda pode conferir um recibo já emitido pelo kernel.
2. Produto ativo podia ter categoria oculta, opções obrigatórias esgotadas ou montador inválido. Catálogo de recompensas e resgate agora usam PublicMenuService da mesma filial, antes do débito.
3. Programa/recompensa desativados devolviam404 sem código estável e deixavam a conferência pendente. Recusa definitiva agora usa LOYALTY_REWARD_UNAVAILABLE; gate fechado usa LOYALTY_REDEEM_DISABLED. Falhas ambíguas continuam pendentes.
4. A Sheet de confirmação não permitia sair durante uma resposta lenta. Fechar agora encerra a interface, mantendo o comando pendente e sua UUID; não cancela nem duplica débito.
5. Depois de23h não era seguro reenviar a chave de24h, mas a conta ficava bloqueada indefinidamente. Agora há conferência explícita dos cupons/saldo e confirmação antes de arquivar a referência semPII. Não há replay, estorno ou débito automático. O arquivo precisa persistir antes de liberar outro resgate. Falha de storage conserva a pendência.
6. A nova tipografia do cartão do Clube usa52px para pontos,16px para unidade, gradiente derivado da marca e barra de8px; recompensas formam trilho horizontal sem scrollbar e com cartão seguinte parcialmente visível. O texto não diz “faltam0”. Aguarda nova comparaçãoCUA do coordenador.

Provas locais:113testesAPI de Clube/cupons/catálogo/preço e13testes comportamentais do Clube passaram. CSS/dicionários passaram antes da inclusão do papel exato de52px; esse papel está sendo registrado no gate de displays pelo agente da loja. Typecheck do menu passou.43testes de conta/guardas passaram após preferências; integração PostgreSQL16 está sendo rodada em recibo novo, não reaproveita os49testes anteriores.

### Aparência e documento: limites confirmados no código

- Existe somente BranchSettings.accentColor (schema.prisma:1622), compartilhado com o painel da filial. PersonalizationPanel grava esse campo e aplica a cor ao painel; StorefrontPanel e PublicStoreController usam o mesmo valor na prévia/link. **Não existe atualmente cor exclusiva persistida da loja.** Não mudar a identidade global da Design para simular a terracota de referência; o ouro é sua configuração real.
- O CPF existente pertence ao titular do cartão em CardPaymentForm/state/card-form/state/card-tokenization, com validação de dígitos e envio ao SDK do PSP. O titular pode ser diferente do dono da conta. Não foi criado documento adicional no perfil nem cópia automática entre essas identidades. Uma finalidade fiscal nova exigiria contrato próprio.
- Marketing usa Account.marketingOptInAt e CRM.preferences do vínculo crmCustomerId, sem lookup por telefone. Revogação limpa a permissão da conta e grava marketingRevokedAt no contato ligado. O bloqueio da conta e CAS updatedAt do contato preservam anonimização e edições concorrentes. Nenhum envio de SMS/e-mail promocional é ativado por esse controle.

## Complemento de prova — 30/09, 20h58

O Clube agora preserva os benefícios já emitidos mesmo quando o programa estiver desligado. O catálogo privado retorna as recompensas existentes da própria conta/filial, sem permitir novos resgates. Com PUBLIC_COUPON desligado, o código permanece consultável e copiável, e a tela explica a indisponibilidade temporária de uso. A conta monta esse componente independentemente do flag visual do Clube, inclusive após F5. Teste comportamental desmonta/remonta a conta e confirma que não ocorre POST de resgate nesse estado.

- API Clube/cupons/catálogo/montador: **114/114 PASS** em cinco suítes.
- Conta e guardas após preferência de marketing: **43/43 PASS**.
- Comportamento do Clube: **14/14 PASS**; typecheck do menu PASS.
- CSS do menu: **11 contratos PASS**; stories: **4 testes PASS**; dicionários: **8 PASS**.
- PostgreSQL16 descartável, 291 migrations aplicadas: conta/preferências + Clube **36/36 PASS** em `work/preferences-club-postgres-rerun.log/json`. O primeiro recibo com falha de contexto incorreto no teste foi preservado, não substituído.
- PostgreSQL16 após o ajuste de programa desligado: **4/4 PASS** em `work/loyalty-paused-receipts-postgres.log/json`, incluindo recibo persistido, produto vinculado e recusa de novo resgate. Ambos os servidores descartáveis encerraram com código0.
- Web: typecheck PASS; lint **37/39**, sem elevar teto; i18n/tokens sem regressão; **19 contratos de design** e **68 contratos de acessibilidade PASS**. Suíte completa web e rebuild final ainda em andamento neste carimbo.

### Revisão independente da carteira — achados enviados ao responsável

Leitura do caminho controller→kernel→ticket→charge→PSP confirmou que o protocolo v5 valida a sessão e o dono do ticket **antes** do kernel, o payload estável participa do hash e a cobrança conserva seu `charge.id` como chave no PSP. PAID/SETTLED/FAILED convergem antes de consultar novamente a carteira. Valor e parcelas continuam vindos da reserva. Cartão/conta PSP/ambiente são conferidos no servidor, com prova de token CVV pelo PSP; o issuerId nulo já foi corrigido para não herdar input do cliente.

Dois pontos ainda pedem correção/prova, comunicados ao backend e ao coordenador, sem editar os arquivos de pagamento:

1. **Autoridade em protocolo legado:** o novo savedCardId ainda aceita request sem orderProtocol/customerContextRef. Esse caminho não passa pela autoridade de replay v5, e o accountId não pertence à identidade canônica do comando legado. Rejeitar cartão salvo sem contexto v5 antes de reservar o comando fecha a nova superfície; também conferir recibos legados vinculados a conta.
2. **Exclusão externa após criação incerta:** um perfil persistido com providerCustomerId=null pode ter customer criado no PSP cuja resposta/search não chegou. Após anonimização do e-mail, o monitor somente marca pending e não possui caminho de recuperação desse customer. O lote fixo dos primeiros100 também pode deixar perfis posteriores sem tentativa se todos esses100 permanecerem pendentes. Preservar prova recuperável e avançar sobre pendentes; nunca apagar a referência para esconder a falha.

Os **60 testes existentes** de wallet client, ciclo de cobrança, admissão de cartão e autoridade de contexto passaram na revisão independente (`wallet-independent-tests-rerun.log`). Isso não prova os dois cenários acima nem homologação no PSP. O primeiro comando de teste tinha um caminho de spec inexistente e ficou registrado no log anterior; o rerun usou `public-order-context.spec.ts` correto.

### Fechamento das revisões — 30/09, 21h04

- Coordenador confirmou via CUA o Clube atual: pontos150 em52px; resgate100→saldo50; benefício LOCAL-CLUBE voltou após F5. Evidência visual: `work/repair-public-proof/candidate-club-390.png`. Uma única recompensa de fixture sem foto não prova o trilho com várias recompensas reais.
- Backend corrigiu savedCardId: controller recusa protocolo/contexto ausentes antes do kernel; serviço exige contexto v5 correspondente ao accountId e confere também o dono do ticket persistido, sem consultar PSP em replay resolvido. Revisão independente das quatro suítes após a correção: **64/64 PASS** (`wallet-independent-postfix.log`).
- Backend mudou o lote de exclusão para ordem updatedAt/id e marca a tentativa antes de processar, permitindo que perfis pendentes cedam lugar aos seguintes inclusive após restart. Teste PostgreSQL de101perfis é prova de responsabilidade do backend.
- **Limite residual de ativação da carteira:** criação externa completamente incerta ainda pode deixar providerCustomerId ausente após a anonimização do e-mail. O marcador permanece, a pendência é reportada e exige reconciliação no PSP. Carteira deve continuar OFF até esse recovery durável e a prova externa serem fechados; não afirmar exclusão externa concluída. Esse limite não altera Pix/cartão novo.
- Suíte completa web executou **3.839 testes:3.838 PASS e1falha**. A falha era um teste selecionando o primeiro `<select>`, que agora é o papel do grupo; a validação real MAX permanecia correta. O teste passou a selecionar a opção MAX no seletor de preço e comprovar STANDARD preservado. A suíte afetada inteira foi repetida: **21/21 PASS** (`web-final-storefront-admin-rerun.log`). O log inicial completo foi preservado.
- Copy do Clube em pt/en alinhada à conta por telefone+senha; nenhum controle ativa SMS. Build completo web PASS, incluindo tsc-b; rebuild final da copy e repetição dos gates de artefato em andamento neste carimbo.

Atualização final: PUBLIC_CUSTOMER_PASSWORD_LOGIN agora consta no mapa fechado, normalizador e tipo do painel. Os22testes web de flags e2do contrato API/web passaram. Typecheck e rebuild final PASS, com capability e copy presentes no artefato. Bundle final PASS: entry163,29KiB/165KiB, Entregas399,77KiB/400KiB. Segredos/source maps PASS. Relatório consolidado: `work/repair-admin-preview-20260930/web-final-validation-after-builder.md`. Nenhum processo de teste/build deste agente permaneceu em execução.
