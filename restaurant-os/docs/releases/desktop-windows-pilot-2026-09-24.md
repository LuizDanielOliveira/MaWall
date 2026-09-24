# MaWall Desktop Windows — piloto 0.1.0-beta.1

## Escopo

Cliente Windows x64 online, instalador por usuario, origem oficial fixa, perfil de sessao separado, impressoras ESC/POS instaladas no Windows e abertura manual local de gaveta ligada a impressora de caixa. A configuracao de destinos aparece nas configuracoes do painel quando ele roda no cliente nativo.

Nao altera o GO geral nem certifica equipamentos. Abertura de gaveta nao registra movimentacao financeira. Assinatura de codigo, distribuicao publica, atualizador e funcionamento integral offline nao fazem parte deste piloto.

## Evidencias locais

- Node 22.23.2 / pnpm 11.26.0; Electron 44.4.4 / electron-builder 26.16.1.
- 29/29 testes do cliente nativo, incluindo isolamento de IPC, permissao por origem/frame, spooler simulado, recuperacao apos reinicio, resultado incerto, bloqueio de recibo regenerado, gaveta local e downloads.
- 3047/3047 testes do painel; build TypeScript/Vite e lint aprovados. Gate i18n, baseline de seguranca web e verificacao de segredos do frontend aprovados.
- Script PowerShell analisado e C# compilado sem executar comandos de impressora/gaveta.
- Instalador NSIS x64 gerado; 14 arquivos de codigo empacotados comparados byte a byte com as fontes, versao do ASAR conferida.
- Executavel empacotado aberto no Windows: tela de login oficial carregou. Nenhuma credencial foi copiada do navegador. A interacao com a janela de dispositivos nao foi concluida na verificacao nativa.
- Nenhum envio fisico de papel, abertura de gaveta ou transacao financeira executado nesta validacao.

Artefato local: `apps/desktop/dist/MaWall-0.1.0-beta.1-windows-x64-setup.exe`, 120199131 bytes.

SHA-256: `5b70b6ed119e77cb7937f20a41b50133406b6a04526c129cf31e794d3f97803d`.

O instalador nao possui assinatura de publicador. O hash identifica somente este build local. Executaveis e logs temporarios ficam fora do Git.

## Limites operacionais

1. Login/MFA, mapas, exportacoes e pagamentos precisam ser exercitados dentro do aplicativo autenticado. Testes simulados de permissoes e frames nao sao homologacao financeira.
2. Informar modelo, driver e conexao da impressora/gaveta; validar papel, acentos, corte, desconexao e pulso compativel. O transporte Windows RAW nao comprova que saiu papel.
3. Recibo incerto bloqueia outros recibos para a mesma impressora ate conferencia manual. Novo documento bloqueado nao pergunta se saiu papel nem grava confirmacao de impressao.
4. Interface segue servida pelo MaWall de producao. A ponte web desta alteracao precisa estar publicada para exibir os destinos nativos dentro do painel. A janela local de dispositivos pertence ao executavel.
5. Instalacao/desinstalacao assistida e turno real permanecem pendentes. GitHub Actions continua pendente conforme decisao do dono; verificacoes locais nao o substituem.

## 24/09/2026 — janela MaWall (0.1.0-beta.2, ainda não gerado)

Acabamento da janela principal, decidido pelo dono: barra de título própria com os botões nativos do Windows 11 (Snap Layouts) e **fechar = ir para a bandeja**. Nenhuma garantia de segurança do piloto foi relaxada.

### O que mudou

