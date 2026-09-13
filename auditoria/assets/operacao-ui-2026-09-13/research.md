# Referências para Pedidos e KDS — 13/09/2026

Pesquisa em seis fontes primárias atuais; referências operacionais e de desenho, sem ranking de fornecedores e sem copiar suas interfaces.

1. [Toast — Grid KDS Overview](https://support.toasttab.com/en/article/Grid-KDS-Overview) (atualizado em 10/09/2026). Layout dinâmico acompanha comprimento de tickets; a grade usa posições uniformes. Configuração por dispositivo, navegação e contagem da fila ajudam a adaptar densidade. Aplicação: preservar uma anatomia comum nos cinco modos, mostrar itens restantes e distinguir densidade de tamanho físico da tela.
2. [Toast — Item and Order Fulfillment on KDS](https://support.toasttab.com/en/article/Item-and-Order-Fulfillment-on-KDS) (29/07/2026). Conclusão pode acontecer por item ou pelo ticket inteiro; a consulta de concluídos permite recuperar tickets. Aplicação: deixar explícito o alcance do comando, indicar itens já concluídos e manter Desfazer/histórico descobríveis.
3. [Toast — Item Fire by Prep Time](https://support.toasttab.com/en/article/Item-Fire-by-Prep-Time) (29/06/2026). A liberação por tempo de preparo coordena início de itens para término conjunto. Aplicação: distinguir espera, agendamento e preparo efetivo; só apresentar liberação automática se o domínio e o backend suportarem o comportamento. A referência possui limites de canais, portanto não se presume paridade funcional.
4. [Square — Complete orders with Square KDS](https://squareup.com/help/us/en/article/8171-complete-orders-with-square-kds). Conclusão individual ou completa, janela de desfazer e recuperação no histórico; interação entre preparação e expedição depende de configuração. Recuperar um ticket não reverte necessariamente o status enviado a parceiros. Aplicação: ações devem identificar estação, pedido ou entrega; promessas de desfazer precisam respeitar a transação real.
5. [Carbon — Data table usage](https://carbondesignsystem.com/components/data-table/usage/). Diferencia ações globais, busca/filtros e ações de linha; expansão progressiva organiza densidade. Aplicação: dar largura à fila de Pedidos, tornar filtros ativos legíveis/removíveis, manter uma ação principal por contexto e concentrar complementos nos detalhes.
6. [Carbon — Motion overview](https://carbondesignsystem.com/elements/motion/overview/). Movimento produtivo deve ser discreto e funcional; movimento expressivo é excepcional. Aplicação: transições curtas que expliquem mudança operacional, nenhum replay por relógio/refetch idêntico, alternativa estática/reduced motion e sem movimento decorativo contínuo.

## Direção comum e limites técnicos do código atual

- Manter as famílias existentes: Hanken para interface, Space Grotesk nos títulos e JetBrains Mono em identificadores/tempos. Nenhuma família nova é necessária.
- Anatomia comum: código/origem → cliente/mesa → estado/tempo → itens e observações → próxima ação. Cor de canal não deve concorrer com atraso, alergia ou seleção; Bar não deve parecer automaticamente prioritário.
- Reutilizar Button e seus estados de carregamento/sucesso, largura estável e proteção contra cliques repetidos. Mostrar contexto dos filtros mesmo com controles recolhidos.
- Preservar distinção entre evento de negócio e mudança de layout: seleção, filtro, paginação e polling idêntico não devem repetir animações de chegada. Reparenting não pode perder detalhes, seleção ou retorno de foco.
- O limite de oito animações dos planners não é um teto global do documento: animações CSS de chegada e diferentes grupos podem ocorrer fora dele. Medir a carga efetiva, não inferi-la de uma constante.
- O fitting do KDS depende de medidas reais, fontes e ResizeObserver. Fontes/tamanhos/altura variável podem aumentar passagens; não introduzir animação de layout por cartão concorrendo com FLIP/WAAPI.
- Medir acessibilidade de teclado e reduced motion nas rotas reais, nos dois temas e no takeover. A comparação visual de screenshots não substitui semântica, estado atual e alcance de todos os itens.

## Escopo do harness

Baseline: artefato CI 34758858065/1, fonte `5144af0daf76fefea7a4de7d8714a718c4421e5f`; árvore Git idêntica ao merge `319d7fb99e14bceab5b59171e8ee4a0e0c66272f`. Hash e reconstrução do manifesto ficam em `baseline-ci-proof.json`. Fixtures congeladas e fetch interceptado no navegador; nenhuma chamada operacional é enviada à produção.

Zoom: os casos 125%/150% usam viewport CSS equivalente e deviceScaleFactor correspondente, exercitando espaço e breakpoints. Isso não é uma alegação de automação do controle nativo de zoom do navegador.
