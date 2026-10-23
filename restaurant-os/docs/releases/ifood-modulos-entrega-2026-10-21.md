# Merchant, Review e Catalog — entrega de código

Esta entrega sucede a [auditoria inicial](ifood-merchant-review-catalog-audit-2026-10-21.md)
da base `0e8b6ce`. O pedido posterior do dono autorizou concluir os três módulos,
testar e integrar na main, **sem deploy**. Shipping e Analytics não fazem parte
desse escopo. Esta entrega não constitui aprovação pelo iFood.

## Caminhos concluídos

- **Merchant:** navegação por todas as páginas de lojas, retorno após erro e
  troca de tamanho; detalhes preservam descrição, endereço/coordenadas, ticket
  médio, exclusividade e criação quando fornecidos. Operações aceitam canais
  com nome e estado habilitado, sem converter `false` em ausência. Os fluxos
  existentes de status, criar/listar/remover pausa e editar horários permanecem.
- **Review:** consulta ao parceiro com datas, paginação e limite explícito;
  detalhe por ID externo e apresentação dos campos retornados. O cenário de
  limite 100 chega ao parceiro e mostra sua recusa — não é silenciosamente
  reduzido a 50. Respostas normais respeitam o estado respondível; cenários
  negativos exigem confirmação explícita e mantêm o erro do parceiro distinto
  de sucesso. A tentativa é registrada antes do envio; falha ou resultado
  incerto não provocam repetição cega. A seleção é limitada à filial autenticada.
- **Catalog:** imagens de complementos percorrem upload, identidade, cache,
  comparação e publicação. Opções compartilhadas reutilizam o upload válido.
  A edição em massa de produtos usa uma transação por lote de até 100 IDs,
  com preço/status local e fila confirmados juntos. Os comandos carregam uma
  identidade de lote gerada no servidor. O envio agrupa somente itens da mesma
  conexão, loja, revisão e operação em um PATCH, e acompanha o resultado de cada
  recurso. Complementos mantêm resultado individual e concorrência limitada.
  Os quatro PATCH dedicados continuam responsáveis por preço/status no parceiro.
- **Cadastro e fila:** preço/status local e comando de propagação são gravados
  na mesma transação. Se a fila falhar, o cadastro também volta ao estado
  anterior; o envio ao parceiro acontece depois do commit.

## Resultado incerto de catálogo

Preço, pausa e retomada de produtos e complementos preservam o recibo do
parceiro. Uma resposta incerta interrompe o reenvio automático: com identificador
de lote, o worker consulta o resultado por GET; sem confirmação definitiva, uma
alteração posterior do mesmo recurso permanece bloqueada. Outros recursos podem
continuar. A proteção também considera comandos da mesma loja anteriores à
troca de credenciais e comandos legados que podem ter sido enviados antes de um
reinício. Complementos continuam usando operações individuais.

Quando não é possível obter a conclusão automática, a aba Catálogo mostra a
pendência. Um operador com `settings.manage` e `product.manage`, após confirmação
de MFA, pode registrar evidência e justificativa de que a operação terminou no
parceiro, indicando se foi aplicada. O preço atual, isoladamente, não demonstra
que um processamento remoto terminou. Essa decisão encerra o comando local
sem reenviá-lo; recibo, erro anterior, autor e evidência permanecem no histórico.
O comando, a ocorrência de reconciliação e a auditoria são atualizados juntos,
com proteção contra decisões concorrentes ou baseadas em uma tela desatualizada.
Esse fluxo está disponível também quando apenas a gestão iFood está habilitada.

A publicação estrutural por `PUT /items` também tem um comando persistido,
`PUBLISH_CATALOG_ITEM`, introduzido pela migração
`20261022190000_catalog_publication_receipt`. A reserva do produto e dos
complementos compartilhados, junto com seus comandos PATCH dependentes, ocorre
antes da chamada externa. A fila usa a sequência de inserção e bloqueio da
conexão para ordenar operações concorrentes; o instante de início de uma
transação não determina qual alteração é anterior.

O PUT mantém preço e disponibilidade observados dos recursos já existentes;
os PATCH dedicados aplicam as mudanças comerciais previstas. Pausas existentes
de grupos e complementos são preservadas na publicação geral. A ação explícita
de sincronizar disponibilidade de um complemento reaplica o estado local sem
alterar seu cadastro, com as mesmas permissões, fila e autorizações produtivas.
Ela não transforma uma atualização local sem mudanças em escrita automática.

O recibo da publicação é preservado antes de consultar o lote. Se o parceiro
não enumerar todos os subrecursos, somente um lote explicitamente concluído,
sem falha, pode ser confirmado por uma leitura nova que corresponda à projeção
enviada. Campos ausentes ou inválidos não viram prova por normalização. A
listagem do parceiro pode reindexar a sequência, portanto essa leitura não
certifica a ordenação visual. Enquanto o resultado for incerto, não se repete
o PUT nem se liberam seus dependentes. Uma recusa definitiva cancela somente
os dependentes ainda não enviados; uma resolução manual exige as evidências
descritas acima. A interface diferencia publicação concluída, comandos realmente
na fila, publicação parcial e resultado desconhecido.

