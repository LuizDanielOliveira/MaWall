# S1 — revisão independente do checkpoint da Home e shell

Data: 30/09/2026. Revisor: `audit_admin_release`. Checkout autoritativo: `C:\Users\Luiz\Documents\GitHub\MaWall`, branch `feat/loja-app-v5`, base local `cbee8d2a8af438c54a8d1e6edd39c328ab1fcb67`. Este relatório descreve fontes em trabalho, posteriores à base; o SHA da base não identifica sozinho o artefato construído com alterações locais.

**Conclusão neste corte:** não encontrei um P1 novo por leitura nas costuras de S1 examinadas. Sete defeitos de navegação, apresentação e acessibilidade foram corrigidos pelo autor durante a revisão e confirmados na fonte. As duas últimas correções receberam confirmação do autor e releitura dirigida; não resta P2 aberto deste conjunto por leitura. O gate de navegador observado ainda é uma evidência intermediária vermelha; este relatório não certifica S1 pronto, a campanha inteira pronta ou produção atualizada.

## 1. Escopo e método

Leitura adversarial de `App.tsx` fora dos blocos congelados, `state/shop-shell.tsx`, `state/steps.ts`, `state/modal-queue.ts`, `state/table-context.ts`, `api-table.ts`, `state/branches.ts`, `state/home-target.ts`, componentes da Home, seletor de filial, popup, carrossel, stories, tab bar, notificação e histórico local. Confrontei os contratos com `09-plan-v1.md` e o roteiro de S1. As referências abaixo são linhas lidas nesta sessão; elas podem mudar com as correções do writer.

Não editei fontes do menu, API, Git, configuração de produção ou baseline. Não rodei build, testes, gates pesados ou navegador concorrente ao autor. Typecheck, build, freeze e suites informados pelo autor são provas do autor, não execuções independentes minhas. As correções foram revisadas por leitura dirigida.

Este checkpoint entrega a Home/shell e prepara os módulos seguintes. Não exijo produto PAGE, builder, carrinho integral, checkout STEPS, conta, login, cupons, tracking novo ou admin ainda ausentes como condição de conclusão de **S1**. Eles continuam obrigações da campanha e precisam de provas próprias. O link público é o produto atual; o app futuro não adia essas obrigações.

## 2. Últimos P2 corrigidos e relidos

### S1-R06 — alvo CATEGORY habilitado pode não fazer nada após refinamento

**P2 corrigido por leitura — correctness.** Antes da correção, a existência do alvo era decidida por `shell.categories`, o catálogo original; o handler procurava `sec-<id>` e encerrava silenciosamente se o nó não existisse. Em `restaurant-os/apps/menu/src/screens/MenuScreen.tsx:264`, `discoverMenu` remove seções sem produtos após filtros de favoritos, disponíveis ou rápidos. A Home continuava montada nesses refinamentos, porque seu critério era somente ausência de busca textual.

Reprodução por leitura: selecionar Favoritos sem favorito na categoria de uma story/banner, depois tocar o alvo CATEGORY publicado. O controle continua habilitado, mas a seção foi removida e o clique não navega. O mesmo ocorre quando um filtro de disponibilidade/tempo elimina todos os itens da categoria.

Correção mínima proposta: uma costura explícita do `MenuScreen` para voltar ao conjunto adequado de seções e, depois da pintura, rolar até a categoria; alternativamente, tornar o alvo indisponível na composição atual. A existência momentânea do nó DOM não deve ser a única decisão de navegação. Não precisa alterar pagamentos, transportes ou o catálogo do servidor.

**Correção confirmada:** `state/home-target.ts:12` chama `shell.openCategory`. `App.tsx:1990` valida o ID contra catálogo, respeita submission lock e emite uma requisição com sequência. `MenuScreen.tsx:269` restaura termo/filtros/sort; `:273` espera seções já restauradas e usa a ref real para foco/scroll, uma vez por sequência. O heading recebe `tabIndex=-1` em `:690`. O writer confirmou estabilização da costura antes desta releitura.

