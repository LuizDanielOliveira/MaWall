-- Onda R1 da Loja App v5, correcao m3 da revisao de seguranca (02/10/2026).
-- SO DADOS, idempotente: nenhuma coluna, tipo ou constraint muda.
--
-- O QUE CORRIGE. A trava D5 (o opt-in de novidades so e UTILIZAVEL com o
-- telefone provado) passou a gravar `marketingOptInUsable` no espelho do CRM
-- (`Customer.preferences`). Os espelhos criados ANTES dela — contas da loja de
-- 29/09 (producao) ate o deploy da R1 — carregam `marketingOptIn: true` SEM a
-- chave. Hoje nenhuma campanha le o CRM, e o leitor unico
-- (`marketingUsableFromPreferences`) ja trata chave ausente como "nao pode";
-- esta linha fecha o lado do DADO, para o registro nao depender de quem le.
--
-- POR QUE `false` PARA TODOS, e nao a prova de cada conta: o espelho antigo nao
-- guarda de qual conta veio de forma barata de ligar aqui, e "nao utilizavel"
-- e o lado conservador da LGPD (art. 7, I, e art. 8). A proxima vez que a
-- pessoa mexer na caixa de novidades, o espelho e regravado com a prova certa
-- (`mirrorCustomerAccountContacts`).
--
-- So linhas de origem da loja e SO quando a chave nao existe: rodar duas vezes
-- nao muda nada, e nenhum valor ja gravado pela R1 e sobrescrito.
UPDATE "Customer"
SET "preferences" = "preferences" || '{"marketingOptInUsable": false}'::jsonb
WHERE "preferences" IS NOT NULL
  AND jsonb_typeof("preferences") = 'object'
  AND "preferences"->>'source' IN ('PUBLIC_CUSTOMER_PASSWORD', 'PUBLIC_CUSTOMER_ACCOUNT')
  AND NOT ("preferences" ? 'marketingOptInUsable');
