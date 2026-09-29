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
- **Capturado em**: 2026-09-28T19:24:52.385Z

## Capturas

| # | arquivo | estado | tema | viewport | fatos lidos na pagina |
| --- | --- | --- | --- | --- | --- |
| 1 | [01-hoje-ganhos-claro-390-alto-contraste.jpg](01-hoje-ganhos-claro-390-alto-contraste.jpg) | 6.7 / V3-FIN07: 'Hoje' conta a entrega feita — a linha ainda sem volta diz 'estimado', a legenda conta as estimadas, a relatada espera so o acerto | claro | 390x844 @2x | paradas 0, acoes habilitadas [journey, journey, journey, runs], bloco: "3entregas feitas10,5 kmde rota prevista1 ainda sem acerto com a lojaSeu pagamento · por entregaR$ 21,003 entregas com valor · 1 estimada até a volta", fonte raiz 16 px, menor fonte 14 px, cortados 0, regioes vivas 2, lista dentro de regiao viva nao, alto contraste (cartoes sem borda 0), escolhas iguais ao vizinho 0, rolagem horizontal 0 px, altura 1202 px, erros de runtime 0 |
| 2 | [02-hoje-ganhos-escuro-390-alto-contraste.jpg](02-hoje-ganhos-escuro-390-alto-contraste.jpg) | 6.7 / V3-FIN07: 'Hoje' conta a entrega feita — a linha ainda sem volta diz 'estimado', a legenda conta as estimadas, a relatada espera so o acerto | escuro | 390x844 @2x | paradas 0, acoes habilitadas [journey, journey, journey, runs], bloco: "3entregas feitas10,5 kmde rota prevista1 ainda sem acerto com a lojaSeu pagamento · por entregaR$ 21,003 entregas com valor · 1 estimada até a volta", fonte raiz 16 px, menor fonte 14 px, cortados 0, regioes vivas 2, lista dentro de regiao viva nao, alto contraste (cartoes sem borda 0), escolhas iguais ao vizinho 0, rolagem horizontal 0 px, altura 1202 px, erros de runtime 0 |
| 3 | [03-primeira-dobra-v3-claro-390-alto-contraste.jpg](03-primeira-dobra-v3-claro-390-alto-contraste.jpg) | V3-UX01: a primeira dobra com a API de hoje (4.5+: porta v2 e 'Tive um problema'), parada a caminho | claro | 390x844 @2x | paradas 3, acoes habilitadas [copy-address, arrive, deliver, inc, inc, inc, inc, inc], dobra (fundo em px / janela 844): endereco 441, navegar 531, acao 720, concluir 788; fonte do nome 15 px, do endereco 18 px, fonte raiz 16 px, menor fonte 14 px, cortados 0, regioes vivas 2, lista dentro de regiao viva nao, alto contraste (cartoes sem borda 0), escolhas iguais ao vizinho 0, rolagem horizontal 0 px, altura 1681 px, erros de runtime 0 |
| 4 | [04-primeira-dobra-v3-escuro-390-alto-contraste.jpg](04-primeira-dobra-v3-escuro-390-alto-contraste.jpg) | V3-UX01: a primeira dobra com a API de hoje (4.5+: porta v2 e 'Tive um problema'), parada a caminho | escuro | 390x844 @2x | paradas 3, acoes habilitadas [copy-address, arrive, deliver, inc, inc, inc, inc, inc], dobra (fundo em px / janela 844): endereco 441, navegar 531, acao 720, concluir 788; fonte do nome 15 px, do endereco 18 px, fonte raiz 16 px, menor fonte 14 px, cortados 0, regioes vivas 2, lista dentro de regiao viva nao, alto contraste (cartoes sem borda 0), escolhas iguais ao vizinho 0, rolagem horizontal 0 px, altura 1681 px, erros de runtime 0 |

## Fora destas capturas

- Aparelho real, teclado virtual aberto, retorno do Maps/Waze, GPS e rede oscilando de verdade: exigem aparelho (bloqueado neste ambiente).
- Servidor real: a leitura e os comandos vem do duble; o estado nao muda depois de um comando.
