# Onda 2 — S2: produto, montador e sacola

Checkpoint final da frente no checkout autoritativo `C:\Users\Luiz\Documents\GitHub\MaWall`, branch `feat/loja-app-v5`. HEAD de referência `6ed5a6f84db184ff1bff6c9c0775bbbb0b89a7cd`; sourceHash `1bd05a8de0a8c987196daa01fd7e7460e392268afaa06e44148807ad94eb720f`; artifactHash `a5f2c11100ed5e49f62b911d9c30f54b78f4097ef506eaf79ea353f68cd2e98a`; HTML SHA256 `cd4decbc604dd86593906e1aa35736a759501ff380ecfa77b047c5b20e0d9267`.

## Resultado atual

`wave2-S2-probe.json`: **9/9 cenários, 76 verificações PASS**, Edge154/Node22.23.3, cleanup sem erro. App construído + servidor SPA real, controles trusted e perfis isolados. API/PSP/ACS são fixtures locais declaradas, sem operação financeira externa, homologação de emissor, autenticação SMS ou publicação inferida.

PAGE/SHEET/desktop/F5/edit de linha, nota280, required/teclado, builder MAX canônico/min1/min2/substituição da segunda metade, remove/Undo inclusive última linha, cupom por quote e endereço salvo com confirmação/cotação nova foram exercitados. A seam Escape restaura foco ao hit/+ do mesmo produto; não inventa origem em edição/rota/F5.

Rodapés reais usam fallback em fluxo quando necessário; Cart usa scrollport acima da altura medida do CTA e containing block local para PriceTicker SR. Os contratos de overflow/offline/Undo da campanha têm provas dirigidas próprias. TABLE esconde endereço/cupom/benefícios privados e mostra a mesa publicada, sem inferir execução da apresentação.

Referências1f–1i claras/escuras e desktop produto foram inspecionadas visualmente e pertencem ao manifesto final do mesmo pacote. Imagens são dados declarados da fixture, sem fidelidade comercial/pixel a pixel prometida. Os resultados iniciais abaixo permanecem histórico de implementação.

## Mapa do design e comportamento

| Tela | Implementação | Estado neste corte |
|---|---|---|
| 1f — Produto PAGE | `restaurant-os/apps/menu/src/screens/ProductScreen.tsx:22` | Catálogo real por `route.param`, nome/descrição/tag/tempo publicados, ProductMedia real com galeria/vídeo existente, hero de 360px, voltar, grupos nativos, nota de até 280 caracteres, quantidade e CTA condicionado aos grupos |
| 1g — Produto SHEET | Mesmo arquivo, `ConfiguredProduct` | Usa exclusivamente `Sheet.tsx` para foco/trap/inert/Escape/drag; hero de 210px; ≥62rem sempre Sheet. Variante ausente mantém Sheet legado |
| 1h — Montador | `screens/BuilderScreen.tsx:14`, `components/BuilderHalves.tsx` | Somente `HALF_AND_HALF` com um grupo `MAX_OF_SELECTED` max2 ganha prato/grid. Metadados incompatíveis caem no configurador real. Cartões de tamanho com preço base+delta canônico, até duas metades; terceira substitui segunda preservando primeira; adicionais restantes também validados |
| 1i — Sacola | `screens/CartScreen.tsx:19`, `components/CartLines.tsx` | Linhas reais com preço total, configuração/nota, editar, stepper e lixeira em quantidade 1; desfazer na posição removida, inclusive última linha; sugestões reais; cupom pela cotação; totais existentes; mínimo/máximo; endereço salvo precisa nova conferência/cotação |

Fontes de design: plano `09-plan-v1.md` rows 41–63, mock `docs/mockups/loja-app-v5/Loja App.dc.html` template 234–423 e renderVals 1247–1273, adendo `10-continuation-v2.md`, roteiro S2 com posse de arquivos substituída pela divisão atual de escritores.

## Arquivos de posse S2

- `screens/ProductScreen.tsx`, `BuilderScreen.tsx`, `CartScreen.tsx`.
- `components/BuilderHalves.tsx`, `CartLines.tsx`, `CouponChip.tsx`, `DeliveryProgressBar.tsx` — todos consumidos por telas reais. `ScheduleSlots` não foi criado: pertence ao checkout posterior.
- `state/catalog-draft.ts` e `.test.ts`: lookup opaco, limpeza de opções removidas/indisponíveis no rascunho, composição do builder, ordem/replacement, apresentação da linha e sugestões sem duplicação.
- `state/modifiers.ts` e `.test.ts`: grant adicional do root para espelhar pricing MAX no helper canônico.
- `strings-catalog.ts`, `shop-catalog.css`, este handoff e `wave2-S2-probe.mjs`.

