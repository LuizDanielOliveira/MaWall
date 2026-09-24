# Campo móvel — situação em 23/09/2026

**Parte física pendente por disponibilidade do aparelho.** Luiz confirmou
iPhone 12 com Safari e relatou sucesso no fluxo normal. Não testou a perda de
conexão e, nesta continuação, respondeu que só poderá testar depois. Não se
inferem resultados de teclado, GPS ou recuperação física a partir desse relato.

O [roteiro de três etapas](../../runbooks/iphone-safari-checkout-field.md) está
preparado, com endereço/teclado, interrupção antes do envio e resultado de
pagamento incerto. As duas primeiras etapas não precisam gerar pedido/cobrança.
A etapa financeira exige sessão acompanhada e confirmação do titular.

## Evidência automatizada já existente

O recibo [mobile-checkout-operational-2026-09-23.json](mobile-checkout-operational-2026-09-23.json)
é a cópia byte a byte da execução das 02:44:56–02:45:28 UTC, sem alterar SHA,
horários ou resultados históricos. SHA-256 dos bytes:
`cf9a9c0c90c042560d553f074b8568c5f589379d8b5a34d4e2efb50587209ac7`.

| Caso Chromium local | Resultado |
| --- | --- |
| Recusa controlada do cartão e escolha de Pix, 320 × 568, claro | PASS |
| Resposta perdida e repetição do mesmo comando, 390 × 844, escuro | PASS |
| Resposta perdida e recarregamento, 360 × 800, claro | PASS |
| Assets lentos, resposta tardia e viewport reduzido, 430 × 800/340, escuro | PASS |

O recibo registra o build copiado e seus hashes. A referência de checkout era
`0fa0374535d722a55a64adacea55c806313c67b4`; o harness ainda foi incorporado depois.
Na comparação dessa referência com `276921da`, não há mudanças em `apps/menu`,
`packages` ou `pnpm-lock.yaml`. Isso explica a relevância da prova histórica;
não a transforma em execução nova no SHA final. Os campos de contato no recibo
são fixtures, não dados de clientes.

Backend, PSP e perda da resposta foram controlados. O navegador, documento,
storage, layout e interações eram reais. Houve duas tentativas e uma criação nos
casos de resposta perdida, sem token de cartão persistido ou reenviado. Esses
resultados não comprovam Safari/iOS, teclado nativo, queda do rádio, PSP real ou
deduplicação de uma transação produtiva. As provas PostgreSQL são separadas.

## Conferência da interface publicada nesta continuação

A loja Design foi aberta no navegador integrado, com um item apenas na sacola,
sem dados pessoais e sem enviar pedido. No viewport efetivo 390 × 844, não houve
overflow horizontal. A seleção de Pix exibiu **Pagar** e **Você paga pelo Pix na
próxima etapa**; a seleção anterior de dinheiro informava pagamento na retirada.
A tela de entrega apresentou CEP, número, complemento, referência e a ação de
localização. Nenhuma permissão de GPS foi concedida e nenhum endereço foi
transmitido. Essa conferência prepara os rótulos do roteiro; não é prova física.

**Decisão:** `PENDING_PHYSICAL_DEVICE`, sem alterar `promotionEligible`.
