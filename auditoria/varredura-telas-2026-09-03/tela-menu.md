# /app/menu — Cardápio, e o achado que atravessa cinco telas

Auditada por mim, no laço principal, em 03/09/2026.

## Arquivos lidos

- `apps/web/src/components/menu/ProductForm.tsx`, `AvailabilityNow.tsx`,
  `menu.utils.ts`
- `services/api/src/public-store/public-menu.service.ts:482`
- `services/api/src/public-store/public-order-inbox.service.ts:2370-2376`
- `services/api/src/public-store/public-store.controller.ts:242,664-687`

## Veredito

A pergunta que importa nesta tela é se o que o dono edita chega ao cliente, e
**chega**. Não achei divergência entre painel e loja. O módulo também carrega a
disciplina certa: há um bloco em `menu.utils.ts:34-44` explicando por que uma
função de margem foi REMOVIDA — ela derivava custo cru enquanto o resto usa a
autoridade única do servidor, e estava sem nenhum call site, "uma armadilha
esperando o próximo que precisasse de margem".

## O que conferi, e por que passou

### Pausar um produto chega ao cliente, e é revalidado no pedido
`public-menu.service.ts:482` monta `available: product.isAvailable &&
!unsellable`. E, o que importa mais, `public-order-inbox.service.ts:2370-2376`
**revalida no momento do pedido**: se o produto foi pausado entre o cliente
navegar e finalizar, o pedido é recusado ali. É a fronteira certa para
revalidar.

### O cache não segura catálogo velho
O endpoint do menu sai com `public, max-age=0, must-revalidate` e `ETag`
(`public-store.controller.ts:680-681`). Conferi na produção: o corpo volta com
`cache-control: no-store` e `etag`. Ou seja, o cliente sempre revalida — pausar
o salmão às 20h aparece na próxima requisição, não no próximo deploy.

### A tela diz o que ela NÃO faz
`AvailabilityNow.tsx:15-18` registra que não existe pausar por canal nem até um
horário, porque `isAvailable` é booleano e não há onde guardar canal, motivo ou
retorno — e que um seletor de duração que não persistisse a duração seria "uma
promessa que o sistema quebra sozinho na hora seguinte". É a postura certa.

## Achado que NÃO é desta tela, é de cinco

### Cinco telas mostram a mensagem crua do servidor ao operador
- tipo: estado-faltando
- gravidade: serio
- onde: `billing.utils.ts:298,321` · `cash.utils.ts:64-65` ·
  `inventory.utils.ts:106-107` · `menu.utils.ts:48,52` ·
  `orders.utils.ts:319,338`
- o que acontece: as cinco terminam em `return error.message` — o texto que o
  backend produziu, direto na tela de quem está fechando uma conta, contando
  dinheiro, dando baixa em estoque ou mexendo em preço. Algumas tentam
  reconhecer o caso antes, procurando **substring em português** na mensagem
  (`producao`, `ja fechada`, `maior que o valor restante`); quando nenhuma casa,
  cai no cru. Qualquer mudança de texto no servidor muda silenciosamente o que
  o operador lê.
- o contraste que prova ser decisão, não descuido: `lib/auth-error-message.js`
  tem política ESCRITA de que "o `message` remoto nunca é lido", e o catálogo é
  injetado pela UI. Duas políticas opostas para o mesmo problema, no mesmo
  produto — e a que vale nas telas de dinheiro é a permissiva.
- sugestão: o servidor devolver `code` tipado nesses caminhos e as telas
  mapearem por código, como a autenticação já faz. Enquanto isso não existir,
  no mínimo trocar o `return error.message` final por uma frase genérica com o
  código do erro ao lado, para o suporte ter o que perguntar sem despejar
  jargão no operador.

## Não consegui

- Não medi em navegador (regra da varredura).
- Não confirmei o comportamento com grupo de complemento aninhado profundo — o
  formulário aceita, mas não testei o limite.
