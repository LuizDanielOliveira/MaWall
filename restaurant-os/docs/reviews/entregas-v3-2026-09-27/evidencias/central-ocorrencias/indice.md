# Evidencias visuais da Central de Entregas

Capturas do build de producao do painel num Chromium headless real, geradas por `scripts/capture-delivery-evidence.mjs` com o instantaneo sintetico de `apps/web/src/lib/testing/delivery-fixtures.mjs` (semente 1, sem dados de clientes). Cada estado foi alcancado por gestos (clique, tecla); o que o estado pede do servidor vem do duble e esta dito em cada linha.

## Ambiente

- **Commit**: ebb5c2d32bdabde8d0d7ce58d9eb2e66621d5c8a
- **Node**: v22.23.2
- **Sistema**: linux 6.18.44-fc-v37 x64
- **CPU**: Intel(R) Xeon(R) Processor @ 2.10GHz × 4
- **Memoria**: 16095.7 MiB
- **Chromium**: Chrome/141.0.7390.37 (/opt/pw-browsers/chromium-1194/chrome-linux/chrome)
- **Build (dist/index.html)**: 2026-09-28T16:51:48.146Z
- **Modo do mapa**: leaflet (sem token Mapbox; tiles indisponiveis sem rede — o fundo do mapa aparece vazio)
- **Capturado em**: 2026-09-28T16:52:17.000Z

## Capturas

