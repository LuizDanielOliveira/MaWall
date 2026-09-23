# Checkout no iPhone 12 / Safari — roteiro de campo

Preparado em 23/09/2026. Luiz relatou que o fluxo normal funcionou no iPhone 12
com Safari. Nesta continuação, informou que só poderá fazer os testes restantes
depois. **Estado: PENDING_PHYSICAL_DEVICE.** Não há resultado atribuído ao teclado,
GPS, interrupção de rede ou retomada física sem observação desses casos.

Use a [loja Design](https://pedir.mawall.com.br/pedir/design), conferida no
navegador em 23/09. Ela oferece Retirada, Entrega, Pix e Cartão. A disponibilidade
e o preço devem ser conferidos novamente no início do ensaio. O item Refrigerante
2L aparecia por R$ 1,00; este roteiro não autoriza uma nova cobrança.

Antes de começar, o observador registra o horário UTC, a versão de iOS/Safari e
as identidades publicadas de API e cardápio. Não publicar nome de cliente,
telefone, endereço preciso, documento, token de acompanhamento, código Pix ou
dados de cartão nas evidências. Capturas devem ser sanitizadas. Não limpar os
dados do Safari entre a interrupção e a recuperação.

## 1. Endereço, escolhas e teclado — sem enviar pedido

1. Abra o cardápio no Safari normal, adicione um item e toque em **Continuar**.
2. Escolha **Pix**, preencha os dados diretamente no aparelho e adicione uma
   observação. Selecione **Entrega**; informe CEP, número e complemento.
3. Confira rua, número e ponto no mapa. **Usar minha localização** é opcional:
   teste permitir e recusar a localização em execuções separadas. A recusa deve
   deixar o endereço manual utilizável. GPS não comprova o número da casa.
4. Volte ao checkout e edite o endereço novamente. Confira item, quantidade,
   observação e Pix preservados; a taxa e o total devem refletir o endereço
   confirmado, sem trocar silenciosamente as escolhas.
5. Com teclado aberto, percorra telefone, número, complemento e observação.
   Os campos devem ser alcançáveis e o texto digitado deve permanecer visível;
   fechar o teclado deve devolver a navegação normal. Confira retrato e paisagem.

**Aceite:** nenhum campo ou ação fica inacessível, nenhum total fica desatualizado,
não há rolagem horizontal nem perda de escolhas. Não tocar em **Pagar** ou
**Enviar para confirmação** nesta parte.

## 2. Perda de conexão antes do envio — sem cobrar

1. Com a sacola e o endereço prontos, ative o modo avião e confira que Wi-Fi e
   dados móveis estão desligados. Anote o horário; aguarde cerca de 15 segundos.
2. Volte à página já aberta. Confira que a sacola continua disponível e que uma
   operação que depende da rede não anuncia sucesso falso. Não finalize a compra.
3. Reative a rede, volte ao Safari e confira a recuperação. Confirme novamente
   endereço, taxa, total, modalidade, observação e forma de pagamento.
4. Recarregue a página **com a rede restabelecida** e confira o que foi preservado.

**Aceite:** a página volta a funcionar sem limpar dados nem abrir uma nova sacola;
não aparece confirmação de pedido que não foi enviado. Este caso não comprova
queda de conexão depois que o servidor aceitou uma cobrança.

## 3. Resultado incerto de pagamento — sessão acompanhada

Executar quando Luiz estiver disponível, com loja, modalidade, item, valor máximo
e meio de pagamento conferidos e autorizados antes do envio. O titular faz a
confirmação financeira. Não provocar recusa usando dados incorretos de cartão
real nem tentar fabricar um chargeback.

1. O observador registra a contagem inicial de pedidos/cobranças e o vínculo com
   o recebedor correto, usando consulta autenticada sanitizada.
2. O titular envia a compra uma vez. A interrupção é feita após o toque, sem
   limpar storage. Se a resposta já chegou antes da interrupção, registrar
   **falha não exercitada**, não aprovar a recuperação por esse caso.
3. Ao voltar a rede, usar a recuperação indicada pelo checkout. Se o resultado
   permanece incerto, não iniciar outra compra. Observar também a retomada ao
   recarregar o documento, confirmando o aviso do navegador quando houver.
4. O observador cruza a referência opaca, o pedido, a cobrança, o PSP, a fila e o
   lançamento financeiro. Verificar uma criação, o mesmo comando nas tentativas
   e ausência de nova tokenização para reexecutar uma cobrança já submetida.

**Aceite:** confirmação coerente com o PSP e exatamente um efeito financeiro.
Resultado desconhecido permanece pendente até conciliação; uma tela de sucesso
isolada não fecha o caso. Estorno eventualmente necessário é uma ação financeira
separada, com confirmação específica do titular.

## Registro dos resultados

| Caso | Estado atual | Registro necessário |
| --- | --- | --- |
| Fluxo normal | USER_REPORTED_PASS | iPhone 12, Safari; sem versão ou horário detalhados |
| Endereço, escolhas, GPS e teclado | PENDING_PHYSICAL_DEVICE | Horário, versões, resultado por permissão e orientação |
| Offline antes do envio | PENDING_PHYSICAL_DEVICE | Interrupção/retorno, preservação e eventual erro |
| Resposta de pagamento perdida | PENDING_PHYSICAL_DEVICE | Janela da falha + referências opacas de cliente, API e PSP |

Para cada execução, guardar SHA publicado de API/cardápio, início/fim UTC,
resultado `PASS`, `FAIL` ou `NOT_EXERCISED`, e evidência sanitizada. Só marcar
`PASS` para o comportamento efetivamente observado. Este roteiro complementa
FIELD-01 e não substitui seu ensaio operacional completo.