**Estado:** resolvido na fonte. Prova de browser necessária: story e banner CATEGORY com categoria filtrada, busca textual, modo normal e movimento reduzido. Conferir destino e foco depois da pintura, sem botão morto.

### S1-R07 — stories não registram visto nem oferecem a estrutura de lista prevista

**P2 corrigido por leitura — fidelidade funcional e acessibilidade.** Antes da correção, `StoriesRail` renderizava um `div` sem lista e chamava somente o destino. Não havia leitura/escrita do Set de stories vistas, nem classe de anel visto. Assim, abrir uma story e voltar mantinha seu anel como inédita, inclusive após F5 na mesma aba.

O contrato está em `auditoria/loja-app-v5/09-plan-v1.md:81`: chave `shop:stories-seen:v1:<slug>`, anel cinza e `role=list/listitem`; a semântica volta em `:287`. O problema é de S1, porque stories já foram entregues neste checkpoint; não depende dos destinos futuros de conta/cupons.

Correção mínima proposta: estado local com persistência best effort em `sessionStorage`, isolado por slug e tolerante a storage bloqueado/JSON inválido. Marcar como vista apenas a story acionável efetivamente aberta. Uma lista com itens contendo o botão preserva a semântica sem eliminar a interação. Emoji decorativo já está oculto da leitura, corretamente.

**Correção confirmada:** `restaurant-os/apps/menu/src/components/StoriesRail.tsx:7` lê estado por slug, aceita apenas strings limitadas e guarda até cem IDs; erro de storage/JSON volta a Set vazio. Em `:14` há lista; em `:19`, listitem e estado `is-seen`; `:20` e `:21` marcam/persistem no clique de um alvo acionável. Um alvo estático não marca visto. `shop-app.css:85` troca o anel visto para a borda forte do tema. A releitura ocorreu depois da confirmação do writer.

**Estado:** resolvido na fonte. Prova de browser necessária: primeira visita, clique/retorno, F5, troca de filial, storage bloqueado e navegação por teclado.

## 3. Achados corrigidos durante a revisão

### S1-R01 — tracking mudou a URL e manteve o token anterior na memória

**P2 corrigido por leitura.** A costura `goTo({step: 'done', token})` originalmente escrevia a URL correta, mas não sincronizava `trackToken`. Com um token anterior em memória, a tela podia acompanhar o pedido anterior apesar de a barra de endereço mostrar o novo pedido; sem token anterior, podia abrir o estado vazio.

`restaurant-os/apps/menu/src/App.tsx:620` agora executa `setTrackToken(route.token ?? options?.token ?? null)` no destino `done`. Em `:627`, `pathFor` recebe o mesmo token. A mudança está fora dos blocos congelados. A implementação anterior da transição canônica do pagamento não foi copiada ou modificada para essa correção.

**Prova independente:** coerência de estado/URL confirmada por leitura. **Prova de browser ainda requerida:** navegar entre dois tokens conhecidos, F5, Voltar/Avançar e retorno à Home.

### S1-R02 — autoplay podia recomeçar com foco dentro do carrossel

**P2 corrigido por leitura.** Uma ref compartilhada de interação era desligada por mouseleave mesmo quando o foco ainda estava num botão interno. Isso podia retomar movimento automático durante leitura/uso por teclado.

`restaurant-os/apps/menu/src/components/BannerCarousel.tsx:10` e `:11` agora mantêm hover e foco independentes. O loop em `:18` respeita ambos; `:33` remove foco somente quando ele sai da região. Há controle explícito Pausar/Retomar em `:43` e identificação do carrossel em `:30`. Movimento reduzido, desktop e modo de gate desativam autoplay em `:15`.

**Prova independente:** condicionais e eventos confirmados por leitura. **Prova de browser ainda requerida:** foco dentro + saída do ponteiro, foco fora + hover mantido, pause/resume, troca de aba, movimento reduzido e desmontagem.

