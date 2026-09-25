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

## Janela do MaWall (0.1.0-beta.3)

- **Barra de título própria, quieta quando está tudo bem.** À esquerda fica o botão **MaWall ⌄**, que abre o menu (Dispositivos, recarregar, zoom, tela cheia, Sobre e Sair; também pelo **F10**), e o ícone de impressoras, que abre Dispositivos. O resto da barra serve para arrastar a janela. À direita ficam só os botões nativos do Windows (minimizar, maximizar com Snap Layouts, fechar), desenhados pelo sistema na cor do tema, com 150 px reservados para eles.
  - A barra não repete o que o painel já mostra. A conexão aparece nos sinais do próprio painel, na abertura e na tela indisponível (que tem o seu "Tentar novamente"). O nome da tela é o título do painel; a janela ainda o usa na barra de tarefas e no Alt+Tab.
  - Um aviso só aparece quando há exceção, sempre ao lado do ícone de impressoras:
    - impressão incerta, com borda âmbar e o lugar a conferir: "Cozinha: conferir impressão", "Gaveta: conferir abertura" ou "Conferir 3 impressões". A entrega à fila do Windows não confirma o papel; a barra de tarefas também mostra um selo âmbar;
    - nenhuma impressora configurada: o convite "Configurar impressoras", sem borda de estado;
    - zoom diferente de 100%: a porcentagem; um clique volta ao tamanho original.
  - Janela inativa: o texto neutro esmaece como no Windows; um aviso mantém a borda e continua legível.
- **Tema sincronizado com o painel**: o painel informa só escuro ou claro (`theme-color`); a barra, a abertura, a tela indisponível e Dispositivos usam uma paleta fixa copiada dos tokens do painel. Dispositivos mantém o tema do momento em que foi aberta.
- **Abertura** com a marca enquanto o painel carrega; depois de alguns segundos avisa para conferir a internet.
- **Tela indisponível**: quando uma nova tentativa falha, a tela é aberta de novo e mostra a hora da última tentativa e quantas falharam (o processo principal guarda só esses fatos); se o painel parou, diz isso e a hora.
- **Fechar = bandeja**: o botão fechar (ou Alt+F4) esconde a janela e mantém o MaWall aberto na bandeja do Windows; na primeira vez, uma notificação explica isso. Para encerrar, use **Sair do MaWall** (bandeja ou menu MaWall ⌄). Com impressão em andamento, sair continua pedindo confirmação; depois o painel recebe o seu `beforeunload` e, se tiver alterações não salvas, o MaWall pergunta "Sair mesmo assim?" (Continuar no MaWall | Sair sem salvar). Desligar ou sair da conta do Windows nunca fica esperando o MaWall; um desligamento cancelado não transforma o fechar em sair.
- **Atalhos** sem menu nativo: F10 (menu do MaWall; Shift+F10 continua sendo o menu de contexto do painel), F5/Ctrl+R (pede confirmação), Ctrl+= / Ctrl+- / Ctrl+0 (zoom de 58% a 173%), F11 (tela cheia, esconde a barra). Copiar e colar funcionam normalmente.
- **Lista de atalhos da barra de tarefas**: "Dispositivos" abre a janela de dispositivos (argumento exato `--mawall-open=devices`).
- **Pedido de saída do instalador**: com o MaWall aberto, o instalador envia `--mawall-quit=installer` (comparação exata). O MaWall sai pelo mesmo caminho de **Sair do MaWall**: impressão em andamento e alterações não salvas continuam sendo perguntadas, e a janela só volta se houver o que perguntar. Aberto com esse argumento e nada rodando, o MaWall sai sem abrir.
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

O artefato fica em `apps/desktop/dist/MaWall-0.1.0-beta.3-windows-x64-setup.exe`. A identidade visual reaproveita a geometria de `apps/web/src/design-system/v2/BrandMark.tsx`.

### Instalador (uma janela só)

Dois cliques e o MaWall instala sozinho, sem assistente, e abre quando termina, como o instalador do Claude:

- **Uma janela de 480×340** sem borda: a marca, "Instalando o MaWall" (ou "Atualizando o MaWall", "Reinstalando o MaWall"), uma barra fina de progresso real e a versão no rodapé. No fim, "Abrindo o MaWall…", a mesma frase da abertura do app. A janela só fecha quando a janela do MaWall aparece; se ela não aparecer em 20 s, o instalador diz que o MaWall foi instalado e onde encontrá-lo.
- **Tema** pelo modo de aplicativos do Windows (claro ou escuro); com alto contraste, fica o visual padrão do Windows. Cantos arredondados e borda no Windows 11; borda de 1 px no Windows 10. A marca vem em BMP para 100% a 300% de escala; o título usa Space Grotesk SemiBold, carregada só para o instalador.
- **A barra nunca volta para trás.** O plugin `MawallProgress` (`installer/mawall-progress.c`, 14 KB) dá a cada fase real do NSIS e da extração a sua faixa da barra. A barra é monocromática (a cor do texto sobre a cor da borda): progresso não é estado nem marca.
- **Sem escolhas:** instalação por usuário em `%LocalAppData%\Programs\MaWall`, sem senha de administrador; a atualização mantém a pasta e os atalhos anteriores. Atalhos no menu Iniciar e na área de trabalho. Os dados locais ficam ao desinstalar.
- **Antes de mudar qualquer coisa**, o instalador confere espaço em disco (duas vezes o app mais 150 MB), exige Windows 10 ou mais novo e trata um MaWall aberto sem nunca forçar o fechamento: da 0.1.0-beta.3 em diante ele pede para sair pelo `--mawall-quit=installer`; versões anteriores são fechadas pela bandeja, com instruções. Em todos os casos, "Repetir" ou "Cancelar", e nada foi alterado. Em modo silencioso (`/S`), sai com código de erro em vez de perguntar.
- O desinstalador continua o do NSIS, com as imagens lateral 164×314 e cabeçalho 150×57.

