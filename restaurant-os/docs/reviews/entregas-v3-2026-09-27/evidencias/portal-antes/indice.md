# Portal do entregador — capturas

Build de producao do portal (`apps/menu/dist/courier.html`) num Chromium headless real com metricas de celular, gerado por `scripts/capture-courier-portal.mjs`. A API e um duble na mesma origem que responde variacoes declaradas da fixture sintetica `apps/menu/src/courier/fixtures/run.json` (nenhum dado real de cliente). Movimento reduzido emulado para a captura ser estavel.

## Ambiente

- **Commit**: c7a132a1ef56f988ba6bdf077d1539d3bc4d0cbd (arvore com mudancas nao commitadas)
- **Node**: v22.23.2
- **Sistema**: linux 6.18.44-fc-v37 x64
- **CPU**: Intel(R) Xeon(R) Processor @ 2.80GHz × 4
- **Memoria**: 16095.7 MiB
- **Chromium**: Chrome/141.0.7390.37 (/opt/pw-browsers/chromium-1194/chrome-linux/chrome)
- **Build (dist/courier.html)**: 2026-09-27T18:43:25.168Z
- **Capturado em**: 2026-09-27T18:47:29.996Z

## Capturas

| # | arquivo | estado | tema | viewport | fatos lidos na pagina |
| --- | --- | --- | --- | --- | --- |
| 1 | [01-em-rota-claro-390.jpg](01-em-rota-claro-390.jpg) | Corrida com tres paradas: uma relatada, a atual em dinheiro, a seguinte com codigo | claro | 390x844 @2x | paradas 3, acoes habilitadas [copy-address, arrive, deliver, journey, copy-address, journey, copy-address, journey], rolagem horizontal 0 px, altura 1560 px, erros de runtime 0 |
| 2 | [02-em-rota-escuro-390.jpg](02-em-rota-escuro-390.jpg) | Corrida com tres paradas: uma relatada, a atual em dinheiro, a seguinte com codigo | escuro | 390x844 @2x | paradas 3, acoes habilitadas [copy-address, arrive, deliver, journey, copy-address, journey, copy-address, journey], rolagem horizontal 0 px, altura 1560 px, erros de runtime 0 |
| 3 | [03-em-rota-claro-360.jpg](03-em-rota-claro-360.jpg) | Corrida com tres paradas: uma relatada, a atual em dinheiro, a seguinte com codigo | claro | 360x800 @2x | paradas 3, acoes habilitadas [copy-address, arrive, deliver, journey, copy-address, journey, copy-address, journey], rolagem horizontal 0 px, altura 1559 px, erros de runtime 0 |
| 4 | [04-na-porta-claro-390.jpg](04-na-porta-claro-390.jpg) | Cheguei registrado na parada atual (dinheiro com troco) | claro | 390x844 @2x | paradas 3, acoes habilitadas [copy-address, deliver, journey, copy-address, journey, copy-address, journey], rolagem horizontal 0 px, altura 1554 px, erros de runtime 0 |
| 5 | [05-na-porta-escuro-390.jpg](05-na-porta-escuro-390.jpg) | Cheguei registrado na parada atual (dinheiro com troco) | escuro | 390x844 @2x | paradas 3, acoes habilitadas [copy-address, deliver, journey, copy-address, journey, copy-address, journey], rolagem horizontal 0 px, altura 1554 px, erros de runtime 0 |
| 6 | [06-codigo-claro-390.jpg](06-codigo-claro-390.jpg) | Parada que exige o codigo do cliente e declaracao de cartao na porta | claro | 390x844 @2x | paradas 3, acoes habilitadas [copy-address, code-go, journey, copy-address, journey, copy-address, journey], rolagem horizontal 0 px, altura 1545 px, erros de runtime 0 |
| 7 | [07-codigo-escuro-390.jpg](07-codigo-escuro-390.jpg) | Parada que exige o codigo do cliente e declaracao de cartao na porta | escuro | 390x844 @2x | paradas 3, acoes habilitadas [copy-address, code-go, journey, copy-address, journey, copy-address, journey], rolagem horizontal 0 px, altura 1545 px, erros de runtime 0 |
| 8 | [08-codigo-claro-360.jpg](08-codigo-claro-360.jpg) | Parada que exige o codigo do cliente e declaracao de cartao na porta | claro | 360x800 @2x | paradas 3, acoes habilitadas [copy-address, code-go, journey, copy-address, journey, copy-address, journey], rolagem horizontal 0 px, altura 1630 px, erros de runtime 0 |
| 9 | [09-retorno-claro-390.jpg](09-retorno-claro-390.jpg) | Todas as paradas relatadas: voltar para a loja | claro | 390x844 @2x | paradas 3, acoes habilitadas [return, copy-address, journey, copy-address, journey, copy-address, journey], rolagem horizontal 0 px, altura 1231 px, erros de runtime 0 |
| 10 | [10-retorno-escuro-390.jpg](10-retorno-escuro-390.jpg) | Todas as paradas relatadas: voltar para a loja | escuro | 390x844 @2x | paradas 3, acoes habilitadas [return, copy-address, journey, copy-address, journey, copy-address, journey], rolagem horizontal 0 px, altura 1231 px, erros de runtime 0 |
| 11 | [11-sem-corrida-claro-390.jpg](11-sem-corrida-claro-390.jpg) | Entregador sem corrida no momento | claro | 390x844 @2x | paradas 0, acoes habilitadas [], rolagem horizontal 0 px, altura 856 px, erros de runtime 0 |
| 12 | [12-sem-corrida-escuro-390.jpg](12-sem-corrida-escuro-390.jpg) | Entregador sem corrida no momento | escuro | 390x844 @2x | paradas 0, acoes habilitadas [], rolagem horizontal 0 px, altura 856 px, erros de runtime 0 |
| 13 | [13-link-vencido-claro-390.jpg](13-link-vencido-claro-390.jpg) | Link vencido ou revogado (404 uniforme) | claro | 390x844 @2x | paradas 0, acoes habilitadas [], rolagem horizontal 0 px, altura 856 px, erros de runtime 0 |
| 14 | [14-link-vencido-escuro-390.jpg](14-link-vencido-escuro-390.jpg) | Link vencido ou revogado (404 uniforme) | escuro | 390x844 @2x | paradas 0, acoes habilitadas [], rolagem horizontal 0 px, altura 856 px, erros de runtime 0 |
| 15 | [15-servidor-fora-claro-390.jpg](15-servidor-fora-claro-390.jpg) | Entreguei enviado e o servidor respondeu 503 | claro | 390x844 @2x | paradas 3, acoes habilitadas [dismiss, copy-address, deliver, journey, copy-address, journey, copy-address, journey], aviso: "O sistema do restaurante está fora do ar. Tente em instantes.", rolagem horizontal 0 px, altura 1627 px, erros de runtime 0 |
| 16 | [16-servidor-fora-escuro-390.jpg](16-servidor-fora-escuro-390.jpg) | Entreguei enviado e o servidor respondeu 503 | escuro | 390x844 @2x | paradas 3, acoes habilitadas [dismiss, copy-address, deliver, journey, copy-address, journey, copy-address, journey], aviso: "O sistema do restaurante está fora do ar. Tente em instantes.", rolagem horizontal 0 px, altura 1627 px, erros de runtime 0 |
| 17 | [17-envio-caiu-claro-390.jpg](17-envio-caiu-claro-390.jpg) | Entreguei enviado e a conexao caiu sem resposta: o portal afirma que nao foi registrado sem saber (V3-CMD01) | claro | 390x844 @2x | paradas 3, acoes habilitadas [dismiss, copy-address, deliver, journey, copy-address, journey, copy-address, journey], aviso: "Não foi registrado. Confira a internet e toque de novo.", rolagem horizontal 0 px, altura 1627 px, erros de runtime 0 |
| 18 | [18-envio-caiu-escuro-390.jpg](18-envio-caiu-escuro-390.jpg) | Entreguei enviado e a conexao caiu sem resposta: o portal afirma que nao foi registrado sem saber (V3-CMD01) | escuro | 390x844 @2x | paradas 3, acoes habilitadas [dismiss, copy-address, deliver, journey, copy-address, journey, copy-address, journey], aviso: "Não foi registrado. Confira a internet e toque de novo.", rolagem horizontal 0 px, altura 1627 px, erros de runtime 0 |

## Fora destas capturas

- Aparelho real, teclado virtual aberto, retorno do Maps/Waze, GPS e rede oscilando de verdade: exigem aparelho (bloqueado neste ambiente).
- Servidor real: a leitura e os comandos vem do duble; o estado nao muda depois de um comando.