### S1-R03 — prazo da Home ignorava o adicional da entrega

**P2 corrigido por leitura.** CAPA e PROMO exibiam sempre `prepMinutes`, apesar de `store.delivery.extraMinutes` publicado. A modalidade Entrega prometia o prazo da Retirada. O plano em `auditoria/loja-app-v5/09-plan-v1.md:75` exige a soma do adicional na entrega.

`restaurant-os/apps/menu/src/state/home-view.ts:4` agora centraliza a janela; `:5` soma extra somente em DELIVERY. `components/HomeContent.tsx:13` e `components/StoreIdentity.tsx:180` usam o helper; `App.tsx:2148` passa a modalidade atual ao hero.

**Prova independente:** cálculo e duas superfícies confirmados por leitura. **Prova necessária:** fixture 20–40 + 15 deve mostrar 35–55 em Entrega e 20–40 em Retirada, nas duas variantes; não substituir ETA cotado do checkout/tracking por essa prévia.

### S1-R04 — faixa aberta ignorava frete grátis e Clube

**P2 corrigido por leitura.** A Home só renderizava `store.notice`, sem prioridade dos benefícios reais publicados. Uma filial com frete automático ou programa, mas sem notice, perdia a faixa prevista no plano em `auditoria/loja-app-v5/09-plan-v1.md:80`.

`restaurant-os/apps/menu/src/state/home-view.ts:9` agora deriva frete acima de limiar quando há entrega, depois Clube habilitado, depois aviso. `HomeContent.tsx:14` e `:24` usam a mensagem. Trata-se de apresentação; não há cálculo paralelo de desconto, promessa de pontos inexistentes ou mutação de cupom.

**Prova independente:** prioridade e capability de loyalty confirmadas por leitura. **Prova necessária:** combinar threshold/loyalty/notice, limiar zero, delivery indisponível, capability loyalty desligada e locale/moeda diferentes.

### S1-R05 — falha de resolução do QR desaparecia na Home

**P2 corrigido por leitura.** O fragmento de mesa era capturado e removido da URL, mas a Home só apresentava estado `resolved`. Falha de rede/capability desligada deixava a pessoa sem indicação de que seu QR não habilitara serviço de mesa.

`restaurant-os/apps/menu/src/components/HomeContent.tsx:23` agora apresenta loading, resolução, indisponibilidade e desligamento de mesa; Retry aparece apenas com capability/fulfillment de mesa habilitados. `App.tsx:1952` reexecuta a consulta por `tableAttempt`, e `:1978` oferece callback explícito. Não renderiza o segredo nem transforma automaticamente o pedido em TABLE.

**Prova independente:** estados e retry confirmados por leitura. **Prova necessária:** abort, erro transitório→retry, capability false, sessão fechada, QR rotacionado e troca de filial.

## 4. Segurança e contratos preservados no corte lido

### Dados locais e conta sincronizada

`restaurant-os/apps/menu/src/App.tsx:242` inicia `account=null`; em `:1994`, o shell compõe apenas memória local e dados digitados. `screens/OrdersScreen.tsx:5` declara seu histórico de aparelho e recebe `PastOrder[]`; não busca a conta privada de um telefone. Na fonte de S1 lida não há import de `api-customer` ou anexação de Authorization às rotas cacheáveis.

O último steering do dono é: até o upgrade do Twilio, entrada apenas por número gera **perfil neste aparelho**, temporário. Não permite procurar histórico, saldo, cupons vinculados ou endereços privados por telefone sem prova de posse. Quando S5 entregar o perfil, sua entrada/avatar/Conta devem funcionar com `PUBLIC_CUSTOMER_LOGIN=false`; essa capability controla a sincronização autenticada, não a memória do aparelho. Avatar e Conta ainda desabilitados são limite declarado do checkpoint, não conclusão de campanha.

### QR e troca de filial

