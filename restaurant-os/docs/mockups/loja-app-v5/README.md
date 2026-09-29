# Loja App v5 — mockups aprovados (29/09/2026)

Origem: projeto Claude Design "Aplicativo mobile loja pública"
(https://claude.ai/design/p/dbe2f226-3016-4c5c-8199-01bfb29220c2), exportado
via API do próprio editor em 29/09/2026 (versões 1790686503822481 / 1790686378950684).

| Arquivo | Papel |
| --- | --- |
| `Loja App - Telas.dc.html` | Canvas "MaWall Peixaria — todas as telas": 25 cartões (1a..1y) que importam o componente `Loja App` com props por tela. **É o índice das telas aprovadas.** |
| `Loja App.dc.html` | O componente completo (template `<x-dc>` + script `data-dc-script`). **É a lei visual e de comportamento**: 13 telas, variações (home capa/promo, produto página/gaveta, checkout único/etapas), overlays (barra de abas, sacola, toast, notificação, gaveta de filial, pop-up de cupom, overlay de pagamento). |
| `support.js` | Runtime `dc-runtime` (sc-if / sc-for / dc-import) usado só para renderizar os `.dc.html` no editor. Não é código do produto. |
| `Loja Atual.dc.html` | Recriação das 3 telas mobile da loja pública ANTERIOR (referência do "antes"). |
| `AppLoja.dc.html` | Protótipo anterior (10:54 do mesmo dia), superado por `Loja App.dc.html`. Guardado só como histórico. |

Regra da casa: o mockup aprovado vence o briefing quando divergirem
(ver memória "Redesenho de Pedidos e Cozinha").
