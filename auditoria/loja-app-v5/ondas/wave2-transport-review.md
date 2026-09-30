# Loja App v5 — revisão independente do transporte

**Estado: revisão estática adversarial; não é implementação nem certificação.**
Data: 30/09/2026. Checkout: `C:/Users/Luiz/Documents/GitHub/MaWall`, branch
solicitada `feat/loja-app-v5`. Base da proposta: merge local `cbee8d2a`.
S1 está sendo escrito em paralelo; as linhas de App abaixo correspondem à árvore
lida durante a revisão, e os marcadores `freeze:*` identificam as mesmas funções
quando a edição de interface deslocar linhas. Não alterei produto, Git, API,
hashes, banco ou produção. Não executei builds/gates sobre fontes em edição.

Revisado: `auditoria/loja-app-v5/ondas/wave2-transport-proposal.md`, especialmente
§§4–7. Caminhos de código abaixo são relativos a `restaurant-os/`.

## 1. Parecer

A integração explícita de conta e mesa é trabalho autorizado pela exigência
atual de funções reais no link público. Não há motivo para pedir nova permissão
somente porque um roteiro antigo descrevia uma fiação diferente. SMS já foi
escolhido e o dono informou possuir Twilio trial ao final desta revisão; adapter,
configuração, entrega e CAPTCHA continuam pré-requisitos de ativação. A conta
trial informada não é prova de envio operacional; não configurei serviços.

O **dispatcher aditivo é um candidato legítimo, ainda incompleto**. Mesmo
endpoint, UUID, storage, trava, helpers monetários e seal reduzem risco, mas não
demonstram equivalência por si. Ele acrescenta outro condutor de preparação,
envio, classificação de resultado e recuperação. A proposta não deve chamar
isso de simples adição de headers nem prometer que os quatro handlers atuais
conduzem todo PICKUP/DELIVERY autenticado.

Não encontrei callback existente fora dos blocos que permita acrescentar Bearer
e QR mantendo `submit → sendFrozen → api.placeOrderSnapshot` como executor de
todas as modalidades. Isso não torna o produto impossível: permite escolher
uma integração aditiva explícita, com provas, sem alterar política monetária,
reserva, provider, SDK, 3DS ou os hashes atuais. A proposta precisa fechar os
blockers seguintes antes de escrever o dispatcher.

## 2. R01 — a costura de transporte não existe nos handlers atuais

**Blocker de arquitetura, confirmado pela leitura.**

`apps/menu/src/App.tsx:1544–1550` relê um comando ativo sob a trava e chama
`sendFrozen` incondicionalmente. Na preparação nova, `:1693–1743` constrói seu
próprio payload e chama o mesmo sender. `sendFrozen`, em `:1397–1402`, chama
diretamente o objeto `api`; `recoverOrder`, em `:1461–1478`, chama diretamente
sender/conclusão. Essas referências são lexicais, não parâmetros de estratégia.
`apps/menu/src/api.ts:1497–1512` não recebe Authorization e só insere cartão.

Mudar `onSubmit`/`onRecover` fora do freeze seleciona outro condutor; não fornece
um callback ao condutor congelado. Pregravar snapshot v5 e depois chamar submit
também não resolve: ele reenviará pelo transporte anônimo. Reapontar imports,
sobrescrever api, ambient token ou interceptar fetch seriam alterações ocultas
do trilho e devem continuar recusados.

O novo condutor pode reutilizar `completePlacement` para P/D, o `sealCardIntoSnapshot`
exportado e a máquina durável. Porém terá de escrever a preparação e a condução
de auth/TABLE, incluindo a persistência anterior ao POST e os desfechos. Deve
referenciar helpers existentes e provar equivalência, sem copiar fórmulas,
política financeira, provider ou validação de cartão.

## 3. R02 — roteamento externo antes do lock tem uma corrida real

**Blocker de concorrência, inferência direta do fluxo; não reproduzido.**

Se o wrapper lê storage e decide guest → submit legado, outra aba pode gravar
active v5 antes de submit adquirir sua trava. Ao entrar, submit encontra esse
active e usa sender anônimo. Adquirir a mesma trava no wrapper e chamar submit
dentro dela não corrige: `withOrderSubmissionLock` usa Web Locks não reentrantes
(`state/public-order-transaction.ts:851–866`); seria aquisição aninhada do mesmo
nome. Inspeção e escolha precisam de um protocolo que feche esse intervalo.

