# Revisão independente CAP — integração auxiliar, 30/09/2026

Checkout autoritativo `C:\Users\Luiz\Documents\GitHub\MaWall`, branch `feat/loja-app-v5`. HEAD de referência `6ed5a6f84db184ff1bff6c9c0775bbbb0b89a7cd`; sourceHash `1bd05a8de0a8c987196daa01fd7e7460e392268afaa06e44148807ad94eb720f`; artifactHash `a5f2c11100ed5e49f62b911d9c30f54b78f4097ef506eaf79ea353f68cd2e98a`; HTML SHA256 `cd4decbc604dd86593906e1aa35736a759501ff380ecfa77b047c5b20e0d9267`.

## Resultado atual

`wave2-captcha-App-isolated-policy-probe.json`: **2/2 casos CARD/PIX, 39 verificações PASS**, Edge154/Node22.23.3, cleanup sem erro. App construído + servidor SPA real, controles trusted e perfis isolados. API/PSP/ACS são fixtures locais declaradas, sem operação financeira externa, homologação de emissor, autenticação SMS ou publicação inferida.

Resposta original do serve real entregue literalmente no perfil isolado, com nonce/header/meta e origens exatas Cloudflare/PSP preservadas. Proteções do host permaneceram ativas. Widget/iframes declarados carregaram sob essaCSP; cancelar/foco/renovação/retryF5 preservam iframes, UUID e snapshot, não antecipamPOST nem persistemCAP.403 mantémunknown; três tentativas retornam um pedido/uma cobrança, sem novo token no retry.

Pix1o usa QR realmente carregado gerado pela fixture a partir do mesmo payload não pagável mostrado no código de cópia. A prova verifica imagem decodificada pelo browser e igualdade literal desse payload; não afirma leitura óptica por câmera ou homologaçãoPSP. Light/dark foram inspecionados. Os pareceres estáticos e recibos antigos abaixo permanecem histórico, sem substituir a prova atual.

## Parecer das costuras

