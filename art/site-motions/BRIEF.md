# Motions do site — briefing comum (16/10/2026)

O dono aprovou o filme do login ("eu genuinamente gostei") e pediu **mais 4 com a mesma
qualidade e a mesma duração** para o site institucional (`C:\Users\Luiz\Documents\GitHub\siteMaWall`,
www.mawall.com.br). Ele escolheu os quatro:

| # | Filme | Seção do site | Título da seção |
|---|---|---|---|
| 1 | **A jornada do #128** | `#jornada` | "Acompanhe o #128 do salão até a porta." — "Um pedido de exemplo atravessa o turno. A cada etapa, a equipe certa vê o que precisa, sem reconstruir a história." |
| 2 | **O turno no mesmo pulso** | `#visao` | "O turno inteiro, no mesmo pulso." — "Salão, cozinha, caixa e delivery no mesmo painel, com a Sinapse apontando o próximo passo." |
| 3 | **A Sinapse liga os pontos** | `#sinapse` (FUNDO ESCURO, `data-dark`) | "O turno deixa sinais. A Sinapse liga os pontos." — "Ela organiza os sinais do turno, apresenta uma hipótese e mostra o efeito de uma decisão antes de ela acontecer. A equipe vê a evidência e decide." |
| 4 | **Todos os canais, um padrão** | `#canais` | "Cada canal entra do seu jeito. A cozinha recebe num só padrão." — "Salão, site próprio, delivery e caixa falam formatos diferentes. A MaWall traduz cada pedido para o mesmo padrão, com origem, cliente, itens, pagamento e prazo, antes de ele seguir para a cozinha." Canais: Salão · Balcão, Site próprio, iFood · Delivery (piloto). |

Roteiros que o dono viu ao escolher (base, não lei):
1. Jornada: mesa no salão → comanda na tela da cozinha → pronto → sacola → motoboy → porta de casa (rota no mapa desenhando, pino chegando). Um personagem e uma comanda seguem o caminho inteiro.
2. Pulso: o painel do gerente ganha vida — números do turno subindo, gráfico pulsando, mesas, cozinha, delivery e caixa acendendo no mesmo compasso.
3. Sinapse: sinais acendem pelo restaurante (mesa esperando, prato atrasado, estoque baixo), linhas os conectam, vira um cartão de sugestão claro, e uma pessoa confirma a ação ✓. Versão noturna da paleta.
4. Canais: pedidos chegam de vários lugares ao mesmo tempo (iFood, loja própria, salão/QR, telefone/balcão), cada um com seu jeito/formato, e viram comandas iguais e organizadas na cozinha.

## A régua (o filme do login, aprovado)

- Fonte do motor, da arte e do filme do login: `restaurant-os/apps/web/src/auth/brand-motion/`
  (`engine.js`, `film.js`, `style.js`, `layout-final.mjs`, `art-loader.js`, `art/*.mjs` — bonequinhos em
  `art/pessoa.mjs` e `art/figurantes.mjs`, cenas S1–S3/C1–C3/K1–K2/E1–E5, `centro.mjs`, `decor.mjs`).
- Gramática visual: `art/login-motion-flat/01-estilo.md` (LEIA INTEIRO): 2D chapado, janelas modulares,
  traço fino carvão, preenchimento chapado, bonequinhos de 8 cabeças sem rosto, conectores retos,
  pontos mostarda nas pontas, cheio dentro das janelas e vazio fora, uma ação principal por vez,
  entradas que desaceleram sem quique, cascata.
- Paleta: papel `#fbf9f5`, carvão `#211b1c`, terracota `#c33c18` (marca) e `#e4502a` (pedido),
  sálvia `#46604a/#8aa57f/#d6e3cc/#e9f0e1`, mostarda `#e9b23a/#f6e3b0/#fbf0d4`. Sem azul.
  Sinapse (fundo escuro do site): derive uma versão noturna coerente (papel vira carvão quente, traço
  vira creme, mesmas cores de destaque); confira o fundo real da seção no CSS do site.
- Ferramentas (palco, captura, validação, folhas de revisão): `art/login-motion-flat/`
  (`stage.html`, `capture.mjs`, `validate.mjs`, `review/*.mjs`, `README.md`).
- Contrato do ao vivo: o filme roda AO VIVO em vetor no navegador por um worker que calcula remendos
  por camada (`film.js` → `LAYER_KEYS` + `layers(f, ctxFor)`; `motion-frames.js`; `player.ts`). Cada
  filme novo TEM de expor o mesmo contrato (camadas estáveis, `draw()` e `layers()` coerentes,
  quadro final ≡ quadro inicial) para rodar com o mesmo player, com o mesmo custo quase zero.
- Técnico: 16,0 s, 30 fps, 480 quadros, laço sem corte (render(0) ≡ render(16)); um quadro de abertura
  bonito parado (vira o pôster vetorial e o modo parado); nada de texto legível dentro do filme além
  de ícones/números curtos que o próprio desenho pede (ex.: "#128", relógio).

## No site

- Site estático com esbuild: `src/film/` = cópia do motor do app; `assets/js/parts/` = cenas por seção
  (10-film = herói com o filme do login, 30-jornada, …); `scripts/bundle.mjs` empacota o worker;
  `npm run build:site`; `npm test` (contratos). Leia o README do site.
- Cada seção já tem um visual próprio (jornada: palco com navegação lateral; visão: lista ao vivo +
  gráfico; sinapse: marca fantasma; canais: funil com fios). O filme novo passa a ser o visual principal
  da seção; a integração (fase 2) só acontece DEPOIS de o dono aprovar as prévias.
- Desempenho: só um filme toca por vez (o que está na tela); fora da tela pausa e libera; movimento
  reduzido / Save-Data mostram o pôster; modo leve automático toca (lição do Mac, 10/10).

## Regras de trabalho

- Blender e serviços pagos fora (MCP Higgsfield vetado). Tudo em código, no motor existente.
- Não mexer em `restaurant-os/` nem no site nesta fase; a fonte de cada filme mora em
  `art/site-motions/<filme>/` e importa o motor/arte de `restaurant-os/apps/web/src/auth/brand-motion/`.
- Máximo de 3 agentes ao mesmo tempo. Sem git add/commit.
