# Onda 2 — S3a: checkout e apresentação do cartão

Checkpoint final da frente no checkout autoritativo `C:\Users\Luiz\Documents\GitHub\MaWall`, branch `feat/loja-app-v5`. HEAD de referência `6ed5a6f84db184ff1bff6c9c0775bbbb0b89a7cd`; sourceHash `1bd05a8de0a8c987196daa01fd7e7460e392268afaa06e44148807ad94eb720f`; artifactHash `a5f2c11100ed5e49f62b911d9c30f54b78f4097ef506eaf79ea353f68cd2e98a`; HTML SHA256 `cd4decbc604dd86593906e1aa35736a759501ff380ecfa77b047c5b20e0d9267`.

## Resultado atual

`wave2-S3a-probe.json`: **5/5 cenários, 175 verificações PASS**. `wave5-card-reflow-built-final.json`: **8/8 perfis, 304 verificações PASS**, 320/390 × texto100/200 × normal/reduced. App construído + servidor SPA real, controles trusted e perfis isolados. API/PSP/ACS são fixtures locais declaradas, sem operação financeira externa, homologação de emissor, autenticação SMS ou publicação inferida.

Mesmos três iframes e titular em navegação real checkout/cartão/revisão; quatro ciclos diretos CVV↔número, moldura positiva na própria face, glare/reduced, Steps3colunas normal e palavras inteiras200, zero preparação/tokenização/envio na apresentação, F5 limpa dados não persistentes e consentimento. O crescimento do cartão200 ocorre em fluxo, sem projetar PAN/validade/CVV.

Recuperação canonical Windows/Edge/Git real: **3/3 PASS**, Pix manual/F5 e Card/F5, mesma UUID/comando e um pedido/uma cobrança. Linux recovery não abriu browser: a imagem fixa não contém Git; não foi usado shim. Antes/depois do input vivo copiado pelo canonical são iguais ao snapshot. `wave2-S3a-3ds-probe.json`: **9/9 PASS**, POST creq real em ACS TLS loopback e F5 sem replay. CAP separado: **2/2 casos, 39 checks PASS**.

Botões Alterar/Alterar dados tiveram acabamento CSS corrigido sem handlers: prova fonte dirigida1/34 no fingerprint e616bc46, contraste6,73 claro/7,10 escuro,44px, hit/foco teclado e ações preservando iframe; freeze6+cascata11 PASS. O pacote construído atual contém esse mesmo acabamento. Capturas1j/l/m/n/v/w claras/escuras, desktop/text200/forced-colors foram inspecionadas.

**Desvio intencional1n:** campos seguros CARD_ONLINE ficam montados e visíveis durante a revisão para preservar a sessãoPSP; resumo/Alterar alcançáveis por scroll real. A referência fotografa essa região, sem afirmar colapso integral do mock. TABLE1k não agenda conformeD26; número do cartão decorativo é placeholder. Shake está aplicado a erro real de metadados porCSS e testado em contratos, sem afirmar disparo browser desse erro.

## Design → implementação

