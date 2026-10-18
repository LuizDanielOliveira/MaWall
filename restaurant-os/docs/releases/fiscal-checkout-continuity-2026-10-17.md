# CPF/CNPJ fiscal no pedido público — 17/10/2026

O dono pediu continuar o trabalho fiscal do Claude e usar o token Focus disponível no computador. A implementação inclui o CPF/CNPJ opcional no checkout e a nota no acompanhamento. Aplica-se o esclarecimento de continuidade funcional do pagamento de 30/09/2026 registrado nos dois testes `payment-rail-freeze`: alterações auxiliares revisadas são permitidas, preservando pagamentos.

O coordenador revisou independentemente o diff completo de `App.submit`: somente um campo opcional de entrada, uma recusa antes do journal quando a API deixa de suportar o campo escolhido e o transporte opcional ao snapshot. Autorizou atualizar somente esse pino. PSP, valores, tokenização, cifra, journal, envio, consulta de recuperação e identificadores idempotentes permanecem iguais.

Pino anterior: `3690c76e90d66ca987a8ee8d40713cf5dc739574c01768378310548106fd0091`.
Pino atual: `301c1091e02f874717c3b3214cf7d8a87d2ff3c71e15f5fe036eb2d9e615dd3d`.

O CPF fica no comando congelado antes do envio. Sem CPF, `undefined` desaparece do JSON canônico e os bytes são os mesmos do pedido anterior. Com CPF, mudar o destinatário com a mesma chave é outro comando e recebe conflito; uma resposta incerta repete os bytes originais após recarregar. O documento é distinto do documento do pagador no PSP. Validação inválida acontece antes da transação e de qualquer reserva de dinheiro.

O ticket persiste apenas o CPF/CNPJ normalizado; a emissão o relê antes do despacho e respeita eventual destinatário já escolhido no documento fiscal. A consulta pública usa a credencial de acompanhamento existente por SHA-256, tenant, filial e pedido; não recebe ids internos e nunca expõe CPF integral ou XML privado. Pedidos de mesa não abrem a nota da conta compartilhada. Retenção e encerramento de tenant incluem a coluna nova.

Provas locais: testes `fiscal-recipient.test.ts` (canonical sem CPF, conservação de dinheiro, F5 e recuperação), `api-fiscal.test.ts` (shape e URLs), `public-order-fiscal.service.spec.ts` (escopo, máscara, links e validação), novos cenários em admissão/idempotência e `order-fiscal-receipt.behavior.test.ts` (atualização, links, offline, retry e abort). O checkout completo passou 24/24; os blocos congelados da loja passaram 6/6 depois do pino revisado.

Emissão com Postgres descartável: `fiscal-issue.integration.spec.ts` passou **41/41** em 17/10. Inclui CPF relido do ticket após despacho com mesmo Pix/valor e alerta para deliveries com CPF fora da janela de 24 h. A fila e o contador compartilham a mesma elegibilidade, com predicados SQL por tenant/filial sem exceção à guarda. O alerta conta o delivery pago ou fechado uma vez; exclui cancelados, sem CPF e vendas anteriores à ativação. Não emite notas antigas automaticamente. O runner aplicou as migrações no banco descartável e o removeu ao terminar.

A integração usa Focus simulada; não certifica SEFAZ, impressão física ou PSP real. O manifesto de pagamentos da API já divergia no ponto de partida (64 arquivos contra pino de 50); este trabalho não atualiza esse manifesto.