`restaurant-os/apps/menu/src/state/table-context.ts:24` remove inclusive fragmento malformado antes de continuar; `:27` grava a cápsula efêmera por quatro horas, conforme D28. O formato valida slug, token e expiração em `:12`. QR é permitido nesse `sessionStorage`; é proibido no snapshot/journal durável, `localStorage` de pedido e URLs posteriores. Não aplicar a restrição excessiva de memória somente.

`api-table.ts:6` valida estritamente a projeção pública, com aborto e consulta separada. `BranchSwitcher` navega para outro slug sem levar QR, sacola ou sessão privada no handoff. O handoff contém apenas origem/destino, rótulo e expiração curta; `App.tsx:1966` o remove antes de validar e apresentar a mensagem.

**Atenção de integração posterior:** a cápsula é revalidada no boot, mas o token mantido em RAM não é revalidado periodicamente durante uma aba aberta por mais de quatro horas. O dispatcher de TABLE deve reler/expirar a credencial antes de admissão/novo envio; isso não é prova de que S1 já cria TABLE. Replay após resultado desconhecido precisa do protocolo próprio analisado em `wave2-transport-review.md`, sem apagar uma tentativa potencialmente confirmada.

### Destinos publicados

`state/home-target.ts:3` resolve IDs contra catálogo atual e não segue URLs arbitrárias. PRODUCT/BUILDER passam pelo `openProduct` canônico. O coupon target seleciona código e avisa que o desconto será conferido no fechamento; não promete desconto já aplicado. SCREEN só aceita Home/Pedidos neste corte, limite que deve ser ampliado junto dos módulos correspondentes.

### Modal e congelamento

`state/modal-queue.ts:3` elimina repetidos e mantém FIFO; abrir filial remove welcome pendente. `App.tsx:1949` limpa overlays ao sair do menu. Não encontrei uma ponte nova para alterar SDK, cobrança, pré-pagamento, lock, snapshot, selo ou recovery durante a leitura S1. Ausência de uma alteração encontrada não substitui a prova de hash: o freeze deve permanecer verde no artefato final e após cada costura posterior.

## 5. Provas e gate de navegador

Os cortes intermediários de `auditoria/loja-app-v5/ondas/wave2-S1-browser.json` registravam `failed`, com builds `2026-09-30T10:21:52.221Z` e `2026-09-30T10:56:34.633Z`. Na releitura final, o JSON registra **passed**, perfil beta, SHA-base `8a8bb7a03e9fc302acf3fad7bf74affd46ab74fe`, artefato fresco com build `2026-09-30T11:09:32Z`, quatro jornadas e comparação **scoped**. Confirmei o resultado do arquivo, sem rerodar navegador; não é aprovação independente de fidelidade visual.

Falhas registradas no corte: controles de salvar/adicionar cobertos por filhos gráficos na jornada pickup-simple; contraste não mensurável nas jornadas pickup-simple e modifier-item; CLS text-200 de 0 para 0,0337. O autor informou que removeu overrides herdados do rail/story, mudou watermark para pseudo-elemento e está medindo de novo. Essas mudanças e o resultado posterior devem substituir a evidência intermediária somente após resultado efetivo.

Critério para encerrar S1: provar no browser as correções acima; executar as suites do checkpoint, freeze e build em fontes estáveis; resultado verde do browser com o mesmo artefato fresco; revisar capturas CAPA/PROMO, aberto/fechado, popup/filial, light/dark, 200%, desktop e foco/movimento reduzido. Não atualizar baseline para absorver cobertura, contraste ou CLS regressivo sem resolver a causa.

Um gate scoped não demonstra os 25 estados do canvas, jornadas autenticadas, TABLE, SDK/3DS, recuperação real ou admin. A prova ampla pertence à integração e à Onda 5, em SHA estável, e deve ser distinta da prova local do checkpoint e da prova futura de produção.

## 6. Costuras de backend lidas em paralelo, sem gate próprio