O problema também existe em uma aba com bundle anterior já aberto. Usar o mesmo
storage faz esse bundle reconhecer o envelope genérico e tentar enviá-lo, embora
não conheça conta/TABLE. D30 protege tracking antigo, não esse consumidor de
comandos. Um novo storage isolado evitaria leitura, mas permitiria comandos
independentes entre os dois flows e contrariaria a proteção contra duplicação.

### Alternativa A2: contrato explícito de caller incompatível

Uma alternativa localizada a provar é acrescentar marcador de protocolo
**não secreto e canônico** ao snapshot v5 e um header correspondente emitido
apenas pelo transporte explícito v5. O servidor, preparado antes do frontend,
reconhece o marcador; um caller que não suporta esse protocolo não executa nem
recebe o recibo privado daquele comando. O caller legado que encontrou active
v5 deve conservar o comando pendente, para a UI nova recuperá-lo corretamente.

A incompatibilidade deve ter resposta operacional **não definitiva**, compatível
com o classificador legado. Uma indisponibilidade real de protocolo sem code
de veredito é distinguível de uma recusa de negócio. `api.ts:1144–1151/1223–1245`
usa fallback do transporte quando não há code declarado;
`checkout-failure.ts:62–68` não considera `http_*` veredito;
`App.tsx:1425–1437` conserva unknown nesse caso. **Não converter um 401 real em
503, forjar codes ou esconder recusas para passar o freeze.** A resposta exata
da nova incompatibilidade precisa ser ensaiada contra o parser e sender antigos.

Essa opção preserva a execução guest comum, impede que uma aba antiga limpe o
active v5 e permite recuperar pelo condutor novo. Não torna o legado capaz de
autenticar. Exige DTO aditivo aceito antes do rollout, header/CORS nas origens
corretas, validação antes do kernel e teste real de duas versões. Falha de
protocolo tem de manter UUID/snapshot, sem navegar, cobrar, tornar o comando
editável ou renovar silenciosamente o pedido. Esta é uma proposta, não prova.

Outra opção é o dispatcher conduzir todas as admissões quando coexistem
envelopes v5, preservando o legado para snapshots antigos. Ela aumenta a
duplicação de condução e também precisa fechar o consumidor antigo. Um mutex
extra não deve ser acrescentado casualmente nem chamado de “mesma trava”.

## 4. R03 — recusa nesta tentativa não prova ausência da tentativa anterior

**Blocker de recuperação, confirmado pelo classificador.**

O sender atual marca rejected para 401/403/404 e outras recusas fora da classe
de unknown (`App.tsx:1438–1449`). `markRejected` elimina o snapshot e
`writeOrderTransaction` remove active (`public-order-transaction.ts:601–614/743–754`).
Portanto, simplesmente chamar os helpers atuais não resolve revogação depois
de timeout. `hasServerVerdict` descreve a resposta atual; não é prova universal
de que nenhuma execução prévia daquela UUID tenha ocorrido.

O novo protocolo deve distinguir pelo menos:

- Prepared com zero tentativas: recusa de admissão comprovadamente anterior a
  qualquer POST pode permitir revisão/descarte explícito.
- Attempts > 0/unknown: sessão revogada, QR indisponível, capability off,
  incompatibilidade de caller ou falha de contexto não autorizam apagar active.
- Replay com recibo autorizado: confirmar a mesma UUID e tombstone antes de
  navegar; recuperar sem SealedCard e sem reabrir Pix/3DS.
- Recusa de negócio: só terminalizar se o contrato demonstra que abrange o
  comando, incluindo a possibilidade de execução anterior. Caso contrário,
  conservar unknown e oferecer recuperação/reconciliação.

Antes de marcar a nova tentativa, preservar o estado anterior necessário a essa
decisão. Não usar attempts incrementado como prova de que um POST ocorreu.
`markAttempt` grava prepared e renova TTL (`:682–695`); contexto ausente deve
preferencialmente suspender antes de tentar o transporte. O motor de storage
continua igual; a regra nova de suspensão precisa ser explicitamente revisada.