- Janela principal passou de `BrowserWindow` para `BaseWindow` com três `WebContentsView`: barra (`mawall-local://desktop/titlebar.html`, 40 px), painel oficial (origem fixa, preload atual) e abertura (`boot.html`, sem preload e sem IPC, removida e fechada quando o painel oficial termina de carregar ou quando a tela indisponível assume). Em tela cheia (F11) a barra some.
- Barra: marca, título da tela atual (texto puro, sem o sufixo da marca, até 80 caracteres), conexão, impressoras (configuradas de 3 ou tentativas incertas), zoom quando diferente de 100% e menu ⋯. A barra só chama `mawall:chrome:state` e `mawall:chrome:action` (`devices`, `menu`, `zoom-reset`, `retry`), aceitos só da própria barra, no frame principal e na URL exata. `retry` só troca a tela indisponível; nunca recarrega um painel aberto.
- Tema: o painel só escolhe escuro ou claro (`theme-color` `#rrggbb` decidido por luminância; qualquer outro valor é ignorado). A barra, a abertura, a tela indisponível e Dispositivos usam paleta fixa servida em `/theme.css` pelo protocolo local, com a mesma CSP (acrescido `font-src 'self'`), `nosniff` e `no-store`. Fontes Hanken Grotesk e Space Grotesk (latino, OFL) empacotadas.
- Sem menu nativo. Atalhos: F5/Ctrl+R com a confirmação de antes, zoom de −3 a +3 níveis (58% a 173%) e F11.
- Fechar esconde na bandeja; na primeira vez uma notificação explica (ou um balão da bandeja, se notificações não forem suportadas). "Sair do MaWall" passa pela confirmação de impressão em andamento. `query-session-end`/`session-end` do Windows liberam o fechamento sem perguntar.
- Tamanho, posição, maximizado, tema e aviso da bandeja em `window-state.json` (leitura defensiva, até 16 KiB; monitor ausente → centraliza; grava o tamanho normal quando maximizada; escrita atômica).
- Barra de tarefas: selo âmbar quando há impressão incerta ("Impressão incerta — confira em Dispositivos") e tarefa "Dispositivos" (`--mawall-open=devices`, comparado por igualdade exata).
- Tela indisponível e Dispositivos redesenhadas com os mesmos textos de segurança. A tela indisponível tenta abrir o sistema uma vez por evento `online` do navegador e agora informa quando a tentativa não chegou ao painel.
- Instalador com ícone, imagem lateral (164×314) e cabeçalho (150×57) da marca, BMP 24 bits gerados por `apps/desktop/scripts/render-brand-assets.mjs`. `installerHeaderIcon` não foi usado: no electron-builder 26.16.1 ele só vale para instalador de um clique.

### Evidências locais (Linux, Electron simulado)

- 68/68 testes do cliente nativo (`pnpm --filter @restaurant-os/desktop test`), incluindo endurecimento de todas as WebContents, IPC da barra, preload, bandeja/saída/desligamento, estado da janela, tema, layout, protocolo local e argumento da lista de atalhos.
- Prova de mutação: 26 defeitos reintroduzidos um a um (barra aceita com query ou fora do frame principal, âncora inválida, `sandbox` esquecido, preload na abertura, ponte por prefixo, evento vazando no `onState`, `session-end`/`query-session-end` sem marcar saída, saída sem confirmação, WebContents não fechadas, protocolo com query/método/arquivo fora da lista/CSP sem `font-src`, argumento por prefixo, `retry` recarregando o painel, `theme-color` qualquer, estado sem limite, posição fora da tela, tamanho maximizado salvo): todos ficaram vermelhos e foram restaurados. Remover só a checagem de tamanho por `stat` não quebrou teste porque a segunda checagem, sobre o texto lido, ainda barra o arquivo; remover as duas quebrou.
- Capturas das páginas locais servidas pelo mesmo manipulador do protocolo, em Chromium headless, sem violação de CSP.
- Binário Electron não executado; instalador não gerado nesta alteração.

### Não validado em Windows real

1. Barra própria numa `WebContentsView` filha de `BaseWindow`: arrasto (`-webkit-app-region: drag`), duplo clique para maximizar, menu de sistema com o botão direito. **Plano B barato**, se o arrasto falhar no Windows 10 ou 11: voltar a `titleBarStyle` padrão (barra nativa do Windows) e manter a barra local só como faixa de status abaixo dela, sem mudar IPC nem testes de segurança.
2. Botões nativos sobrepostos (`titleBarOverlay`), cor do tema ao vivo, Snap Layouts ao passar o mouse no maximizar, espaço reservado de 150 px à direita.
3. Bandeja, clique/duplo clique, menu da bandeja, notificação da primeira vez (depende do atalho com o AppUserModelID criado pelo instalador) e balão de reserva.
4. Lista de atalhos ("Dispositivos") e selo de impressão incerta na barra de tarefas.
5. Imagens do instalador NSIS e ícones do instalador/desinstalador.
6. DPI 125% e 150% (barra, selo com variantes @1.25x/@1.5x/@2x, imagens do instalador), tela cheia pelo painel (KDS) e F11.
7. Painel escondido na bandeja: a view do painel roda com `backgroundThrottling: false`. Sem isso o Chromium marcaria a página como oculta e reduziria os timers dela, e a consulta de impressão automática de Pedidos (`refetchIntervalInBackground` padrão, falso) pararia. Só o painel faz isso; a barra e a abertura continuam com o padrão. O custo é CPU contínua com a janela escondida, aceitável num PDV ligado na tomada. A impressão automática com a janela na bandeja ainda precisa ser conferida em piloto, porque o texto da notificação ("para continuar imprimindo pedidos") depende dela.
8. Desligamento/logoff com impressão em andamento e restauração da posição com monitor desconectado.
