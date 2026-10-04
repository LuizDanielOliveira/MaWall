# CONTINUAR — desempenho do MaWall no Mac (04/10/2026)

> **Comece por aqui.** A sessão de 04/10 parou no limite de uso.
> Este arquivo diz o que está pronto, o que foi publicado e o que falta.
> Relatórios desta frente: nesta pasta (`shell.md`, `panel.md`, `lisura-casca.md`, `lisura-painel.md`, `erro-ao-sair.md`).

## O problema (dados reais do dono)

- **Máquina e navegador:** MacBook Pro 16" (2019) com i9, 32 GB, Radeon Pro 5500M e Intel UHD 630, macOS 15.8.1. O dono usa o **Brave**, nunca o Safari. No Windows, o mesmo Brave fica liso.
- **`brave://gpu`:** a UHD 630 aparece `*ACTIVE*` e a Radeon parada. Tudo está acelerado por hardware. Há workarounds `msaa_is_slow`.
- **Sintoma:** com a aba do MaWall aberta, a GPU vai a 93-95%. Ao mexer no mapa de Entregas, a carga vai para a UHD; parado, aparece na Radeon, que é quem desenha a tela.
- **Causa:**
  - O Chromium (via ANGLE Metal) escolhe a placa INTEGRADA, mesmo com a "Troca de gráficos automática" do Mac desligada.
  - Junto disso, o painel redesenhava a tela sem parar e o mapa usava MSAA (`antialias: true`), globo e inclinação 3D.
- **Teste que confirmou:** abrir o Brave com
  `osascript -e 'quit app "Brave Browser"'; sleep 3; killall "Brave Browser"; open -a "Brave Browser" --args --force_high_performance_gpu`.
  O dono disse: "agora tá bem melhor". Confira a "Command Line" em `brave://gpu`.

## O que está pronto (branch `perf/desktop-mac-intel`)

- **Passada 1 da casca (app desktop):**
  - no Mac, o painel "dorme" com a janela escondida: de 40% para 0,2% de um núcleo; fica acordado só com a impressão automática ligada;
  - o redimensionamento da janela agrupa o trabalho por quadro;
  - a conexão com o servidor começa cedo;
  - entraram o **Diagnóstico de desempenho** no menu e o aviso do Rosetta.
- **Passada 2 da casca:** a janela aparece em 0,38 s (era 0,87 s), sem o clarão em branco, com um processo a menos.
- **GPU no app:** a chave é `--force_high_performance_gpu` nos Macs Intel, ou seja, a Radeon. Antes era `--force_low_power_gpu`, uma decisão errada que inverti em 04/10.
- **Erro ao sair** ("A JavaScript error occurred in the main process"): corrigido.
  - A causa: `view.webContents` fica undefined depois que o painel fecha, no Electron 44.
  - Agora existe `liveContents()` e o guarda `quit-guard.cjs`, ativo só durante a saída.
  - Verificado em 229 execuções. Detalhes em `erro-ao-sair.md`.
- **Passadas 1 e 2 do painel (`apps/web`):**
  - tela de login parada: 0%;
  - Salão parado: de 22% para 0,1%;
  - Entregas: de 9% para 0,1%;
  - troca de tela pelo trilho: de 150-340 ms para 30-100 ms;
  - cliques principais em até 100 ms;
  - "modo leve" no Mac Intel (`lib/power-mode.js` e `design-system/power-lite.css`);
  - bancada `pnpm bench:web:mac-intel`.
- **Versão do desktop:** 0.1.0-beta.5.

## O que a sessão de 04/10 fez no fim (ver o histórico do git e os recibos `beta5-*` nesta pasta)

- Os gates do painel rodaram por comando (`beta5-web-gates.txt`), e o app de Mac beta.5 foi montado no Docker (`beta5-build-mac.txt`).
- Se os dois passaram, o orquestrador mesclou e publicou. Confira com `git log origin/main`, `https://pedir.mawall.com.br/version.json`, a meta `app-commit` do painel e `https://www.mawall.com.br/baixar`.
- **NÃO rodou o `gate:local --required` completo** nesta frente. A primeira tarefa da próxima sessão é rodá-lo na `main`.

## O que falta (rodada 3, NÃO terminada)

- **Worktree:** `C:/Users/Luiz/Documents/GitHub/MaWall-perf3`, branch `perf/painel-rodada3`, com um commit WIP das edições parciais.
- **Cuidado com o worktree:** `node_modules` e `packages/*/dist` lá dentro são JUNÇÕES para o checkout principal. **NUNCA** rode `pnpm install` lá.
- **Roteiro:** o script do workflow está em `~/.claude/projects/.../workflows/scripts/painel-rodada3-lisura-estrutural-wf_3684a4f1-55c.js` e tem os prompts completos, com os dados reais da GPU.
- **A. Troca de tela instantânea:** manter as telas visitadas montadas com React `<Activity>`, com os efeitos pausados.
  - Fatiar a abertura pós-login (há mudança no `auth-context`, que pede revisão de segurança).
  - "Todos os módulos" → Pedidos ou Mesas em até 100 ms.
- **B. Modo leve robusto:** ligar em todo Mac, salvo quando o navegador disser que o chip é "arm". O Brave esconde a arquitetura.
  - Botão "Modo leve: Automático / Ligado / Desligado" em Configurações.
  - Dieta de CSS: ~1.500 seletores terminando em tag; recálculo de estilo de ~100 µs por elemento a CPU 4×.
- **C. Mapa e GPU:**
  - `powerPreference: 'high-performance'` no WebGL do Mapbox, conferindo o nome da opção na versão carregada por `lib/mapbox-gl-loader`. Faz o Chromium usar a Radeon no navegador.
  - `antialias` desligado: MSAA é lento na Intel.
  - Mapa sem redesenhar parado.
  - `pixelRatio` com teto no modo leve.
  - Nada de `backdrop-filter` sobre o mapa.
  - Ao vivo sem animação infinita para ninguém.
- **Meta dura de lisura:** em toda tela, no modo normal E no leve, painel parado com ≤ 1 quadro/s do compositor e 0 animação infinita. Medir também com SwiftShader, para o custo de GPU aparecer como CPU.
- **Depois da rodada 3:** prova completa (`gate:local`, `bench:web:mac-intel`, verify do contêiner claro e escuro), merge, deploy, e a beta.6 do Mac.
- **Pedir ao dono:** usar o Diagnóstico de desempenho no menu do app beta.5.

## Instalador do Windows

- A correção do erro ao sair vale também para o Windows, mas o instalador publicado continua beta.3 (ele tem o erro).
- Falta gerar com `pnpm --filter @restaurant-os/desktop package:win`, publicar no R2 (`windows/0.1.0-beta.5/...`, com `wrangler r2 object put`, sem sobrescrever) e atualizar o site com `scripts/release-windows.mjs` no repo `siteMaWall`.
