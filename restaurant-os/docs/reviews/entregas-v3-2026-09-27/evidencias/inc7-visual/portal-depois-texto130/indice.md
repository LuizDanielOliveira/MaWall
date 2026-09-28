# Portal do entregador — capturas

Build de producao do portal (`apps/menu/dist/courier.html`) num Chromium headless real com metricas de celular, gerado por `scripts/capture-courier-portal.mjs`. A API e um duble na mesma origem que responde variacoes declaradas da fixture sintetica `apps/menu/src/courier/fixtures/run.json` (nenhum dado real de cliente). Movimento reduzido emulado para a captura ser estavel.

## Ambiente

- **Commit**: 8257ab605a2f5d508c759a6e7c035255da8b48cf
- **Node**: v22.23.2
- **Sistema**: linux 6.18.44-fc-v37 x64
- **CPU**: Intel(R) Xeon(R) Processor @ 2.10GHz × 4
- **Memoria**: 16095.7 MiB
- **Chromium**: Chrome/141.0.7390.37 (/opt/pw-browsers/chromium-1194/chrome-linux/chrome)
- **Build (dist/courier.html)**: 2026-09-28T19:22:19.587Z
- **Capturado em**: 2026-09-28T19:24:41.066Z

## Capturas

| # | arquivo | estado | tema | viewport | fatos lidos na pagina |
| --- | --- | --- | --- | --- | --- |
| 1 | [01-primeira-dobra-v3-claro-320-texto130.jpg](01-primeira-dobra-v3-claro-320-texto130.jpg) | V3-UX01: a primeira dobra com a API de hoje (4.5+: porta v2 e 'Tive um problema'), parada a caminho | claro, texto 130% | 320x640 @2x | paradas 3, acoes habilitadas [copy-address, arrive, deliver, inc, inc, inc, inc, inc], dobra (fundo em px / janela 640): endereco 668, navegar 792, acao 1079, concluir 1169; fonte do nome 19.6875 px, do endereco 23.625 px, fonte raiz 21 px, menor fonte 18.375 px, cortados 0, regioes vivas 2, lista dentro de regiao viva nao, escolhas iguais ao vizinho 0, rolagem horizontal 0 px, altura 2469 px, erros de runtime 0 |
| 2 | [02-primeira-dobra-v3-escuro-320-texto130.jpg](02-primeira-dobra-v3-escuro-320-texto130.jpg) | V3-UX01: a primeira dobra com a API de hoje (4.5+: porta v2 e 'Tive um problema'), parada a caminho | escuro, texto 130% | 320x640 @2x | paradas 3, acoes habilitadas [copy-address, arrive, deliver, inc, inc, inc, inc, inc], dobra (fundo em px / janela 640): endereco 668, navegar 792, acao 1079, concluir 1169; fonte do nome 19.6875 px, do endereco 23.625 px, fonte raiz 21 px, menor fonte 18.375 px, cortados 0, regioes vivas 2, lista dentro de regiao viva nao, escolhas iguais ao vizinho 0, rolagem horizontal 0 px, altura 2469 px, erros de runtime 0 |
| 3 | [03-textos-longos-claro-320-texto130.jpg](03-textos-longos-claro-320-texto130.jpg) | V3-UX02: nome, endereco, bairro e recado longos na parada atual; nome longo na relatada | claro, texto 130% | 320x640 @2x | paradas 3, acoes habilitadas [copy-address, arrive, deliver, journey, copy-address, journey, copy-address, journey], bloco: "2 de 3·#D-1042A caminhoRafael Guimarães de Albuquerque Cavalcanti MonteiroRua Doutor Oswaldo Cruz de Albuquerque Maranhão, 1234 · Bloco C, apartamento 1502, Condomínio Residencial Jardim das PalmeirasJardim Paulista Alto da Boa VistaGoogle MapsWazeLigarCopiar endereçoRecado para esta entregaPortão azul ao lado da padar", dobra (fundo em px / janela 640): endereco 936, navegar 1090, acao 1701, concluir 1790; fonte do nome 19.6875 px, do endereco 23.625 px, fonte raiz 21 px, menor fonte 18.375 px, cortados 0, regioes vivas 2, lista dentro de regiao viva nao, escolhas iguais ao vizinho 0, rolagem horizontal 0 px, altura 2952 px, erros de runtime 0 |
| 4 | [04-textos-longos-escuro-320-texto130.jpg](04-textos-longos-escuro-320-texto130.jpg) | V3-UX02: nome, endereco, bairro e recado longos na parada atual; nome longo na relatada | escuro, texto 130% | 320x640 @2x | paradas 3, acoes habilitadas [copy-address, arrive, deliver, journey, copy-address, journey, copy-address, journey], bloco: "2 de 3·#D-1042A caminhoRafael Guimarães de Albuquerque Cavalcanti MonteiroRua Doutor Oswaldo Cruz de Albuquerque Maranhão, 1234 · Bloco C, apartamento 1502, Condomínio Residencial Jardim das PalmeirasJardim Paulista Alto da Boa VistaGoogle MapsWazeLigarCopiar endereçoRecado para esta entregaPortão azul ao lado da padar", dobra (fundo em px / janela 640): endereco 936, navegar 1090, acao 1701, concluir 1790; fonte do nome 19.6875 px, do endereco 23.625 px, fonte raiz 21 px, menor fonte 18.375 px, cortados 0, regioes vivas 2, lista dentro de regiao viva nao, escolhas iguais ao vizinho 0, rolagem horizontal 0 px, altura 2952 px, erros de runtime 0 |

## Fora destas capturas

- Aparelho real, teclado virtual aberto, retorno do Maps/Waze, GPS e rede oscilando de verdade: exigem aparelho (bloqueado neste ambiente).
- Servidor real: a leitura e os comandos vem do duble; o estado nao muda depois de um comando.