- `apps/menu/src/api.ts:1499–1515`: quinto argumento opcional `captchaToken`; o adaptador usa `sealCaptchaIntoBody(sealCardIntoSnapshot(snapshot, sealedCard), captchaToken)`. Mantém rota, `Idempotency-Key`, timeout, ausência de retry automático e schema. Token ausente devolve os mesmos bytes. O helper não muda quantia, provider, tokenização, UUID ou snapshot canônico.
- `apps/menu/src/state/turnstile.ts:16–34`: SDK fixo `https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit`; carregamento compartilhado, timeout e remoção no erro. `:40–44` acrescenta apenas um campo efêmero à frente do corpo, preservando o restante byte a byte e limitando a prova a 2048 caracteres. `services/api/src/public-store/public-order.service.ts:498–502` remove essa prova da identidade idempotente.
- `apps/menu/vite.config.ts:448–474` e `scripts/lib/hermetic-vite-build.mjs:183–194`: somente a origem exata de Cloudflare entra em `script-src` e `frame-src`; as origens do PSP são preservadas. Isso corresponde à [documentação oficial de CSP do Turnstile](https://developers.cloudflare.com/turnstile/reference/content-security-policy/), consultada em 30/09/2026. Não requer alargar `connect-src` para todo HTTPS; o modo pre-clearance exige `self`, que já existe.
- `apps/menu/serve.mjs:764–779`: a substituição do prefixo `script-src 'self' https://sdk.mercadopago.com` mantém o sufixo Cloudflare ao acrescentar nonce/device origin. A revisão estática confirma compatibilidade; o teste de HTML servido do root é evidência separada.
- `CaptchaDialog.tsx`: campos/response-field do widget ficam separados do journal/drafts; action fixa `checkout`; instância expirada ou com erro só retorna ao estado utilizável após Retry explícito; callback antigo de instância desmontada é recusado. Provider `recaptcha` aparece como indisponível, sem autorização fictícia.
- `CheckoutScreen.tsx:2062/2103`: `captchaPending` suspende a apresentação do overlay financeiro enquanto a Sheet de CAPTCHA está aberta. Preserva o lock de envio. A prova integrada atual do App confirma foco exclusivo, cancelamento e restauração, sem ocultar sessãoPSP.
- `services/api/src/antifraud/captcha.service.ts:131/175–180`: Siteverify só no servidor, hostname comparado por igualdade com lista configurada e action esperada conferida para Turnstile. Segredo fica no servidor e não é incluído nos logs. `public-store.controller.ts:1232–1242` exige token novo inclusive no replay da mesma UUID porque a verificação ocorre antes do kernel. Esse comportamento combina com o [contrato oficial de uso único e validação de hostname/action](https://developers.cloudflare.com/turnstile/get-started/server-side-validation/). **O App final pede prova nova em toda retentativa sem alterar o pedido congelado, conforme os casos CARD/PIX integrados no topo.**

## Achados reproduzidos e corrigidos pelo integrador

1. **Identidade de request no hook.** `request A → cancel + request B` no mesmo batch e com mesmo siteKey reaproveitava o widget; o callback de A resolvia B. Reprodução em `wave2-captcha-request-review.mjs` retornou `widgetCount=1` e `staleProofAccepted=true`. Root acrescentou Pending.id, keys e callbacks vinculados ao request exato. O rerun independente retorna dois widgets e ignora a prova antiga; a prova atual resolve B e a duplicata é ignorada. JSON registra o hash do hook corrigido.
2. **Paridade de hosts na capability.** O root corrigiu `captchaActiveFor` para exigir hosts em Turnstile e a mesma lista/regex/limites de `resolveCaptchaSetup`: nomes exatos, sem wildcard, URL ou porta. Leitura independente confirma a paridade; testes de matriz da API são medidos pelo root.
3. **Sintaxe de siteKey.** Configuração `PUBLIC_CHECKOUT_CAPTCHA_SITE_KEY='public.key'` era aceita como `on/true` no servidor, mas rejeitada pelo parser público `^[A-Za-z0-9_-]{1,200}$`, interrompendo bootstrap. Reprodução Node pura confirmou `on/true/clientSyntax=false`. Root alinhou config e capability com a sintaxe do cliente e ampliou a matriz. Rerun/final suite desse corte permanecem com o root.

## Provas desta revisão

- `node --test apps/menu/src/captcha.behavior.test.ts`: **4/4 PASS, zero fail/skip**. Três casos anteriores preservados. O novo caso usa React real + hook real + CaptchaDialog real, com renderer Turnstile declarado: ausência de descriptor, concorrência recusada, cancel/reopen no mesmo batch, prova antiga/atual/duplicada e rejeição no unmount.
- `wave2-captcha-request-review.json`: **5 verificações PASS**, dois widgets removidos e prova antiga ignorada, hook SHA256 `c28e0d042d04f777866bb26b773521ffc2454bde1cac9c9ec442dd1c3b89b89d` no momento do rerun.
- `wave2-S3a-controller-proof.json`: depois do novo observer de foco do cartão, os nós completos SDKmount e seal continuam byte iguais. O handler de Checkout contém somente a alteração de nota Crédito/Débito previamente revisada; nenhum pin foi atualizado por esta frente.

## Histórico da prova integrada do checkpoint78ff

`wave2-captcha-App-isolated-policy-probe.json`: **2/2 casos, 38 verificações PASS**, CARD e PIX, App construído e servidor SPA real, Edge154.0.4258.37. HTML `9b6665ffc7e27e8a379b98281dcd283888eb756aec801242d4a24810dc02da5f`, receipt source `42dc5936405c36ee2fa07a0f7425b336ca18bb437c90bd9e250b8da80984d061`, artifact `67c678bd1cdb47e745828e08c78ce6fc7743a461655125ab0e7d671af717a902`.

A resposta HTTP original do `serve.mjs` foi capturada antes da reescrita pelo antivírus local e entregue literalmente via CDP no perfil isolado. A política, nonce/header/meta e as origens exatas do produto foram preservadas; nenhum antivírus ou proteção do host foi desativado. Scripts/iframes Cloudflare e PSP declarados carregaram no navegador sob essa política. A prova anterior via HTTP normal continua como evidência de ambiente com reescrita externa, não como identidade da CSP original.

O teste integrado comprovou foco exclusivo da Sheet, ausência de POST antes da prova, cancelamento sem envio, callbacks antigos/expirados ignorados, renovação explícita, preservação das três instâncias PSP ao abrir/cancelar, um seal por submit explícito, F5 e retentativa unknown com mesma UUID/comando e nova prova. Três tentativas retornaram um pedido/uma cobrança sem novo token de cartão; a recusa403 intermediária preservou o journal. Provas efêmeras CAPTCHA não foram persistidas no comando/journal. Os seis blocos auxiliares App/API/CSP foram revisados e repinados explicitamente pelo integrador, sem alteração de pin por esta frente.

## Limite para publicação

As adições CSP/API são adequadas como integração auxiliar explicitamente autorizada pelo dono, com diff/pins registrados pelo integrador. A prova local integrada acima cobre a costura App e substitui essas pendências históricas. Não confirma CAPTCHA ativo, aprovação do release ou homologação externa: configuração/validação real dos hosts e provedor de produção permanecem separadas. SiteKey/widget/API declarados de teste não substituem essa prova externa. Capturas e perfis canônicos usam o pacote final indicado no topo; o checkpoint78ff continua histórico.

## Proveniência do replay6ed

A atualização exclusiva de uma baseline de EOL mudou a identidade do build e os nomes de chunks. A frente repetiu diretamente seus controles, recuperação e capturas no artefato6ed identificado acima. Os dois perfis Linux foram medidos novamente em janela quiet com o mesmo snapshot. Não houve normalização de arquivos, equivalência binária inferida ou rebatismo de prova6cf. O pacote6cf completo foi preservado antes da repetição, com recibo, relatórios, fotografias e hashes próprios.
