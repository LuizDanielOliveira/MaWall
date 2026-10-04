# Auditoria de contrato de pagamento — leitura, sem alteração financeira

Base: `C:/Users/Luiz/Documents/GitHub/MaWall/restaurant-os`, branch `feat/loja-app-v5`, HEAD observado `736d2c870a086d73a0084616b53172025450fdf2`, com mudanças locais compartilhadas. Frontend continua sendo ajustado pelo agente responsável. Esta nota não certifica cobrança externa real.

## Estados e ações que a interface pode representar

| Tela / evento | Autoridade real | Comportamento permitido |
| --- | --- | --- |
| Etapas 1/2/3 | Variante `store.variants.checkout === STEPS`; `CheckoutScreen.advanceStep` | Recebimento/agendamento → pagamento → revisão/contato/total; mudar etapa não cobra. |
| Cartão, foco e CVV | Campos seguros do SDK Mercado Pago; foco no iframe externo | A projeção pode virar e destacar o campo. PAN, validade e CVV não são copiados do iframe para a loja; nome, bandeira e parcelas podem aparecer. |
| Confirmar cartão | Preparação/validação de dados no formulário | Não equivale a aprovação financeira; enviar pedido é o comando financeiro separado. |
| Revisão | Escolhas locais + valores cotados/canônicos | Mostrar recebimento, quando, pagamento e totais; botões Alterar voltam às etapas. |
| Banco exige autenticação | API responde `cardChallenge: {url, creq}` no POST efetivo | Abrir a confirmação real do emissor por gesto do usuário; `Já confirmei` apenas consulta o pedido. |
| Banco/antifraude ainda analisando | `paymentStatus=PENDING` | Aguardar e consultar; não afirmar push enviado, autenticação concluída, pagamento aprovado ou liberar outra cobrança. |
| Pagamento aprovado | PSP `approved` + `accredited`, identidade e valor validados; tracking `PAID` | Mostrar aprovação/confete e acompanhamento. Um clique ou temporizador nunca produz PAID. |
| Pix | QR e vencimento devolvidos pela API; `paymentAction` do tracking | Copiar/mostrar o mesmo QR vigente; `Já paguei` consulta; apagar QR após término. |
| Recusa/expiração/estorno | `EXPIRED`, `REFUND_PENDING`, `REFUNDED` e estado do ticket | Mensagem correspondente; não conservar confirmação do banco como ação disponível. |

## Código conferido

- `services/api/src/payments/mercadopago-card.client.ts:448`: POST `/v1/payments`, captura imediata, modo 3DS `optional`, chave idempotente estável. `:805` só classifica captura com `approved/accredited`; `:826` traduz o envelope real de desafio.
- `services/api/src/payments/payment-charges.service.ts:2836`: desafio mantém cobrança PENDING e grava ID PSP para reconciliação; não marca pagamento como recebido.
- `services/api/src/public-store/public-order.service.ts:2679`: entrega `cardChallenge` efêmero, mantém ticket vivo. Recusa definitiva em `:2762` é `PUBLIC_ORDER_CARD_DECLINED`.
- `services/api/src/public-store/public-order-tracking.ts:739`: estados públicos são PAID, PENDING, EXPIRED, REFUND_PENDING, REFUNDED. `:577` só devolve ação Pix quando aplicável.
- `apps/menu/src/App.tsx:1471`: desafio só nasce do envio efetivo nesta sessão, não do replay do recibo. `:2455` separa Pix de cartão por método e estado.
- `apps/menu/src/screens/DoneScreen.tsx:512`: tracking consulta o servidor; não aceita conclusão financeira por mensagem da janela bancária. `:1044` abre documento de desafio separado.
- `apps/menu/public/3ds.js`: lê chave opaca de uso único do armazenamento da mesma origem, apaga antes de usar, verifica prazo/HTTPS e faz POST `creq` ao iframe do emissor. Não recebe URL arbitrária no fragmento. Validade local do envelope é de dez minutos e não estende o prazo do banco.
- `apps/menu/src/screens/TrackingScreen.tsx:69`: aprovação visual requer PAID, pedido sem desfecho ruim e celebração desta sessão.
- `apps/menu/src/screens/PixScreen.tsx:35`: verificação manual apenas chama `view.refresh()`.

## Achado concreto encaminhado ao frontend

`DoneScreen.challengeContent` estava condicionado apenas à existência de `cardChallenge`, permitindo que a ação de confirmar permanecesse depois de PAID, EXPIRED, estorno ou recusa. Encaminhado ao agente de frontend para restringir a estado não terminal e pedido não encerrado. A primeira resposta pode anteceder o primeiro tracking, então `paymentStatus=null` inicial com envelope válido não deve impedir abrir o desafio. Nenhuma função financeira foi alterada por esta auditoria.

## Limites reais

- A autenticação 3DS depende do emissor e do risco. Não deve aparecer como etapa obrigatória em toda compra nem afirmar que o banco enviou notificação.
- O desafio não é restaurado em F5/replay: o envelope não fica no recibo durável e não há endpoint de renovação. O tracking continua podendo confirmar o desfecho financeiro. Após perda da sessão de desafio, a interface deve manter a pendência honesta, sem gerar nova cobrança automaticamente.
- A aplicação não replica a tela interna de autenticação do banco: exibe o iframe real do emissor. O contorno visual da loja pode seguir o design.
- A projeção decorativa mantém número/validade/CVV mascarados. Ler o conteúdo dos campos seguros para imitar os dígitos do protótipo alteraria a fronteira existente. Nome, bandeira, parcelas, realce de foco e giro permanecem possíveis.
- Sem uma compra de homologação que realmente exija desafio e posterior confirmação externa, a implementação e suas regressões locais não provam o sucesso de um ACS/banco real.
- Carteira salva permanece OFF: a prova externa e o caso de criação PSP totalmente incerta antes de persistir o ID ainda impedem ativá-la.

Fonte oficial consultada: [Mercado Pago — integração 3DS com Payments](https://www.mercadopago.com.br/developers/pt/docs/checkout-api-payments/how-tos/integrate-3ds). Confirma `optional`, captura automática, `pending_challenge`, POST `external_resource_url`/`creq`, decisão posterior do provedor e prazo bancário aproximado de cinco minutos.

## Recibo de validação backend encerrado

Lint canônico: `work/password-wallet-api-lint-rerun.log`, PASS/exit 0, dívida 880, nenhum teto aumentado. Typecheck/build: `work/password-wallet-final-typecheck-build.log`, exit 0. Integração PG16 ampla: 142/144 suítes e 1.141/1.144 testes passaram; as duas suítes concorrentes falhas foram repetidas integralmente em cluster novo, sem afrouxar teste, e passaram 17/17 (`work/password-wallet-integration-concurrency-rerun.log`). Os recibos originais com falhas foram preservados.
