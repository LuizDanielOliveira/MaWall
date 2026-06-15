# MaWall — App do Garçom (PWA → futuro APK)

Experiência mobile-first e instalável para garçons, **dentro do frontend atual**
(`apps/web`). Sem backend novo, sem React Native, sem duplicar regra de negócio.

## Arquitetura

- **Por que PWA primeiro:** reaproveita 100% do React/Vite, do login por cookie,
  do realtime Socket.IO e da API já no ar. Instala na tela inicial e abre em
  tela cheia, sem loja. Zero código nativo para manter agora.
- **Por que Capacitor depois:** quando precisar de recursos nativos (push real,
  impressora Bluetooth, leitura de QR, kiosk), o Capacitor empacota **o mesmo
  build do Vite** num APK — sem reescrever a UI.

A rota `/waiter/*` é um subtree isolado. Em `app/App.tsx`, quando o usuário está
autenticado e o caminho começa com `/waiter`, monta-se `<WaiterApp/>`
(`BrowserRouter basename="/waiter"`); caso contrário, o dashboard normal. Garçom
"puro" (papel `garcom`, sem `owner`/`manager`) é redirecionado para
`/waiter/tables` ao logar. **O dashboard administrativo não é alterado.**

## Rotas

- `/waiter` → redireciona para `/waiter/tables`
- `/waiter/tables` — lista de mesas (busca + filtros)
- `/waiter/tables/:tableId` — detalhe/ações da mesa
- `/waiter/tables/:tableId/order` — novo pedido
- `/waiter/tables/:tableId/checkout` — pagamento
- `/waiter/orders` — pedidos em andamento

## Arquivos

**Criados:** `src/waiter/` (`WaiterApp`, `WaiterShell`, `waiter-data.ts`,
`waiter.css`, `routes/Waiter{Tables,TableDetail,Order,Checkout,Orders}.tsx`),
`public/icons/{icon,maskable}.svg`, este doc.
**Alterados:** `app/App.tsx` (fork por rota), `main.tsx` (registro do SW +
import do css), `index.html` (metas mobile/iOS), `vite.config.ts` (VitePWA),
`package.json` (`react-router-dom`, `vite-plugin-pwa`).

Reuso: mesmas funções de `lib/api.ts`, **mesmas query keys** do dashboard
(`tables`, `bills`, `orders`, `products`, `categories`, `table-session-detail`)
— então o `RealtimeProvider` global já atualiza as telas do garçom sem refresh.

## Como testar localmente

```bash
pnpm --filter @restaurant-os/web dev      # dev (sem PWA/CSP)
pnpm --filter @restaurant-os/web build    # build de produção (com PWA + CSP)
pnpm --filter @restaurant-os/web preview   # serve o build (vite preview)
```

Abra `/waiter`, faça login. Teste em viewport mobile (390×844 / 430×932) via
DevTools (modo dispositivo).

## Como testar no celular / instalar como PWA

1. Acesse a URL da web (https) pelo Chrome (Android) ou Safari (iOS).
2. Vá em `/waiter`.
3. Android/Chrome: menu → **Instalar app** / "Adicionar à tela inicial".
   iOS/Safari: Compartilhar → **Adicionar à Tela de Início**.
4. O ícone abre direto em `/waiter` em tela cheia (standalone).

## Cache (Service Worker)

- Precache **apenas de assets estáticos** do build.
- `/api`, `/realtime` e `/socket.io` ficam de fora (NetworkOnly) — **dados nunca
  são servidos de cache**.
- `navigateFallback: /index.html` (com denylist de `/api`) garante deep-link e
  refresh de `/waiter/...` quando o SW está ativo.
- **Offline de pedidos não está implementado** (decisão desta etapa).

## ⚠️ Requisito de deploy (Railway)

- **Só o serviço web (MaWall Web) precisa de redeploy.** Nada no backend mudou.
- O host da web **precisa fazer SPA fallback** (qualquer rota → `index.html`),
  senão recarregar `/waiter/tables` dá 404. O `vite preview` já faz isso; se a
  web for servida por outro estático, configurar o rewrite para `index.html`.

## O que falta para virar APK (Capacitor) — etapa futura

1. `pnpm --filter @restaurant-os/web build` (gera `dist/`).
2. `pnpm add -D @capacitor/cli @capacitor/core @capacitor/android`.
3. `npx cap init MaWall com.mawall.app --web-dir=apps/web/dist`.
4. `npx cap add android`.
5. **Auth em webview nativo:** a origem do app é `https://localhost`/`capacitor://`,
   que é **cross-site** para a API → cookies podem não ser enviados. Plano:
   usar o **fallback `Authorization: Bearer`** (o guard da API já aceita) com o
   token guardado em armazenamento seguro, em vez de cookie httpOnly.
6. Garantir API/realtime em **HTTPS/WSS** (já são, no Railway).
7. `npx cap open android` → testar login, realtime e API → gerar APK assinado.

## Itens preparados para o futuro (não implementados agora)

- PIN por operador / dispositivo vinculado / troca rápida de garçom (exigem
  backend novo — não feitos sem autorização).
- Personalização de modificadores obrigatórios no fluxo mobile (hoje o item é
  adicionado com 1 toque; se o produto exigir modificador, a API recusa e o app
  mostra o erro).