No corte inicial, App e componentes compartilhados ficaram com o integrador. No checkpoint78ff houve grant pontual para `App.tsx`/`ProductCard.tsx`: restauração de foco pelo ID do produto e tipo de controle real (`hit` ou `add`) após Escape/retorno, sem origem fictícia em edição/rota/F5. Ambos os acionadores foram provados em navegador. Demais alterações comuns permanecem com os respectivos escritores; nenhum bloco financeiro foi alterado nesse seam.

## Pricing e autoridade

`state/modifiers.ts:85`: grupos `MAX_OF_SELECTED` cobram somente o maior acréscimo selecionado uma vez; demais grupos conservam soma×quantidade. `groupStates:34` recusa qty diferente de 0/1 nos MAX mesmo quando a contagem cabe no teto. O mínimo efetivo continua vindo de required/minSelected: um grupo min2 não libera CTA com uma metade. Unknown/ausente pricingMode conserva SUM.

Espelho do servidor `services/api/src/orders/modifier-selection.ts:180`: quantidadeMAX1 e aplicação do preço somente na opção mais cara; recibo/KDS continuam com as opções selecionadas e preço aplicado pelo servidor. O cliente nunca envia preço escolhido. Toda UI usa `configuredUnitCents` e os limites de Money Core; não há segunda política de desconto/cupom.

As escolhas permanecem `ModifierChoice {modifierId,quantity}`. A ordem de seleção de metades é preservada para definir primeira/segunda; apresentação “meio a meio” é derivada na sacola e **não muda** o nome/nota/preço da linha persistida. Edição do builder preserva quantidade e nota da linha, pois o design não possui esses controles no montador.

Inicialização de review/edição: `availableDraftSelection` elimina IDs removidos/indisponíveis e quantidades malformadas. Nenhuma opção nova é selecionada automaticamente; se era obrigatória, o grupo fica pendente para decisão explícita. Quantidade MAX2 antiga permanece inválida e revisável, sem ser convertida silenciosamente em1.

## Costuras tipadas para o integrador

`ProductScreenProps` compartilhado com Builder:

```ts
{ itemId?: string; initial?: ConfiguratorDraft; editingIndex?: number; onClose?: () => void }
```

Default itemId é `shell.route.param`; close é `shell.back`. Só fecha/voa quando `shell.addConfigured(...) === true`. O integrador entrega o draft da linha editada e key/retorno adequados, roteia para `/produto/:id` ou `/montar/:id`, preservaHome atrás doSheet, F5 resolve catálogo. A rota contém id do produto; um rascunho não confirmado não é armazenado adicionalmente por S2.

```ts
type CartScreenProps = {
  onStepQuantity: (index: number, delta: 1 | -1) => boolean;
  onUndo: () => void;
  addressSheetOpen?: boolean;
  onOpenAddressSheet?: () => void;
  onCloseAddressSheet?: () => void;
  onNewAddress?: () => void;
  addressLabel?: string | null;
  couponsReady?: boolean;
  publicCouponsCount?: number | null;
};
```

Responsabilidades root:

1. Registrar somente os três chunks reais; integração de App/goTo/openProduct/editLine; sacola mobile; painel lateral desktop existente com guardas equivalentes.
2. Retirar bloqueio interinoMAX/HALF em openItem/addConfigured após o helper validado. `addConfigured` deve validar nota≤280, option.available e índices/limites no instante da mutação.
3. `onStepQuantity` não pode ser `cart.stepQuantity` puro: deve guardar submissionLock e branch maxItems/maxOrderCents. `onUndo` restaura a remoção e limpa undo sob as mesmas guardas.
4. Esconder UndoToast global durante cart: a própria lista renderiza undo na posição correta.
5. Modal `'cart-address'` pertence à fila global, permitida na rota cart. Cart não cria fila privada; Sheet só é montado quando props autorizam. `useSavedAddress` existente abre AddressStep preenchido, zera quote e exige cotação nova; o texto explica essa conferência. `onNewAddress` limpa formulário/quote e abre um endereço novo.
6. Quote inicial PICKUP deve existir em cart além de checkout quando cupons estiverem ativados. `CouponChip` mantém input local e chama `applyCoupon(code)`/`applyCoupon('')`; não invalida quote a cada tecla. Desconto/aplicado só usa quote real.
7. S4 já integrou contagem pública + tela real de cupons. `couponsReady` default false ainda omite o destino indisponível; contagem depende de capability couponsList e n>0. Não existe contador fictício.

