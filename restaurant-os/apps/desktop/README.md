# MaWall Desktop para Windows

Primeiro cliente instalável **online**, em piloto. Reaproveita o MaWall de produção em uma janela própria, com perfil de sessão separado do navegador e impressão ESC/POS pelo spooler do Windows.

## Escopo do piloto

- Windows x64, uma instância do aplicativo por usuário.
- Login e operação no backend existente, sem credenciais de provedor no instalador.
- Impressoras instaladas no Windows, escolhidas explicitamente por cozinha, bar e caixa.
- Configuração local de dispositivos, folha de teste e histórico limitado de tentativas, sem guardar conteúdo de recibos.
- Nenhuma repetição automática após timeout ou resultado incerto. Uma aceitação pelo spooler não comprova papel; a interface exige a confirmação do operador.
- Gaveta ligada à impressora de caixa: ação manual exclusiva na janela local Dispositivos, com confirmação a cada envio e comando ESC/POS fixo. A interface remota não pode enviar pulsos de gaveta. A ação física não registra venda, sangria ou retirada no caixa.
- Uma tentativa de recibo incerta bloqueia novos recibos para a mesma impressora até conferência explícita em Dispositivos, inclusive se o documento for gerado novamente com outro horário. Abertura manual de gaveta possui controle separado, sem repetição automática.

Esta versão não inclui operação integral offline, agente de impressão ativo com o aplicativo encerrado, TEF genérico ou atualização automática do executável. A interface ainda vem do servidor. A evolução planejada inclui interface empacotada, sincronização durável e atualizador assinado.

## Janela do MaWall (0.1.0-beta.2)

- **Barra de título própria**, com os botões nativos do Windows (minimizar, maximizar com Snap Layouts, fechar) desenhados pelo sistema na cor do tema. A barra mostra a marca, o nome da tela atual do painel, a conexão, as impressoras, o zoom (quando diferente de 100%) e um menu (⋯) com Dispositivos, recarregar, zoom, tela cheia, Sobre e Sair.
  - Conexão, só com o que este computador sabe: "Rede ok" (o Windows informa rede e o painel abriu), "Conectando…", "Sem rede", "Painel não abriu" (tela indisponível) e "Painel parou" / "Reabrindo o painel" quando o processo do painel cai. O estado do servidor continua aparecendo no próprio painel.
  - Impressoras: quantas das três funções estão configuradas, ou quantas tentativas estão incertas. A entrega à fila do Windows não confirma o papel. Com tentativa incerta, a barra de tarefas também mostra um selo âmbar.
- **Tema sincronizado com o painel**: o painel informa só escuro ou claro (`theme-color`); a barra, a abertura, a tela indisponível e Dispositivos usam uma paleta fixa copiada dos tokens do painel. Dispositivos mantém o tema do momento em que foi aberta.
- **Abertura** com a marca enquanto o painel carrega; depois de alguns segundos avisa para conferir a internet.
- **Tela indisponível**: quando uma nova tentativa falha, a tela é aberta de novo e mostra a hora da última tentativa e quantas falharam (o processo principal guarda só esses fatos); se o painel parou, diz isso e a hora.
- **Fechar = bandeja**: o botão fechar (ou Alt+F4) esconde a janela e mantém o MaWall aberto na bandeja do Windows; na primeira vez, uma notificação explica isso. Para encerrar, use **Sair do MaWall** (bandeja ou menu ⋯). Com impressão em andamento, sair continua pedindo confirmação; depois o painel recebe o seu `beforeunload` e, se tiver alterações não salvas, o MaWall pergunta "Sair mesmo assim?" (Continuar no MaWall | Sair sem salvar). Desligar ou sair da conta do Windows nunca fica esperando o MaWall; um desligamento cancelado não transforma o fechar em sair.
- **Atalhos** sem menu nativo: F5/Ctrl+R (pede confirmação), Ctrl+= / Ctrl+- / Ctrl+0 (zoom de 58% a 173%), F11 (tela cheia, esconde a barra). Copiar e colar funcionam normalmente.
- **Lista de atalhos da barra de tarefas**: "Dispositivos" abre a janela de dispositivos (argumento exato `--mawall-open=devices`).
- **Tamanho e posição** da janela são lembrados em `window-state.json` (no perfil do usuário); se o monitor salvo não existir mais, a janela volta centralizada.

