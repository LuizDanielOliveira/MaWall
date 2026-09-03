# Loja pública — checkout e pós-pedido (`apps/menu`)

Auditada por mim, no laço principal, em 03/09/2026. É o caminho onde o dinheiro
do cliente entra; foi lida com a régua mais alta.

## Arquivos lidos

- `apps/menu/src/screens/CheckoutScreen.tsx` (:24-25, :188-226, :336-420, :494-518)
- `apps/menu/src/components/CardPaymentForm.tsx` (:150-166, :322, :350)
- `apps/menu/src/state/card-tokenization.ts` (:176-178)
- `apps/menu/src/screens/DoneScreen.tsx` (:945, :975-995)
- `services/api/src/public-store/public-order-inbox.service.ts` (:1284, :1395, :1414)

## Veredito

**Não achei defeito.** A conta sai de um lugar só, o servidor é a autoridade
sobre ela, o número do cartão nunca passa pelo nosso JavaScript, o aceite de
privacidade é obrigatório com relógio do servidor, e o cliente recusado lê o
motivo que o restaurante escreveu. É a segunda tela desta varredura em que o
desenho está certo do começo ao fim.

## O que conferi, e por que passou

### A conta inteira sai de um lugar só, e o servidor recalcula
`CheckoutScreen.tsx:336-350`: `checkoutTotals` é a única soma — o comentário
registra que antes eram três (`subtotal + taxa` aqui, no rodapé e no troco), e
com desconto elas divergiriam "em uso normal, não em caso raro". O `totalCents`
enviado (`:494`, `:518`) é expectativa, não autoridade: o servidor recalcula
comida e complementos do banco (`public-order-inbox.service.ts:1395`), congela o
desconto no ticket em vez de recalcular (`:1284`) e confirma o total a partir
do ticket (`:1414`).

### Teto e mínimo valem no checkout, não só na sacola
`:355-372`: o teto do link é reaplicado aqui porque o cliente pode ter vindo
por endereço direto ou a loja pode ter baixado o teto enquanto ele preenchia —
"bloquear só no cardápio deixaria o envio recusado com o formulário inteiro
preenchido". Entrega sem cotação não vira pedido (`:352-354`).

### Loja fechada: "para agora" fica visível e impossível
`:376-400`: o servidor passou a aceitar agendamento com a loja fechada, e a
tela seguiu junto — o modo é forçado para "agendar" e o rádio de "agora" fica
desabilitado mas visível, "para a escolha continuar legível". O comentário
explica por que oferecer "agendar" no mundo antigo seria pior que nada.

### O número do cartão não existe no nosso código
`CardPaymentForm.tsx:150-166`: `mountSecureFields(sdk, { cardNumber: '',
expirationDate: 'MM/AA', securityCode: '' }, onBin)` — as strings são
placeholders dos iframes do provedor montados nos containers
`card-secure-number` / `card-secure-cvc` (`card-tokenization.ts:176-178`).
Nenhum `cardNumber`/`securityCode` como estado, evento ou `ref` em
`apps/menu/src` fora desses pontos. A bandeira vem do BIN, perguntado ao
provedor, com resposta atrasada descartada.

### Aceite de privacidade: obrigatório, versionado, relógio do servidor
`:188-192` — `privacyNoticeVersion` "nunca um default", e "o instante do aceite
NÃO sobe daqui: ele é o relógio do servidor". O disclosure só monta quando
aberto (`:225-226`).

### Quem foi recusado lê o motivo
`DoneScreen.tsx:979-995`: o motivo que o operador é obrigado a escrever (mínimo
3 caracteres, ver `tela-orders.md`) chega ao cliente numa nota com tom próprio
(`is-reject`), porque "ficava esperando comida que ninguém ia fazer".

## Não consegui

- Não medi em navegador (regra da varredura).
- Não exercitei o desafio 3DS de ponta a ponta contra emissor real — a
  montagem do POST está coberta por teste (`3ds-challenge-origin.test.mjs`),
  não a resposta do banco.
