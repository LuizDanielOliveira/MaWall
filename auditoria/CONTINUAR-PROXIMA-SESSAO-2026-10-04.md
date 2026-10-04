# CONTINUAR — próxima sessão (escrito em 04/10/2026, ~18:30 UTC)

> **Comece por aqui.** Este arquivo resume TUDO o que foi feito entre 01/10 e 04/10 e o que falta fazer.
> Os detalhes estão nos documentos linkados. Antes de afirmar qualquer estado, **meça de novo**: SHA da `main`, Railway e site.

## 0. Regras que não se negociam (do dono)

- **Sem GitHub Actions.** A única prova é local: `pnpm gate:local -- --required` (53 etapas, ~35 min, rodado pelo PowerShell com o Node portátil 22.23.3) mais os gates de navegador do que mudou.
  - Depois: `gh pr merge --squash`, vigiar a Railway até SUCCESS e re-marcar o vigia externo.
  - Receita completa em `auditoria/loja-app-v5/CONTINUAR-LOJA-APP-V5.md`, seção "Rotina de merge".
- **Pagamento (Pix e cartão) não pode parar de funcionar.** Os blocos `[freeze:…]` têm pinos SHA-256. Qualquer repino vai com o motivo escrito ao lado e com revisão de pagamento.
- **Mensagens em no máximo 2 linhas** a 360-390 px. Botão nunca espremido. Nada de pilha de toasts.
- **"Bem feito acima de rápido".** Bancada de medição antes e depois, mais um verificador independente antes do PR.
- **Não terminar com lista de pendências.** Só parar em parede externa.
- **Ficar de olho na Railway sempre:** toda mudança termina verificada em estado final.
- **Quedas de energia são frequentes.**
  - Workflows retomam com `resumeFromRunId`. Mudar o texto comum do prompt invalida o cache dos agentes já concluídos: ponha o aviso de retomada numa variável separada.
  - O Docker Desktop às vezes precisa ser iniciado à mão.
  - O `gate:local` não tem `--from`. As etapas 52 e 53 rodam à parte: `pnpm --filter api --fail-if-no-match test:integration` e `pnpm test:fresh-account:gate`.

## 1. Estado medido no fim de 04/10

| Item | Estado |
|---|---|
| `main` | `d7063263` = PR #416, desempenho no Mac. Antes: #415 (R5), #414 (Mac), #413 (R4), #412 (R3), #411 (R1+R2), #410 (R0) |
| Produção (Railway) | painel `MaWall`, `storefront` e API em `d7063263`, SUCCESS; canário HEALTHY às 17:30 UTC; vigia externo marcado em `d7063263` |
| Site | `www.mawall.com.br/baixar` oferece Windows **0.1.0-beta.3** e Mac **0.1.0-beta.5** (chip Apple e Intel). Repo `siteMaWall`, PRs #1-#3, Vercel |
| R2 `mawall-downloads` | `macos/0.1.0-beta.4/`, `macos/0.1.0-beta.5/` e `macos/latest.json` (beta.5); Windows beta.3 na raiz |

## 2. O que foi feito (com onde ler)

