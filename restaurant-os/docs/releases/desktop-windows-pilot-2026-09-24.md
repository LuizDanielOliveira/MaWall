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
- Barra: marca, título da tela atual (texto puro, sem o sufixo da marca, até 80 caracteres), conexão ("Rede ok", "Conectando…", "Sem rede", "Painel não abriu", "Painel parou", "Reabrindo o painel"; nada afirma o estado do servidor), impressoras (configuradas de 3 ou tentativas incertas), zoom quando diferente de 100% e menu ⋯ (que só devolve o foco ao painel quando a escolha não abriu outra janela ou diálogo). A barra só chama `mawall:chrome:state` e `mawall:chrome:action` (`devices`, `menu`, `zoom-reset`, `retry`), aceitos só da própria barra, no frame principal e na URL exata. `retry` só troca a tela indisponível; nunca recarrega um painel aberto.
- Tema: o painel só escolhe escuro ou claro (`theme-color` `#rrggbb` decidido por luminância; qualquer outro valor é ignorado). A barra, a abertura, a tela indisponível e Dispositivos usam paleta fixa servida em `/theme.css` pelo protocolo local, com a mesma CSP (acrescido `font-src 'self'`), `nosniff` e `no-store`. Fontes Hanken Grotesk e Space Grotesk (latino, OFL) empacotadas.
- Sem menu nativo. Atalhos: F5/Ctrl+R com a confirmação de antes, zoom de −3 a +3 níveis (58% a 173%) e F11.
- Fechar esconde na bandeja; na primeira vez uma notificação explica (ou um balão da bandeja, se notificações não forem suportadas): o MaWall segue conectado enquanto houver rede e a impressão automática só continua se a tela de Pedidos estiver aberta com ela ligada (padrão desligado). "Sair do MaWall" passa pela confirmação de impressão em andamento e depois fecha o painel com `webContents.close({ waitForBeforeUnload: true })`: com alterações não salvas, pergunta "O painel tem alterações não salvas. Sair mesmo assim?" (Continuar no MaWall | Sair sem salvar); um painel que não responde em 10 s não segura a saída. `query-session-end` só deixa um fechamento passar por 10 s (ou até a janela voltar a aparecer/ganhar foco), porque o Windows ainda pode cancelar o desligamento; só `session-end` marca a saída definitiva, sem nenhuma pergunta.
- Tamanho, posição, maximizado, tema e aviso da bandeja em `window-state.json` (leitura defensiva, até 16 KiB; monitor ausente → centraliza; grava o tamanho normal quando maximizada; escrita atômica).
- Barra de tarefas: selo âmbar quando há impressão incerta ("Impressão incerta — confira em Dispositivos"), aplicado a cada mudança da contagem e de novo sempre que a janela aparece, e tarefa "Dispositivos" (`--mawall-open=devices`, comparado por igualdade exata).
- Tela indisponível e Dispositivos redesenhadas com os mesmos textos de segurança. A tela indisponível tenta abrir o sistema uma vez por evento `online` do navegador. Uma tentativa que falha troca a página (página de erro, depois uma tela indisponível nova); o processo principal guarda só o motivo, a hora e a contagem de falhas, e a página nova lê esses fatos por `mawall:unavailable:status` (só a própria tela, na URL exata) para dizer quando a última tentativa falhou ou quando o painel parou. O foco das páginas locais segue o token do painel: `#ff6b4a` no escuro, `#c63817` no claro.
- Instalador com ícone, imagem lateral (164×314) e cabeçalho (150×57) da marca, BMP 24 bits gerados por `apps/desktop/scripts/render-brand-assets.mjs`. `installerHeaderIcon` não foi usado: no electron-builder 26.16.1 ele só vale para instalador de um clique.

### Evidências locais (Linux, Electron simulado)

- 77/77 testes do cliente nativo (`pnpm --filter @restaurant-os/desktop test`), incluindo endurecimento de todas as WebContents, IPC da barra, preload, bandeja/saída/desligamento cancelado ou confirmado, `beforeunload` na saída, selo, foco do menu, rótulos da barra e da tela indisponível (scripts das páginas rodados num DOM mínimo), estado da janela, tema, layout, protocolo local e argumento da lista de atalhos. O mock troca o frame principal a cada navegação e confirma uma página de erro quando a carga falha, como o Chromium.
- Prova de mutação: 26 defeitos reintroduzidos um a um (barra aceita com query ou fora do frame principal, âncora inválida, `sandbox` esquecido, preload na abertura, ponte por prefixo, evento vazando no `onState`, `session-end`/`query-session-end` sem marcar saída, saída sem confirmação, WebContents não fechadas, protocolo com query/método/arquivo fora da lista/CSP sem `font-src`, argumento por prefixo, `retry` recarregando o painel, `theme-color` qualquer, estado sem limite, posição fora da tela, tamanho maximizado salvo): todos ficaram vermelhos e foram restaurados. Remover só a checagem de tamanho por `stat` não quebrou teste porque a segunda checagem, sobre o texto lido, ainda barra o arquivo; remover as duas quebrou. Na revisão, mais 18 defeitos, todos vermelhos: `query-session-end` marcando saída definitiva, foco/aparecer sem encerrar a janela de desligamento, `session-end` sem ser final, saída sem `beforeunload`, alterações descartadas qualquer que seja a resposta, saída sem a checagem do painel, painel travado segurando a saída, selo sem reaplicar ao aparecer ou preso a uma flag, menu roubando o foco de Dispositivos ou nunca devolvendo o foco, "Online" de volta, sem "Sem rede", falha do painel contada como rede, fatos perdidos ao recarregar a tela, falha contada duas vezes, tela sem ler os fatos e status legível pelo painel remoto.
- Capturas das páginas locais servidas pelo mesmo manipulador do protocolo, em Chromium headless, sem violação de CSP.
- Binário Electron não executado; instalador não gerado nesta alteração.

