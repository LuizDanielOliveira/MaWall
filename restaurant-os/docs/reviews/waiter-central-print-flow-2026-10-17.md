# Garçom, caixa e central de impressão

## Responsabilidade pelo recebimento

O garçom envia pedidos, solicita a conta e pode cobrar o cliente. Depois de
receber, informa no sistema o método, o valor e, quando houver, a referência ou
observação do comprovante. Essa declaração fica aguardando conferência: não é
um pagamento registrado, não quita a conta e não libera a mesa.

A declaração do garçom pertence ao atendimento de uma mesa aberta. Em dinheiro,
o valor informado é o valor líquido aplicado à conta, depois do troco. Cada
forma de pagamento tem sua própria declaração; pagamentos parciais seguem a
configuração da filial, e contas divididas mantêm a identificação de cada parte.
Recebimentos pendentes reservam o saldo para evitar nova cobrança do mesmo valor.

O garçom leva ao caixa o dinheiro ou o comprovante da maquininha/transferência.
O caixa confere o recebimento informado, confirma o pagamento e conclui o
fechamento pelo fluxo financeiro existente. Uma divergência exige resolução
explícita; o relato do garçom não comprova sozinho que o dinheiro foi recebido.
A tela do garçom não registra pagamento financeiro, desconto, cortesia, estorno
ou baixa definitiva, inclusive quando aberta por um proprietário.
Uma conta zerada por cortesia, desconto integral ou item gratuito também precisa
ser concluída no caixa. Somente uma sessão realmente sem consumo pode ser
liberada sem esse fechamento financeiro.
Uma declaração pendente impede liberar ou cancelar a sessão, inclusive se os
itens forem cancelados e o total voltar a zero. Contas com histórico de
declarações não podem ser unidas a outra mesa: a conferência deve preservar a
conta e o recebimento originais.

A API retira as permissões financeiras de cargos de garçom antigos e aplica o
mesmo limite a cada autenticação. Um usuário que também trabalha no caixa só
recebe uma permissão financeira quando ela está concedida a um cargo financeiro;
adicionar um cargo Caixa vazio não recupera concessões de um cargo personalizado.
O portal do motoboy declara o recebimento na entrega; essa declaração não lança
dinheiro no caixa nem fecha a comanda por conta própria.

## Caminho do pedido

| Etapa                                     | Responsável                                     | Resultado                                               |
| ----------------------------------------- | ----------------------------------------------- | ------------------------------------------------------- |
| Registrar e enviar                        | Garçom, operador ou cliente no canal de pedidos | Pedido enviado com origem e autor preservados           |
| Produzir                                  | Cozinha ou bar definido no item                 | Uma comanda por ticket e destino                        |
| Registrar atendimento sem produção        | Central do caixa                                | Recibo dos serviços manuais daquela rodada              |
| Entregar ao sistema de impressão          | Desktop da filial                               | Reserva persistente e resultado do envio                |
| Conferir papel ou reimprimir              | Operador autorizado                             | Confirmação ou nova tentativa explicitamente registrada |
| Cobrar e informar o recebimento           | Garçom                                          | Declaração aguardando conferência, sem baixa financeira |
| Conferir dinheiro/comprovante e confirmar | Caixa                                           | Pagamento registrado com responsável identificado       |
| Concluir a conta                          | Caixa                                           | Fechamento financeiro; mesa pode seguir para liberação  |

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

O recebimento declarado também é testado por HTTP e com banco real: duas caixas
disputando a confirmação, repetição de intenção, falha com rollback, mudança de
saldo ou de itens, divisão da conta e reserva contra cobrança duplicada. A
jornada de interface cobre declarar, conferir, registrar o pagamento, concluir
a conta e liberar a mesa em português e inglês. A referência do comprovante é
texto; esta etapa não envia foto nem valida o comprovante no banco ou adquirente.

Esses testes não substituem a conferência de papel em uma impressora física.
Gerar o instalador também não comprova publicação, assinatura, instalação nem
atualização do aplicativo nos computadores do estabelecimento.