1. **Análise de 01/10** sobre o que o Codex mesclou (#399-#409): `auditoria/loja-app-v5/analise-20261001/RELATORIO-ANALISE-MAIN-2026-10-01.md`.
2. **Campanha de correções da Loja App v5**, ondas R0 a R5, todas em produção. Índice em `auditoria/loja-app-v5/correcoes-20261002/README.md`; estado em `auditoria/loja-app-v5/CONTINUAR-LOJA-APP-V5.md`; fechamento independente em `auditoria/loja-app-v5/FECHAMENTO-2026-10-03.md`.
   - A nova aba Configurações › Loja pública.
   - Conta do cliente resiliente.
   - Aviso de privacidade.
   - Recusa do cartão clara, do checkout ao acompanhamento.
   - Loja fiel ao desenho.
   - Regra das 2 linhas, com guarda no gate.
   - Teto de JS de volta ao aprovado.
   - Agendamento e SMS removidos.
   - Botão "Pergunte à Sinapse" desligado.
   - Recibos #401-#409 versionados.
   - Galeria DoD20 refeita.
3. **App desktop para Mac** (#414, beta.4): Electron com caminhos `darwin`, impressão por CUPS (NÃO validada em Mac real), build no Docker Linux com `rcodesign` ad-hoc, `.zip` arm64 e x64, macOS 13 ou mais novo. Detalhes em `auditoria/desktop-mac-20261003/`.
4. **Desempenho no Mac Intel e erro ao sair** (#416, beta.5). Pasta `auditoria/desktop-mac-20261004-desempenho/`; leia `CONTINUAR-DESEMPENHO-MAC.md`, `shell.md`, `panel.md`, `lisura-casca.md`, `lisura-painel.md` e `erro-ao-sair.md`.
   - **Máquina do dono:** MacBook Pro 16" 2019, i9-9880H, 32 GB, Radeon Pro 5500M + Intel UHD 630, macOS 15.8.1, tela 1792×1120 @2x. Usa o **Brave**, nunca o Safari.
   - **Causa principal:** o Chromium renderiza na UHD 630 integrada (93-95% de GPU com o painel aberto), e o painel redesenhava sem parar.
   - **No app:** usa a Radeon (`--force_high_performance_gpu`); dorme com a janela escondida (40% → 0,2% de um núcleo); janela em 0,38 s; Diagnóstico de desempenho; aviso do Rosetta; erro ao sair corrigido (`liveContents` + `quit-guard.cjs`).
   - **No painel:** sem animações infinitas (Salão 22% → 0,1%, Entregas 9% → 0,1%, login 11% → 0%); troca de tela 30-100 ms; cliques ≤ 100 ms; modo leve no Mac Intel; bancada `pnpm bench:web:mac-intel`.
   - **Diagnóstico real do dono com a beta.5:** Entregas a 60 quadros/s, 0 tarefas longas, 0 quadros lentos, 0 animações infinitas, temperatura nominal. Ele diz: "tá melhor sim, mas precisa melhorar mais".

## 3. O que FALTA (em ordem)

1. **Rodar o `gate:local --required` completo na `main` (`d7063263`).** O #416 entrou só com gates focados: desktop 149/149, contratos do painel 3957/3957, bundle, i18n, tokens, design e lint OK, navegador no contêiner claro e escuro com exit 0.
2. **NOVO, pedido do dono: a troca de tema escuro ↔ claro é bem lenta.** Pontos de partida:
   - `apps/web/src/design-system/v2/theme.ts:141` (troca com transição, classe `ros-theme-transition`);
   - `apps/web/src/design-system/v2/theme-transition.css`;
   - `apps/web/src/components/layout/AppShell.tsx:1145` (`applyTheme(value, themeOriginOf(...))`, a animação a partir do botão).

   A suspeita, a medir: uma transição de cor em TODOS os elementos, ou a captura da página inteira (View Transition ou recorte circular) numa tela Retina com GPU integrada. A meta é a troca parecer instantânea no Mac do dono, com ≤ 1 quadro longo. Medir com `bench:web:mac-intel` (acrescente uma fase "tema") e em SwiftShader.
3. **Terminar a rodada 3 de lisura do painel.** Branch `perf/painel-rodada3`, já no GitHub (commits WIP `e2bedcd9` e `984f9c79`, 65 arquivos), worktree `C:/Users/Luiz/Documents/GitHub/MaWall-perf3`. Ali dentro, `node_modules` e `packages/*/dist` são JUNÇÕES para o checkout principal: **NUNCA** rode `pnpm install` lá.
   - Roteiro e prompts: `~/.claude/projects/C--Users-Luiz-Documents-GitHub-MaWall/<sessão>/workflows/scripts/painel-rodada3-lisura-estrutural-wf_3684a4f1-55c.js`. Os scripts de medição estão em `auditoria/desktop-mac-20261004-desempenho/rodada3/`.
   - **A. Troca de tela instantânea:** React `<Activity>` com efeitos pausados nas telas visitadas; abertura pós-login fatiada (mexe em `auth-context`, pede revisão de segurança); "Todos os módulos" → Pedidos ou Mesas em ≤ 100 ms.
   - **B. Modo leve robusto:** ligado em todo Mac, salvo quando o navegador disser "arm", porque o Brave esconde a arquitetura. Botão **"Modo leve: Automático / Ligado / Desligado"** em Configurações (`PowerModePanel.tsx` já começou). Dieta de CSS.
   - **C. Mapa na GPU certa:** `powerPreference: 'high-performance'` (teste `mapa-na-gpu-certa.test.mjs` já começou), `antialias` desligado (MSAA é lento na Intel), mapa sem redesenhar parado, `pixelRatio` com teto no modo leve, nada de `backdrop-filter` sobre o mapa.
   - **Meta dura:** em toda tela, no modo normal e no leve, ≤ 1 quadro/s do compositor parado e 0 animações infinitas.
   - **Depois:** prova completa, merge, deploy e o app beta.6.
4. **Instalador do Windows beta.5.** O publicado (beta.3) ainda mostra o erro ao sair. Gerar com `pnpm --filter @restaurant-os/desktop package:win`, publicar no R2 (`windows/0.1.0-beta.5/…` via `wrangler r2 object put`, sem sobrescrever, conferindo o SHA pelo link público) e atualizar o site com `scripts/release-windows.mjs` no repo `siteMaWall`.
5. **Mac:** quando o dono validar a impressão térmica num Mac real, aceitar `'darwin'` em `apps/web/src/lib/desktop-bridge.ts`.

## 4. Com o dono (não é código)

- **Cartão:** teste real de cartão com valor mínimo e estorno.
- **App no Mac:**
  - Instalação: o app é o `/Applications/MaWall 2.app`; o dono pode renomeá-lo para `MaWall.app`.
  - Cada versão nova pede a liberação em Privacidade e Segurança.
  - O comando de quarentena aceito é `xattr -dr com.apple.quarantine /Applications/MaWall.app`.
- **Decisões pendentes:** a frase do Clube já gravada nas lojas, a limpeza da loja Design (logo, capa e cupons de exemplo), o aceite do 409 do cadastro (m6) e a conta de desenvolvedor da Apple para assinar o app.
