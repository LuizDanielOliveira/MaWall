# Continuidade do pagamento — integração TABLE e CAPTCHA

30/09/2026. Checkout `C:\Users\Luiz\Documents\GitHub\MaWall`, branch `feat/loja-app-v5`, HEAD `a4ce298cb97b75441b77655584dcf2f3869e9dd2` + fontes locais. Complementa o ajuste anterior de agenda; não declara publicação, prova real de PSP ou ativação do CAPTCHA.

## Autorização e fronteira

O usuário esclareceu diretamente nesta conversa: “quando eu disse pagamento congelado, nao mexer eu quis dizer para nao mexer na função do pagamento para ele nao parar de funcionar! ele precisa continuar funcionando entendeu ?”. Pediu também todas as funções do design no link público, inclusive mesa, e autorizou configurar Cloudflare/Railway quando a integração estiver pronta. A regra atual é preservar o funcionamento financeiro e revisar mudanças necessárias de integração; a redação histórica “nem um byte” não representa mais essa instrução.

Esta alteração não troca PSP, valor, política de pagamento, campos seguros, tokenização, geração de UUID, armazenamento canônico, página 3DS ou implementação do journal. Os arquivos inteiros protegidos e os demais blocos permanecem nos hashes anteriores. O adaptador Twilio continua desligado na operação atual; telefone sem SMS identifica somente o perfil local.

## Mudanças deliberadas nos seis blocos

1. **App.completePlacement:** aceita o snapshot TABLE como tipo adicional, preserva chamadas de tracking, histórico e limpeza do carrinho. TABLE não recebe carga Pix/desafio de cartão online e limpa seu estado auxiliar. O campo legado fulfillment permanece PICKUP/DELIVERY; a apresentação de mesa usa os campos aditivos autoritativos serviceMode/tableLabel.
2. **App.sendFrozen:** usa o mesmo journal/lock. TABLE executa seu transporte explícito com a prova efêmera e a referência original. Toda execução pede CAPTCHA atual antes de persistir uma tentativa; prova e QR ficam fora do snapshot. Cancelar uma tentativa nunca enviada permite descartá-la. Se já houve tentativa, cancelamento/403/429/outra recusa posterior ou resposta opaca zerada conservam o pedido desconhecido e sua UUID. Uma resposta confirmada não volta a ser classificada como recusa quando a apresentação falha. Essa conservação também corrige o caminho guest anterior: uma recusa de admissão, anterior à consulta idempotente, não demonstra que o pedido antigo nunca existiu.
3. **App.recoverOrder:** guest mantém o transporte existente; TABLE consulta somente receipt. Reenvio TABLE exige ação explícita e nova validação da mesma sessão OPEN. Um QR original relido após perder a cápsula pode consultar receipt da UUID/contexto originais, inclusive após fechar a mesa; não é adotado para executar pedido por essa consulta.
4. **App.submit:** prepara TABLE pelo contrato explícito, reconcilia configuração/cardápio/modalidade/totais e encaminha a política de CAPTCHA recém-lida. O snapshot guest e seus valores permanecem iguais à versão anterior, além do ajuste de agenda já documentado.
5. **api:place-and-track:** quinto argumento opcional acrescenta somente captchaToken ao corpo transitório depois de sealCardIntoSnapshot. API.track, rota, Idempotency-Key, timeout, schema e ausência de retry automático permanecem iguais. Sem prova, os bytes originais continuam iguais. O servidor remove captchaToken da identidade idempotente.
6. **vite:csp:** acrescenta somente `https://challenges.cloudflare.com` a script-src/frame-src. Nenhuma origem anterior é removida; connect-src continua igual. O servidor estático e seu tratamento de nonce permanecem sob o hash anterior.

## Revisão e evidência local

- Revisão independente de `audit_storefront`: `wave2-captcha-final-controller-review.json`, `wave2-captcha-independent-review.md`, `wave2-table-independent-review.md`. A comparação AST confirma o snapshot guest, os primeiros quatro argumentos de placeOrderSnapshot e api.track. Execução isolada de buildCsp antigo/atual confirma somente as duas adições de origem.
- Relatório do autor TABLE: `wave3-table-App-blocks.json` contém os blocos AST integrais antes/depois e hashes; `wave3-table-App-review.mjs` reproduz a extração. Ele não substitui a revisão independente.
- `apps/menu/checkout-dispatch.behavior.test.mjs` executa o callback sendFrozen extraído do App real, com I/O/widget declarados como doubles: 24 casos, cobrindo prova antes do POST, cancelamento, timeout com nova prova/mesma UUID, recusas 400/403/409/429/503, resposta zerada, erro após confirmação e falha de armazenamento. Com os quatro casos React de captcha.behavior, **28/28** passaram.
- TABLE no navegador com App atual e CAPTCHA desligado: **20/20 fatos**, 60 requisições HTTP locais, zero erros de runtime. Inclui quatro formas presenciais, reload, outcome incerto, QR trocado, sessão fechada e receipt com QR original após expiração da cápsula. Sem PSP externo.
- API CAPTCHA: **210/210** testes dirigidos, incluindo hostname/action, sintaxe pública de siteKey e paridade de capability/adaptador. Cotação TABLE/contratos: **83/83**, com controller + DeliveryQuoteService reais e contraprova de cupom em retirada.
- Typecheck menu passou. Build hermético menu passou; orçamento/arquivos lazy/CSS passaram no artefato a4ce298c. A mudança dos pins exige novo receipt no corte final. O lint completo da API passou em 880 diagnósticos, nos limites anteriores.

