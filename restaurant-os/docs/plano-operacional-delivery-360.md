# Arquitetura operacional do Delivery 360

## Objetivo

Transformar entrega em um ciclo financeiro, logístico e auditável. Uma entrega não termina quando o marcador chega ao endereço: termina quando o cliente recebe, o pagamento é conciliado, o pedido é baixado, o motoboy retorna e a quilometragem total é fechada.

## Máquina de estados operacional

```mermaid
stateDiagram-v2
  [*] --> Pendente: pedido criado
  Pendente --> Atribuida: motoboy selecionado
  Atribuida --> EmRota: pedido pronto + rota escolhida
  EmRota --> NoCliente: chegada confirmada
  NoCliente --> Baixada: pagamento validado
  Baixada --> Retornando: retorno iniciado
  Retornando --> Encerrada: volta à loja confirmada
  Pendente --> Cancelada
  Atribuida --> Cancelada
```

No banco atual, `DELIVERED` representa “recebida e baixada no cliente”. O encerramento logístico é identificado por `returnedAt`. Isso mantém compatibilidade com registros existentes sem esconder a etapa de retorno.

## Regras obrigatórias

### 1. Entrada do pedido

- Todo delivery nasce com `Order`, `Bill` e `DeliveryOrder` interligados.
- Endereço deve ser geocodificado e validado dentro da zona atendida.
- Taxa de entrega é um item real da conta.
- Pedido sem mesa usa `OrderChannel.DELIVERY`; mesa nunca é pré-requisito.

### 2. Preparação e despacho

- Só pode despachar pedido com produção `READY` ou `DELIVERED`.
- O motoboy deve estar ativo e não pode estar offline.
- A escolha de rota persiste fonte, geometria, ETA, congestionamento e horário do cálculo.
- No despacho são calculados separadamente:
  - quilômetros loja → cliente;
  - quilômetros cliente → loja;
  - duração estimada de cada perna;
  - quilômetros totais do ciclo.
- O custo por km deve usar a distância total, não apenas a ida.

### 3. Chegada e recebimento

- A baixa só pode ocorrer depois do despacho.
- Se a conta já estiver paga, a entrega é classificada como pré-paga.
- Se houver saldo, forma de pagamento e valor recebido são obrigatórios.
- Dinheiro aceita valor maior e calcula troco.
- Cartão, Pix e voucher baixam exatamente o saldo restante.
- Recebimento na porta exige caixa aberto para vincular o pagamento ao turno.
- A transação deve gravar pagamento, fechar a conta e baixar a entrega atomicamente.
- Qualquer falha deixa tudo no estado anterior; não existe conta fechada sem pagamento gravado.

### 4. Retorno

- Depois da baixa, o motoboy continua `ON_ROUTE`.
- A rota de retorno é exibida no mapa em direção à loja.
- O retorno pode usar distância planejada ou quilometragem real informada.
- O motoboy só volta para `AVAILABLE` quando não houver outra entrega ativa nem retorno pendente.
- A confirmação de retorno fecha `returnedAt`, distância de volta e distância total.

### 5. Caixa e conciliação

- Cada pagamento recebido pelo motoboy referencia a conta e o caixa aberto.
- O resumo por caixa deve reconciliar:
  - vendas entregues;
  - valor efetivamente recebido;
  - valor entregue em espécie;
  - troco;
  - pré-pagamentos;
  - diferença ainda não explicada.
- Fechar caixa com entrega baixada e valor não conciliado deve gerar bloqueio ou alerta de alta prioridade.

## Relatório por motoboy

O relatório diário, por período ou sessão de caixa deve apresentar:

- pedidos atribuídos, despachados e concluídos;
- vendas, taxas e recebimentos;
- recebimentos separados por método;
- quilômetros de ida, retorno e total;
- tempo loja → cliente;
- tempo cliente → loja;
- tempo total fora da loja;
- entregas no prazo e atrasadas;
- baixas pendentes;
- retornos pendentes;
- diferença financeira por motoboy;
- detalhamento linha a linha por pedido e caixa.

## Sinapse: inteligência explicável

A IA não deve apenas decorar o mapa. Ela deve produzir recomendações com evidência:

1. **Roteamento:** comparar rota rápida, curta e equilibrada, mostrando impacto em minutos e km.
2. **Agrupamento:** sugerir lotes somente quando respeitarem capacidade, SLA e direção do trajeto.
3. **Financeiro:** detectar venda entregue sem recebimento conciliado.
4. **Retorno:** sinalizar motoboy baixado no cliente, mas ainda sem volta confirmada.
5. **Desempenho:** separar atraso de cozinha, espera na loja, trânsito e permanência no cliente.
6. **Custo:** estimar custo por entrega usando km total, taxa recebida e produtividade do turno.
7. **Anomalias:** destacar troco fora do padrão, baixa duplicada, retorno impossível ou distância divergente.

Toda recomendação precisa conter: decisão sugerida, evidências usadas, impacto esperado e ação disponível.

## Exceções que precisam de fluxo próprio

- cliente ausente;
- endereço incorreto;
- recusa do pedido;
- pagamento recusado;
- valor em dinheiro insuficiente;
- devolução parcial ou total;
- acidente ou pane;
- troca de motoboy durante a rota;
- entrega offline sincronizada depois;
- pedido com múltiplas paradas.

Esses casos não devem ser marcados como `DELIVERED`. A evolução recomendada é introduzir ocorrências tipadas, prova de tentativa e autorização gerencial para cancelamento ou estorno.

## Critérios de qualidade

- Nenhuma baixa financeira fora de transação atômica.
- Nenhum recebimento na porta sem conta vinculada.
- Nenhum motoboy disponível enquanto houver retorno pendente.
- Nenhuma métrica de custo baseada apenas na ida.
- Nenhuma recomendação da IA sem evidência visível.
- Nenhuma animação representada como GPS quando for apenas projeção por ETA.
- Toda transição crítica registrada no log de auditoria.

## Próximas evoluções

1. GPS real do aplicativo do motoboy e trilha observada versus planejada.
2. Ocorrências e tentativas de entrega com fotos ou assinatura.
3. Repasse/diária do motoboy e custo parametrizado por km.
4. Fechamento de malote em dinheiro por motoboy antes do caixa.
5. Portal do cliente com ETA e confirmação de recebimento.
6. Otimizador multi-paradas com capacidade e janela de entrega.