Com a janela na bandeja, o painel continua carregado e sem redução de timers: só a view do painel usa `backgroundThrottling: false`, então a página não é tratada como oculta e as atualizações periódicas seguem. A impressão automática só acontece se a tela de Pedidos estiver aberta com a opção ligada (ela vem desligada). Isso ainda **não foi validado** em Windows real; confira em piloto antes de depender dela.

## Preparar e gerar

Na raiz `restaurant-os`, com Node 22.23.2 e pnpm 11.26.0:

```powershell
pnpm install --frozen-lockfile
pnpm --filter @restaurant-os/desktop setup:runtime
pnpm --filter @restaurant-os/desktop test
pnpm --filter @restaurant-os/desktop start
pnpm --filter @restaurant-os/desktop package:win
```

O runtime Electron só é baixado explicitamente para desenvolvimento desktop. As instalações dos serviços web/API não precisam executar esse postinstall.

O artefato fica em `apps/desktop/dist/MaWall-0.1.0-beta.2-windows-x64-setup.exe`. O instalador é por usuário, cria atalhos, usa o ícone e as imagens da marca (lateral 164×314 e cabeçalho 150×57, BMP 24 bits) e não inicia o aplicativo automaticamente nem apaga dados locais ao desinstalar. A identidade visual reaproveita a geometria de `apps/web/src/design-system/v2/BrandMark.tsx`.

As imagens do instalador e o selo da barra de tarefas são gerados por `node scripts/render-brand-assets.mjs` (Chromium headless; `--chromium <caminho>` ou `MAWALL_CHROMIUM`) e versionados em `assets/`. O script não roda nos testes. As fontes Hanken Grotesk e Space Grotesk (subconjunto latino, `src/ui/fonts/`) acompanham suas licenças OFL.

## Arquitetura da janela

- `src/main.cjs`: `BaseWindow` com três `WebContentsView`: barra (`mawall-local://desktop/titlebar.html`), painel (origem oficial fixa) e abertura (`boot.html`, sem preload e sem IPC). Todas com `sandbox`, `contextIsolation`, `webSecurity`, sem integração Node, sem `webview`.
- `src/chrome.cjs`: paleta, `theme.css`, layout, título, zoom e atalhos (funções puras).
- `src/window-state.cjs`, `src/tray.cjs`, `src/local-protocol.cjs`: estado da janela, bandeja/atalhos do Windows e protocolo local com lista fixa de arquivos.
- A barra fala com o processo principal por `mawall:chrome:state` e `mawall:chrome:action` (lista fechada: `devices`, `menu`, `zoom-reset`, `retry`), aceitos só da própria barra, no frame principal e na URL exata.

## Distribuição

O build local sem certificado gera um **piloto não assinado**, destinado à validação interna. Não tratar como distribuição pública homologada. Assinatura de código, canal de downloads e atualização/rollback precisam ser definidos antes da oferta aos restaurantes. Não orientar usuários a desativar SmartScreen ou antivírus.

Não publicar secrets dentro do pacote. As credenciais dos provedores continuam no backend; o cliente usa sua sessão separada. Chaves de assinatura pertencem ao ambiente restrito de build.

## Validação física pendente

Registrar modelo, conexão USB/rede e driver da impressora; modelo/ligação da gaveta. Validar papel, acentos, largura, corte, papel acabando, dispositivo desconectado, reinício e queda depois do envio. Confirmar que uma tentativa incerta não se repete automaticamente e que uma reimpressão legítima continua possível após conferência.

O transporte RAW exige impressora compatível com o vocabulário ESC/POS do MaWall. PDF e impressoras que exigem outro protocolo não são destinos térmicos válidos.

A gaveta usa o pulso ESC/POS padrão `ESC p 0 25 250`. Compatibilidade elétrica, conector, driver e modelo precisam ser confirmados antes do teste. O controle manual é local ao usuário do Windows, inclusive na janela de dispositivos sem login no servidor; não substitui autorização/auditoria de operações financeiras. Abertura automática vinculada à venda e permissão do caixa permanece fora deste piloto.

A nova janela (barra própria, Snap Layouts, bandeja, notificação, lista de atalhos, selo, imagens do instalador, DPI 125/150%) ainda não foi validada em Windows real; veja `docs/releases/desktop-windows-pilot-2026-09-24.md`.