## Limites explícitos do contrato atual

- Quote atual não publica outcome/escopo de cupom recusado: não foi inventada a frase “vale só para entrega/retirada”. Falha uniformemente explicada com tentativa possível.
- Frete grátis é preview de threshold publicado; só declara confirmação quando quote válido dentro da faixa tem fee0. Abaixo do threshold mostra valor restante; atingido sem quote pede conferência. Não decide taxa nem aplica automaticamente um cupom local.
- Pontos somente para `shell.account` verificada+capability+programa, estimativa fornecida pelo shell sobre subtotal−discount. Perfil telefone local não autoriza Clube/remoto, sem SMS/WhatsApp nessa UI.
- D6: multiplicador de tamanho×1.6 do mock não existe no contrato. S2 usa deltas reais, sem “serve 2/4” inventado. Imagem ausente usa iniciais/arte decorativa.
- TABLE/envio/Auth/receipt v5 permanecem com integrador/backend. S2 não envia mesa, não cria Bearer, não interfere em provider/cents/idempotency/recovery.
- CSS usa camada screens, tokens de escala, 0!important e pedido de alvo via `--store-target-block`, respeitando camada a11y final. Alguns tamanhos de leitura/alvos diferem do mock para manter escala/piso publicados.

## Histórico da implementação — resultados anteriores ao artefato final

- Node 22.23.3 portátil; `node --test ...state/modifiers.test.ts ...state/catalog-draft.test.ts`: **24/24** finais (17 modifiers+7 catalog). SUM legado, MAX one/two/qty inválida/min2/empate/teto, ordem/substituição, catálogo opaco, rascunho com opções removidas/indisponíveis, apresentação sem mutação, sugestões reais sem duplicação.
- `pnpm exec tsc --noEmit --strict --noUnusedLocals --noUnusedParameters ... src/screens/{Product,Builder,Cart}Screen.tsx` isolado: **passou**. É prova das três entradas/dependências; ainda não é tsc/build global integrado.
- Batch focused freeze/css/pure: **39/40**, sendo **6/6 freeze**, 23/23 pure, 10/11 css. A única falha CSS tinha apenas quatro alvos em arquivos de outros escritores (`shop-account.css`: três, `shop-checkout.css`: um); foi enviada ao root para corrigir. Os próprios alvos S2 foram corrigidos sem elevar baseline.
- Não houve build completo concorrente nem browser sobre artefato velho. `wave2-S2-probe.mjs` está pronto com oito cenários S2 (PAGE/SHEET/desktop/text200, builder min1/min2 e variante de produto SHEET, sacola undo/cupom/endereço/F5) e um cenário suplementar S5 (foco de agenda, esquecer perfil e entrada local por telefone), mas **não executado ainda** neste corte. Screenshots/surfaces e gate global serão registrados após integração/root build estável.

As falhas concorrentes de CSS e a ausência de integração acima descrevem o corte inicial; não substituem o resultado atual no início deste arquivo. A revisão de fidelidade continua parcial e a homologação externa/release dependem das provas finais da campanha.

Conclusão atual: App construído6ed, 9/9 cenários e76 checks; fonte/receipt/HTML identificados no topo. Capturas e canônicos foram executados nesse mesmo pacote. MAX/HALF/SUM, preços e cupons continuam com autoridade canônica/servidor; nenhum preço, imagem, benefício ou OTP ausente foi inventado para aproximar o mock. Este pacote foi executado diretamente no novo build6ed, inclusive capturas e canônicos. Não há alegação de equivalência binária ou normalização de chunks; o pacote6cf original permanece preservado como histórico.

## Proveniência do replay6ed

A atualização exclusiva de uma baseline de EOL mudou a identidade do build e os nomes de chunks. A frente repetiu diretamente seus controles, recuperação e capturas no artefato6ed identificado acima. Os dois perfis Linux foram medidos novamente em janela quiet com o mesmo snapshot. Não houve normalização de arquivos, equivalência binária inferida ou rebatismo de prova6cf. O pacote6cf completo foi preservado antes da repetição, com recibo, relatórios, fotografias e hashes próprios.
