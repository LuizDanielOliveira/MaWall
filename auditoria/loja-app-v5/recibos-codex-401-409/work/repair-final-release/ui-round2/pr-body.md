A home, a sacola e as telas de conta e pagamento ainda tinham diferenças de layout e movimento em relação ao design. Esta revisão remove a movimentação da capa durante o scroll, mantém o endereço da home em uma única linha e reorganiza os componentes em telas estreitas.

- Conta somente na navegação inferior; indicadores de aberto, fechado, prazo e avaliação com cores próprias.
- Aviso de loja fechada e último pedido com espaço para texto e ações. Produto abre com movimento vertical; stories trocam a mídia suavemente e respeitam redução de movimento.
- Sacola alinha nomes e preços das sugestões e separa o acesso aos cupons. Cupons usam tickets compactos com regras completas expansíveis.
- Checkout por etapas mantém a revisão explícita. Aprovação aparece sobre o acompanhamento, com total e método retornados pelo servidor; Pix mantém QR quadrado.
- Conta mostra Clube, recompensas, endereços e formas de pagamento sem inventar saldo. Entrega já selecionada pode reabrir a escolha de endereço.

Validação local: build e typecheck; testes focados de layout, stories, conta, cupons, checkout e invariantes de pagamento; orçamento de performance e CSS; Semgrep em 27 TS/TSX e scan de segredos nos 36 arquivos, ambos sem achados e com canários positivos/negativos. Browser local isolado em 320 e 390 px cobriu os fluxos e o endereço com uma linha, sem pedido ou cobrança de produção.

Na loja Design, o checkout foi configurado como STEPS e o Clube foi ativado com as regras autorizadas. Pagamento real, banco/3DS e dispositivos físicos não são certificados por estas provas locais. SMS continua desativado. CI remoto não foi executado nesta revisão.

Publicação: somente storefront muda; API, workers e painel preservam seu commit de produção. O monitor externo deve usar o roster parcial após confirmar a versão publicada.
