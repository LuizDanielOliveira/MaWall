# Portal do entregador — capturas

Build de producao do portal (`apps/menu/dist/courier.html`) num Chromium headless real com metricas de celular, gerado por `scripts/capture-courier-portal.mjs`. A API e um duble na mesma origem que responde variacoes declaradas da fixture sintetica `apps/menu/src/courier/fixtures/run.json` (nenhum dado real de cliente). Movimento reduzido emulado para a captura ser estavel.

## Ambiente

- **Commit**: 2dd625e229a45c5e386bb45917c6cc474c16c5ed (arvore com mudancas nao commitadas)
- **Node**: v22.23.2
- **Sistema**: win32 10.0.26200 x64
- **CPU**: AMD Ryzen 7 5700G with Radeon Graphics × 16
- **Memoria**: 15760.3 MiB
- **Chromium**: Chrome/154.0.8037.58 (C:\Program Files\Google\Chrome\Application\chrome.exe)
- **Build (dist/courier.html)**: 2026-09-29T10:06:47.951Z
- **Prefixo da API sintética**: /api/public/v1
- **Capturado em**: 2026-09-29T10:07:53.506Z

## Capturas

| # | arquivo | estado | tema | viewport | fatos lidos na pagina |
| --- | --- | --- | --- | --- | --- |
| 1 | [01-ajustes-v4-escuro-320-texto200.jpg](01-ajustes-v4-escuro-320-texto200.jpg) | Ajustes: navegação, posição consentida e contato com a loja | escuro, texto 200% | 320x640 @2x | paradas 0, acoes habilitadas [navigation-preference, navigation-preference, navigation-reset, toggle-position], bloco: "Seu portalAjustesPreferências e privacidade, no seu tempo.Aplicativo de navegaçãoEscolha onde abrir o destino. Você também pode trocar junto de Navegar.Google MapsWazePerguntar no próximo usoCompartilhar minha posiçãoenquanto esta página estiver abertaDesligado · o restaurante não vê onde você está.O que vaiLocalização", fonte raiz 32 px, menor fonte 28 px, cortados 0, regioes vivas 2, lista dentro de regiao viva nao, escolhas iguais ao vizinho 0, rolagem horizontal 0 px, altura 8036 px, erros de runtime 0; arvore de acessibilidade: raizes de regiao viva 1 (status/polite), controles sem nome 0 |

## Fora destas capturas

- Aparelho real, teclado virtual aberto, retorno do Maps/Waze, GPS e rede oscilando de verdade: exigem aparelho (bloqueado neste ambiente).
- Servidor real: a leitura e os comandos vem do duble; o estado nao muda depois de um comando.
