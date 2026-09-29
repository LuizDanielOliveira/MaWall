# Evidencias visuais da Central de Entregas

Capturas do build de producao do painel num Chromium headless real, geradas por `scripts/capture-delivery-evidence.mjs` com o instantaneo sintetico de `apps/web/src/lib/testing/delivery-fixtures.mjs` (semente 1, sem dados de clientes). Cada estado foi alcancado por gestos (clique, tecla); o que o estado pede do servidor vem do duble e esta dito em cada linha.

## Ambiente

- **Commit**: 80a1ee740f1ea4aeb2766cf4e3ceb3185df24fcc (arvore com mudancas nao commitadas)
- **Node**: v22.23.2
- **Sistema**: linux 6.18.44-fc-v37 x64
- **CPU**: Intel(R) Xeon(R) Processor @ 2.80GHz × 4
- **Memoria**: 16095.7 MiB
- **Chromium**: Chrome/141.0.7390.37 (/opt/pw-browsers/chromium-1194/chrome-linux/chrome)
- **Build (dist/index.html)**: 2026-09-28T02:16:04.051Z
- **Modo do mapa**: leaflet (sem token Mapbox; tiles indisponiveis sem rede — o fundo do mapa aparece vazio)
- **Capturado em**: 2026-09-28T02:16:18.322Z

## Capturas

| # | arquivo | estado | perfil | viewport | fatos lidos na pagina | o que prova / o que nao prova |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | [22-historico-corridas.jpg](22-historico-corridas.jpg) | Historico de corridas no inspetor (aba Recolher), tema claro | operacao | 1440x900 | cartoes 11, linhas 11, leaflet 1, inspetor, modo full, tema light, cartoes com a linha sobre o cabecalho 0, historico 4 linha(s), rolagem horizontal do painel 0 px, etapas em 1 fileira(s), linha de contexto em 0 linha(s), rolagem horizontal 0 px, erros de runtime 0 | Botao 'Historico de corridas' ao lado do fio de Recolher: filtros (Pendentes com o selo do servidor, entregador, busca, periodo) e uma linha por corrida com estado do acerto e os numeros da revisao cabeca. O historico vem do duble (forma de `GET /delivery/runs`); nada e lido antes do toque. |
| 2 | [23-historico-corridas-escuro.jpg](23-historico-corridas-escuro.jpg) | Historico de corridas, tema escuro | operacao | 1440x900 | cartoes 11, linhas 11, leaflet 1, inspetor, modo full, tema dark, cartoes com a linha sobre o cabecalho 0, historico 4 linha(s), rolagem horizontal do painel 0 px, etapas em 1 fileira(s), linha de contexto em 0 linha(s), rolagem horizontal 0 px, erros de runtime 0 | Mesmo estado no tema escuro (tokens V2). |
| 3 | [24-recibo-pendente.jpg](24-recibo-pendente.jpg) | Recibo de corrida recolhida com acerto pendente (caixa fechado), topo | operacao | 1440x900 | cartoes 11, linhas 11, leaflet 1, inspetor, modo full, tema light, cartoes com a linha sobre o cabecalho 0, recibo PENDING_REGISTER_CLOSED, rolagem horizontal do painel 0 px, etapas em 1 fileira(s), linha de contexto em 0 linha(s), rolagem horizontal 0 px, erros de runtime 0 | O topo do recibo canonico: codigo do recibo e da corrida, estado 'Recolhida · acerto pendente (caixa fechado)' (FIN05: nunca 'acertada'), revisao 1 de 1, 'Recebido por' com o NOME do operador, os quatro horarios (volta, balcao, acerto pendente, fechamento em aberto) e a especie com o fundo como 'custodia, fora do caixa'. |
| 4 | [25-recibo-revisado.jpg](25-recibo-revisado.jpg) | Recibo com revisoes: R1 pendente (caixa fechado) e R2 acerto que manteve a contagem | operacao | 1440x900 | cartoes 11, linhas 11, leaflet 1, inspetor, modo full, tema light, cartoes com a linha sobre o cabecalho 0, recibo SETTLED, rolagem horizontal do painel 0 px, etapas em 1 fileira(s), linha de contexto em 0 linha(s), rolagem horizontal 0 px, erros de runtime 0 | Recibo canonico (6.2) aberto pelo historico, rolado ate a linha do tempo: R1 como foi gravado (acerto pendente, contado R$ 113,50, diferenca -R$ 10,00, motivo), R2 'mantido da contagem R1' e as paradas acertadas; a remuneracao vem num bloco separado, 'calculada · nao descontada do dinheiro da loja'. Revisoes montadas pelo duble — a correcao de contagem (R3) e do 6.5. |
| 5 | [26-recibo-revisado-escuro.jpg](26-recibo-revisado-escuro.jpg) | Recibo com revisoes, tema escuro | operacao | 1440x900 | cartoes 11, linhas 11, leaflet 1, inspetor, modo full, tema dark, cartoes com a linha sobre o cabecalho 0, recibo SETTLED, rolagem horizontal do painel 0 px, etapas em 1 fileira(s), linha de contexto em 0 linha(s), rolagem horizontal 0 px, erros de runtime 0 | Mesmo estado no tema escuro. |
| 6 | [27-caixa-corridas-pendentes.jpg](27-caixa-corridas-pendentes.jpg) | Caixa: corridas com acerto pendente em 'O que precisa de voce' | operacao | 1440x900 | cartoes 0, linhas 0, leaflet 0, tema light, caixa 1 corrida(s), rolagem horizontal do painel 0 px, rolagem horizontal 0 px, erros de runtime 0 | Painel das corridas recolhidas que esperam o caixa (forma de `GET /delivery/finance/runs?state=PENDING`): entregador, codigo, estado com o motivo, esperado/contado/diferenca e 'Ver recibo'; o link 'Acertar na Central de Entregas (aba Recolher)' aparece porque o usuario do duble tem as permissoes da Central. Sem pendente o painel nao aparece (testes de tela). |
| 7 | [28-caixa-corridas-pendentes-escuro.jpg](28-caixa-corridas-pendentes-escuro.jpg) | Caixa: corridas pendentes, tema escuro | operacao | 1440x900 | cartoes 0, linhas 0, leaflet 0, tema dark, caixa 1 corrida(s), rolagem horizontal do painel 0 px, rolagem horizontal 0 px, erros de runtime 0 | Mesmo estado no tema escuro. |
| 8 | [29-caixa-recibo-gaveta.jpg](29-caixa-recibo-gaveta.jpg) | Caixa: 'Ver recibo' abre a gaveta com o MESMO recibo da doca | operacao | 1440x900 | cartoes 0, linhas 0, leaflet 0, tema light, recibo PENDING_REGISTER_CLOSED, caixa 1 corrida(s), rolagem horizontal do painel 0 px, rolagem horizontal 0 px, erros de runtime 0 | Gaveta modal a direita com o `RunReceiptView` pela rota do caixa (`/delivery/finance/runs/:id/receipt`); o texto e o mesmo da doca para a mesma resposta (teste de tela V3-FIN02 6.4). |
| 9 | [30-caixa-recibo-gaveta-escuro.jpg](30-caixa-recibo-gaveta-escuro.jpg) | Caixa: gaveta do recibo, tema escuro | operacao | 1440x900 | cartoes 0, linhas 0, leaflet 0, tema dark, recibo PENDING_REGISTER_CLOSED, caixa 1 corrida(s), rolagem horizontal do painel 0 px, rolagem horizontal 0 px, erros de runtime 0 | Mesmo estado no tema escuro. |

