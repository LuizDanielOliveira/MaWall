# /app/delivery — Entrega e rotas

Auditada por mim, no laço principal, em 03/09/2026.

## Arquivos lidos
- `apps/web/src/components/delivery/RoutesDeliveries.tsx` (2524 linhas — entrada), `NewDeliveryModal.tsx` (:114-120, :195, :297-303), `AddressPicker.tsx` (:26, :46-47, :78-160), `AddressMiniMap.tsx` (:17-24, :360-380, :442), `CourierOperationsModal.tsx` (:736-869), `DeliveryLocationCard.tsx` (:139)
- `services/api/src/delivery/delivery.service.ts` (:311, :331-385, :453-463)

## Veredito
A tela é honesta sobre o que mostra: a taxa do balcão vem do servidor
(`api.deliveryQuotePoint`, `AddressPicker.tsx:155-160`) e "entra no total mesmo
fora do raio, porque é ela que o servidor cobra" (`NewDeliveryModal.tsx:116-118`).
O defeito não é da tela — é do **servidor cobrar por duas réguas diferentes**,
e a tela não tem como avisar.

## Achados

### O balcão cota por zona em linha reta; o link público cota por rua
- tipo: bug
- gravidade: serio
- onde: `services/api/src/delivery/delivery.service.ts:453-463` ("Cobertura por
  ZONA (distância em linha reta origem→cliente…)", `haversineMeters`) contra
  `delivery-quote.service.ts` do link público, que cota por rota. A tela
  consome a primeira (`AddressPicker.tsx:155`, `NewDeliveryModal.tsx:118`).
- o que acontece: o mesmo endereço custa valores diferentes conforme quem
  digita — o atendente no balcão ou o cliente no link. Endereço separado por
  rio, viaduto ou via de mão única sai barato demais no balcão. Já estava
  documentado no plano de entregas (frente F3) e continua aberto; não é
  regressão, é dívida.
- sugestão: uma cotação só (`feeForDistance` alimentada pela mesma distância)
  para os dois caminhos; enquanto não houver, a tela do balcão dizer "taxa por
  zona" ao lado do valor, para o operador saber que a régua é outra.

### Tratado como padrão (ver `tela-menu.md`)
- erros de mutação mostram mensagem crua em pontos do módulo.

## O que conferi, e por que passou
- **Taxa é a do servidor, e o rodapé diz o mesmo número que a comanda**
  (`NewDeliveryModal.tsx:116-118`, `:297-303`).
- **Mapa que não esconde o pino** (`AddressMiniMap.tsx:370-373`): a escala
  acomoda o ponto mesmo fora do raio, "um ponto invisível não ajuda ninguém a
  perceber que a entrega está longe demais".
- **Geocodificação ancorada na loja** (`AddressPicker.tsx:26`): antes
  geocodificava sem saber onde a loja fica e caía em rua homônima.
- **Erros das consultas têm estado** (`CourierOperationsModal.tsx:736, :864-869`).

## Não consegui
- Não medi a diferença real de taxa num endereço concreto — exige as duas
  cotações contra o provedor de rotas.

## Correção (03/09, ao implementar)

O achado "balcão cota por zona em linha reta" estava **parcialmente errado**. A cotação do ponto
escolhido no balcão (`api.deliveryQuotePoint` → `delivery.service.ts:3185` → `measureToPoint` →
`measureRouteDistance`) usa a MESMA régua do link público: rota pelo provedor, com haversine só
como degradação registrada em log (`delivery_routing_unavailable`). O que continua em linha reta:
(a) o preço prévio de cada candidato da busca de endereço (`:3115`), mostrado antes de escolher;
(b) a cobertura por zona da Sinapse (`:463`), que é analítica e se declara assim.
Fix real: marcar o preço do candidato como estimativa (campo `estimated` no contrato + rótulo na
lista) até o ponto ser escolhido e cotado por rota.
