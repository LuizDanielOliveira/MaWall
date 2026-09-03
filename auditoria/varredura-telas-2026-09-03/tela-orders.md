# /app/orders — Pedidos

Auditada por mim, no laço principal, em 03/09/2026.

## Arquivos lidos

- `apps/web/src/components/orders/OrdersCenter.tsx` (:121-175, :556-580, :741-832, :1091-1126)
- `apps/web/src/components/orders/OrderDetailPanel.tsx` (:182-224, :293-375, :481, :946-1025, :1132-1240)
- `apps/web/src/components/orders/OrdersList.tsx` (:37-41)
- `apps/web/src/components/orders/orders.money.js` (inteiro)
- `apps/web/src/components/orders/orders.utils.ts` (:319-338)
- `apps/web/src/pages/OperationalDashboard.tsx` (:1432-1440)

## Veredito

Tela bem construída nos três pontos onde pedidos costumam quebrar: o total, o
cancelamento e a diferença entre "vazio" e "não consegui olhar". O único
defeito é o que já está registrado como padrão de cinco telas (mensagem crua do
servidor). Não achei bug de comportamento próprio desta tela.

## O que conferi, e por que passou

### O total do pedido tem autoridade declarada, e "não sei" não vira zero
`orders.money.js` existe para fechar um defeito real: a tela lia
`Order.totalCents`, que é `Int @default(0)` e ninguém escreve no fluxo de mesa,
então TODO pedido de mesa mostrava R$ 0,00 e a soma dos itens logo abaixo era
código morto. Agora a regra é a do servidor, por canal: mesa soma os itens
(cancelado sai; `unitPriceCents` já inclui complementos); balcão/retirada/entrega
usam o `totalCents` gravado pelo `DirectOrderService` (com taxa e cupom). E o
terceiro estado é explícito: sem a lista de itens, `{ cents: null, source:
"unknown" }` — quem chama mostra ausência, nunca zero inventado.

### Cancelar exige motivo, e o iFood cancela no parceiro
`OrderDetailPanel.tsx:946` bloqueia com menos de 3 caracteres; o formulário de
motivos é o mesmo para recusar rascunho e cancelar aceito, decidido pelo status
(`:359-364`), com lista dinâmica e **cota do motivo ao lado do próprio motivo**
(`:182-224` — o aviso aparece antes de esgotar). Pedido do iFood já aceito nunca
passa por `cancelOrder` (`OrdersCenter.tsx:778-782`): cancela no parceiro, porque
o backend recusa com 409. Tudo atrás de `order.item.cancel` (`:305`, `:481`).

### Vazio ≠ erro ≠ offline
`OrdersCenter.tsx:561-576` deriva o estado por `deriveRemoteDataState` com
`hasData`, `isEmpty`, `online` e `staleAfterMs: 60_000` — a mesma máquina do E3.
A caixa de entrada do link (`StorefrontInbox`) vem ANTES da central, com o
motivo escrito: o que chegou pelo link ainda não é pedido, e cada minuto parado
é um cliente sem resposta (`OperationalDashboard.tsx:1435-1437`).

## Achado (já registrado como padrão de cinco telas — ver `tela-menu.md`)

### Mensagem crua do servidor ao operador
- tipo: estado-faltando · gravidade: serio · onde: `orders.utils.ts:319,338`
- `getOrderErrorMessage` cai em `error.message`; usado em `OrdersCenter.tsx:742,771,804,832`.

## Não consegui

- Não medi em navegador (regra da varredura).
- Não exercitei a cota de motivos contra o parceiro real.
