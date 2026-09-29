# Doca da Central de Entregas reorganizada (27/09/2026)

Pedido do dono, depois do merge do PR #375, com três fotos da doca em produção (tema escuro):

> "a Doca, eu to achando ela desorganizada demais, muita coisa junta, saidas notas recolher e
> entregues embaixo, eu nao gostei muito do entregues em baixo, fica ruim precisa ser
> extremamente bem organizado, ui ux perfeito pensando em tudo, no fluxo inteiro da doca ali!
> inteiro mesmo"

Commit do código: `d3c23c4`. Nada foi mergeado nem publicado: o merge dispara o deploy no Railway
e precisa de autorização nova.

## 1. O que estava errado (medido nas capturas do "antes")

As capturas do "antes" são do build da `main` (`5a4a7f2`), mesmo roteiro e mesmo instantâneo
sintético: [`evidencias/doca-antes/`](evidencias/doca-antes/).

| # | Defeito | Onde se vê |
| --- | --- | --- |
| 1 | **"Entregues" caía sozinho numa segunda linha.** A grade das abas tinha 3 colunas (`repeat(3, …)`) e 4 abas. | [antes/01](evidencias/doca-antes/01-saidas-desktop-claro.jpg), [antes/05](evidencias/doca-antes/05-recolher-lista.jpg) |
| 2 | **A mesma contagem três vezes**: a pílula do cabeçalho ("11 corridas · 28 paradas"), a aba pressionada ("Recolher 11") e o fio da faixa ("RECOLHER · 11 CORRIDAS · 28 PARADAS"). | [antes/05](evidencias/doca-antes/05-recolher-lista.jpg) |
| 3 | **"R$ 891,28 aguardando atribuição" e "Ordenar" em toda vista**, inclusive em Recolher (o dinheiro é da fila de saída) e com "R$ 0,00" sobre a fila limpa (foto do dono). | [antes/05](evidencias/doca-antes/05-recolher-lista.jpg) |
| 4 | **"A Sinapse recomenda · Agrupar 2 entregas" em toda vista.** O lote é sugestão de *atribuição*; em Recolher ele empurrava as corridas para baixo da dobra. | [antes/05](evidencias/doca-antes/05-recolher-lista.jpg) |
| 5 | **O fio de Recolher quebrava em duas linhas** ("RECOLHER · 11 CORRIDAS · 28 PARADAS" + "· 2 ATRASADOS" desalinhado). | [antes/05](evidencias/doca-antes/05-recolher-lista.jpg) |
| 6 | **Entregadores em lista de uma coluna**, com "Cadastrar" e "Resumo" como mais duas linhas do tamanho de uma pessoa (foto do dono). | foto do dono |
| 7 | Subtítulo "Da saída à chegada" gastava uma linha repetindo o que as abas já contam. | [antes/01](evidencias/doca-antes/01-saidas-desktop-claro.jpg) |

## 2. A doca nova, em andares

```
┌──────────────────────────────────────────────┐
│ Entregas                    (✓ Entregues 37) │  cabeçalho: título + livro do dia
│ [ Saídas 14 | Na rua 6 | Recolher 11 •]      │  as três etapas, uma fileira; • = atraso
│ R$ 891,28 aguardando atribuição   Ordem ▾    │  linha de contexto (só quando tem o que dizer)
├──────────────────────────────────────────────┤
│ avisos e sugestões DA ETAPA aberta           │  rola
│ a lista da etapa                             │
├──────────────────────────────────────────────┤
│ Entregadores · 3 disponíveis · 12 na rua  ▾  │  base; aberta: [Resumo] [+ Cadastrar] e a grade
└──────────────────────────────────────────────┘
```

### O que aparece em cada vista

| Vista | Linha de contexto | Avisos e sugestões | Faixa | Lista |
| --- | --- | --- | --- | --- |
| **Saídas** (casa) | dinheiro parado *se > 0* · ordenar *se ≥ 2 saídas* | "A Sinapse recomenda" (lotes) e o cartão "Sair agora" | — | fila de saída (pendentes e atribuídas) |
| **Na rua** | — | atrasos na rua (Focar / Avisar cliente) | "6 corridas · 14 paradas" | cartões de corrida |
| **Recolher** | — | recibos desta sessão | "11 corridas · 28 paradas · 2 atrasados" | cartões com o botão único Recolher |
| **Entregues** (livro) | — | — | "37 entregues hoje" | entregas do dia, na ordem da operação |

### As decisões e por quê

