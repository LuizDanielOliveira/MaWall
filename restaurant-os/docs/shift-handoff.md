# Recibos de passagem de turno

A passagem registra o contexto escolhido por uma pessoa e a confirmação de leitura de outra pessoa autorizada. As pendências continuam nas fontes originais; receber o recibo não executa nenhuma ação de dinheiro, entrega ou produção.

## Contrato

- `GET /v1/shifts/handoff/context`: fotografia atual e até 20 recibos recentes da filial.
- `GET /v1/shifts/handoff/:id`: recibo, fotografia original, versão atual e indicação de mudança/frescor.
- `POST /v1/shifts/handoff`: `snapshotVersion` retornada pelo contexto e até seis notas opcionais escolhidas pelo operador, de até 500 caracteres cada. `sourceRef`, quando informado, precisa existir no mesmo domínio da fotografia atual.
- `POST /v1/shifts/handoff/:id/acknowledge`: confirma recebimento pelo ator autenticado. Requer `Idempotency-Key`, assim como a criação. A mesma pessoa pode repetir a confirmação; outra pessoa recebe conflito.

Tenant, filial, autor e recebedor vêm da sessão. Todas as rotas exigem cumulativamente `shift.view`, `shift.manage`, `bill.view`, `cash_register.view`, `bill.payment.register`, `delivery.view` e `kitchen.queue.view`. A autorização antecede até o replay de uma chave já concluída. O destino do item é uma seção fechada e um identificador, nunca uma URL recebida do operador. Entrega diferencia `entity:delivery` de `entity:incident`. Abrir a origem requer nova consulta e a autorização própria da tela de destino; o recibo não concede essa autorização.

## Fotografia e limites

Dinheiro consulta contas abertas/parciais, caixas abertos, a classificação canônica de cobranças que exigem atenção e devoluções não concluídas. Entrega consulta entregas ativas ou entregues sem acerto e ocorrências abertas/em revisão/encaminhadas. Produção consulta comandas abertas/em preparação/prontas. A lista explícita de fontes faz parte da resposta; isto não é um inventário de todos os alertas e obrigações da empresa.

Cada fonte é limitada a 50 itens. Encontrar o item 51 torna o domínio `unknown` com motivo `limit`, preservando os itens disponíveis. Falha de leitura devolve `unknown/unavailable`, nunca zero pendências. Criar e receber exigem todas as fontes conhecidas. Falhas na transação de escrita abortam o comando.

O contexto GET usa PostgreSQL Repeatable Read. Criar e receber reconsultam e comparam versões no kernel transacional, com o isolamento padrão Read Committed. É uma comparação otimista: fontes de operação não ficam bloqueadas e podem mudar imediatamente após a observação. Por isso nenhuma mutação financeira ou operacional depende desta fotografia. A versão inclui estados e campos de mudança, não os horários de geração da fotografia; ela não garante que uma fonte nunca mudou e voltou ao mesmo estado.

A fotografia tem frescor de **5 minutos**. Mesmo sem mudança de versão, uma fotografia mais antiga exige um novo recibo antes de receber. O recibo expira formalmente em **24 horas** e permanece consultável por até **30 dias**; o motor de retenção cuida da purga, respeitando retenções legais configuradas. Limite de criação: 100 recibos por filial nas últimas 24 horas. O histórico não substitui a reconsulta da origem.

## Privacidade, migração e concorrência

Notas são opcionais e não são geradas nem enviadas para IA. Validação rejeita controles e padrões pessoais reconhecidos, mas não promete identificar todo dado sensível. Nenhum texto de notas/snapshot é copiado para o journal idempotente ou a trilha: estes guardam ID e resumos, respectivamente. A anonimização da conta exclui os recibos.

A migração `20261013233000_shift_handoff_receipts` adiciona somente a tabela, índice e restrições de forma/escopo. A aplicação requer a migração antes de servir as novas rotas. Não há backfill de fotografias inventadas. A reversão de aplicação pode deixar a tabela inativa até a decisão de retenção; apagar a tabela elimina os recibos e não deve fazer parte de rollback automático.

Criação/recebimento travam Tenant e Branch com `FOR SHARE`, depois o lock consultivo de handoff. Encerramento/anonimização atualiza ou trava Tenant primeiro; isto drena comandos admitidos e faz comandos posteriores observar o novo ciclo de vida. O lock do próprio recibo permite um único recebedor. Essas travas não abrangem contas, pedidos ou tickets da fotografia.

Provas locais ficam em `artifacts/agency-evolution/handoff/`. A suíte PostgreSQL usa banco descartável com migrações reais e duas conexões para concorrência. Não atesta produção, uso humano em restaurante, desempenho com carga ou homologação de dispositivos.
