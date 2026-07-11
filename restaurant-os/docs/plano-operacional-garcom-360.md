# Regra de negócio do Modo Garçom 360

## Missão do produto

O modo garçom é o cockpit individual de quem conduz a experiência no salão. Ele deve responder, em poucos segundos:

1. Qual mesa precisa de mim agora?
2. O que está pronto para levar?
3. Qual pedido ainda não foi enviado?
4. Qual conta precisa ser recebida?
5. O que impede o giro da mesa?

## Ciclo do atendimento

```mermaid
stateDiagram-v2
  [*] --> Disponivel
  Disponivel --> Atendimento: abrir mesa e informar pessoas
  Atendimento --> Rascunho: lançar itens
  Rascunho --> Producao: enviar pedido
  Producao --> Pronto: cozinha ou bar libera
  Pronto --> Entregue: garçom leva à mesa
  Entregue --> Atendimento: novo consumo
  Atendimento --> Conta: solicitar fechamento
  Conta --> Pagamento: registrar parcial ou total
  Pagamento --> Encerrada: conta quitada e fechada
  Encerrada --> Limpeza: liberar clientes
  Limpeza --> Disponivel: limpeza confirmada
```

## Invariantes obrigatórios

- Uma mesa não pode ser aberta sem quantidade de pessoas.
- O garçom responsável deve ser persistido na sessão.
- Rascunho não enviado precisa aparecer como prioridade.
- Conta não pode ser solicitada com rascunho aberto.
- Configuração da filial decide se produção pendente bloqueia a conta.
- Pagamento parcial só ocorre quando a filial permite.
- Dinheiro acima do saldo representa valor entregue e produz troco.
- Cartão, Pix e voucher não aceitam valor acima do saldo.
- Atendimento só pode encerrar com conta quitada ou sem consumo.
- Mesa encerrada vai para `DIRTY`; nunca diretamente para `AVAILABLE`.
- Transferência move sessão, pedidos e conta de forma atômica e auditada.
- Cancelamento com consumo exige autorização e motivo; cancelamento vazio pode ser feito pelo garçom.

## Prioridade operacional

Ordem padrão da Sinapse:

1. Cliente chamando.
2. Item pronto aguardando retirada.
3. Conta aguardando recebimento.
4. Pedido parcialmente pronto.
5. Rascunho não enviado.
6. Produção fora do prazo.
7. Atendimento excessivamente longo.
8. Limpeza bloqueando o giro.

Cada recomendação precisa mostrar a evidência: mesa, estado, tempo e ação esperada.

## Propriedade da mesa

- Garçom puro inicia em “Minhas mesas”.
- Gestor pode visualizar todo o salão.
- Chamados sem responsável aparecem para todos que podem assumir.
- Transferência exige permissão específica.
- Uma futura redistribuição automática deve considerar carga, área e distância, sem alterar responsável sem confirmação humana.

## Pedido

- Quantidade pode ser ajustada enquanto o item está em rascunho.
- Modificadores obrigatórios precisam ser satisfeitos antes de adicionar.
- Observação deve acompanhar o item, não apenas o pedido.
- Depois do envio, alteração ou cancelamento exige motivo e auditoria.
- Indisponibilidade de produto deve ser refletida imediatamente.
- Itens de cozinha e bar podem ter tempos diferentes e devem aparecer separadamente.

## Conta e pagamento

- Mostrar subtotal, serviço, desconto, total, pago e restante.
- Informar claramente por que o botão de fechamento está bloqueado.
- Pagamento em dinheiro calcula troco antes da confirmação.
- Todo pagamento deve se vincular ao caixa aberto conforme configuração da filial.
- Comprovante e segunda via pertencem ao pagamento registrado.
- Retomar conta paga parcialmente requer confirmação explícita.

## Saída e limpeza

- Fechar conta não libera a mesa.
- Encerrar sessão movimenta a mesa para limpeza.
- Apenas confirmação de limpeza retorna a mesa para disponível.
- Tempo de limpeza deve compor a métrica de giro.

## Indicadores do turno do garçom

- Mesas atendidas e atualmente abertas.
- Pessoas atendidas.
- Vendas e ticket médio das próprias mesas.
- Tempo médio de primeira resposta.
- Tempo entre item pronto e entregue.
- Contas pendentes e tempo de recebimento.
- Cancelamentos, descontos e cortesias.
- Gorjeta/serviço atribuído.
- Giro e tempo de limpeza.
- Chamados respondidos dentro do SLA.

## Evoluções seguintes

1. Confirmação de item entregue com permissão dedicada.
2. Chamados tipados: atendimento, água, conta e suporte.
3. Preferências, alergias e restrições visíveis antes do pedido.
4. Divisão da conta por pessoa, item ou valor no modo garçom.
5. Impressão e compartilhamento da pré-conta.
6. Passagem de turno com aceite do próximo responsável.
7. Resumo individual de vendas, serviço e gorjeta.
8. Modo offline com fila idempotente e reconciliação posterior.