**Ainda obrigatório para a liberação:** navegador com CAPTCHA ligado e cartão/recuperação; suíte integral e gate do candidato final; montagem da matriz visual; configuração externa e validação real de host/provedor na hora autorizada. O hash atualizado registra uma mudança revisada; não transforma esses itens pendentes em provas concluídas.

## Hashes aprovados neste corte (CRLF normalizado para LF)

| Bloco | Anterior | Novo |
| --- | --- | --- |
| completePlacement | `5d2f3832a8a0502fdbc9c9a74e5648ab71bda17757a954f197892ea35ac7325e` | `0e23eb0621c997697ced3bd7f3fad1a05d05f209cb0784be1536e3f4a47f36fe` |
| sendFrozen | `bc8f01853702a07c52554c42822c71b31fd1c3e31852a2106945faf05427926c` | `f785bd5e0da36640848409fc9647030a572706ceb9ca6e745449fe38f5d5add5` |
| recoverOrder | `2eab53373323cdd8813cc8715b09f50c4c66fef35d8cbc6ca7b6b37504b9304b` | `a1e96879848cf40b692536f7837b01be107bbd6a49110fa978efb5c1fe3f184a` |
| submit | `1efb22c96850aad7ae0e5a2beb3295fd6f33864f60840f803a3448dc6f2eb200` | `2edd727aff269e9ec226034fcaf9f07c485c1d4c5ecaed453e1bc817165a4cf5` |
| api:place-and-track | `6554f6af46f68e33d6afa4e9c25889f3535672e3f151c0f1e0df60d2b73e9b6b` | `213f2eebcee353faeb9ee4585d5ebb2887212c62211c9971f0753d92fb93caf7` |
| vite:csp | `69c5701d3bdf8ad805bbd1ac5758f8c2993c81fbb32ce46c8bca8911edc1cca5` | `ff0f18dffd7ee7aa03de8133ff9554bb47c0a52404868ec52abf5fee282f7db5` |

## Acompanhamento v5 explicitamente solicitado pelo novo cliente

A revisao S5 identificou que a janela global D30 so emite `serviceMode`/`tableLabel` em 02/10. Sem uma representacao opt-in, um pedido TABLE anterior ao corte seria apresentado como retirada. O novo cliente pede `?view=v5` na mesma chamada `api.track`; clientes antigos continuam recebendo a projecao controlada pela janela original. O opt-in anuncia suporte ao contrato, sem conceder permissao: token, filial, campos publicados, consentimento, frescor e capacidades continuam autoritativos no servidor.

A revisao independente `wave2-api-tracking-independent-review.json` compara o arquivo completo antes/depois e comprova uma unica troca do literal da URL. Assinatura, AbortSignal, GET anonimo, parser fechado, timeout/retry de leitura, polling e todo o caminho de criacao/cobranca permanecem iguais. Dois testes executam o transporte real com respostas HTTP controladas: TABLE v5, rollback legado e rejeicao de dados privados inesperados, sem retry de corpo invalido.

Somente `api:place-and-track` avanca de `213f2eebcee353faeb9ee4585d5ebb2887212c62211c9971f0753d92fb93caf7` para `f49a3104b1d1ba7273ac7fe98cc8a804e495959c645990f797cea79f62c16853`. Os outros pins continuam no corte acima. A API tem provas separadas de negociacao e isolamento; o gate final ainda precisa medir o conjunto.

CAPTCHA no navegador foi provado depois do corte inicial: CARD e PIX passaram em 38 verificacoes sob a politica CSP produzida pelo servidor, preservada antes de qualquer reescrita do antivirus local. Provedor de cartao, API e Turnstile sao doubles declarados; nao e homologacao externa. Cancelar, expirar, F5, recusar e reenviar mantiveram a mesma intencao e uma unica ordem/cobranca no journal independente do servidor de teste. A suite completa do menu tambem passou 1.210/1.210 antes desta alteracao adicional de URL.