- **"Entregues" não é etapa, é o livro do dia.** Uma entrega entregue pode estar numa corrida
  ainda na rua (a moto não voltou); as três etapas são o trabalho da porta (Saídas → Na rua →
  Recolher). Por isso "Entregues" saiu da fileira e virou uma pílula no cabeçalho, com o mesmo
  papel de filtro (`aria-pressed`): tocar abre o livro; tocar de novo volta para Saídas. As três
  etapas ficam sem pressionar enquanto o livro está aberto.
- **O selo de atraso fica na etapa, visível de qualquer vista.** Os atrasos são decididos pelo
  servidor: `intel.late` (entregas `DISPATCHED` passadas do previsto + 5 min) para "Na rua" e
  `stats.awaitingReturnLate` para "Recolher". A tela não subtrai data nenhuma. O ponto vermelho
  só avisa; a contagem ("· 2 atrasados") entra no nome acessível e no `title` da aba, nunca só
  como cor.
- **Cada aviso na vista dele.** Os cartões de atraso (com Focar/Avisar) moram em "Na rua"; as
  sugestões de lote (atribuir) moram em "Saídas", ao lado da fila que agrupam, e o resumo do lote
  continua visível depois que as sugestões acabam.
- **A linha de contexto só mostra o que age sobre a vista.** O dinheiro parado
  (`pendingValueCents`, soma do servidor só sobre PENDING) aparece só em Saídas e só com valor:
  "R$ 0,00" sobre a fila limpa pedia atenção para o nada. "Ordenar" aparece só em Saídas com duas
  ou mais saídas, e a palavra "Ordenar" fica no nome acessível: a vista lê a escolha ("Ordem da
  operação" / "Maior urgência") e cabe ao lado do dinheiro numa linha.
- **O histórico segue a ordem da operação.** "Maior urgência" no livro mediria há quanto tempo o
  prazo de uma entrega *feita* passou (`delayScoreMinutes`), um número sem decisão nenhuma
  atrás. E uma escolha feita em Saídas não reordena mais o livro sem controle visível para
  desfazer.
- **A contagem aparece uma vez.** Saíram a pílula de contagem do cabeçalho e o subtítulo. O
  rótulo das faixas ("Na rua", "Recolher", "Entregues") repetia a aba pressionada: ficou só para
  leitor de tela (o cabeçalho `h3` continua dizendo "Na rua · 6 corridas"), e a contagem abre a
  linha. O número do livro leva a unidade ("37 entregues hoje"; com filtro, "5 de 37 entregues
  hoje").
- **Equipe: ações em cima, gente embaixo.** "Resumo" e "Cadastrar" são botões da barra da
  equipe (não fichas tracejadas); as pessoas ficam em grade de duas colunas, cada ficha um cartão
  baixo com anel de estado, nome em até duas linhas e a notícia (ao vivo, última posição,
  relato). O eyebrow que repetia o resumo do `summary` saiu. A grade reserva 8 px nos quatro
  lados para o foco do teclado dentro do recorte da seção que rola.

## 3. Antes e depois

Mesmo build de produção, mesmo Chromium headless, mesmo instantâneo sintético (semente 1),
mesmos gestos. O "depois" é o conjunto oficial de [`evidencias/`](evidencias/indice.md),
regenerado com o código de `d3c23c4`.

| Estado | Antes (`5a4a7f2`) | Depois (`d3c23c4`) |
| --- | --- | --- |
| Saídas, claro | [antes/01](evidencias/doca-antes/01-saidas-desktop-claro.jpg) | [01](evidencias/01-saidas-desktop-claro.jpg) |
| Saídas, escuro | [antes/02](evidencias/doca-antes/02-saidas-desktop-escuro.jpg) | [02](evidencias/02-saidas-desktop-escuro.jpg) |
| Na rua | [antes/03](evidencias/doca-antes/03-na-rua-corridas.jpg) | [03](evidencias/03-na-rua-corridas.jpg) |
| Recolher | [antes/05](evidencias/doca-antes/05-recolher-lista.jpg) | [05](evidencias/05-recolher-lista.jpg) |
| Notebook 1366×768 | [antes/14](evidencias/doca-antes/14-notebook-1366.jpg) | [14](evidencias/14-notebook-1366.jpg) |
| Tablet 820×1180 | [antes/15](evidencias/doca-antes/15-tablet-820.jpg) | [15](evidencias/15-tablet-820.jpg) |
| Entregues (livro) | — (era a 4ª aba, na 2ª linha) | [18](evidencias/18-entregues-historico.jpg) |
| Equipe aberta, claro | foto do dono | [19](evidencias/19-equipe-aberta.jpg) |
| Equipe aberta, escuro | foto do dono | [20](evidencias/20-equipe-aberta-escuro.jpg) |
| **Fila vazia, escuro, equipe aberta** (o estado das fotos do dono) | fotos do dono | [21](evidencias/21-fila-vazia-escuro.jpg) |

### Medidas lidas na página (índice das evidências)

- **Etapas numa fileira só: 19 de 19** capturas em que a doca aparece (as outras 2, zoom 200% e
  celular, mostram o aviso de largura mínima do painel, anterior a este trabalho). Nas 6
  capturas guardadas do "antes" as abas ocupavam duas fileiras em todas (a medida não existia
  então; lido nas imagens — e é estrutural: grade de 3 colunas para 4 abas).
- **Linha de contexto**: 1 linha no desktop e no notebook; **2 linhas no tablet** (doca de
  20 rem: dinheiro e ordenar não cabem lado a lado, e o ordenar desce alinhado à direita); 0 nas
  vistas sem contexto (Na rua, Recolher, Entregues) e na fila vazia (nada de "R$ 0,00" nem
  ordenar o nada).
- Rolagem horizontal 0 px, cartões com a linha sobre o cabeçalho 0, erros de runtime 0 nas 21.

## 4. Validação

| Verificação | Resultado |
| --- | --- |
| Suíte do painel (`node --test src/lib/*.test.mjs`) | **3.490 / 3.490** |
| Doca (`delivery-run-dock.behavior`) | 37 / 37 — U01 reescrito para a estrutura nova (três etapas + livro no cabeçalho, rótulo da faixa só para leitor de tela, voltar para Saídas); **U01b** (selo de atraso com contagem no nome acessível; atraso só em Na rua; lote só em Saídas; Recolher sem nenhum dos dois), **U01c/U01d** (linha de contexto: sem "R$ 0,00", sem ordenar o nada, nenhuma outra vista herda a linha) e M01 (sem instantâneo: nem selo nem linha de contexto) |
| Contrato estático (`entregas-nao-falham-em-silencio`) | 66 / 66 — fileira com exatamente 3 `QueueTab` sem `delivered`; livro no `<header>`; sem `rd-dock-count`/`rd-dock-kicker`; faixas com `ros-sr-only`; sem o ponto `b::before`; dinheiro só com `showMoney` |
| Equipe (`delivery-workspace.behavior`) | 6 / 6 — o gatilho é a ação da barra; sem permissão de gerir equipe não há "Cadastrar"; nenhuma ação dentro da grade |
| Typecheck do painel | 0 erros |
| Lint do painel (orçamento) | PASS |
| i18n, design, acessibilidade (68 contratos), tokens, linguagem científica | PASS |
| Orçamento de script da rota de entregas | **399,27 / 400 KiB** (era 399,12) — sem mexer no teto |
| Portão de navegador `/app/delivery`, claro e escuro | **PASS** nos dois temas, 6 viewports (tablet retrato/paisagem, short, compact, desktop, wide) |

O portão de navegador **reprovou uma vez** e ficou registrado: "Cadastrar" como pílula de 44 px
tinha os cantos fora da forma, e o toque perto do canto caía na barra, não no botão (o portão
testa centro e quatro cantos). Os botões da barra da equipe passaram a ter o raio das fichas
(0,75 rem); o portão não foi alterado.

**Deslocamento de layout na primeira carga**: a linha de contexto agora monta quando o primeiro
instantâneo chega (antes o "Ordenar" existia vazio desde o início). O diagnóstico do portão mede
esse deslocamento em 0,001–0,005 por viewport (a lista desce 18 px uma vez, junto com a troca do
esqueleto pela lista); o CLS total segue dentro do limite do portão.

## 5. Níveis (vocabulário do roteiro)

- **Implementado, testado automaticamente e validado visualmente** (Chromium headless com
  instantâneo sintético, claro e escuro, desktop/notebook/tablet).
- **Não validado em aparelho, com parceiro nem em produção.** Não houve merge nem deploy: o
  merge na `main` dispara o deploy no Railway e precisa de autorização nova do dono.
- **Celular**: a folha inferior da doca continua inalcançável pela largura mínima do painel
  operacional (768 px; anterior a este trabalho, registrado em U17/R4-12). As regras do celular
  foram mantidas coerentes, mas não há captura da folha.