| # | arquivo | estado | perfil | viewport | fatos lidos na pagina | o que prova / o que nao prova |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | [44-ocorrencias-doca.jpg](44-ocorrencias-doca.jpg) | Na rua: a pilula de ocorrencias na doca e os chips no cartao da corrida — notebook 1366x768 | operacao | 1366x768 | cartoes 6, linhas 6, leaflet 1, ocorrencias: pilula "2 ocorrências", 2 chip(s), modo full, tema light, cartoes com a linha sobre o cabecalho 0, etapas em 1 fileira(s), linha de contexto em 0 linha(s), rolagem horizontal 0 px, erros de runtime 0 | A pilula e os chips vem do instantaneo (`incidents`, `stats.openIncidents`), sem baixar nada na montagem: a parada, o tipo, a idade e 'nao vista'. A corrida com ocorrencia nao vista sobe na doca. Nao prova o aviso do socket (testes de tela). |
| 2 | [45-ocorrencias-doca-escuro.jpg](45-ocorrencias-doca-escuro.jpg) | Na rua: a pilula de ocorrencias na doca e os chips no cartao da corrida — notebook 1366x768, tema escuro | operacao | 1366x768 | cartoes 6, linhas 6, leaflet 1, ocorrencias: pilula "2 ocorrências", 2 chip(s), modo full, tema dark, cartoes com a linha sobre o cabecalho 0, etapas em 1 fileira(s), linha de contexto em 0 linha(s), rolagem horizontal 0 px, erros de runtime 0 | A pilula e os chips vem do instantaneo (`incidents`, `stats.openIncidents`), sem baixar nada na montagem: a parada, o tipo, a idade e 'nao vista'. A corrida com ocorrencia nao vista sobe na doca. Nao prova o aviso do socket (testes de tela). |
| 3 | [46-ocorrencias-doca-celular.jpg](46-ocorrencias-doca-celular.jpg) | Na rua: a pilula de ocorrencias na doca e os chips no cartao da corrida — celular deitado 844x390 | operacao | 844x390 | cartoes 6, linhas 6, leaflet 1, ocorrencias: pilula "2 ocorrências", 2 chip(s), modo full, tema light, cartoes com a linha sobre o cabecalho 0, etapas em 1 fileira(s), linha de contexto em 0 linha(s), rolagem horizontal 0 px, erros de runtime 0 | A pilula e os chips vem do instantaneo (`incidents`, `stats.openIncidents`), sem baixar nada na montagem: a parada, o tipo, a idade e 'nao vista'. A corrida com ocorrencia nao vista sobe na doca. Nao prova o aviso do socket (testes de tela). |
| 4 | [47-ocorrencias-doca-celular-escuro.jpg](47-ocorrencias-doca-celular-escuro.jpg) | Na rua: a pilula de ocorrencias na doca e os chips no cartao da corrida — celular deitado 844x390, tema escuro | operacao | 844x390 | cartoes 6, linhas 6, leaflet 1, ocorrencias: pilula "2 ocorrências", 2 chip(s), modo full, tema dark, cartoes com a linha sobre o cabecalho 0, etapas em 1 fileira(s), linha de contexto em 0 linha(s), rolagem horizontal 0 px, erros de runtime 0 | A pilula e os chips vem do instantaneo (`incidents`, `stats.openIncidents`), sem baixar nada na montagem: a parada, o tipo, a idade e 'nao vista'. A corrida com ocorrencia nao vista sobe na doca. Nao prova o aviso do socket (testes de tela). |
| 5 | [48-ocorrencia-detalhe.jpg](48-ocorrencia-detalhe.jpg) | A ocorrencia aberta no inspetor (pilula -> lista -> detalhe), ja com a ciencia — notebook 1366x768 | operacao | 1366x768 | cartoes 0, linhas 14, leaflet 1, inspetor, ocorrencias: pilula "2 ocorrências", detalhe IN_REVIEW, "Vista pela loja 13:52", modo full, tema light, etapas em 1 fileira(s), linha de contexto em 1 linha(s), rolagem horizontal 0 px, erros de runtime 0 | D5: a ciencia sai do detalhe numa aba visivel (o duble muda o detalhe depois do POST); a nota do entregador, o que a loja ja fez, a instrucao, as acoes que o tipo aceita e a linha do tempo. Estorno e estoque nao aparecem como acao. |
| 6 | [49-ocorrencia-detalhe-escuro.jpg](49-ocorrencia-detalhe-escuro.jpg) | A ocorrencia aberta no inspetor (pilula -> lista -> detalhe), ja com a ciencia — notebook 1366x768, tema escuro | operacao | 1366x768 | cartoes 0, linhas 14, leaflet 1, inspetor, ocorrencias: pilula "2 ocorrências", detalhe IN_REVIEW, "Vista pela loja 13:52", modo full, tema dark, etapas em 1 fileira(s), linha de contexto em 1 linha(s), rolagem horizontal 0 px, erros de runtime 0 | D5: a ciencia sai do detalhe numa aba visivel (o duble muda o detalhe depois do POST); a nota do entregador, o que a loja ja fez, a instrucao, as acoes que o tipo aceita e a linha do tempo. Estorno e estoque nao aparecem como acao. |
| 7 | [50-ocorrencia-detalhe-celular.jpg](50-ocorrencia-detalhe-celular.jpg) | A ocorrencia aberta no inspetor (pilula -> lista -> detalhe), ja com a ciencia — celular deitado 844x390 | operacao | 844x390 | cartoes 0, linhas 14, leaflet 1, inspetor, ocorrencias: pilula "2 ocorrências", detalhe IN_REVIEW, "Vista pela loja 13:52", modo full, tema light, etapas em 1 fileira(s), linha de contexto em 2 linha(s), rolagem horizontal 0 px, erros de runtime 0 | D5: a ciencia sai do detalhe numa aba visivel (o duble muda o detalhe depois do POST); a nota do entregador, o que a loja ja fez, a instrucao, as acoes que o tipo aceita e a linha do tempo. Estorno e estoque nao aparecem como acao. |
| 8 | [51-ocorrencia-detalhe-celular-escuro.jpg](51-ocorrencia-detalhe-celular-escuro.jpg) | A ocorrencia aberta no inspetor (pilula -> lista -> detalhe), ja com a ciencia — celular deitado 844x390, tema escuro | operacao | 844x390 | cartoes 0, linhas 14, leaflet 1, inspetor, ocorrencias: pilula "2 ocorrências", detalhe IN_REVIEW, "Vista pela loja 13:52", modo full, tema dark, etapas em 1 fileira(s), linha de contexto em 2 linha(s), rolagem horizontal 0 px, erros de runtime 0 | D5: a ciencia sai do detalhe numa aba visivel (o duble muda o detalhe depois do POST); a nota do entregador, o que a loja ja fez, a instrucao, as acoes que o tipo aceita e a linha do tempo. Estorno e estoque nao aparecem como acao. |
| 9 | [52-destino-corrigir.jpg](52-destino-corrigir.jpg) | 'Corrigir o endereco' (4.6): o formulario sob demanda, preenchido sem enviar — notebook 1366x768 | operacao | 1366x768 | cartoes 0, linhas 14, leaflet 1, inspetor, ocorrencias: pilula "2 ocorrências", detalhe IN_REVIEW, "Vista pela loja 13:52", formulario com aviso de revisao, modo full, tema light, etapas em 1 fileira(s), linha de contexto em 1 linha(s), rolagem horizontal 0 px, erros de runtime 0 | O endereco de hoje, a busca (quem tem `delivery.create`), o minimapa em croqui (sem token Mapbox no duble), o ponto escrito, o aviso de que o ponto andou mais de 50 m e a corrida vai pedir 'Rota a revisar', e 'O frete e o repasse nao mudam.'. Nao envia: o POST (If-Match da entrega e chave do gesto) esta nos testes de tela e na integracao V3-INC02. |
| 10 | [53-destino-corrigir-escuro.jpg](53-destino-corrigir-escuro.jpg) | 'Corrigir o endereco' (4.6): o formulario sob demanda, preenchido sem enviar — notebook 1366x768, tema escuro | operacao | 1366x768 | cartoes 0, linhas 14, leaflet 1, inspetor, ocorrencias: pilula "2 ocorrências", detalhe IN_REVIEW, "Vista pela loja 13:53", formulario com aviso de revisao, modo full, tema dark, etapas em 1 fileira(s), linha de contexto em 1 linha(s), rolagem horizontal 0 px, erros de runtime 0 | O endereco de hoje, a busca (quem tem `delivery.create`), o minimapa em croqui (sem token Mapbox no duble), o ponto escrito, o aviso de que o ponto andou mais de 50 m e a corrida vai pedir 'Rota a revisar', e 'O frete e o repasse nao mudam.'. Nao envia: o POST (If-Match da entrega e chave do gesto) esta nos testes de tela e na integracao V3-INC02. |
| 11 | [54-destino-corrigir-celular.jpg](54-destino-corrigir-celular.jpg) | 'Corrigir o endereco' (4.6): o formulario sob demanda, preenchido sem enviar — celular deitado 844x390 | operacao | 844x390 | cartoes 0, linhas 14, leaflet 1, inspetor, ocorrencias: pilula "2 ocorrências", detalhe IN_REVIEW, "Vista pela loja 13:53", formulario com aviso de revisao, modo full, tema light, etapas em 1 fileira(s), linha de contexto em 2 linha(s), rolagem horizontal 0 px, erros de runtime 0 | O endereco de hoje, a busca (quem tem `delivery.create`), o minimapa em croqui (sem token Mapbox no duble), o ponto escrito, o aviso de que o ponto andou mais de 50 m e a corrida vai pedir 'Rota a revisar', e 'O frete e o repasse nao mudam.'. Nao envia: o POST (If-Match da entrega e chave do gesto) esta nos testes de tela e na integracao V3-INC02. |
| 12 | [55-destino-corrigir-celular-escuro.jpg](55-destino-corrigir-celular-escuro.jpg) | 'Corrigir o endereco' (4.6): o formulario sob demanda, preenchido sem enviar — celular deitado 844x390, tema escuro | operacao | 844x390 | cartoes 0, linhas 14, leaflet 1, inspetor, ocorrencias: pilula "2 ocorrências", detalhe IN_REVIEW, "Vista pela loja 13:53", formulario com aviso de revisao, modo full, tema dark, etapas em 1 fileira(s), linha de contexto em 2 linha(s), rolagem horizontal 0 px, erros de runtime 0 | O endereco de hoje, a busca (quem tem `delivery.create`), o minimapa em croqui (sem token Mapbox no duble), o ponto escrito, o aviso de que o ponto andou mais de 50 m e a corrida vai pedir 'Rota a revisar', e 'O frete e o repasse nao mudam.'. Nao envia: o POST (If-Match da entrega e chave do gesto) esta nos testes de tela e na integracao V3-INC02. |
| 13 | [56-recolher-mercadoria-voltou.jpg](56-recolher-mercadoria-voltou.jpg) | Recolher: a parada presa por ocorrencia com 'Mercadoria voltou' marcado — notebook 1366x768 | operacao | 1366x768 | cartoes 11, linhas 11, leaflet 1, ocorrencias: pilula "1 ocorrência", 1 chip(s), mercadoria voltou marcada, botao "Recolher R$ 176,21", modo full, tema light, cartoes com a linha sobre o cabecalho 0, etapas em 1 fileira(s), linha de contexto em 0 linha(s), rolagem horizontal 0 px, erros de runtime 0 | O resumo traz INCIDENT_OPEN e `incidentOpen[].cashCents`: marcada a volta, o botao tira o dinheiro da parada do esperado (o mesmo numero que o servidor confere, 6.0 D-A). Nao envia o Recolher. |
| 14 | [57-recolher-mercadoria-voltou-escuro.jpg](57-recolher-mercadoria-voltou-escuro.jpg) | Recolher: a parada presa por ocorrencia com 'Mercadoria voltou' marcado — notebook 1366x768, tema escuro | operacao | 1366x768 | cartoes 11, linhas 11, leaflet 1, ocorrencias: pilula "1 ocorrência", 1 chip(s), mercadoria voltou marcada, botao "Recolher R$ 176,21", modo full, tema dark, cartoes com a linha sobre o cabecalho 0, etapas em 1 fileira(s), linha de contexto em 0 linha(s), rolagem horizontal 0 px, erros de runtime 0 | O resumo traz INCIDENT_OPEN e `incidentOpen[].cashCents`: marcada a volta, o botao tira o dinheiro da parada do esperado (o mesmo numero que o servidor confere, 6.0 D-A). Nao envia o Recolher. |
| 15 | [58-recolher-mercadoria-voltou-celular.jpg](58-recolher-mercadoria-voltou-celular.jpg) | Recolher: a parada presa por ocorrencia com 'Mercadoria voltou' marcado — celular deitado 844x390 | operacao | 844x390 | cartoes 11, linhas 11, leaflet 1, ocorrencias: pilula "1 ocorrência", 1 chip(s), mercadoria voltou marcada, botao "Recolher R$ 176,21", modo full, tema light, cartoes com a linha sobre o cabecalho 0, etapas em 1 fileira(s), linha de contexto em 0 linha(s), rolagem horizontal 0 px, erros de runtime 0 | O resumo traz INCIDENT_OPEN e `incidentOpen[].cashCents`: marcada a volta, o botao tira o dinheiro da parada do esperado (o mesmo numero que o servidor confere, 6.0 D-A). Nao envia o Recolher. |
| 16 | [59-recolher-mercadoria-voltou-celular-escuro.jpg](59-recolher-mercadoria-voltou-celular-escuro.jpg) | Recolher: a parada presa por ocorrencia com 'Mercadoria voltou' marcado — celular deitado 844x390, tema escuro | operacao | 844x390 | cartoes 11, linhas 11, leaflet 1, ocorrencias: pilula "1 ocorrência", 1 chip(s), mercadoria voltou marcada, botao "Recolher R$ 176,21", modo full, tema dark, cartoes com a linha sobre o cabecalho 0, etapas em 1 fileira(s), linha de contexto em 0 linha(s), rolagem horizontal 0 px, erros de runtime 0 | O resumo traz INCIDENT_OPEN e `incidentOpen[].cashCents`: marcada a volta, o botao tira o dinheiro da parada do esperado (o mesmo numero que o servidor confere, 6.0 D-A). Nao envia o Recolher. |
| 17 | [60-ocorrencias-celular-em-pe.jpg](60-ocorrencias-celular-em-pe.jpg) | Celular em pe 390x844 com ocorrencias ativas | operacao | 390x844 | cartoes 0, linhas 0, leaflet 0, tema light, rolagem horizontal 0 px, erros de runtime 0 | Em pe, abaixo de 768 px, a Central nao abre (decisao de produto anterior; o celular usa o modo garcom e o portal do entregador): a captura mostra o aviso. As cenas das ocorrencias no celular sao as do aparelho deitado. |
| 18 | [61-ocorrencias-celular-em-pe-escuro.jpg](61-ocorrencias-celular-em-pe-escuro.jpg) | Celular em pe 390x844 com ocorrencias ativas, tema escuro | operacao | 390x844 | cartoes 0, linhas 0, leaflet 0, tema dark, rolagem horizontal 0 px, erros de runtime 0 | Em pe, abaixo de 768 px, a Central nao abre (decisao de produto anterior; o celular usa o modo garcom e o portal do entregador): a captura mostra o aviso. As cenas das ocorrencias no celular sao as do aparelho deitado. |