| Estado | Componentes/contrato | Estado e limite do corte |
|---|---|---|
| 1j — Checkout SINGLE | `screens/CheckoutScreen.tsx`, `shop-checkout-v5.css` | Cabeçalho, receber/quando/pagamento/identificação/resumo; modalidades e lista de pagamentos reais; mapa externo com localização/endereço publicado; total vem dos helpers/cotação existentes |
| 1l — STEPS 1/3 | `CheckoutSteps`, receive/when em CheckoutScreen | Barras Receber/Pagar/Revisar; somente retorno para etapa alcançada; avançar exige endereço cotado e horário válido; nenhum submit nessa etapa |
| 1m — STEPS 2/3 | `PaymentSelector`, `CardPaymentForm` | Pagamentos somente de `paymentCardsFor`; radios nativos e expansão como próximo irmão preservados; Pix, cartão, dinheiro/troco, Pix na entrega e vale conforme política real |
| 1n — STEPS 3/3 | `CheckoutReview`, identificação/resumo/consentimento em CheckoutScreen | Dados do cliente antes das linhas; revisão recebe/quando/pagamento com Alterar; consentimento afirmativo original; somente esta etapa ou SINGLE pode enviar |
| 1k — Mesa/agendado no mock | TableCheckoutScreen/adaptador TABLE do root/backend | Integrado como TABLE **sem agenda**, conforme D26. Nenhuma credencial QR no snapshot/journal; não representar mesa+agenda como combinação executável |
| 1v — Cartão frente | Mesmo CheckoutScreen em `/cartao`, mesmo CardPaymentForm, `Card3D` | Titular, bandeira detectada pelo SDK e parcelas reais; número, validade e CVV visuais são placeholders fixos. Nunca mostramos PAN/CVV/validade digitados nem últimos dígitos |
| 1w — Cartão verso | Card3D button/observer externo de foco | Flip por toque/teclado e foco real no iframe CVV; número retorna à frente. Reduced-motion remove transição/tilt; não lê PAN/CVV/validade |
| Processamento | `PaymentOverlay` enquanto sending | Card art e “Falando com o seu banco…” somente para CARD_ONLINE; outros intents “Enviando seu pedido…” sem card art. Quantia recebida do total já calculado; não faz request, charge ou confirmação |
| 1x — Desafio do banco | Trilho/DoneScreen/3DS existentes, fora da posse | Não substituído por PaymentOverlay. Desafio real do documento do produto, POST creq em ACS TLS loopback e F5 sem replay: 9 checks integrados PASS; emissor real continua separado |
| 1y — Aprovado | Resultado servidor/PaidSeal existentes, fora da posse | Não há aprovação sintetizada por CTA de cartão/overlay. Projeção PAID declarada e F5 confirmados no probe integrado; não aprova pelo clique |
| Unknown outcome não desenhado | PaymentOverlay recovery | Abriga exatamente o botão de recuperação existente; foco contido, irmãos inert, scroll bloqueado e cleanup/restauração. Não inicia novo pedido nem troca UUID |

Fontes: `09-plan-v1.md` §1.5/§1.6/§4.2/§4.3, `10-continuation-v2.md`, mock `restaurant-os/docs/mockups/loja-app-v5/Loja App.dc.html` T427–667/T945–977 e renderVals checkout/card/payOv; índice de estados `Loja App - Telas.dc.html:42–50`. O roteiro Claude foi adaptado à posse atual: não há CardScreen separado que remonte o form.

## Posse e costuras finais

Arquivos escritos por S3a:

- `restaurant-os/apps/menu/src/screens/CheckoutScreen.tsx`.
- `components/CardPaymentForm.tsx`, `PaymentSelector.tsx`, `CheckoutSteps.tsx`, `CheckoutReview.tsx`, `Card3D.tsx`, `PaymentOverlay.tsx`, `ScheduleSlots.tsx`.
- `state/schedule-slots.ts`, `state/schedule-slots.test.ts`.
- `strings-checkout.ts`, acréscimos `tc.preview` em `card-strings.ts`.
- `shop-checkout.css` (apresentação card dentro da camada components já existente), `shop-checkout-v5.css` (camada screens, lazy Checkout).
- `checkout-experience.behavior.test.ts`; `scheduled-order.behavior.test.ts` apenas a assertion de canSchedule desatualizada.
- Este handoff e provas/logs S3a.

Root integrou, sob posse própria, as props definitivas:

```ts
type CheckoutStep = 0 | 1 | 2;
{
  cardPage?: boolean;
  onCardPageChange?: (open: boolean) => void;
  checkoutStep?: CheckoutStep;
  onCheckoutStepChange?: (step: CheckoutStep) => void;
  savedAddresses?: SavedAddress[];
  onSelectAddress?: (address: SavedAddress) => void;
  onNewAddress?: () => void;
}
```

`card` e `checkout` ficam na mesma posição e Boundary `checkout:<slug>` no App. `cardPage` altera apresentação, mantém o mesmo filho CardPaymentForm, mesmos containers/IDs e SDK; root liga callbacks ao goTo e stepIndex ao CheckoutDraft. F5 de `/cartao` sem intenção online persistida volta a checkout; não restabelece cartão digitado nem token em storage.

`CardFormHandle.validateHolder(): boolean` usa apenas `holderFieldError` para nossos campos, marca erro/foca primeiro inválido. Não prepara/tokeniza/envia. Props CardPaymentForm: `experience`, `cardPage`, `onCardPageChange`, `branchLabel`. Ao confirmar visual, valida titular/CPF/e-mail, mostra “Cartão pronto para confirmar”, volta a checkout; secure fields continuam montados e visíveis. “Alterar dados” reabre a apresentação. Não há vault, salvar cartão ou cartão salvo.

