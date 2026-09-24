# Mapa e fluxo de entregas — revisão de 22/09/2026

## Escopo

Branch `codex/mapa-entregas-20260922`, baseada em `74339ecb89581eb70e0adce96af77026038d2d7c`. O trabalho está no worktree `mapa-entregas-20260922`; o checkout principal com alterações anteriores foi preservado. Esta revisão é independente do checkout público e dos pagamentos.

A doca reúne filtros, fila e equipe. Tem 416 px no desktop e 320 px em tablet; ações e informações usam linhas separadas. A atribuição mostra uma lista de entregadores com largura e altura uniformes. O planejador ocupa o lugar da doca, com opções roláveis, ações no rodapé, fechamento por Escape e devolução de foco. Cadastro, resumo e baixa financeira mantêm seus fluxos e permissões existentes.

O Mapbox continua sendo o motor principal. O modo Foco é o padrão para novas preferências; a escolha anterior é respeitada. Camadas, legenda e perspectiva ficam em um único painel recolhível. O operador pode alternar entre 2D e 3D, com tema claro/escuro e transições que respeitam movimento reduzido. O Leaflet permanece somente como fallback existente, incluindo tratamento de tema escuro dos tiles.

Os marcadores têm maior contraste e identificação estável. A transição GPS é finita, de até 900 ms, e só liga duas posições confirmadas recentes: intervalo de até 20 s, deslocamento de 3–80 m e amostras dos últimos 30 s pelo relógio sincronizado. Saltos, dados antigos, redução de movimento e aba oculta usam a posição confirmada diretamente. Não há extrapolação nem timer de consulta novo. O trajeto estimado existente continua separado da posição GPS real.

Ao escolher uma rota, seu caminho inteiro permanece visível e o destaque ganha uma transição nativa de 420 ms. As camadas preservam contraste no Mapbox noturno. Seleção, planejamento e centralização preservam a inclinação e a rotação do mapa.

## Evidência visual local

- Mapbox Standard carregou ruas e edifícios reais no endereço permitido `http://localhost:5173`; os dados de pedidos, entregadores e rotas são fictícios e isolados da API de produção.
- A prévia antiga em `127.0.0.1:5192` carregava o estilo, mas recebia HTTP 403 nos dados do mapa. Foi usado um endereço já autorizado; nenhuma credencial ou regra de acesso foi alterada.
- Tema claro e escuro, escolha de perspectiva, seleção de entrega, abertura de atribuição e planejamento foram conferidos no navegador.
- As três opções de entregador mediram 340 × 72 px na doca desktop.
- Em viewport de 768 px, cadastro e equipe não tiveram overflow horizontal. O modal de acerto mediu 680 px; seus seis métodos de pagamento mediram 201 × 56 px, sem overflow.
- O resumo por período e a alternância entre rotas fictícias foram abertos. Despacho, baixa financeira, cadastro e retorno não foram executados em produção.
- O navegador revelou uma falha de foco que JSDOM não reproduzia sozinho: ocultar a doca desfocava o botão antes de o planejador capturá-lo. A captura foi antecipada; o retorno para “Saiu” foi confirmado no navegador e ganhou cobertura que representa esse comportamento.
- Capturas locais: `planejamento-mapbox-3d-dark.png`, `planejamento-mapbox-3d-claro.png` e `entregadores-lista-uniforme.png`, em `C:/Users/Luiz/Documents/Auditorias/MaWall-2026-09-22/Mapa-entregas/`.

## Limites da validação

Esta é evidência de interface local com Mapbox real e dados operacionais fictícios. Não comprova uma entrega física, GPS de motoboy na rua, conciliação, pagamento, cancelamento ou estorno. A prévia bloqueia escritas operacionais; apenas o cálculo demonstrativo de rotas usa uma resposta local.

O shell administrativo mantém sua política atual para telas menores que 768 px. O componente pode ser examinado isoladamente em largura móvel, mas isso não equivale à liberação do aplicativo administrativo em celular. Não houve teste em aparelho físico nesta revisão.

O token público observado não incluía `https://pedir.mawall.com.br` entre suas origens autorizadas. Isso é uma pista concreta para a investigação separada do mapa do checkout público; não foi tratado como autorização para ampliar a lista.

## Validação automatizada

- Suite web completa: **2.817 testes passaram, zero falhas e zero ignorados**.
- `pnpm --filter @restaurant-os/web build`: passou, incluindo compilação TypeScript e bundle Vite/PWA.
- `pnpm --filter @restaurant-os/web typecheck`: passou.
- `pnpm --filter @restaurant-os/web lint`: passou; orçamento de dependências de hooks em 36/39.
- `pnpm check:web:tokens` e `pnpm check:web:i18n`: passaram, sem regressões.
- Prettier dos arquivos alterados e `git diff --check`: passaram.
- Testes específicos executam o controlador GPS, o destaque de rota, as câmeras, cleanup de mapa removido e componentes React de seleção/planejamento. Eles cobrem movimento reduzido, aba oculta, replay, saltos, concorrência de amostras, preservação de foco e refetch sem reiniciar movimento.

Execução local com Node 22.23.2. Estes resultados não representam CI remoto, publicação ou certificação de produção. Revisão independente dos controles, filtros, foco e permissões não encontrou regressão concreta.
