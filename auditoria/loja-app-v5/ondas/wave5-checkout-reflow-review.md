# Checkout e cartão — reflow e comprovação final

Resultado construído atual: Card8 **8/8,304 checks PASS** e checkout **5/5,175 checks PASS** no recibo6ed/source1bd05a8d/artifacta5f2c111/HTMLcd4decbc, detalhado no complemento final. As provas de fonte e falhas históricas abaixo mantêm sua identidade original.

## Correção de produto

Arquivos exclusivos desta frente: `restaurant-os/apps/menu/src/screens/CheckoutScreen.tsx` e `restaurant-os/apps/menu/src/shop-checkout-v5.css`. A mudança é de apresentação: reserva de espaço, reflow e altura intrínseca da arte. Não altera handlers, preços, política de pagamento, UUID, provider, preparação, tokenização, seal, journal ou recuperação. O freeze financeiro existente continua verde, sem atualização de pins.

No artefato histórico `eaf0e0de`, o número decorativo tinha altura zero em texto200. A foto `evidence/S3a-checkout-steps-text200-built-dist-frame-failure.png` e o report `wave5-S3a-text200-frame-negative-eaf-with-image.json` preservam essa falha. O cartão agora usa a face frontal no fluxo para calcular sua altura, mantendo verso/flip e placeholders. Bandeiras, parcelas e textos passam a caber na largura disponível.

No checkout SINGLE320/texto200, a medição encontrou cabeçalho366,78px + rodapé484,94px, scrollport8px e rádio comprimido1627,5px; o centro do rádio atingia o CTA. A apresentação usa o hook de rodapé existente e observa as alturas de cabeçalho, etapas, rodapé, grid e conteúdo intrínseco. Quando o espaço restante não comporta os controles, a página passa para o fluxo. O inset offline medido e seu evento de layout são considerados; observers/listeners têm cleanup. Não há leitura interna dos iframes seguros.

CSS também corrige o min-content do formulário, legenda de Parcelamento, fileira de bandeiras, CTA e identidade do balcão. As etapas mantêm três colunas quando cabem e refluem com palavras inteiras em texto200. Os botões das etapas deixam de herdar o bevel nativo. Nenhum overflow horizontal é ocultado para silenciar a medição.

## Provas de fonte

`wave5-checkout-reflow-source-final.json`: **8/8 PASS, 292 verificações**, no App real via Vite compartilhado `http://127.0.0.1:5176/`, Node22.23.3 e Edge154. SINGLE/STEPS ×390/320 ×altura844/650, todos com texto200. Fingerprint global antes/depois `4efb2f1cc5df828dd65795d743078deec1c03d7f80692d1f0a9656c2947d6bb7`; zero runtime/ResizeObserver-loop errors e cleanup vazio. São provas `source-dev`, sem receipt construído.

O clique real escolhe cartão no mesmo passo, alcança consentimento e mantém alvos44px, sem overflow horizontal. Os mesmos nós de iframe/titular sobrevivem às navegações de cartão/revisão; F5 limpa dados não persistentes e consentimento. Preparação/tokenização/envio continuam zero. As fotos de topo e consentimento em390/320 foram inspecionadas: endereço, balcão, etapas, consentimento e preço usam reflow legível.

Card8 no mesmo fingerprint produziu **7/8 PASS**. O primeiro390/normal foi medido no meio da transformação320ms: classe já frontal, número36px e moldura correta, mas largura projetada17,87px. Isso é uma falha de sincronização de medição, preservada no report; não foi convertido em PASS. O probe agora espera uma condição observável limitada (largura projetada ≥99% da largura própria, máximo1s) antes de medir os mesmos alvos44 e fotografar. Não remove qualquer assertion. A repetição construída final8/8 está registrada separadamente ao fim.

Typecheck menu passou. Execução focused com `node --test` de `checkout-experience.behavior.test.ts`, `card-preview-focus.behavior.test.ts`, `payment-rail-freeze.test.mjs` e `css-cascade.test.mjs`: **27/27 PASS, zero skips**. Os dois módulos de probe alterados passaram `node --check`.

Reprodução: `MENU_PROBE_SOURCE_URL` seleciona o Vite local; `S3A_CHECKOUT_REFLOW_MATRIX=1` seleciona os oito perfis de checkout; `S3A_REFLOW_MATRIX=1` seleciona os oito perfis de cartão; `S3A_PROBE_DIRECT_FOCUS=1` preserva quatro ciclos reais CVV↔número; `S3A_PROBE_REPORT` escolhe o JSON. O script é `wave2-S3a-probe.mjs`, com helper `probe-source-artifact.mjs`. No pacote final, usar `MENU_PROBE_DIST_ROOT`/`MENU_PROBE_RECEIPT_PATH` e retirar a origem de fonte.

## Limite visual intencional

Em CARD_ONLINE, os campos seguros continuam montados e visíveis durante a revisão STEPS, conforme o handoff S3a. O resumo e Alterar permanecem alcançáveis. A fotografia1n enquadra a região real da revisão por scroll e registra esse enquadramento; não afirma o colapso integral do mock. O manifesto declara esse limite. PAN, CVV e validade digitados nunca são projetados no cartão decorativo. Homologação do PSP/emissor real e release ficam fora dessas fixtures locais.


## Complemento construído final

HEAD de referência `6ed5a6f84db184ff1bff6c9c0775bbbb0b89a7cd`; sourceHash `1bd05a8de0a8c987196daa01fd7e7460e392268afaa06e44148807ad94eb720f`; artifactHash `a5f2c11100ed5e49f62b911d9c30f54b78f4097ef506eaf79ea353f68cd2e98a`; HTML SHA256 `cd4decbc604dd86593906e1aa35736a759501ff380ecfa77b047c5b20e0d9267`.

Card8 final: **8/8 perfis, 304 checks PASS**, sem erro runtime/RO/cleanup. Três marcadores em uma linha normal, palavras inteiras200, foco direto repetido/moldura positiva/44+ com transform observado até terminar, mesmas instânciasPSP e0operações. O resultado source7/8 anterior continua diagnóstico de medição durante o flip, sem ser renomeado paraverde.

Checkout integrado: **5/5, 175 checks PASS**, com referências claras/escuras/desktop/text200/forcedcolors inspecionadas. Acabamento dos2seletores deAlterar mediu contraste6,73/7,10 e44px na prova fonte1/34, sem mudança de handler. RecoverycanonicalWindows3/3PASS; ambienteLinuxsemGit foi uma tentativa abortada antesbrowser, separado dos2perfis canônicosLinuxverdes.

Desvio1n permanece intencional: campos seguros montados/visíveis durante CARD review, resumo/Alterar alcançáveis. Não há réplica integral desse colapso nem PAN/CVV projetados. A atualização de EOL foi comprovada por replay direto no artefato6ed, sem alegar equivalência binária. O pacote6cf original foi preservado com suas próprias fotografias e hashes.

## Proveniência do replay6ed

A atualização exclusiva de uma baseline de EOL mudou a identidade do build e os nomes de chunks. A frente repetiu diretamente seus controles, recuperação e capturas no artefato6ed identificado acima. Os dois perfis Linux foram medidos novamente em janela quiet com o mesmo snapshot. Não houve normalização de arquivos, equivalência binária inferida ou rebatismo de prova6cf. O pacote6cf completo foi preservado antes da repetição, com recibo, relatórios, fotografias e hashes próprios.
