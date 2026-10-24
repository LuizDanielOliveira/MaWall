# Cálculo fiscal e reenvio após resposta incerta

Cada documento novo guarda uma revisão privada do cálculo, vinculada às revisões
de cadastro observadas no envio, à identidade do emitente, à versão das regras e
ao período tributário. O hash dos fatos comerciais detecta alteração de valores,
pagamentos, estornos, destinatário ou evidência do iFood. O progresso PAID para
SETTLED, isoladamente, não altera esse hash.

Cada claim de envio cria um dispatch imutável, mesmo quando a tentativa devolvida
por erro anterior à rede é reutilizada. Ele contém os bytes JSON e seu SHA-256. A
existência do dispatch comprova a preparação; o resultado da tentativa/consulta
é que informa se o provedor recebeu ou autorizou a nota. A
única atualização automática do conteúdo da nota é `data_emissao`, correspondente
ao novo envio. A revisão de cálculo permanece a mesma. O banco verifica que o
corpo do dispatch, retirando essa data, corresponde à revisão referenciada.

O claim relê elegibilidade e fatos sob as travas da conta, mesa/pedido/entrega,
cadastro fiscal e documento, nessa ordem. O registro do dispatch, o claim da
tentativa e o evento SUBMITTED pertencem à mesma transação. HTTP acontece somente
depois do commit. Se o dispatch envelhecer mais de 60 segundos, o relógio recuar
ou o período/versão tributária mudar, o envio não ocorre. A regra que bloqueia
emissão de 2027 continua ativa; nenhum parâmetro de 2026 libera esse período.

Depois de timeout, a consulta ao provedor sempre precede qualquer reenvio. Uma
autorização encontrada encerra a recuperação sem POST, mesmo se a venda foi
cancelada ou estornada depois. Ausência e rejeição temporária são resultados
distintos, nunca confundidos com uma autorização ou processamento pendente.

## Bloqueios que exigem revisão

Esses bloqueios retornam `REVIEW_REQUIRED`. A rota de reemissão responde HTTP 409
com `code`, `outcome`, `documentId` e `message`, preservando o estado fiscal real
da nota. Depois do bloqueio, SWEEP continua conciliando notas PROCESSING cuja
identidade original está comprovada, mas não faz outro POST automaticamente.
Uma alteração posterior no cadastro não elimina
essa intervenção. `FISCAL_DISPATCH_EXPIRED` é diferente: o envio ainda não saiu,
a tentativa volta a PENDING e pode ganhar um dispatch com hora nova.

- `FISCAL_SNAPSHOT_SALE_CHANGED`: os fatos comerciais mudaram. Conferir a situação
  na Focus/SEFAZ e resolver cancelamento/estorno antes de nova emissão. SWEEP não
  recalcula a nota silenciosamente. REISSUE explícito cria outra revisão somente
  no mesmo documento/ref e com identidade do emitente preservada.
- `FISCAL_SNAPSHOT_PERIOD_CHANGED`: virou o período ou a versão das regras mudou.
  Não reutilizar cálculo antigo nem ajustar data para ultrapassar a validação.
- `FISCAL_SNAPSHOT_ISSUER_CHANGED`: companhia Focus, CNPJ, ambiente ou contexto do
  emitente mudou. Consultas usam a identidade persistida da revisão original;
  outra credencial não prova que a nota original deixou de existir.
- `FISCAL_SNAPSHOT_INVALID`: versão, hash ou formato da revisão está inválido.
  Preservar a evidência e investigar integridade; não reconstruir a revisão com
  o catálogo atual e não editar os hashes para fazer o envio passar.
- `FISCAL_SNAPSHOT_CONFIGURATION_UNAVAILABLE`: não há cadastro fiscal válido
  para a data/contexto solicitado. Corrigir a configuração antes de REISSUE.
- `FISCAL_SNAPSHOT_LEGACY_REVIEW`: há indício de envio anterior, mas não existe
  revisão que comprove identidade e cálculo originais. Não há backfill automático.

Na lista do dia e na conta, apenas SALE_CHANGED e CONFIGURATION_UNAVAILABLE
oferecem a ação de revisar e emitir de novo. A confirmação aparece antes da
requisição; cancelar não envia nada. Confirmar mantém todas as validações no
servidor, incluindo consulta da nota PROCESSING e releitura da venda sob trava.
Uma nova recusa mantém a revisão visível. Os demais bloqueios não oferecem esse
atalho e também são recusados pela API, mesmo com REISSUE explícito.

## Documento legado sem prova do emitente original

O registro antigo guarda referência e ambiente, mas não a companhia Focus e o
CNPJ usados no envio. Um 404 obtido com o cadastro atual não prova ausência na
companhia original. Tanto SWEEP quanto REISSUE permanecem sem POST nesse caso.

O operador deve levantar no provedor, com o responsável fiscal, a companhia/CNPJ,
ambiente e referência originais, além de XML/protocolo se houve autorização.
Guardar essa evidência no atendimento, sem tokens, certificado ou CSC. Se a nota
existe, restaurar o vínculo correto do emitente por seu fluxo administrativo e
reconciliar a autorização; o reenvio não substitui a reconciliação. Se não existe,
a aprovação de uma recuperação exige prova de identidade e ausência no provedor
original. Não há endpoint de exceção para cadastrar essa prova nesta entrega:
o suporte deve manter o bloqueio até uma recuperação auditada ser implementada.
Não executar SQL para marcar a nota como nunca enviada nem criar outra referência
para contornar esse bloqueio. Esse limite é explícito e não equivale a homologação.

Documentos PENDING sem SUBMITTED e sem qualquer indício de tentativa despachada
podem receber seu primeiro snapshot, porque não se está reconstruindo um envio.

Para recuperar XML ou cancelar uma nota legada já autorizada, existe uma prova
mais restrita: a chave original deve estar persistida, ser de NFC-e e identificar
um CNPJ válido. A consulta nova ao provedor deve devolver exatamente essa chave,
no mesmo ambiente e referência. A identidade do documento é conferida novamente
sob trava antes de registrar a evidência de conciliação no diário privado.
Ausência, chave diferente ou resposta incompleta impedem a operação. Essa prova
não autoriza REISSUE nem cria retrospectivamente uma revisão de cálculo.
Cancelamento continua respeitando confirmação, permissões e o prazo original
da nota, mesmo quando o cadastro atual mudou de UF.

## Privacidade e migração

As quatro tabelas novas são append-only e isoladas por tenant/filial. Referências
ao cadastro de produtos/categorias são preservadas mesmo após remoção da entidade.
As listagens fiscais e eventos públicos não incluem os snapshots nem bytes de
envio. CPF/endereço necessários à nota permanecem em evidência privada, seguindo
a política fiscal já existente: COMMERCIAL_LEDGER, ARCHIVE_ONLY, 1.825 dias; não é
um prazo jurídico novo nem uma rotina de exclusão automática.

A migração é expansiva e não altera documentos antigos. Antes do primeiro uso,
um rollback pode deixar as tabelas vazias. Depois do primeiro snapshot, não voltar
a um binário que recalcula automaticamente reenvios com dados atuais.