## Correcao da contagem (Entregas V3 6.5)

Mesmo script, casos `recibo-corrigir-contagem` e `recibo-corrigir-contagem-escuro` (no fim de `CASES`). O numero do arquivo e a posicao do caso na lista: quatro casos entraram antes destes desde as capturas acima, por isso 35 e 36. Na mesma rodada os nove casos acima foram recapturados no build do 6.5 com os mesmos fatos (historico 4 linhas, recibos `PENDING_REGISTER_CLOSED`/`SETTLED`, caixa 1 corrida, rolagem do painel 0 px, erros de runtime 0); essas imagens NAO substituem as de cima, que ficam como evidencia do 6.3/6.4.

- **Commit**: 83f9e30f9ca0b1c4cf6044680c4a20e01e461388 (arvore com os dois casos novos no script, ainda nao commitados)
- **Node**: v22.23.2
- **Chromium**: Chrome/141.0.7390.37
- **Build (dist/index.html)**: 2026-09-28T03:56:12.053Z
- **Capturado em**: 2026-09-28T03:56:25.745Z

| # | arquivo | estado | perfil | viewport | fatos lidos na pagina | o que prova / o que nao prova |
| --- | --- | --- | --- | --- | --- | --- |
| 10 | [35-recibo-corrigir-contagem.jpg](35-recibo-corrigir-contagem.jpg) | Recibo: 'Corrigir contagem' aberto e preenchido, antes do envio | operacao | 1440x900 | cartoes 11, linhas 11, leaflet 1, inspetor, modo full, tema light, cartoes com a linha sobre o cabecalho 0, recibo PENDING_REGISTER_CLOSED, formulario pronto para enviar, rolagem horizontal do painel 0 px, etapas em 1 fileira(s), linha de contexto em 0 linha(s), rolagem horizontal 0 px, erros de runtime 0 | Formulario inline no fim do recibo (nenhum modal): o esperado e o contado atual vindos do servidor, o valor corrigido, o motivo obrigatorio e a frase de que a diferenca e calculada pelo sistema. Nao envia: o POST (If-Match + chave do gesto), o duplo toque, a incerteza e o 'Conferir envio' estao nos testes de tela (V3-FIN03 6.5). |
| 11 | [36-recibo-corrigir-contagem-escuro.jpg](36-recibo-corrigir-contagem-escuro.jpg) | Recibo: 'Corrigir contagem', tema escuro | operacao | 1440x900 | cartoes 11, linhas 11, leaflet 1, inspetor, modo full, tema dark, cartoes com a linha sobre o cabecalho 0, recibo PENDING_REGISTER_CLOSED, formulario pronto para enviar, rolagem horizontal do painel 0 px, etapas em 1 fileira(s), linha de contexto em 0 linha(s), rolagem horizontal 0 px, erros de runtime 0 | Mesmo estado no tema escuro. |

O que estas duas nao provam: o envio e a revisao nova na linha do tempo (o duble nao muda o recibo depois do comando; o caminho inteiro esta no e2e `delivery-run-receipt.e2e-spec.ts` e nos testes de tela), e o formulario para quem nao tem `cash_register.adjust` (nao aparece; teste de tela).

## Fora destas capturas

- Portal do entregador (`apps/menu`) e KDS com a dica de saida: cobertos pelos testes de comportamento do portal e do KDS, nao capturados aqui.
- Mapbox real, tiles, GPU e aparelho de loja: pendentes de validacao em aparelho (ver `procedimentos-de-validacao-externa.md`).
- Servidor real: os comandos sao respondidos pelo duble; o instantaneo nao muda depois deles.