Arquivos: `assets/installer.nsh` (usa os ganchos do electron-builder 26.16.1, versão fixada), `assets/installer-mark-*.bmp`, `assets/installer-canvas-*.bmp`, `assets/installer-edge-*.bmp`, `assets/installer-space-grotesk-semibold.ttf` e `assets/x86-unicode/MawallProgress.dll`. As imagens saem de `node scripts/render-brand-assets.mjs`, a fonte de `python3 scripts/make-installer-font.py` (fontTools) e o plugin de `scripts/build-installer-plugin.sh` (MinGW i686). Os três geram arquivos idênticos byte a byte e não rodam nos testes.

Gerar no Linux também funciona: o electron-builder usa o Wine do sistema para montar o desinstalador (Ubuntu: `wine64` e `wine32:i386`).

As imagens do desinstalador e o selo da barra de tarefas também são gerados por `node scripts/render-brand-assets.mjs` (Chromium headless; `--chromium <caminho>` ou `MAWALL_CHROMIUM`) e versionados em `assets/`. O script não roda nos testes. As fontes Hanken Grotesk e Space Grotesk (subconjunto latino, `src/ui/fonts/`) acompanham suas licenças OFL.

## Arquitetura da janela

- `src/main.cjs`: `BaseWindow` com três `WebContentsView`: barra (`mawall-local://desktop/titlebar.html`), painel (origem oficial fixa) e abertura (`boot.html`, sem preload e sem IPC). Todas com `sandbox`, `contextIsolation`, `webSecurity`, sem integração Node, sem `webview`.
- `src/chrome.cjs`: paleta, `theme.css`, layout, título, zoom e atalhos (funções puras).
- `src/window-state.cjs`, `src/tray.cjs`, `src/local-protocol.cjs`: estado da janela, bandeja/atalhos do Windows e protocolo local com lista fixa de arquivos.
- A barra fala com o processo principal por `mawall:chrome:state` e `mawall:chrome:action` (lista fechada: `devices`, `menu`, `zoom-reset`; tentar de novo fica só na tela indisponível, por `mawall:retry`), aceitos só da própria barra, no frame principal e na URL exata.

## Distribuição

O build local sem certificado gera um **piloto não assinado**, destinado à validação interna. Não tratar como distribuição pública homologada. Assinatura de código, canal de downloads e atualização/rollback precisam ser definidos antes da oferta aos restaurantes. Não orientar usuários a desativar SmartScreen ou antivírus.

### Link de download (piloto)

O link para as pessoas é [mawall.com.br/baixar](https://mawall.com.br/baixar), página do siteMaWall. O botão passa por `/baixar/windows`, que redireciona (307) para o arquivo, e o `scripts/release-windows.mjs` do site troca a versão. A 0.1.0-beta.3 foi enviada pelo painel da Cloudflare, na raiz do bucket.

O instalador vai para o Cloudflare R2 do dono, com link público `r2.dev` (limitado, para o dono e o piloto; um domínio próprio vem antes da oferta aos restaurantes):

```powershell
pnpm --filter @restaurant-os/desktop package:win
pnpm --filter @restaurant-os/desktop publish:win -- --dry-run   # mostra o que seria publicado
pnpm --filter @restaurant-os/desktop publish:win
```

- Variáveis de ambiente, configuradas no ambiente e nunca no chat nem no repositório: `CLOUDFLARE_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`. Opcionais: `R2_BUCKET` (padrão `mawall-downloads`) e `R2_PUBLIC_URL`.
- Cada versão fica em `windows/<versão>/MaWall-<versão>-windows-x64-setup.exe` e nunca é sobrescrita. O script baixa o arquivo de volta pelo link público e confere tamanho e SHA-256; só então grava `windows/latest.json` (versão, link, bytes, SHA-256, `signed: false`), o único arquivo que muda.
- A assinatura SigV4 (`scripts/lib/sigv4.mjs`, sem dependências) é testada contra o vetor publicado pela AWS.

Não publicar secrets dentro do pacote. As credenciais dos provedores continuam no backend; o cliente usa sua sessão separada. Chaves de assinatura pertencem ao ambiente restrito de build.

## Validação física pendente

Registrar modelo, conexão USB/rede e driver da impressora; modelo/ligação da gaveta. Validar papel, acentos, largura, corte, papel acabando, dispositivo desconectado, reinício e queda depois do envio. Confirmar que uma tentativa incerta não se repete automaticamente e que uma reimpressão legítima continua possível após conferência.

O transporte RAW exige impressora compatível com o vocabulário ESC/POS do MaWall. PDF e impressoras que exigem outro protocolo não são destinos térmicos válidos.

A gaveta usa o pulso ESC/POS padrão `ESC p 0 25 250`. Compatibilidade elétrica, conector, driver e modelo precisam ser confirmados antes do teste. O controle manual é local ao usuário do Windows, inclusive na janela de dispositivos sem login no servidor; não substitui autorização/auditoria de operações financeiras. Abertura automática vinculada à venda e permissão do caixa permanece fora deste piloto.

A nova janela (barra própria, Snap Layouts, bandeja, notificação, lista de atalhos, selo, DPI 125/150%) e o instalador de uma janela (testado no Wine: instalação nova, progresso que não volta, detecção da janela do MaWall) ainda não foram validados em Windows real; veja `docs/releases/desktop-windows-pilot-2026-09-24.md`.
