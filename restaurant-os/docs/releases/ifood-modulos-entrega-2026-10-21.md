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
  Alterações em massa de preço de produtos e preço/status de complementos
  mantêm resultado individual e concorrência limitada. Os quatro PATCH
  dedicados continuam responsáveis por preço/status no parceiro.
- **Cadastro e fila:** preço/status local e comando de propagação são gravados
  na mesma transação. Se a fila falhar, o cadastro também volta ao estado
  anterior; o envio ao parceiro acontece depois do commit.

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

`IFOOD_MANAGEMENT_ENABLED` nasce desligado. Acesso produtivo combina a liberação
de execução, o grant válido do módulo e as permissões do operador. A allowlist
confere método, caminho e loja antes de enviar. `IFOOD_ORDERS_ENABLED` mantém
sua função anterior; financeiro, logística e webhook não são liberados pelo
novo gate. O console permite preparar evidências antes de ligar o tráfego.

A central exibe somente os módulos de gestão quando o pacote amplo está
fechado. Não monta os painéis nem dispara leituras de financeiro, webhooks ou
saúde ampla nesse modo. Publicar catálogo continua exigindo as permissões de
cardápio, além da autorização da integração.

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

Nenhuma chamada de escrita foi feita em loja real, nenhuma flag produtiva foi
ativada e nenhum deploy foi executado nesta entrega. Ainda é necessário executar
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

As páginas de Review descrevem códigos diferentes para algumas recusas; o
sistema preserva o resultado do parceiro, sem tratar todo 409/422 como resposta
já enviada. O teste com limite 100 é um cenário negativo, pois o limite normal
documentado é 50.