A migração adiciona um valor de enum, sem reescrever os comandos antigos. O
ensaio de recuperação verifica os recibos e bloqueios com o código atual; um
smoke de leitura da API anterior não certifica que um worker anterior consegue
consumir os novos recibos. A atualização e eventual rollback dos workers devem
respeitar essa diferença antes de liberar publicações produtivas.

## Autorização de produção

A migração `20261021170000_ifood_module_production_grants` atribui `ORDERS` aos
grants históricos. Ela **não** cria autorizações de Merchant, Review ou Catalog.
Cada novo grant registra módulo, aplicativo, loja, filial, revisão, validade e
evidências próprios. Renovar ou revogar um módulo não concede outro.

A unicidade passa a ser por conexão e módulo, em uma transação, preservando os
grants antigos. Os módulos de gestão usam uma identidade HMAC distinta; o HMAC
histórico de Orders permanece idêntico. Assim, um worker da versão anterior,
cuja consulta ainda não filtra o módulo, não aceita um grant de gestão como
autorização de pedidos durante atualização gradual ou rollback.

`IFOOD_MANAGEMENT_ENABLED` permanece desligado quando ausente. Acesso produtivo combina a liberação
de execução, o grant válido do módulo e as permissões do operador. A allowlist
confere método, caminho e loja antes de enviar. `IFOOD_ORDERS_ENABLED` mantém
sua função anterior; financeiro, logística e webhook não são liberados pelo
novo gate. O console permite preparar evidências antes de ligar o tráfego.

Em 22/10, o dono autorizou ligar a gestão em todos os serviços que a utilizam.
`IFOOD_MANAGEMENT_ENABLED=true` foi configurada e relida nos cinco serviços de
produção que executam preflight, usando `--skip-deploys`. O inventário e os perfis
de release exigem esse valor. A leitura confirmou cinco valores verdadeiros e
nenhuma operação de deploy. Essa configuração será consumida na publicação
posterior; não comprova que o runtime antigo já usa o novo código. Os grants
de Merchant, Review e Catalog continuam independentes e não são emitidos por
essa alteração. Orders e as integrações genéricas conservam seus bloqueios.
O perfil de sandbox integral permanece bloqueado até concluir suas outras provas.

A central exibe somente os módulos de gestão quando o pacote amplo está
fechado. Não monta os painéis nem dispara leituras de financeiro, webhooks ou
saúde ampla nesse modo. Publicar catálogo continua exigindo as permissões de
cardápio, além da autorização da integração.

## Ordem dos comandos de pedido entre processadores

O claim do ciclo de vida do pedido verifica o predecessor do mesmo pedido,
loja e conexão em uma transação curta. O bloqueio termina antes da chamada
HTTP. Um preparo ainda em andamento, com nova tentativa adiada ou resultado
não confirmado impede que outro processador envie o despacho seguinte. A
ordenação continua sendo a do diário (`createdAt`, com desempate por
`sequence`); não são criadas etapas que nunca foram solicitadas.

A eleição retira os sucessores bloqueados antes de limitar o lote, incluindo
predecessores de revisões antigas da conexão. Assim, pedidos independentes
continuam avançando. Cancelamento e confirmação de recebimento de eventos
mantêm seus fluxos próprios; as barreiras de publicação de catálogo não são
substituídas por esse controle.

Uma tentativa interrompida durante o envio não volta automaticamente para a
fila quando a política do comando exige confirmação. O claim vencido passa a
falha com resultado desconhecido, preservando o bloqueio do sucessor até a
reconciliação. Somente os tipos declarados seguros para repetição, como o ACK
dos eventos, podem ser reenfileirados automaticamente por esse mecanismo.