## Fora destas capturas

- Portal do entregador (`apps/menu`) e KDS com a dica de saida: cobertos pelos testes de comportamento do portal e do KDS, nao capturados aqui.
- Mapbox real, tiles, GPU e aparelho de loja: pendentes de validacao em aparelho (ver `procedimentos-de-validacao-externa.md`).
- Servidor real: os comandos sao respondidos pelo duble; o instantaneo nao muda depois deles.

## O que as imagens mostram (lidas uma a uma, Entregas V3 4.8 e 4.6)

Gerado com `node scripts/capture-delivery-evidence.mjs
--out=docs/reviews/entregas-v3-2026-09-27/evidencias/central-ocorrencias
--only=<os 18 casos das ocorrências>`. Os números 44 a 61 são a posição de
cada caso na lista inteira do script: os casos anteriores não foram rodados
aqui.

- **44/45 (1366, claro e escuro).** A pílula "2 ocorrências" fica ao lado de
  "Entregues 37", com contorno porque uma delas não foi vista. O cartão do
  Entregador 007 mostra o chip "FX-000031 · Endereço errado · 4 min · não
  vista". A corrida com ocorrência não vista é a primeira de "Na rua".
- **46/47 (celular deitado, 844×390).** A doca tem 20rem de largura, então a
  pílula fica só com o número ("⚠ 2") e o título "Entregas" aparece inteiro.
  A palavra continua no `textContent` (a coluna de fatos diz "2 ocorrências")
  e no `aria-label`. Com 390 px de altura, a lista da doca mostra só o topo do
  primeiro cartão.
