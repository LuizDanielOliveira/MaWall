# Composição e contratos da experiência V4

## Duas composições consideradas

**A — Tarefa contínua (escolhida)**

```text
Loja · conexão
Parada 2 de 3
ENDEREÇO COMPLETO
Referência · cliente · pedido
[ Navegar ]   Ligar · Copiar
Saldo canônico · recebimento declarado
Código, quando exigido
[ Concluir entrega ]
Tive um problema · instrução recebida
Próximas paradas resumidas
Agora       Corridas       Ajustes
```

**B — Destino e atendimento em folha**

```text
Loja · conexão
ENDEREÇO · [ Navegar ]
[ Abrir atendimento ]
  folha: pagamento + código + concluir
Próximas paradas
Agora       Corridas       Ajustes
```

A mantém endereço, contato, código e valor no mesmo contexto. Evita um gesto
obrigatório para abrir atendimento e reduz o estado concorrente de folhas.
Detalhes e exceções continuam progressivos. A navegação usa os nomes Agora,
Corridas e Ajustes; os hashes antigos permanecem compatíveis.

## Fronteiras que o redesign deve preservar

| Intenção / origem | Endpoint existente | Efeito e próximo estado |
| --- | --- | --- |
| Abrir/retomar Agora | GET `/run/:token` e canal privado `/changes` | Admitir somente a revisão válida; mostrar tarefa canônica. |
| Cheguei à parada | POST `/stops/:id/arrived` | Relato de chegada; não conclui entrega nem pagamento. |
| Concluir com código | POST `/stops/:id/code`, seguido do comando de entrega da V3 | Uma intenção humana, suboperações com identidades distintas; revalidar tentativa e base financeira antes da segunda. |
| Concluir sem código | Comando de entrega existente, com declaração quando aplicável | Atualização física apenas pelo aceite canônico. |
| Conferir envio incerto | Reenvio do envelope original | Mesmos bytes e chave; não inventar uma tentativa nova. |
| Problema/instrução | Comandos de ocorrência/ciência da V3 | Registro persistente e instrução contextual; nenhuma baixa financeira implícita. |
| Navegar | URL pública Google/Waze do destino atual | Preferência não sensível; nunca enviar credencial/referrer do portal. |
| Cheguei à loja | POST `/return` | Presença relatada; aguardar recolhimento da central. |
| Recibo e corridas | GET `/runs/:runId/receipt` e `/runs?cursor=` | Leitura paginada; separar custódia, valores da loja e remuneração. |
| Compartilhar localização | Contrato de consentimento/posição existente | Opcional; parar coleta local ao desligar/esconder; não prometer GPS em segundo plano. |

Os endpoints acima são relativos a `/api/public/v1/run/:token`, com o prefixo
`/run/:token` mencionado apenas uma vez na composição da URL. A credencial é
restrita ao portal; autorização, origem do pagamento, estoque e recebimento da
loja permanecem no kernel. A matriz V3 conserva os consumidores externos:
central/mapa, salão/operação, financeiro, estoque, cliente, parceiros e Sinapse.

## Fontes técnicas verificadas