Escolher endereço chama o callback root `useSavedAddress`: limpa cotação e abre AddressStep preenchido para nova confirmação. O tipo publicado só contém label, CEP, number, complement/reference; a lista exibe CEP+número sem inventar rua/distância. Esta frente não cria quoteToken por conta própria.

## Financeiro preservado e mudança auxiliar separada

`wave2-S3a-controller-proof.json` extrai nós completos com TypeScript AST e normaliza somente CRLF→LF. Comparação histórica contraHEAD39df: SDKmount/seal iguais; handler difere **somente** na nota de Crédito/Débito da maquininha:

- `CheckoutScreen.handleSubmit`: antes `e901167309a9196559698f2769f2505bd1f22c190fc04167255243527e97fe92`, depois `cfa7cb4796d58012f28f9ee6c1977c6943b85a86f083fc1a51272b0a76d5b87f`, `onlyExpectedTerminalNote=true`.
- `CardPaymentForm.SDKmount`: `4de58a49c682b7a2869d84a694f3976aeae3e598c1aff323bc749458408ea803`.
- `CardPaymentForm.seal`: `9450cbc343eb2cb17938f6495642f9130d819595cd8a2ea12c76cce467b82c64`.

Esses hashes são da prova AST, não novos pins da catraca. SDK deps `[policy.publicKey, locale]`, criação/montagem/destroy, prepare e seal originais permanecem. PAN/CVV vivem nos iframes do PSP; nenhum input cc-number/cc-exp/cc-csc novo. Holder/CPF/e-mail e installments originais continuam. Radio chips e CTA usam o único `installmentPlan`/`coerceInstallments`; o valor por parcela é o `amountCents` do plano, sem outra divisão/policy.

Root alterou separadamente `state/schedule.ts` e duas chamadas auxiliares dentro de `App.submit` para receber `freshStore.schedule`. A revisão independente desta frente confirmou que o diff completo daquele corte do bloco App.submit equivale **exatamente** à adição desse terceiro argumento em `submittedScheduleProblem` e `scheduleProblemMessage`; nenhuma outra quantia, provider, token, journal, recuperação ou idempotência mudou naquele corte. SHA do marker antigo `21b92f9d0fde87a5b02fbd03f42e14b1d412dfef95225edb4a3e777ed6352657`, novo `1efb22c96850aad7ae0e5a2beb3295fd6f33864f60840f803a3448dc6f2eb200`. O integrador registrou separadamente a autorização do dono, os diffs auxiliares e os pins subsequentes; **S3a não regravou nenhum hash**.

Ressalva comunicada ao root: scheduleBounds mínimo passou de truncar para arredondar acima do minuto, inclusive sem settings (now10:00:30 → min10:31 em vez de10:30). Evita oferecer hora que a validação rejeita por antecedência insuficiente, mas exige teste/registro explícito antes de afirmar equivalência integral de todos os defaults.

## Agenda publicada

`ScheduleSlots`/`state/schedule-slots` moram na árvore lazy do Checkout. Consomem somente timezone, openingHours e schedule publicados; respeitam enabled/lead/horizon/step, janela semanal, overnight, fechamento exclusivo, DST e dedup. Verificação barata de membership rejeita horário fora da janela/grid. Sem openingHours, preserva datetime-local legado. Com openingHours publicado mas sem slots, mostra ausência de horários real, sem lotação simulada.

Seed escolhe primeiro slot publicado elegível; o helper comum mantém validação final de lead/horizon com servidor fresco. A renderização por minute bucket evita recalcular grade a cada tecla nos campos do cliente. Configuração desabilitada não oferece Agora/Agendar em filial fechada e não permite avançar nem submit sintético.

Capacidade não está publicada por slot no contrato consumido; **não foram inventados chips “lotado”**. Escolha de slot não reserva capacidade: admissão/refusa segue servidor e erros existentes.

## Histórico de provas durante a implementação

