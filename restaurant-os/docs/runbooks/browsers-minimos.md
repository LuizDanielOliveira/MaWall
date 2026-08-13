# Decisão — versões mínimas de browser (admin e vitrine pública)

Fonte: auditoria exaustiva 2026-08-11, §33.2 ("definir oficialmente versões
mínimas... nunca falhar silenciosamente"). Esta é a decisão versionada; o campo
`browserslist` em `apps/web/package.json` e `apps/menu/package.json` declara o
mesmo piso em forma de configuração.

## As quatro capacidades que amarram o piso

O código real dos dois apps usa, sem polyfill:

| Capacidade | Onde é carga real | Suporte mínimo |
|---|---|---|
| **ES2022** (class fields, static blocks, `.at()`, `Object.hasOwn`) | alvo de build: `es2022` explícito no menu; default `baseline-widely-available` do Vite 7 no web | Chrome 94 · Firefox 93 · Safari 16.4 |
| **`AbortSignal.timeout`** | timeouts de rede (`apps/menu/src/api.ts`, `apps/web/src/lib/api.ts`) | Chrome/Edge 103 · Firefox 100 · Safari 16.0 |
| **`crypto.randomUUID`** | chaves de idempotência de pedido/pagamento (`public-order-transaction.ts`, `payment-intent-idempotency.js`) — exige contexto seguro (HTTPS) | Chrome 92 · Firefox 95 · Safari 15.4 |
| **Clipboard assíncrono** (`navigator.clipboard.writeText`) | copiar link/código (`copy-text.ts`, códigos de recuperação MFA) | Chrome 66 · Firefox 63 · Safari 13.1 |

O artefato do admin é compilado pelo Vite 7 com o alvo default
`baseline-widely-available` (Chrome/Edge 107, Firefox 104, Safari 16.0), que é
**mais estrito** que qualquer linha acima — sintaxe abaixo disso pode nem
parsear. O piso oficial, portanto, é o máximo de todas as linhas mais o alvo de
build.

## Decisão

Piso único para os dois apps (um piso por app dobraria a matriz de teste sem
ganhar nenhum aparelho real):

- **Chrome / Edge ≥ 107** (inclui Android Chrome e WebView de mesmo número —
  os links abertos dentro de WhatsApp/Instagram usam o WebView do sistema);
- **Firefox ≥ 104**;
- **Safari / iOS ≥ 16.4** (16.4 pelo ES2022 completo — static blocks — não
  16.0).

Referência de calendário: todas essas versões são de 2022/início de 2023; um
Android básico atualizável e qualquer iPhone com iOS 16 estão dentro.

## Abaixo do piso: falhar com voz, nunca em silêncio

- **Sem polyfill na beta.** As quatro capacidades são de plataforma
  (idempotência, timeout, contexto seguro); emular criptografia ou aborto de
  rede criaria exatamente a classe de falha silenciosa que o §33.2 proíbe.
- Browser sem ES2022 falha no parse do bundle — a tela de erro honesta do
  storefront (`PublicErrorBoundary`/no-JS) é o comportamento esperado, não um
  bug.
- `crypto.randomUUID` inexistente em contexto **não** seguro é proibido por
  desenho: o link público só circula em HTTPS.
- Clipboard indisponível degrada com aviso visível ("copie manualmente"),
  nunca com botão que finge sucesso.
- A matriz de dispositivos da §33.2 (viewports, zoom 200%, teclado,
  reduced-motion, dark/light, 4G lento) continua valendo **dentro** do piso; os
  gates `check:web:quality`/`check:menu:browser` medem Chromium/Firefox reais.

## Revisão

Rever esta decisão quando (a) uma nova capacidade de plataforma entrar no
código, (b) o alvo default do Vite subir, ou (c) telemetria/piloto mostrar
aparelho alvo real abaixo do piso — nesse caso a escolha é explícita: polyfill,
fallback com aviso, ou declarar o aparelho fora de suporte por escrito.
