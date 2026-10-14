# Comparação de pratos no Sinapse (EVO40)

A comparação aparece dentro do cartão `PREVIEW`, com duas ou três alternativas calculadas sobre a mesma leitura. Cada alternativa mostra preço, custo de insumos, contribuição parcial, CMV, rendimento, dados ausentes, avisos e fontes. A moeda e os horários vêm do snapshot. Zero, valor negativo e informação ausente são estados distintos.

O texto esclarece que a contribuição após insumos não representa lucro líquido. A tela não completa automaticamente custos, impostos, taxas, mão de obra ou estoque ausente. Alternativas com dados faltantes permanecem indisponíveis para preparar.

“Preparar esta alternativa” envia somente o token assinado da comparação e o índice escolhido. A chamada retorna um rascunho normal `PROPOSED`, recalculado no servidor, que aparece abaixo da comparação. A pessoa revisa a ficha e confirma em uma segunda ação; a comparação nunca é enviada à rota de confirmação.

O botão exige as permissões de leitura e de gestão de produto/estoque, conexão e comparação dentro do prazo. O servidor continua sendo a autoridade. Recusa 401/403/409/410 invalida a seleção e orienta uma nova comparação. Falha de transporte conserva a chave de idempotência da tentativa. Cliques repetidos durante a chamada são bloqueados; desmontar o componente aborta a leitura da resposta e impede inserção na conversa seguinte.

O token vincula a conversa no backend. O draft retornado é acrescentado sem remover o cartão de comparação; respostas repetidas do mesmo draft atualizam a mesma identidade. Reabrir a conversa deve recuperar o draft persistido pelo fluxo canônico.

Os testes de componente executam a interface real e cobrem valores negativos/zero/desconhecidos, origem e período, dados ausentes, dupla ativação, rede incerta, expiração, perda de permissão, abortar ao desmontar e confirmação separada. Os testes da API e de concorrência são responsabilidade da frente de backend; os doubles da interface não os substituem. A evidência de navegador usa o build real com respostas sintéticas, sem provedor ou criação de prato real.
