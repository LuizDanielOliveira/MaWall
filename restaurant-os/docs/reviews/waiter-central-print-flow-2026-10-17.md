# Garçom, caixa e central de impressão

## Responsabilidade pelo recebimento

O garçom envia pedidos e solicita o fechamento da conta ao caixa. A tela do
garçom não registra pagamento, desconto, cortesia, estorno ou baixa financeira,
inclusive quando aberta por um proprietário. O caixa recebe a conta solicitada,
registra o recebimento e conclui o fechamento pelo fluxo financeiro existente.
Uma conta zerada por cortesia, desconto integral ou item gratuito também precisa
ser concluída no caixa. Somente uma sessão realmente sem consumo pode ser
liberada sem esse fechamento financeiro.

A API retira as permissões financeiras de cargos de garçom antigos e aplica o
mesmo limite a cada autenticação. Um usuário que também trabalha no caixa só
recebe uma permissão financeira quando ela está concedida a um cargo financeiro;
adicionar um cargo Caixa vazio não recupera concessões de um cargo personalizado.
O portal do motoboy declara o recebimento na entrega; essa declaração não lança
dinheiro no caixa nem fecha a comanda por conta própria.

## Caminho do pedido

| Etapa | Responsável | Resultado |
| --- | --- | --- |
| Registrar e enviar | Garçom, operador ou cliente no canal de pedidos | Pedido enviado com origem e autor preservados |
| Produzir | Cozinha ou bar definido no item | Uma comanda por ticket e destino |
| Registrar atendimento sem produção | Central do caixa | Recibo dos serviços manuais daquela rodada |
| Entregar ao sistema de impressão | Desktop da filial | Reserva persistente e resultado do envio |
| Conferir papel ou reimprimir | Operador autorizado | Confirmação ou nova tentativa explicitamente registrada |
| Receber e concluir a conta | Caixa | Pagamento e fechamento financeiro |

As comandas trazem pedido, origem, autor original, mesa/comanda quando existentes,
destino, quantidades, complementos e observações. Uma nova rodada enviada gera
nova unidade de impressão. Itens cancelados, rascunhos e taxas automáticas não
voltam como uma nova solicitação de produção.

## Central e equipamentos

Pedidos enviados por qualquer aparelho conectado chegam ao mesmo servidor. A
central Windows, no aplicativo 0.1.0-beta.9 ou posterior, precisa permanecer
aberta, conectada e autenticada com acesso aos destinos configurados. Ela continua
operando quando o usuário navega para outra tela do painel.

A conta da central precisa de `order.view`, `document.view` e das permissões
`document.print_kitchen`, `document.print_bar` e/ou `document.print_bill` para os
destinos que atender. Reimpressão exige também `document.reprint`. O cargo Caixa
de fábrica não recebe automaticamente acesso à produção: o administrador deve
configurar as permissões da conta escolhida para central. Essas permissões são
da central; não precisam ser concedidas a todos os aparelhos que enviam pedidos.

Em Dispositivos, instale e selecione as filas de cozinha, bar e caixa. Ethernet,
Wi-Fi, USB e Bluetooth dependem de uma fila RAW compatível com ESC/POS fornecida
pelo sistema operacional/driver. O telefone que faz o pedido não precisa estar
pareado com a impressora. Não há promessa de Bluetooth direto universal pelo
navegador; o suporte de cada modelo precisa ser confirmado no estabelecimento.

A impressão automática exige a capacidade `printEscPosTo`: ela confere no
processo principal o nome exato da impressora reservada antes do envio. A central
pede atualização em desktops antigos; a impressão manual por prévia permanece
disponível. A ponte automática do Mac mantém a restrição de homologação física
já existente.

## Recuperação e duplicidade

O início do acompanhamento é persistido por filial na primeira ativação. Trocar
de computador recupera pedidos posteriores a esse início ainda sem reserva; a
troca não reinicia o marco nem reproduz todo o histórico anterior à ativação.

Uma reserva permite um único envio automático, mesmo com duas centrais. Não há
expiração automática que autorize outra impressão após uma queda. Uma resposta
perdida, encerramento do aplicativo ou falha depois de alcançar a fila exige
conferência humana: repetir automaticamente poderia produzir o mesmo prato duas
vezes.

`SUBMITTED` significa que a fila local aceitou o envio. Somente a conferência do
operador marca o papel como confirmado. A central mostra pendências e os últimos
100 envios às filas nas últimas 24 horas; filas locais também têm sua própria
conferência em Dispositivos. Reimpressão exige permissão do destino e
`document.reprint`, motivo, ciência de segunda via e a tentativa atual. Tokens
de tentativas anteriores não podem alterar o resultado de uma reimpressão.

## Validação e limites

Testes com PostgreSQL cobrem isolamento de filial/tenant, disputa entre duas
centrais, queda antes do resultado, reimpressão, cancelamento, novas rodadas,
destinos mistos e troca de computador. Testes HTTP verificam o limite financeiro
do garçom e as duas permissões exigidas para reimprimir. Testes da interface
verificam respostas atrasadas, perda de permissão e envio para o destino exato.

Esses testes não substituem a conferência de papel em uma impressora física.
Gerar o instalador também não comprova publicação, assinatura, instalação nem
atualização do aplicativo nos computadores do estabelecimento.