### Não validado em Windows real

1. Barra própria numa `WebContentsView` filha de `BaseWindow`: arrasto (`-webkit-app-region: drag`), duplo clique para maximizar, menu de sistema com o botão direito. **Plano B barato**, se o arrasto falhar no Windows 10 ou 11: voltar a `titleBarStyle` padrão (barra nativa do Windows) e manter a barra local só como faixa de status abaixo dela, sem mudar IPC nem testes de segurança.
2. Botões nativos sobrepostos (`titleBarOverlay`), cor do tema ao vivo, Snap Layouts ao passar o mouse no maximizar, espaço reservado de 150 px à direita.
3. Bandeja, clique/duplo clique, menu da bandeja, notificação da primeira vez (depende do atalho com o AppUserModelID criado pelo instalador) e balão de reserva.
4. Lista de atalhos ("Dispositivos") e selo de impressão incerta na barra de tarefas.
5. Imagens do instalador NSIS e ícones do instalador/desinstalador.
6. DPI 125% e 150% (barra, selo com variantes @1.25x/@1.5x/@2x, imagens do instalador), tela cheia pelo painel (KDS) e F11.
7. Painel escondido na bandeja: a view do painel roda com `backgroundThrottling: false`, então a página não é tratada como oculta nem tem timers reduzidos, e a consulta de impressão automática de Pedidos (`refetchIntervalInBackground` falso) segue. Só o painel faz isso; a barra e a abertura continuam com o padrão. O custo é CPU contínua com a janela escondida, aceitável num PDV ligado na tomada. A impressão automática só roda com a tela de Pedidos aberta e a opção ligada (padrão desligado), e ainda precisa ser conferida em piloto com a janela na bandeja.
8. Desligamento/logoff com impressão em andamento e restauração da posição com monitor desconectado.
9. `webContents.close({ waitForBeforeUnload: true })` numa `WebContentsView` com o diálogo de alterações não salvas, e `query-session-end`/`session-end` com Restart Manager e com um desligamento cancelado por outro aplicativo.

## 25/09/2026 — barra quieta e instalador de uma janela (0.1.0-beta.3)

Pedido do dono: a rede aparecia duas vezes (barra e painel), e minimizar, maximizar e fechar tinham de ficar sozinhos à direita. Também pediu um instalador com a cara do MaWall, como o do Claude, no lugar do assistente padrão. O desenho saiu de uma equipe de cinco propostas de design (plataforma Windows, operação do restaurante, instalador, página de download e sistema visual), revisada por dois críticos (regras e viabilidade; heurísticas de UX).

### O que mudou

- Barra: à esquerda, o botão **MaWall ⌄** (menu, também pelo F10) e o ícone de impressoras; o resto serve para arrastar. À direita, só os botões do Windows. Saíram o chip de conexão (nos seis estados: o painel, a abertura e a tela indisponível já dizem), o título da tela (é o H1 do painel; a janela ainda o usa na barra de tarefas), o menu ⋯ e a linha inferior. Avisos só em exceção: impressão incerta com o lugar a conferir ("Cozinha: conferir impressão", "Gaveta: conferir abertura", "Conferir 3 impressões"), "Configurar impressoras" com zero funções e o zoom diferente de 100%. A marca na barra usa a cor do texto; o coral fica na abertura, no instalador e na página de download.
- A ação `retry` saiu da barra (`CHROME_ACTIONS` recusa); só a tela indisponível tenta de novo, por `mawall:retry`. O resumo de impressoras passou a contar as tentativas incertas por lugar (`pending`: cozinha, bar, caixa, gaveta, teste), só com números.
- Menu: "Tamanho original" desabilitado em 100%; "Tela cheia" com marca de seleção.
- Tela indisponível: uma linha diz o que o Windows informa ("sem rede" ou "rede, mas o painel não abriu"); quando o painel para, o título vira "O painel do MaWall parou" e a barra de tarefas mostra "O painel parou — MaWall". A barra de Dispositivos segue a mesma geometria (marca na cor do texto em x = 16).
- Instalador: uma janela de 480×340 com a marca, "Instalando o MaWall" / "Atualizando o MaWall", barra de progresso real que nunca volta (plugin `MawallProgress`) e "Abrindo o MaWall…" até a janela do MaWall aparecer. Sem páginas de assistente, por usuário, sem escolha de pasta. Espaço em disco e Windows 10+ conferidos antes de mudar qualquer coisa. Um MaWall aberto nunca é fechado à força: da 0.1.0-beta.3 em diante ele recebe `--mawall-quit=installer` e sai pelo caminho de **Sair do MaWall**; versões anteriores são fechadas pela bandeja, com instruções.
- Link de download próprio: `pnpm --filter @restaurant-os/desktop publish:win` envia o instalador ao Cloudflare R2 do dono (URL pública r2.dev, para o dono e o piloto). A versão publicada nunca é sobrescrita; o arquivo é baixado de volta pelo link público e conferido (tamanho e SHA-256) antes de `windows/latest.json` apontar para ele. As chaves vêm só das variáveis de ambiente.

