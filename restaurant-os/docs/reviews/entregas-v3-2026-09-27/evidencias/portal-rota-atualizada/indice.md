# Portal do entregador — capturas

Build de producao do portal (`apps/menu/dist/courier.html`) num Chromium headless real com metricas de celular, gerado por `scripts/capture-courier-portal.mjs`. A API e um duble na mesma origem que responde variacoes declaradas da fixture sintetica `apps/menu/src/courier/fixtures/run.json` (nenhum dado real de cliente). Movimento reduzido emulado para a captura ser estavel.

## Ambiente

- **Commit**: 0421374c622bd012107364a1fcb03d11bbe27eba (arvore com mudancas nao commitadas)
- **Node**: v22.23.2
- **Sistema**: linux 6.18.44-fc-v37 x64
- **CPU**: Intel(R) Xeon(R) Processor @ 2.80GHz × 4
- **Memoria**: 16095.7 MiB
- **Chromium**: Chrome/141.0.7390.37 (/opt/pw-browsers/chromium-1194/chrome-linux/chrome)
- **Build (dist/courier.html)**: 2026-09-28T09:50:18.629Z
- **Capturado em**: 2026-09-28T10:06:54.483Z

## Capturas

| # | arquivo | estado | tema | viewport | fatos lidos na pagina |
| --- | --- | --- | --- | --- | --- |
| 1 | [01-rota-atualizada-claro-390.jpg](01-rota-atualizada-claro-390.jpg) | Rota atualizada pela loja: o banner, a parada cancelada com a sacola a bordo e 'Entendi' (5.7) | claro | 390x844 @2x | paradas 3, acoes habilitadas [plan-ack, copy-address, arrive, deliver, journey, copy-address, journey, copy-address], aviso: "Rota atualizada pela loja.", banner: "Rota atualizada pela loja · 22:56#D-1043 foi cancelada — não vá até lá. Traga o pedido de volta.Entendi", anunciador: "Rota atualizada pela loja.", rolagem horizontal 0 px, altura 1764 px, erros de runtime 0 |
| 2 | [02-rota-atualizada-escuro-390.jpg](02-rota-atualizada-escuro-390.jpg) | Rota atualizada pela loja: o banner, a parada cancelada com a sacola a bordo e 'Entendi' (5.7) | escuro | 390x844 @2x | paradas 3, acoes habilitadas [plan-ack, copy-address, arrive, deliver, journey, copy-address, journey, copy-address], aviso: "Rota atualizada pela loja.", banner: "Rota atualizada pela loja · 22:56#D-1043 foi cancelada — não vá até lá. Traga o pedido de volta.Entendi", anunciador: "Rota atualizada pela loja.", rolagem horizontal 0 px, altura 1764 px, erros de runtime 0 |
| 3 | [03-rota-atualizada-claro-360.jpg](03-rota-atualizada-claro-360.jpg) | Rota atualizada pela loja: o banner, a parada cancelada com a sacola a bordo e 'Entendi' (5.7) | claro | 360x800 @2x | paradas 3, acoes habilitadas [plan-ack, copy-address, arrive, deliver, journey, copy-address, journey, copy-address], aviso: "Rota atualizada pela loja.", banner: "Rota atualizada pela loja · 22:56#D-1043 foi cancelada — não vá até lá. Traga o pedido de volta.Entendi", anunciador: "Rota atualizada pela loja.", rolagem horizontal 0 px, altura 1763 px, erros de runtime 0 |
| 4 | [04-parada-cancelada-claro-390.jpg](04-parada-cancelada-claro-390.jpg) | Parada cancelada na rua ANTES de a loja replanejar: 'nao va ate la', sem banner de rota nem 'Entendi' | claro | 390x844 @2x | paradas 3, acoes habilitadas [copy-address, arrive, deliver, journey, copy-address, journey, copy-address, journey], banner: "#D-1043 foi cancelada — não vá até lá. Traga o pedido de volta.", rolagem horizontal 0 px, altura 1673 px, erros de runtime 0 |
| 5 | [05-parada-cancelada-escuro-390.jpg](05-parada-cancelada-escuro-390.jpg) | Parada cancelada na rua ANTES de a loja replanejar: 'nao va ate la', sem banner de rota nem 'Entendi' | escuro | 390x844 @2x | paradas 3, acoes habilitadas [copy-address, arrive, deliver, journey, copy-address, journey, copy-address, journey], banner: "#D-1043 foi cancelada — não vá até lá. Traga o pedido de volta.", rolagem horizontal 0 px, altura 1673 px, erros de runtime 0 |
| 6 | [06-reserva-proxima-saida-claro-390.jpg](06-reserva-proxima-saida-claro-390.jpg) | Proxima saida ja atribuida (3.4): o bloco da reserva, fora da corrida atual | claro | 390x844 @2x | paradas 3, acoes habilitadas [copy-address, arrive, deliver, journey, copy-address, journey, copy-address, journey], rolagem horizontal 0 px, altura 1706 px, erros de runtime 0 |
| 7 | [07-reserva-proxima-saida-escuro-390.jpg](07-reserva-proxima-saida-escuro-390.jpg) | Proxima saida ja atribuida (3.4): o bloco da reserva, fora da corrida atual | escuro | 390x844 @2x | paradas 3, acoes habilitadas [copy-address, arrive, deliver, journey, copy-address, journey, copy-address, journey], rolagem horizontal 0 px, altura 1706 px, erros de runtime 0 |

## Fora destas capturas

- Aparelho real, teclado virtual aberto, retorno do Maps/Waze, GPS e rede oscilando de verdade: exigem aparelho (bloqueado neste ambiente).
- Servidor real: a leitura e os comandos vem do duble; o estado nao muda depois de um comando.