[Google Maps URLs](https://developers.google.com/maps/documentation/urls/get-started):
`api=1`, destino atual e origem opcional; sem origem fixa na loja. A ausência do
aplicativo permite fallback para navegador. O modo de duas rodas depende de
cobertura; não representa prova em aparelho.
[Waze Deep Links](https://developers.google.com/waze/deeplinks): URL universal
do destino, sem tentativa automática de várias janelas.

As capturas usam o portal compilado, dados sintéticos e Chromium. Não são prova
de teclado virtual, GPS real, aplicativo externo instalado ou usabilidade com
pessoas. A revisão deve identificar concretamente cortes, foco, hierarquia e
controles, sem notas subjetivas inventadas.

## Composição implementada e contratos verificados

O destino passou a título principal da tarefa; cliente, código do pedido,
sequência e conexão ocupam o nível de apoio. A escolha inicial de aplicativo
fica dentro de Navegar. Depois dela, a preferência produz uma única ação de
navegação, com troca disponível no próprio contexto e em Ajustes. Somente
`google` ou `waze` é salvo; endereço, posição, código e credencial não entram
nessa preferência.

No atendimento com código, recebimento e prova pertencem ao mesmo formulário.
O gesto Concluir entrega inicia uma intenção explícita, verifica o código e
conclui com o envelope previamente congelado quando o contexto continua
válido. O sexto dígito não envia. Cancelar antes da segunda etapa impede sua
continuação; depois de transmitida a entrega, a interface acompanha o envio,
sem prometer desfazê-lo. A declaração monetária aparece por extenso junto ao
CTA curto. Divisão, parcial e ausência de recebimento abrem os campos
pertinentes; Cheguei continua opcional e separado da conclusão.

Próximas paradas e entregas anteriores usam detalhes expansíveis. O retorno
mostra o destino da filial e separa chegada relatada, mercadoria, custódia e
pendência financeira. Corridas mantém recibos e páginas sob demanda; os
ganhos não são compensados com o dinheiro da loja. Ajustes reúne preferência
de navegação, consentimento de posição, aparência do aparelho e contato.

A navegação principal fica no rodapé com safe area. Campo focado e viewport
curto colocam essa barra no fluxo do documento. Movimento é condicionado à
preferência do sistema, sem temporizador visual no envio de negócio. O foco
só avança com o desfecho do gesto próprio: digitação, foco ou navegação
posteriores prevalecem.

O checkpoint de [384 testes e TypeScript](evidencias/testes/portal-montado.md)
documenta a primeira cobertura local, complementada pelas verificações
posteriores de render único e navegador. `criterios.json` mantém os 144 itens
com a origem qualificada, pois os dois documentos reutilizam IDs para cenários
diferentes. Dos 42 itens de UX/navegação, 35 passaram nas provas locais e sete
dependem de teclado virtual, autofill, leitor de tela ou aplicativo externo
real. A cobertura parcial desses sete itens não substitui o ambiente físico.

A [revisão visual pareada](evidencias/revisao-visual.md) posterior inspecionou
a tarefa comum em 360×800 nos dois temas. O endereço passou de 18 para 24 px,
com sua borda inferior de y440 para y268; Concluir entrega passou de y786
para y607, inteiro antes da navegação inferior em y728. Isso aprovou os dois
critérios específicos de primeira dobra. A revisão encontrou e corrigiu
cascata tipográfica e espaçamentos; a matriz de reflow ampliada permanece
separada, assim como os limites físicos descritos acima.

O [gate final de navegador restrito ao portal](evidencias/menu-courier-final-quality.json)
passou em claro/escuro a 390×844 usando as mesmas sondas e a mesma baseline do
gate existente. Foram 10 gestos por percurso, incluindo recusa de código e
conclusão correta com um submit; contraste mensurável, controles e posição
dos CTAs passaram nos estados percorridos. O comando reproduzível está na
revisão visual. Storefront/PUB03 e aparelhos reais conservam seus próprios
limites de evidência.

A matriz ampliada encontrou oito falhas reais de reflow a 200%, corrigidas
sem reduzir fontes ou ocultar conteúdo. O [conjunto final de 72 capturas](evidencias/reflow-approved/resultados.json)
cobre 320/430 px, paisagem, dois temas e texto 100/130/200%, com zero overflow,
cortes detectados, erros ou controles sem nome. A navegação ampliada usa o
fluxo do documento quando três rótulos legíveis já não cabem no rodapé. Oito
capturas de alto contraste e quatro de movimento normal/reduzido também
passaram; a revisão visual identifica exatamente as imagens inspecionadas e
as falhas intermediárias preservadas. Texto ampliado, zoom visual/pinch e
zoom desktop são modalidades distintas na evidência.

A sintaxe dos links foi reconferida em 29/09/2026 na documentação oficial de
[Google Maps URLs](https://developers.google.com/maps/documentation/urls/get-started)
e [Waze Deep Links](https://developers.google.com/waze/deeplinks). A origem não
é fixada na loja e o destino usa coordenadas válidas ou endereço codificado.
Essa conferência confirma o contrato dos links; abertura efetiva, permissão
de localização e retorno do aplicativo continuam dependendo do aparelho.

## Jornadas compiladas no artefato final do portal

Os [três conjuntos finais](evidencias/portal-jornadas-final/leitura.md) mediram
o pin `73bcc5fb`, separado do HEAD `3d8f30f6` do checkout. O original concluiu
24 células com uma preparação excluída e cinco medidas por célula, em atrasos
de API 0/800/3000 ms, além de seis jornadas de falha e reconciliação. Código,
meio e divisão foram acionados por eventos reais de entrada; instrução,
abertura inicial e conteúdo após resposta têm marcos de rede e DOM próprios.
Os 15 retornos pelo histórico confirmaram `pageshow.persisted`, com endereço
e revisão atualizados. O foco complementar foi explicitamente emulado;
nenhuma dessas voltas representa a alternância física com Maps/Waze.

O conjunto separado com trace completou 210 provas de gestos em 21 células.
O maior p95 de endpoint foi 39,313 ms e o da apresentação de mudança de valor
foi 35,208 ms. As 76 interações cujo keyup não precisava de nova pintura
continuam distintas das 134 interações integralmente apresentadas. Os nulos
EventTiming da execução original permanecem intactos; os percentis com
tracing não são misturados aos da rodada sem tracing. O método liga o evento
à apresentação por identidade e grupo exatos, sem escolher um quadro próximo.

No recibo, o texto de espera visível teve p95 DOM de 6,6/5,5/5,4 ms; os valores
canônicos só apareceram depois da resposta. A abertura teve prova completa
de apresentação em cinco medidas por latência no trace separado. O retorno
precisou de uma [matriz adicional fixa](evidencias/portal-retorno-feedback-final/medidas.md):
o seletor original procurava “Carregando”, mas o botão exibe “Enviando…”. Seus
nulos foram preservados. A nova matriz observou esse texto antes da resposta
em 15/15 medidas, com p95 de apresentação 19,933/20,545/21,085 ms; cada rodada
teve uma intenção e um efeito, mantendo ausente a confirmação da loja.

A atualização da [matriz de critérios](evidencias/portal-jornadas-final/criterios-atualizados.json)
acrescentou essas provas a 16 itens e preservou todos os estados: os três
critérios mistos continuam pendentes da central e os dois de aplicativo
externo continuam bloqueados. O custo de HTML/diff/alocação e a hora de
permanência anteriores conservam seus próprios artefatos; estes complementos
não foram uma nova medição desses custos nem uma nova permanência de uma hora.