- Node22.23.3 portátil, PowerShell no checkout autoritativo.
- Typecheck isolado strict/noUnused das entradas CheckoutScreen/CardPaymentForm/PaymentSelector e dependências: **exit0**; `wave2-S3a-typecheck.log`. Não é build completo/hermético do artefato integrado.
- `pnpm exec tsx --test` com checkout-experience, continuidade, preparação, card-payment-form, payment-selector, cash-change, scheduled-order e schedule-slots: **33/33 PASS**, zero skip/fail; `wave2-S3a-tests.log`.
- Novos testes provam que etapas não enviam cedo; consentimento obrigatório; titular e mesmo container/SDK persistem ao abrir/fechar cardPage e ir à revisão; confirmação visual chama prepare0 vezes, envio final chama1; plano3x exibe parcela canônica R$3,33 sobre totalR$10,00; endereço salvo não autoriza avançar sem quote; closed+schedule disabled bloqueia submit; recuperação unknown permanece acionável e contém foco; overlay distingue card/outros sem aprovar.
- Pure slots provam lead/horizon/window/closing/overnight, passo e timezone, disabled/sem publicação, buraco DST, membership off-grid/closing.
- Prova adicional reproduziu avanço prematuro para etapa2 enquanto CardForm lazy ainda não tinha handle (`wave2-S3a-loading-before.log`). Corrigido em advanceStep fora de handleSubmit: aguarda campos seguros e mantém etapa1. Regressão agora verde no batch33; nenhuma preparação/cobrança foi antecipada.
- `node --test pub03-contract.test.mjs css-cascade.test.mjs`: **25/29** no corte concorrente. Quatro falhas só por nova `shop-coupons.css` de outra frente ainda sem registro LAYER/IMPORTANT/exceção lazy; comunicado ao integrador. Checkout/Card próprios passam. Repetir após registry estável, não elevar baseline.
- `wave2-S3a-controller-proof.json`: **3/3 iguais** conforme acima. Review do root confirmou costuras de mesmo mount/lista/policy/SDK/recovery por leitura; não substitui browser integrado.
- Ainda não executados neste corte: fullmenu build/test, recovery browser, quality compare/budget do dist novo, 25 capturas light/dark/text200/forced-colors, homologação real PSP. Os probes S2/S5 esperam esse mesmo artefato final; não foram rodados contra distS1 antigo.

## Histórico financeiro do checkpoint78ff

No checkpoint78ff: `wave2-S3a-payment-recovery.json` **3/3 PASS** (PIX manual/F5 e CARD F5; mesma UUID/snapshot, duas tentativas e um pedido/uma cobrança, sem cardtoken no retry), `wave2-S3a-3ds-probe.json` **9/9 PASS** (CTA trusted, documento3DS do produto, POST nativo creq ao ACS TLS loopback declarado, consumo único e F5 sem replay, PAID somente após confirmação declarada), `wave2-captcha-App-isolated-policy-probe.json` **2/2 casos/38 checks PASS** (mesmos iframes, cancel/foco, prova nova no retry e journal preservado em403). Todos usam HTML9b6665.../receipt78ff e API/PSP declarados, zero homologação/cobrança externa.

As verificações históricas que diziam que build/recovery/3DS nunca haviam sido executados descrevem o corte inicial e estão superadas. Esses recibos78ff são históricos; o resultado atual no topo usa o pacote final separado. Não se declara fidelidade integral ou release por esse subset.

## Pendências honestas de fidelidade/publicação