## 5. R04 — autorização de recibo é diferente de admissão execute-only

**Blocker de segurança do contrato proposto.**

O kernel toma REPLAY antes de executePrecondition
(`services/api/src/domain-events/idempotency.service.ts:392–430`). É correto
evitar que uma capability desligada reinicie efeitos. Mas colocar toda a
validação de Bearer/QR/contextRef apenas na precondition deixa COMPLETED saltar
a autorização e receber tracking token. UUID, corpo conhecido e referências
explicitamente não autorizantes não podem virar credenciais de uma conta.

Definir dois predicados separados:

1. **Quem pode receber o recibo original?** Autoridade de leitura/replay,
   tenant/branch, identidade original e destino; aplicada mesmo em COMPLETED.
2. **Quem pode executar agora?** Sessão vigente, capability, QR ativo e
   atendimento aberto; aplicada somente quando o kernel executaria efeito.

Para conta, a referência identifica a conta; a autoridade continua sendo
Bearer válido daquela conta. A rotação do token não muda identidade. O resolver
de sessão existente (`customer/store-customer.guard.ts:95–151`) pode ser usado
sem confundir gate de login novo com acesso ao recibo permitido. Reautenticar a
mesma conta após timeout é caminho normal; conta apagada/login indisponível
sem tracking conhecido conserva pendência e demanda reconciliação real, não
uma rota anônima de busca por telefone.

Para TABLE, definir explicitamente o que autoriza ler um recibo com QR
rotacionado, ausente ou de outro atendimento. QR novo da mesma mesa não prova
automaticamente posse do atendimento anterior. Não basta dizer “replay não
confere QR”. Uma futura consulta read/replay-only deve devolver só o recibo
autorizado; não cair no create e nas fases de cartão/Pix. O create atual chama
`cobrarCartaoSeNecessario → emitirPixSeNecessario` após o kernel inclusive em
replay (`public-store.controller.ts:1330–1336`). Esse é o protocolo financeiro
existente, não uma implementação de consulta read-only.

## 6. R05 — contexto de mesa precisa sobreviver até o atendimento materializado

**Blocker de integridade a provar em PostgreSQL.**

`resolveTableAdmission` resolve QR/table e conta atendimentos OPEN, mas retorna
somente tableId/hash (`public-order.service.ts:2863–2902`). O ticket persiste
esses dois campos (`:1429–1430`), sem sessionId. O aceite escolhe a sessão OPEN
mais recente e recusa reabertura posterior a createdAt
(`public-order-inbox.service.ts:2771–2798`). Essa guarda já existe e não deve ser
descrita como ausente.

Contudo, validar tableContextRef uma vez antes da gravação não fixa o destino
se atendimento fechar/reabrir entre a validação e a criação do ticket: o novo
openedAt pode preceder createdAt e passar na guarda temporal. Essa corrida não
foi reproduzida nesta revisão. A proposta deve definir ponto de linearização,
lock/releitura e vínculo durável do atendimento original, cobrindo admissão,
ticket e aceite. Persistir uma referência/sessionId não financeiro fora do
bloco payment-columns é alternativa aditiva; não confiar só na UI nem só na
assinatura de um contexto que o aceite nunca lê.

Manter QR em sessionStorage 4 h por slug conforme D28; snapshot/journal recebem
somente identidade não autorizante. Em retry, nenhum parse/stringify do corpo
inteiro: a inserção efêmera preserva os bytes restantes. Mesa/atendimento
diferentes não são substituição de credencial; são mudança do comando.

TABLE continua sem online, cupom ou agendamento. `payment-intent:1286–1309`
exige prepay acima do piso quando REQUIRED, enquanto `:756–762` veda online na
mesa. Nessa combinação TABLE está indisponível; não alterar settings para
“corrigir” a campanha. Manter `changeLimitFor(store, 'PICKUP')` compatível com
o servidor `:1204–1206`, sem segunda fórmula.

## 7. R06 — conclusão e tombstones não conservam contexto

`markConfirmed` conserva somente token/status/total/agendamento, descartando
snapshot e modalidade (`public-order-transaction.ts:714–740`). A frase
“recuperação lê contexto do snapshot” vale para active; não vale para tombstone.
A proposta precisa declarar como resolve modalidade após confirmação/F5.