- **48/49 (1366).** No inspetor, a ocorrência "Endereço errado" com o estado
  "Em análise" e três fatos: "Relatada", "Aviso emitido" e "Vista pela loja",
  este vindo da ciência que o próprio detalhe mandou. Seguem a nota do
  entregador, "Abrir a corrida", "Corrigir o endereço", a instrução e as ações
  de resolver. Não há botão de estorno nem de estoque.
- **50/51 (celular deitado).** O mesmo detalhe no painel da direita, ao lado
  da doca; o painel rola por dentro.
- **52/53 (1366).** O fim do formulário do destino (o endereço, o bairro e a
  busca ficam acima, já preenchidos):
  - o croqui (sem token Mapbox no dublê) com o pino fora do centro;
  - o ponto novo escrito;
  - o aviso em destaque de que o ponto andou mais de 50 m e a corrida vai
    mostrar "Rota a revisar";
  - "O frete e o repasse não mudam. O entregador vê o endereço novo no
    portal, e o histórico guarda o antigo.";
  - "Confirmar o endereço novo" e "Cancelar".
- **54/55 (celular deitado).** O mesmo fim do formulário, rolado dentro do
  inspetor; os botões ficam logo abaixo da dobra.
- **56/57 (1366).** Recolher: o chip "FX-000059 · Cliente não atende · 18
  min" e o esperado de R$ 352,42. A pergunta "FX-000059 está presa por
  ocorrência (Cliente não atende). A mercadoria voltou?" aparece dentro do
  tracejado, com "Mercadoria voltou" pressionado, a dica e "Dinheiro desta
  parada: R$ 176,21.". O botão diz "Recolher R$ 176,21", o esperado sem a
  parada que voltou.
- **58/59 (celular deitado).** A lista curta mostra o botão "Recolher R$
  176,21"; a pergunta fica logo acima, na rolagem da doca.
- **60/61 (celular em pé, 390×844).** O aviso "A operação abre no tablet ou
  no computador", com a largura atual e a mínima (768 px). É decisão de
  produto anterior a este trabalho.

**Consertos que saíram destas capturas** (no commit `5d16be65` e no
seguinte, antes da rodada final):
- na doca estreita, "2 ocorrências" cortava o título em "Ent";
- a legenda de "Mercadoria voltou", quebrada em duas linhas, deixava a
  primeira fora do tracejado;
- o valor da parada vinha colado na dica ("… sai do esperado. sai do
  esperado: R$ 176,21");
- o `gap` do botão abria um espaço duplo em "2  ocorrências".

**Não provado aqui:**
- o envio da correção e o 412/409 (testes de tela e integração V3-INC02);
- o Mapbox real com pino arrastável (sem token no dublê);
- o portal do entregador com o endereço novo (integração V3-INC02, pela
  vista do portal).