1. Navegador integrado já provou rootgoTo/back/F5 entre checkout/card, mesmas instâncias iframe/titular, etapas preservadas internamente e dados não persistentes limpos no F5, unknown recovery e3DS. Os renders têm pares claros/escuras, desktop/text200/forced-colors no manifesto final do build6ed. A homologação do PSP/emissor real continua separada das fixtures.
2. Auto-flip CVV, moldura móvel por foco externo e microglare foram completados no checkpoint `be8dd39bc802d70fa0dace105fb95e6a1cbdafb5`. A moldura segue apenas o enum de campo, nunca o conteúdo do iframe. O brilho reproduz a passagem de 2,4s e pausa de 1,8s do HTML; reduced-motion remove o brilho e a transição perceptível. Nenhum dado do campo seguro é projetado no cartão decorativo.
3. Campos de cartão ficam visíveis em revisão STEPS enquanto CARD_ONLINE para não esconder/desmontar iframe. Há resumo “pronto para confirmar”, mas o colapso total do mock não foi aplicado. Fidelidade parcial deliberada, a revisar com browser/PSP.
4. Crédito/Débito foi implementado pelo integrador pela nota de intenção já aceita no servidor. F5 retorna ao defaultCrédito em memória; mudança de intent limpa essa nota. Nenhuma operação online/tokenização nasce da escolha.
5. TABLE foi integrado pelo root/backend e provado separadamente em quatro placements presenciais+F5. Sua tela não agenda mesa conforme D26. O conflito REQUIRED/prepayment não foi contornado mudando política. QR/ref/receipt/credenciais continuam no protocolo próprio; essa prova pertence ao handoff TABLE, não é inferida do S3a.
6. Programas/cupom/pontos/totais permanecem dados servidor/shell; telefone local não vira conta privada. Nenhuma ativação Twilio/Turnstile ocorreu. Inputs/mapas/CSS usam contratos reais sem dados comerciais inventados.
7. O shake de 440ms está aplicado somente aos metadados próprios que a validação existente marcou com `aria-invalid="true"`, e fica desligado em reduced-motion. Não usamos `:valid` nem ausência de erro como prova de validade. Checks verdes dos campos seguros continuam sob a autoridade do PSP: não fabricamos validação ou aprovação de PAN/CVV/validade. A projeção decorativa conserva placeholders fixos; essa diferença do mock protege a fronteira dos campos seguros.

### Prova do complemento de foco e efeitos

`wave5-S3a-focus-source-normal.json` e `wave5-S3a-focus-source-reduced.json`, com seus logs de mesmo nome, registram **35 verificações PASS em cada perfil**, no App servido por Vite, fixtures locais de API e iframes cross-origin declarados. Fingerprint de fonte antes/depois: `c570703ad6e09f39846d4ccf7505a8fb3ca262244fc0b05ecdea39a68fa52ac1`. São provas `source-dev`, sem receipt de build ou homologação do PSP.

Quatro ciclos diretos CVV→número produzem oito mudanças de foco reais: uma única moldura ativa, retângulo positivo e contido na face decorativa correta. Flip manual, mesmos nós dos três campos seguros e titular, zero preparação/tokenização/envio, ausência de PAN no storage e limpeza dos dados não persistentes no F5 continuam verdes. O perfil normal mede `animationName=shop-cardpay-glare` e transição da moldura `0.42s`; o reduzido mede brilho `none` e transição global de acessibilidade `0.00001s`, sem movimento perceptível. O probe não disparou o erro de metadado para medir o shake: seu seletor, tempo e redução de movimento foram verificados nos contratos CSS, sem anunciar esse cenário de navegador como executado.

Typecheck menu passou; freeze do cliente **6/6** e contratos de cascata **11/11** passaram após o complemento. `CardPaymentForm` ganhou apenas estado/metadado de foco e prop de apresentação; SDKmount, seal, preparação, validação e handlers financeiros não receberam mudanças neste complemento. Há um único watcher de foco no hook existente e um ResizeObserver local que mede somente a arte decorativa. Capturas e receipt construídos anteriores permanecem datados; a rodada construída posterior ao checkpoint deve produzir suas próprias referências. Esta prova não converte fixtures em operação real nem declara fidelidade integral dos 25 estados.

Conclusão atual: checkout, cartão, recuperação e3DS verificados em App construído no recibo final6ed indicado no topo; limites PSP/TABLE/entrada local permanecem explícitos. Nenhum resultado local declara ativação externa, publicação ou release. O App foi executado novamente no build6ed com seu próprio recibo, fotografias, canônicos e recuperação. Nenhuma prova6cf foi rebatizada; o pacote original foi preservado, sem alegação de equivalência binária.

## Proveniência do replay6ed

A atualização exclusiva de uma baseline de EOL mudou a identidade do build e os nomes de chunks. A frente repetiu diretamente seus controles, recuperação e capturas no artefato6ed identificado acima. Os dois perfis Linux foram medidos novamente em janela quiet com o mesmo snapshot. Não houve normalização de arquivos, equivalência binária inferida ou rebatismo de prova6cf. O pacote6cf completo foi preservado antes da repetição, com recibo, relatórios, fotografias e hashes próprios.
