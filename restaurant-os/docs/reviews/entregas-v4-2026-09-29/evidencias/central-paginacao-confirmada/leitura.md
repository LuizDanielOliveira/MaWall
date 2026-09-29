# Paginação da Central — confirmação no artefato final

**Verificações funcionais e de layout aprovadas no artefato 73bcc5fb.** O runner terminou com exit 0; não é ensaio de desempenho. Foram 10 casos, 30 estados de aba, 192 registros de ação e 70 imagens: desktop 1280×640, tablet 1024×768, texto 200% em 1280×900 e zoom nativo 200% nas janelas físicas 1280×900 e 2560×1600, sempre em claro e escuro.

As primeiras páginas mantiveram 25 cartões montados, sem esconder cartões adicionais como substituto de paginação. Os totais permaneceram 230 saídas, 127 corridas na rua e 191 a recolher. Enter em Próxima alterou o intervalo e focou a primeira linha da página. Anterior voltou à última linha da página anterior. Setas cruzaram a fronteira entre páginas; Home/End alcançaram os extremos globais com o foco correspondente e o botão de limite desabilitado. No percurso de Tab do desktop, Próxima foi alcançada após 40 passos nos dois temas; as recomendações anteriores à lista fazem parte desse percurso.

O zoom nativo foi aplicado apenas a perfis Chromium descartáveis pela API da página de configurações. A prova é DPR 2, visualViewport.scale 1 e fonte raiz 16 px: a janela física 1280 teve 632 CSS px, e a 2560 teve 1272 CSS px. As três abas continuaram operáveis, sem aviso global que ocultasse os controles. Ampliação do texto é um caso separado, comprovado por fonte raiz 32 px e DPR 1.

O resumo financeiro compilado preserva rótulos e valores com quebra de linha. DT/DD não se sobrepõem nem têm overflow horizontal interno nas linhas medidas. A colisão anterior de Eletrônicos com o código da parada foi corrigida. Fotografias podem mostrar parte de um cartão fora do recorte durante a rolagem; isso não é truncamento do conteúdo do cartão.

Não houve overflow horizontal da página, erro JavaScript ou POST. O navegador e o preview foram encerrados; consulta CIM às 14:42:37 UTC confirmou zero processos Chrome com o prefixo de perfil próprio. O helper aguardou a remoção dos perfis e da cópia temporária do artefato antes de terminar.

## Inspeção visual efetivamente realizada

Foram inspecionadas estas seis imagens, além das verificações DOM dos dez casos:

- `texto200-dark-collect-financial.jpg`
- `texto200-light-collect-financial.jpg`
- `browser-zoom200-light-collect-financial.jpg`
- `browser-zoom200-dark-pending-next.jpg`
- `desktop-baixo-dark-pending-next.jpg`
- `tablet-paisagem-light-collect-next.jpg`

As duas primeiras comprovam a correção financeira em texto ampliado. As duas de zoom estreito mostram conteúdo financeiro íntegro e foco nítido no cartão após paginação. Desktop e tablet confirmam a composição e a operação em viewport baixo. Não se afirma revisão visual individual das 70 imagens nem conformidade WCAG integral.

## Reprodução e limites

Com Node 22.23.2, a partir de restaurant-os:

`node .tmp/audit-central-pager.mjs docs/reviews/entregas-v4-2026-09-29/evidencias/central-paginacao-confirmada .tmp/central-v4-73bcc5fb-dist`

O método usa teclas/clicks CDP nativos, fixtures locais de estresse com seed 1 e relógio fixo. A seleção inicial de foco e a rolagem para fotografia são preparação explícita. Não há transações reais nem avaliação de latência. Artefatos e hashes: `artifact.json`; estados e gestos: `facts.json`; cópia do instrumento: `metodo.mjs` (restaurar em `.tmp/audit-central-pager.mjs` para manter os imports relativos).