Um evento confirmado de pedido pronto ou despachado pode satisfazer a intenção
de preparo que já foi ultrapassada no parceiro. O recibo registra a origem
`partner-event`, sem alegar que o POST local provocou o resultado. Essa prova
também prevalece sobre uma resposta tardia da tentativa em andamento. Falha,
timeout ou rejeição, isoladamente, não são confirmação e não autorizam um
novo envio cego. A interpretação se apoia nos [eventos oficiais do
iFood](https://developer.ifood.com.br/en-US/docs/food/guides/modules/order/events)
e no [fluxo de pedidos](https://developer.ifood.com.br/en-US/docs/food/guides/modules/order/workflow).

## Evidência e limites

Foram executados testes de serviço, adaptador, controller e comportamento React
com fronteiras externas simuladas. PostgreSQL descartável cobre concorrência de
respostas, isolamento, pausa e atomicidade de cadastro/fila. Os logs completos
ficam em `artifacts/fiscal-completion-20261021/`; o recibo do gate do commit exato
em `docs/releases/evidence/gate/` é a evidência da validação integral, quando
presente. Este texto não substitui esse recibo.

As provas específicas aprovadas incluem 298 testes de API, 80 de interface e
3 de PostgreSQL para Catalog; 121 de API/inventários, 27 do adaptador, 20 de
interface e 5 de PostgreSQL para Review; e 5 de PostgreSQL para grants por
módulo, incluindo concorrência, revogação isolada e a consulta da versão
anterior. As contagens são de execuções específicas e não devem ser somadas ao
gate geral como se fossem casos distintos.

O fechamento de 22/10 também verificou o lote real de catálogo: 13 cenários
de PostgreSQL, 192 testes unitários e 435 de regressão; os casos incluem claim
atômico entre workers, preservação de ordem, envio após commit, resultado por
recurso e avanço além de comandos bloqueados na primeira página. A edição local
de produtos e a prontidão fiscal passaram em 45 testes unitários e 12 cenários
de PostgreSQL; a interface de lote, em 9 testes. Os perfis e a leitura de grants
por módulo passaram em 153 testes de contrato. Esses números descrevem rodadas
específicas, com sobreposição, e não substituem o gate integral do candidato.

A revisão posterior dos resultados incertos passou em 551 testes de adaptador,
fila e sincronização, mais 97 de journal e política de produção. Os 19 cenários
de PostgreSQL do lote cobrem também recuperação de comandos e ordem entre
revisões. A resolução manual passou em 45 testes unitários e de inventário,
13 cenários de PostgreSQL, incluindo disputa simultânea contra a confirmação
automática e formulário aberto durante consultas inconclusivas; seu formulário
passou em 5 testes de comportamento. A rodada conjunta dos dois fluxos de
PostgreSQL terminou com 32 cenários aprovados.
O cache de catálogo não decide que um comando já enfileirado foi aplicado: uma
resolução feita em outro worker não pode ser ignorada por um snapshot antigo.

A revisão da progressão dos pedidos reproduziu, antes da correção, a
ultrapassagem entre processadores, a ultrapassagem durante o intervalo de nova
tentativa e o reenvio de uma tentativa interrompida. Depois do ajuste, passaram
292 testes em seis suítes unitárias e 49 testes em quatro suítes PostgreSQL.
Estas incluem 13 cenários novos, o piloto completo por polling, o lote de
catálogo e a recuperação do diário. Há provas de fila cheia, revisão antiga,
cancelamento independente, rollback, confirmação do parceiro durante o envio,
resposta tardia e recuperação segura de ACK. O transporte externo continua
simulado; essas provas não substituem a homologação do iFood nem a atestação
integral do commit.

O [ensaio local do schema 336](evidence/recovery-schema336-local-2026-10-22T22-44-41-077Z-summary.json)
terminou `VERIFIED` sobre o código `92b5771b`, comparado a `66a5e170` (schema 335).
Backup, verificação profunda, restauração dos dois esquemas, quatro leituras de
API e reaplicação da migração passaram. Os cinco comandos da fixture de catálogo
foram restaurados com o mesmo hash: os dois dependentes e os dois sucessores
continuaram bloqueados pelo recibo incerto, mesmo após a troca de revisão da
conexão, e um recurso independente permaneceu livre. Foram executados os
predicados compilados do código atual em transação somente de leitura. Isso não
certifica replay de worker, compatibilidade do enum com worker antigo, término
no parceiro ou recuperação de infraestrutura e dados produtivos.

Nenhuma chamada de escrita foi feita em loja real e nenhum deploy foi executado
nesta entrega. A configuração produtiva de gestão foi habilitada por autorização
do dono, preservando os grants por módulo. Ainda é necessário executar
os cenários com aplicativo/merchant autorizados em homologação, conferir o
reflexo no Portal do Parceiro e produzir os vídeos e logs solicitados pelo iFood.
Credenciais, evidências da aprovação e autorização da loja não são dados que o
MaWall pode inventar. A aprovação externa e a operação após publicação devem
ser verificadas separadamente do código e dos testes locais.

Referências conferidas para os contratos:

- [Merchant — critérios oficiais](https://developer.ifood.com.br/en-US/docs/food/guides/modules/merchant/homologacao)
- [Merchant — endpoints oficiais](https://developer.ifood.com.br/en-US/docs/food/guides/modules/merchant/endpoints)
- [Review — homologação](https://developer.ifood.com.br/en-US/docs/guides/modules/review/homologation/)
- [Review — erros](https://developer.ifood.com.br/es-CO/docs/guides/modules/review/errors)
- [Catalog — cenários e formato de lote](https://developer.ifood.com.br/en-US/docs/food/guides/modules/catalog/guides/common-patterns)
- [Catalog — homologação](https://developer.ifood.com.br/en-US/docs/food/guides/modules/catalog/homologation)

As páginas de Review descrevem códigos diferentes para algumas recusas; o
sistema preserva o resultado do parceiro, sem tratar todo 409/422 como resposta
já enviada. O teste com limite 100 é um cenário negativo, pois o limite normal
documentado é 50.

O lote de itens segue os exemplos oficiais de `PATCH /items/price` (`prices`
com `productId`) e `PATCH /items/status` (`items` com `id`). A referência também
descreve outro contrato em `/products/price` e `/products/status`; não há troca
automática entre os dois após uma resposta incerta. A confirmação no ambiente
do parceiro permanece necessária antes da liberação produtiva.
