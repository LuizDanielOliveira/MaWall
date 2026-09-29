# Portal do entregador — capturas

Build de producao do portal (`apps/menu/dist/courier.html`) num Chromium headless real com metricas de celular, gerado por `scripts/capture-courier-portal.mjs`. A API e um duble na mesma origem que responde variacoes declaradas da fixture sintetica `apps/menu/src/courier/fixtures/run.json` (nenhum dado real de cliente). Movimento reduzido emulado para a captura ser estavel.

## Ambiente

- **Commit**: ba3d51b82146456b55aa1fa65b05de51146a166e (arvore com mudancas nao commitadas)
- **Node**: v22.23.2
- **Sistema**: win32 10.0.26200 x64
- **CPU**: AMD Ryzen 7 5700G with Radeon Graphics × 16
- **Memoria**: 15760.3 MiB
- **Chromium**: Chrome/154.0.8037.58 (C:\Program Files\Google\Chrome\Application\chrome.exe)
- **Build (dist/courier.html)**: 2026-09-29T10:06:47.951Z
- **Artefato fixado a partir de**: C:\Users\Luiz\Documents\GitHub\MaWall\restaurant-os\apps\menu\dist
- **Prefixo da API sintética**: /api/public/v1
- **Capturado em**: 2026-09-29T10:11:28.395Z

## Capturas

| # | arquivo | estado | tema | viewport | fatos lidos na pagina |
| --- | --- | --- | --- | --- | --- |
| 1 | [01-primeira-dobra-v3-claro-360.jpg](01-primeira-dobra-v3-claro-360.jpg) | V3-UX01: a primeira dobra com a API de hoje (4.5+: porta v2 e 'Tive um problema'), parada a caminho | claro | 360x800 @2x | paradas 3, acoes habilitadas [copy-address, deliver, arrive, inc, inc, inc, inc, inc], dobra (fundo em px / janela 800): endereco 268, navegar 384, acao 607, concluir 607; fonte do nome 15 px, do endereco 24 px, fonte raiz 16 px, menor fonte 14 px, cortados 0, regioes vivas 2, lista dentro de regiao viva nao, escolhas iguais ao vizinho 0, rolagem horizontal 0 px, altura 1547 px, erros de runtime 0; arvore de acessibilidade: raizes de regiao viva 1 (status/polite), controles sem nome 0, ordem de leitura da parada da vez: article 'Parada 2, A caminho' > 2 de 3 > · > #D-1042 > A caminho > heading 'Rua Harmonia, 312 · apto 42' > Rafael Guimarães > Vila Madalena > generic 'Navegar até o endereço' > DisclosureTriangle 'Navegar' > Navegar > link 'Ligar para Rafael Guimarães' > button 'Copiar endereço' > generic 'Pagamento na porta' > Combinado no pedido > Dinheiro > R$ 84,90 > troco para R$ 100,00 |
| 2 | [02-primeira-dobra-v3-escuro-360.jpg](02-primeira-dobra-v3-escuro-360.jpg) | V3-UX01: a primeira dobra com a API de hoje (4.5+: porta v2 e 'Tive um problema'), parada a caminho | escuro | 360x800 @2x | paradas 3, acoes habilitadas [copy-address, deliver, arrive, inc, inc, inc, inc, inc], dobra (fundo em px / janela 800): endereco 268, navegar 384, acao 607, concluir 607; fonte do nome 15 px, do endereco 24 px, fonte raiz 16 px, menor fonte 14 px, cortados 0, regioes vivas 2, lista dentro de regiao viva nao, escolhas iguais ao vizinho 0, rolagem horizontal 0 px, altura 1547 px, erros de runtime 0; arvore de acessibilidade: raizes de regiao viva 1 (status/polite), controles sem nome 0, ordem de leitura da parada da vez: article 'Parada 2, A caminho' > 2 de 3 > · > #D-1042 > A caminho > heading 'Rua Harmonia, 312 · apto 42' > Rafael Guimarães > Vila Madalena > generic 'Navegar até o endereço' > DisclosureTriangle 'Navegar' > Navegar > link 'Ligar para Rafael Guimarães' > button 'Copiar endereço' > generic 'Pagamento na porta' > Combinado no pedido > Dinheiro > R$ 84,90 > troco para R$ 100,00 |

## Fora destas capturas

- Aparelho real, teclado virtual aberto, retorno do Maps/Waze, GPS e rede oscilando de verdade: exigem aparelho (bloqueado neste ambiente).
- Servidor real: a leitura e os comandos vem do duble; o estado nao muda depois de um comando.
