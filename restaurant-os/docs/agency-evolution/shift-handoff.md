# Passagem de turno

A passagem está em **Sinapse → Turno → Painéis → Passagem de turno**. Ela consulta as fontes da operação, separa dinheiro, entregas e produção e grava um recibo interno com horário, versão, referências e operador autenticado. Não é uma segunda fila e não executa a pendência original.

O operador pode escolher até seis notas de 500 caracteres. Cada nota pertence a uma área e pode apontar para uma pendência daquele snapshot. O texto é uma declaração humana; não é um dado atual validado nem um resumo gerado por IA. As notas desmarcadas não são enviadas. Não há envio para outras pessoas, treinamento ou provedor externo.

Registrar e confirmar recebimento são ações distintas. A API registra autor e recebedor autenticados; a interface não aceita um nome livre para se passar por responsável. Receber não fecha cobrança, conta, pedido, entrega, produção ou alerta. A interface mostra identificadores abreviados dos operadores, com o identificador completo disponível, até existir uma consulta de nomes autorizada para essa finalidade.

Todas as rotas exigem as sete permissões conservadoras do contrato: `shift.view`, `shift.manage`, `bill.view`, `cash_register.view`, `bill.payment.register`, `delivery.view`, `kitchen.queue.view`. Abrir a fonte ainda respeita o acesso à seção; gateway também exige a consulta de relatórios. Sem conexão, 401/403, fonte desconhecida, limite de consulta excedido ou leitura vencida não equivalem a nenhuma pendência. Criar/receber ficam bloqueados. A validade da leitura é de cinco minutos; o prazo formal de recebimento de 24 horas não permite receber uma leitura antiga. Retenção das notas e recibos: 30 dias, aplicada no backend.

Antes de abrir uma fonte, a interface consulta novamente o contexto e compara a versão completa. Mudança exige uma passagem atual; o recibo original continua imutável. Conta abre a consulta de detalhe da conta exata; cobrança abre o extrato de gateway com filtro canônico; cozinha foca o ticket; caixa usa o alvo existente. Entrega e incidente possuem identificadores distintos no contrato: a doca foca a entrega e o inspetor abre a ocorrência, sem confundir os dois. Cada superfície consulta sua própria autoridade antes de disponibilizar ações.

Repetir um envio incerto preserva a chave de idempotência da mesma intenção e dos mesmos dados. Requisições em voo são canceladas na desmontagem; uma resposta tardia não navega. A gaveta é delimitada por tenant, filial, operador e identidade de autorização. Nenhuma nota é guardada em localStorage ou adicionada ao recibo de telemetria do navegador.

## Evidência e limites

Os testes montam componentes React reais, substituindo API e relógio de fonte com cenários explícitos. `shift-handoff.behavior.test.mjs` cobre fontes desconhecidas, limites, idade, notas escolhidas, duplo clique, resposta perdida/idempotência, histórico, recebimento, mudança de versão, acesso revogado e cancelamento. `shift-handoff-delivery.behavior.test.mjs` e `billing-outstanding.behavior.test.mjs` verificam os destinos reais sem comandos financeiros ou de entrega. O recibo agregado de UI está em `artifacts/agency-evolution/ux/receipt.json`; testes de banco e HTTP pertencem à frente de segurança.

A descoberta com operadores e a medida de pendências perdidas antes/depois **não foram realizadas**. O fluxo implementado é uma hipótese de produto que exige essa validação; não há ROI, redução de falhas operacionais ou experiência em restaurante real comprovados. Browser em Windows e emulação de toque não certificam Mac Intel, iOS, Android, Apple Silicon ou periféricos físicos. Nenhum deploy ou atualização de baseline visual foi feito.
