# Portal do entregador — capturas

> **Antes do incremento 7, texto a 130%.** As fontes do portal de `172dd0d8` (a base) foram restauradas sobre a arvore do `8257ab60`, e o script e o do incremento 7. O texto ampliado vem do `Page.setFontSizes` do Chromium, que imita a fonte grande do sistema: o padrao sobe de 16 para 21 px. A leitura das imagens esta em [`../indice.md`](../indice.md).

Build de producao do portal (`apps/menu/dist/courier.html`) num Chromium headless real com metricas de celular, gerado por `scripts/capture-courier-portal.mjs`. A API e um duble na mesma origem que responde variacoes declaradas da fixture sintetica `apps/menu/src/courier/fixtures/run.json` (nenhum dado real de cliente). Movimento reduzido emulado para a captura ser estavel.

## Ambiente

- **Commit**: 8257ab605a2f5d508c759a6e7c035255da8b48cf (arvore com mudancas nao commitadas)
- **Node**: v22.23.2
- **Sistema**: linux 6.18.44-fc-v37 x64
- **CPU**: Intel(R) Xeon(R) Processor @ 2.10GHz × 4
- **Memoria**: 16095.7 MiB
- **Chromium**: Chrome/141.0.7390.37 (/opt/pw-browsers/chromium-1194/chrome-linux/chrome)
- **Build (dist/courier.html)**: 2026-09-28T19:17:59.626Z
- **Capturado em**: 2026-09-28T19:20:09.540Z

## Capturas

| # | arquivo | estado | tema | viewport | fatos lidos na pagina |
| --- | --- | --- | --- | --- | --- |
| 1 | [01-primeira-dobra-v3-claro-320-texto130.jpg](01-primeira-dobra-v3-claro-320-texto130.jpg) | V3-UX01: a primeira dobra com a API de hoje (4.5+: porta v2 e 'Tive um problema'), parada a caminho | claro, texto 130% | 320x640 @2x | paradas 3, acoes habilitadas [inc, copy-address, arrive, deliver, inc, inc, inc, inc], dobra (fundo em px / janela 640): endereco 868, navegar 991, acao 1382, concluir 1471; fonte do nome 28.875 px, do endereco 23.625 px, fonte raiz 21 px, menor fonte 18.375 px, cortados 0, regioes vivas 3, lista dentro de regiao viva sim, escolhas iguais ao vizinho 0, rolagem horizontal 0 px, altura 2560 px, erros de runtime 0 |
| 2 | [02-primeira-dobra-v3-escuro-320-texto130.jpg](02-primeira-dobra-v3-escuro-320-texto130.jpg) | V3-UX01: a primeira dobra com a API de hoje (4.5+: porta v2 e 'Tive um problema'), parada a caminho | escuro, texto 130% | 320x640 @2x | paradas 3, acoes habilitadas [inc, copy-address, arrive, deliver, inc, inc, inc, inc], dobra (fundo em px / janela 640): endereco 868, navegar 991, acao 1382, concluir 1471; fonte do nome 28.875 px, do endereco 23.625 px, fonte raiz 21 px, menor fonte 18.375 px, cortados 0, regioes vivas 3, lista dentro de regiao viva sim, escolhas iguais ao vizinho 0, rolagem horizontal 0 px, altura 2560 px, erros de runtime 0 |
| 3 | [03-textos-longos-claro-320-texto130.jpg](03-textos-longos-claro-320-texto130.jpg) | V3-UX02: nome, endereco, bairro e recado longos na parada atual; nome longo na relatada | claro, texto 130% | 320x640 @2x | paradas 3, acoes habilitadas [copy-address, arrive, deliver, journey, copy-address, journey, copy-address, journey], bloco: "2 de 3·#D-1042A caminhoRafael Guimarães de Albuquerque Cavalcanti MonteiroRua Doutor Oswaldo Cruz de Albuquerque Maranhão, 1234 · Bloco C, apartamento 1502, Condomínio Residencial Jardim das PalmeirasJardim Paulista Alto da Boa VistaGoogle MapsWazeLigarCopiar endereçoItens para conferir3 itens2x Marmita PGuaraná 2 LFar", dobra (fundo em px / janela 640): endereco 1065, navegar 1218, acao 1932, concluir 2021; fonte do nome 28.875 px, do endereco 23.625 px, fonte raiz 21 px, menor fonte 18.375 px, cortados 0, regioes vivas 3, lista dentro de regiao viva sim, escolhas iguais ao vizinho 0, rolagem horizontal 0 px, altura 3081 px, erros de runtime 0 |
| 4 | [04-textos-longos-escuro-320-texto130.jpg](04-textos-longos-escuro-320-texto130.jpg) | V3-UX02: nome, endereco, bairro e recado longos na parada atual; nome longo na relatada | escuro, texto 130% | 320x640 @2x | paradas 3, acoes habilitadas [copy-address, arrive, deliver, journey, copy-address, journey, copy-address, journey], bloco: "2 de 3·#D-1042A caminhoRafael Guimarães de Albuquerque Cavalcanti MonteiroRua Doutor Oswaldo Cruz de Albuquerque Maranhão, 1234 · Bloco C, apartamento 1502, Condomínio Residencial Jardim das PalmeirasJardim Paulista Alto da Boa VistaGoogle MapsWazeLigarCopiar endereçoItens para conferir3 itens2x Marmita PGuaraná 2 LFar", dobra (fundo em px / janela 640): endereco 1065, navegar 1218, acao 1932, concluir 2021; fonte do nome 28.875 px, do endereco 23.625 px, fonte raiz 21 px, menor fonte 18.375 px, cortados 0, regioes vivas 3, lista dentro de regiao viva sim, escolhas iguais ao vizinho 0, rolagem horizontal 0 px, altura 3081 px, erros de runtime 0 |

## Fora destas capturas

- Aparelho real, teclado virtual aberto, retorno do Maps/Waze, GPS e rede oscilando de verdade: exigem aparelho (bloqueado neste ambiente).
- Servidor real: a leitura e os comandos vem do duble; o estado nao muda depois de um comando.