P/D deve chamar completePlacement existente com o mesmo significado de
submittedPayload: envio real permite charge/challenge; recuperação/tombstone
passa null. A função atual não serve de projeção TABLE, pois tracked.fulfillment
tem precedência (`App.tsx:1284–1314`). Tracking/serviceMode sob D30 será autoridade
para a mesa; se indisponível, mostrar recuperação neutra, sem inventar PICKUP,
liberar nova chave ou persistir QR/charge no tombstone. Não alargar a allowlist
congelada para guardar contexto “por conveniência”.

## 8. R07 — quote/conta e equivalência precisam de limites explícitos

O transporte de quote pode usar o callback já existente de QuoteMemory, fora
dos blocos de App. Mas sua memória atual indexa apenas PICKUP/DELIVERY
(`state/quote-session.ts:131–133/187–224`), não conta/contexto. Troca de conta
deve invalidar quote/benefício exibido e impedir resposta em voo de repor a
cotação anterior. Não reescrever um active para aplicar a conta nova. TABLE
precisa tipo/memória próprios ou separação explícita, pois o ternário atual
mapearia TABLE para DELIVERY.

Os ensaios diferenciais devem comparar guest/P-D equivalente com os mesmos
dados, controlando tempo/UUID/respostas; diferenças autorizadas: contexto,
Bearer e efeitos de conta/cupom efetivamente selecionados. Não comparar totais
de um benefício de conta com a ausência dele e chamar a diferença regressão.
Valor monetário confirmado, política, reserva e charge devem ser iguais para
entradas de negócio iguais. O backend continua autoridade do desconto.

## 9. O que requer decisão específica e o que pode prosseguir

A integração aditiva, explícita e equivalente não exige nova autorização
genérica. Pode-se detalhar DTOs/contextos, preparar provas e escrever módulos
fora dos freezes após fechar este contrato. Nenhuma dessas leituras autoriza
ativar capabilities antes de prova ou configurar externos antes da prontidão
acordada.

Se a alternativa escolhida exigir literalmente os quatro handlers atuais em
todo P/D, a extensão mínima seria: estratégia opcional de transporte em
sendFrozen; roteamento pelo snapshot **depois da releitura sob lock** em submit
e recoverOrder; suspensão de recusa de admissão após unknown; payload de conta
aditivo no builder. Isso altera blocos hasheados e comportamento de condução,
mesmo preservando matemática/provider. Exige diff concreto e decisão específica
sobre essa costura, antes de repinar qualquer hash; não apenas citar uma
proibição histórica. Nesta revisão não se recomenda fazê-lo sem necessidade,
enquanto a alternativa A2 aditiva puder ser demonstrada.

## 10. Critério de aceite da proposta revisada

- Explicar quais handlers conduzem cada classe guest/auth/TABLE e qual contrato
  impede caller incompatível de consumir active v5. Zero interceptação global.
- Tabela completa dos desfechos antes/depois de tentativa, separando recusa
  atual de resultado autoritativo do comando; nenhum auth/QR erro limpa unknown.
- Autoridade de replay separada de nova execução; contextRef nunca autoriza.
- Destino TABLE linearizado até aceite, com close/reopen entre etapas testado.
- Caso bundle anterior + aba v5 + mesmo storage, além de duas abas do candidato,
  provado em browser; protocolo/CORS/DTO preparados antes do frontend.
- Mesmo seal apenas no submit final, mesmo helper de inserção de cartão, sem
  cartão no replay, mesmas transições e mesmo endpoint financeiro.
- Conclusão P/D via função existente; TABLE usa autoridade de tracking; tombstone
  não recebe campos novos. D30 é janela do widening já implantado, não espera
  automática por uma tela nova nem substituto de compatibilidade do dispatcher.
- Freezes intactos e matriz diferencial/PG/browser executadas sobre árvore
  estável. Este parecer não rodou nenhum desses ensaios.

**Resultado:** revisão com blockers concretos de integração; candidato aditivo
viável para refinamento, sem pedido de aprovação baseado em formalismo. A
próxima entrega é o contrato executável de A2/admissão/replay e seus ensaios,
nunca declarar pagamento preservado somente porque os hashes continuam iguais.