A pedido do writer de readiness, fiz leitura dirigida de três correções fora do pagamento. Não identifiquei bypass/race concreto nessas costuras: OTP ganha advisory lock transacional por tenant+HMAC do telefone antes de supersede/create; o CAS final verifica `consumedAt=null`, `supersededAt=null` e expiração; endereço trava por tenant+conta antes de count/create; networkName exige tenant.manage, default deny, antes de qualquer write, com permissões resolvidas pelo guard no servidor.

Referências: `restaurant-os/services/api/src/public-store/customer/store-customer-otp.service.ts:272` e `:460`; `store-customer-address.service.ts:147`; `storefront-admin.controller.ts:59`; `storefront-admin.service.ts:666`. Os locks são cooperativos: qualquer writer futuro dos mesmos recursos deve usar a mesma costura. O parâmetro interno `input.now` é seam de teste/serviço, não um campo de DTO público lido.

O autor de backend informou unit 69, PG 15, Redis 5, freeze API 23, static/style verdes e salvou `ondas/wave2-backend-readiness-handoff.md`. Não executei esses gates e essa comunicação não valida ativação de login, provider, CAPTCHA, R2 ou produção. Permissões dos fluxos de admin completos permanecem escopo da Onda 4.

## 7. Limite de entrega e próximo passo

Este documento é uma revisão de S1 com correções em andamento. Não autoriza declarar Ondas 2–5 prontas ou habilitar capacidades só porque a Home existe. Transporte autenticado/TABLE necessita contrato de replay, binding de mesa e provas concorrentes próprias, preservando política monetária, congelamento e sem interceptação global.

O próximo passo seguro é medir o artefato final e fechar a evidência do checkpoint, incluindo os fluxos corrigidos de Home/targets. Os módulos independentes podem seguir a ordem aprovada; os dependentes de transporte recebem a costura somente depois da proposta mínima e de suas provas. Nenhuma mutação de produção foi realizada por este revisor.

## 8. Releitura do sticky header e evidência posterior do autor

Confirmei por leitura `StoreIdentity.tsx:407–438`: o callback só ativa a barra compacta se a sentinela está acima do topo, tanto no fallback de scroll (`top < 0`) quanto no IntersectionObserver. O `rootMargin` inferior deriva do tamanho do documento e mantém a sentinela abaixo da viewport no lado positivo da interseção. Isso resolve a distinção que faltava entre “passou acima da tela” e “a Home alta empurrou a sentinela para baixo”. O observer é rearmado quando a identidade da sentinela muda e desconectado no cleanup. Não encontrei um defeito concreto nessa correção.

O handoff posterior do autor informa testes frontend herméticos 1.088/1.088, freeze/performance 9/9 e oito probes declarados aprovados. Consultei o `wave2-S1-handoff.md` e o `wave2-S1-probe.json`, sem rerodar suites ou navegador. Os probes incluem favorito por toque, CATEGORY/restauração de filtros e foco, stories/F5/storage bloqueado, filial, retry do QR e navegação dos tokens. Esses resultados pertencem ao autor e à fixture local. Não são comparação de pixels com o canvas nem prova de produção. A revisão SMS já incorpora as duas correções confirmadas e a indicação de 268 testes do autor; ambos os relatórios permanecem limitados à evidência descrita.

O handoff final também informa oito PUB-03, CLS zero e ausência de erros runtime/CSP no corte scoped aprovado. Existem três PNG em `ondas/evidence/` e índice `wave2-S1-captures.json`; nesta atualização consultei seus caminhos e o handoff, sem inspeção independente de pixels. O autor registra uma discrepância ainda inconclusiva: a navbar PROMO está no DOM/hit test mas não aparece no PNG. O integrador também registra divergências de label, modalidade ativa e proporção do gradiente CAPA. Portanto S1 fecha como checkpoint funcional local; fidelidade visual integral continua pendente. O verde do JSON não apaga essas limitações nem encerra as Ondas 2–5.