### Publicação (25/09/2026)

- **Link:** [mawall.com.br/baixar](https://mawall.com.br/baixar), página do site (siteMaWall). O botão passa por `/baixar/windows`, que redireciona (307) para o arquivo no R2; `/baixar/windows/0.1.0-beta.3` fica fixo nesta versão.
- **Arquivo:** `MaWall-0.1.0-beta.3-windows-x64-setup.exe`, 120.356.773 bytes, SHA-256 `8582f4bf94456cbd485681ddef60659dfb2b73ca17bc533d1100c3043dee6c41`, sem assinatura digital.
- **Origem:** gerado da árvore do commit 491b37e8. Os 35 arquivos do app empacotado são idênticos byte a byte aos da `main` em 72113d9f; o `raw-print.ps1` com CRLF, como pede o `.gitattributes`.
- **Envio:** pelo painel da Cloudflare, feito pelo dono, na raiz do bucket `mawall-downloads`, às 11:17:53 UTC. As chaves do R2 não passaram por esta sessão, e o `publish:win` não foi usado nesta versão. As próximas vão por ele para `windows/<versão>/`.
- **Conferência:** o arquivo foi baixado de volta pelo link público e pelo caminho do botão (`mawall.com.br/baixar/windows`, 308 para `www` e 307 para o R2). Nos dois casos, mesmo tamanho e mesmo SHA-256, idêntico byte a byte; o ETag do R2 é o MD5 do original. Em produção, `/baixar` responde 200 com `X-Robots-Tag: noindex, nofollow`, e a página e o `baixar.json` publicados são idênticos aos do repositório.

### Evidências locais (Linux)

- 86/86 testes do cliente nativo, incluindo a assinatura SigV4 contra o vetor publicado pela AWS e a ordem da publicação (sem sobrescrever, conferir o link público, só então o manifesto). As asserções da barra antiga foram trocadas pela verdade nova, sem remover nenhuma: a barra não fala de rede em nenhum dos seis estados, com e sem rede do Windows; `retry` recusado; F10 abre o menu na âncora certa (8, 40), ou (8, 0) em tela cheia; Shift+F10 fica com o painel; o pedido de saída do instalador só vale por igualdade exata.
- Barra renderizada em Chromium headless nos dois temas e em cinco estados (normal, sem impressoras, impressão incerta, dois lugares com zoom, janela inativa).
- Instalador gerado no Linux e executado no Wine 9.0:
  - instalação nova até o fim, nos temas escuro e claro (versão 0.1.0-beta.3 registrada, arquivos em `Programs\MaWall`);
  - atualização por cima da 0.1.0-beta.2 instalada: "Atualizando o MaWall", "Substituindo a versão 0.1.0-beta.2" e o rodapé "De 0.1.0-beta.2 para 0.1.0-beta.3 · configurações mantidas";
  - barra de progresso medida em quadros a cada 0,5 s: 2, 7, 26, 40, 55, 69, 76, 82, 89, 97, 100%, sem recuar;
  - detecção da janela do MaWall provada com uma janela de teste: nada aberto não encontra, "Mapa - Google Chrome" não encontra, "MaWall" e "Entrar — MaWall" encontram;
  - no Wine o Electron não chega a mostrar a janela; depois de 20 s aparece o aviso "O MaWall foi instalado, mas ainda não abriu".
- Plugin, fonte e imagens do instalador geram arquivos idênticos byte a byte.

### Não validado em Windows real

- A janela do instalador no Windows 10 e 11 (cantos, borda, DPI 125/150%), o pedido de saída a um MaWall aberto e a atualização em Windows real com o MaWall na bandeja.
- A barra nova com os botões do Windows de verdade, Snap Layouts e F10.
