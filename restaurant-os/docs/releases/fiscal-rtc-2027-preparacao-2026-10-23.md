# NFC-e: preparação temporal de 2027 e pendências verificadas

Verificação em 23/10/2026. Escopo: NFC-e modelo 65, operações do MaWall.
Esta revisão prepara código e identifica dependências. **Não libera emissão de
2027, não é homologação Focus/SEFAZ e não autoriza deploy ou alteração de flags.**

## Correção da evidência anterior

O documento [de 21/10](fiscal-rtc-vigencia-2026-10-21.md) permanece um registro
histórico. Sua leitura da composição futura de `vItem`, baseada apenas na
NT 2025.002 v1.52, está superada pela **NT 2026.008 v1.00**, já publicada em
01/10/2026. A conclusão de que 2027 ainda não está implementado permanece válida.

A [NT 2026.008 v1.00 oficial](https://www.nfe.fazenda.gov.br/portal/exibirArquivo.aspx?conteudo=qAoMot6VyiY%3D),
páginas 4 e 6, determina que IBS/CBS e IS compõem `vProd` a partir de 2027.
Não devem ser somados novamente em `vNFTot`. Na página 9, as parcelas adicionais
de RTC e a exceção de 2025/26 da antiga VB01-10 estão riscadas. A conferência
incluiu extração textual e inspeção visual dessa página; texto extraído sozinho
preserva as linhas riscadas e pode produzir uma interpretação errada.

A nota remove UB16-10, cria `vUnComLiq`, `vProdLiq` e `vProdLiqTot`, e mantém
a obrigatoriedade dos valores líquidos como implementação futura. Quando
informados, devem respeitar I11c-20 e W01a-10/20. O grupo de ICMS previsto de
pagamento antecipado é vedado em NFC-e pela NB01-10; sua existência não habilita
esse cenário no modelo 65.

O [aviso ENCAT de 05/10/2026](https://dfe-portal.svrs.rs.gov.br/DFE/Avisos/2960)
adiou as NTs 2025.002 v1.52, 2026.007 v1.10 e 2026.008 v1.00 para
**26/10/2026 em homologação e 16/11/2026 em produção**. Essas datas de leiaute
são distintas da vigência tributária de 01/01/2027 e não demonstram suporte
do provedor nem autorização de uma nota.

## Fontes oficiais e o que já é determinístico

| Fonte consultada                                                                                                                                                                                                                 | Regra relevante                                                                                                                                | Consequência no código                                                                                                                                          |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [LC 214 consolidada, arts. 344 e 347](https://www2.camara.leg.br/legin/fed/leicom/2025/leicomplementar-214-16-janeiro-2025-796905-normaatualizada-pl.html)                                                                       | Em 2027/28, IBS estadual 0,05% e municipal 0,05%; CBS depende da fixação legal e da redução transitória de 0,1 ponto percentual, com exceções. | Registrar IBS do período; nunca transportar 0,9% de 2026 nem inventar a CBS. Não descontar novamente 0,1 ponto se a futura tabela já trouxer o valor aplicável. |
| [IT 2025.002 v1.70](https://www.nfe.fazenda.gov.br/portal/exibirArquivo.aspx?conteudo=h9o7idH%2BOcI%3D) e [tabela CBS publicada em 12/05/2026](https://www.nfe.fazenda.gov.br/portal/exibirArquivo.aspx?conteudo=LRksVAMl7nQ%3D) | CBS 2027/28 ainda indicada como aguardando legislação.                                                                                         | `cbs: null` no registro legal; entrada manual não remove o bloqueio.                                                                                            |
| [IT 2026.002 v1.00](https://www.nfe.fazenda.gov.br/portal/exibirArquivo.aspx?conteudo=p3diw3stE7w%3D)                                                                                                                            | Remete à tabela oficial de alíquotas CBS.                                                                                                      | A existência de campos e tabela não prova uma alíquota publicada para 2027.                                                                                     |
| [NT 2025.002 v1.52](https://www.nfe.fazenda.gov.br/portal/exibirArquivo.aspx?conteudo=HXPO8VLbh4o%3D), UB18-10, UB37-10 e UB56-20                                                                                                | Confirma IBS transitório e remete CBS à legislação/tabela; cronograma remete regras específicas de CRT 1/2/4 a nota futura.                    | Não aplicar automaticamente a matriz de CRT 3 ao Simples ou MEI.                                                                                                |
| [Receita Federal: transição](https://www.gov.br/receitafederal/pt-br/acesso-a-informacao/acoes-e-programas/reforma-tributaria-do-consumo/entenda)                                                                                | Extinção de PIS/Cofins na transição de 2027.                                                                                                   | O cálculo de emissão normal de 2027 não pode exigir ou deduzir automaticamente os parâmetros legados de 2026.                                                   |
| [NT 2026.008 v1.00](https://www.nfe.fazenda.gov.br/portal/exibirArquivo.aspx?conteudo=qAoMot6VyiY%3D)                                                                                                                            | RTC incluída em `vProd` a partir de 2027; não duplicar no total; UB16-10 removida.                                                             | Metadado `RTC_INCLUDED_IN_PRODUCT`; cálculo antigo bloqueado para o período novo.                                                                               |
| [Focus: referência dos campos](https://campos.focusnfe.com.br/nfe/NotaFiscalXML.html)                                                                                                                                            | Documenta `valor_total_item`/`vItem`, `valor_total`/`vNF` e `ibs_cbs_is_valor_total`/`vNFTot`.                                                 | Confirmar o contrato efetivo do modelo 65. A página consultada não continha `vProdLiq`; isso é lacuna documental, não prova de inexistência no serviço.         |

O Portal NF-e foi consultado diretamente. Os downloads atuais de NT 2025.002,
IT 2025.002 e tabela CBS conservaram os hashes da revisão de 21/10. A nova
NT 2026.008 tem SHA-256
`bc56e76ae5f3354f7ae636d87908840c5c685284f0f8f32bb29579f8124e44cd`.

## Implementado nesta preparação

- `fiscal-tax-period.ts` registra os períodos 2026 e 2027/28, percentuais nominais
  publicados, término de PIS/Cofins e representação dos totais. Não recebe
  sobrescritas de alíquota legal por API, variável de ambiente ou cadastro.
- A prontidão conserva versão, limite implementado e data civil, e acrescenta
  `periodId`, limites do período, `rates`, `contributions`, `totalComposition`
  e `blockers`. Conhecer IBS de 2027 não faz o período ficar suportado.
- `CBS_REFERENCE_RATE_PENDING` e `RTC_2027_REGIME_RULES_PENDING` indicam
  dependência normativa; `RTC_2027_CALCULATION_PENDING` indica implementação e
  validação MaWall. `RTC_PERIOD_NOT_IMPLEMENTED` impede projetar as alíquotas
  transitórias de 2027/28 para 2029.
- `fiscalTaxIssues` não pede PIS/Cofins de 2026 para resolver uma emissão de 2027. Confere IBS 0,05%/0,05% em CRT 3 tributado sem liberar CBS arbitrária.
  CST 410 não recebe pedido de alíquota CBS, mas continua dependente da revisão
  do cálculo e emissão do período.
- O calculador recebe obrigatoriamente data e UF; recusa contexto inválido e
  período bloqueado antes de produzir valores. O período é o dia civil da UF,
  igual ao usado em `dhEmi`, sem substituição por UTC quando a UF é inválida.
  O validador de catálogo mantém a opção sem data para compatibilidade; ela não
  é uma entrada válida para cálculo de uma emissão.
- A interface separa publicação oficial de trabalho MaWall, sem oferecer uma
  ação de cadastro que pretenda resolver essas dependências. O contrato antigo
  de API continua legível durante uma atualização gradual.
- Nenhuma migração de parâmetros, mudança de preço, solver de 2027, emissão no
  provedor ou alteração de flag foi realizada por esta preparação.

## Formação de preço: trabalho ainda necessário

O montador recebe o valor final já cobrado. A invariante é conservar esse valor,
os pagamentos e o troco; tributos não autorizam modificar a cobrança. Em 2027,
`vProd` já contém RTC. Somá-la outra vez a `vItem`, `vNF` ou `vNFTot` duplicaria
valores. Os totais devem ser compostos segundo os grupos efetivamente presentes,
com `vNFTot` igual à soma das participações dos itens no documento.

Uma implementação futura deve decompor o preço por item a partir de políticas
de base, redução e arredondamento juridicamente identificadas. Não basta usar
`preço / (1 + CBS + IBS)` de modo geral: ICMS/FCP, base reduzida, descontos,
acréscimos e exclusões específicas mudam essa relação. A
[Resposta à Consulta 32303 da SEFAZ-SP](https://www.fazenda.sp.gov.br/eCT/Consulta_Entrada/ConsultaRespostaDE.aspx?IDConsulta=32303)
trata a inclusão do IBS/CBS efetivamente devido na base do ICMS e distingue 2026. Essa orientação não foi generalizada para todas as UFs nesta revisão.

Pelos arts. 273–275 da LC 214, o tratamento de bares/restaurantes e redução de
40% não se aplica indistintamente a todo o cardápio. Bebidas alcoólicas e itens
de terceiros sem preparo têm exceções. A exclusão de gorjeta exige repasse
legal e limite de 15%; valores retidos pela plataforma têm regra própria.
`serviceFeeMode=OMIT` ou um desconto iFood não prova, por si só, esses requisitos.
O snapshot comercial não substitui evidência do enquadramento tributário.

Por isso, não foi exposto solver de produção com CBS fornecida livremente.
Ainda é necessário revisar e testar a matriz por operação/UF/CRT, incorporar
CBS oficial, confirmar campos e totais do provedor e executar homologação
autorizada. É trabalho parcial concreto, não suporte operacional a 2027.

## Configuração temporal e cálculo imutável

A implementação posterior à PR469 acrescenta revisões privadas e imutáveis do
cadastro por entidade, com ativações por filial, UF, CRT e operação `NFC_E_RETAIL`.
O intervalo de vigência decorre da ativação seguinte, sem editar um `validUntil`
histórico. Alterações no mesmo dia são ordenadas pela hora e sequência do banco.
O primeiro registro legado informa quando foi observado; não inventa uma
configuração para dias anteriores. Valores ausentes, herança e zero continuam
distintos, e os escritores manual, CSV e importação usam o mesmo protocolo.

Cada cálculo registra as revisões efetivamente utilizadas, a identidade do
emitente, a versão das regras, o período e o conteúdo sem `data_emissao`. Cada
claim prepara um dispatch imutável com os bytes enviados, hash e uma data nova.
A data não é renovada se isso atravessar o período ou alterar as regras do cálculo.
Uma consulta precede repetição de resultado incerto; mudança comercial, identidade
incerta ou falta de configuração exige revisão, preservando o estado fiscal real.
O [runbook de cálculo e reenvio](../runbooks/fiscal-immutable-dispatch.md) detalha
as diferenças entre nota nunca enviada, resposta incerta, legado e autorização.

Essa infraestrutura não implementa uma tela/API para agendar configuração futura,
não migra alíquotas e não libera 2027. Ainda faltam modelagem da opção de regime,
origem normativa e confirmação contábil próprias da matriz futura; CRT sozinho
não descreve eventual opção de recolhimento regular de IBS/CBS no Simples.
Não copiar CBS de 0,9%, inferir redução ou converter ausência em zero. Os resultados
da revisão e da atestação desse pacote devem acompanhar sua integração; a prova
da PR469 não cobre as alterações posteriores.

## Responsabilidades e critérios de conclusão

| Responsável          | Pendência concreta                                                                                                                                                                                       |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Autoridades fiscais  | Publicar CBS aplicável e orientações ainda pendentes por regime; acompanhar novas versões de NT/IT e tabelas.                                                                                            |
| MaWall               | Concluir validação e integração de revisão temporal/snapshot; implementar matriz e bases por UF/operação, decomposição do preço, configuração futura e contrato de totais; testar e atestar cada pacote. |
| Restaurante/contador | Confirmar enquadramento real de itens, benefícios, opção de regime, gorjetas e retenções. Não escolher uma CBS sem fonte legal para contornar o bloqueio.                                                |
| Focus/SEFAZ          | Disponibilizar e confirmar suporte ao leiaute/modelo 65 e permitir verificar o XML e a autorização em homologação, quando autorizado.                                                                    |

Antes da liberação: conferir fontes de novo; provar soma de itens/totais/pagamentos
com desconto, acréscimos, gorjeta/entrega, cortesia e troco; cobrir centavos nas
fronteiras de arredondamento e múltiplos tratamentos no mesmo documento; testar
virada por UF e repetição; validar XML do provedor e autorização pertinente.
Testes locais e fonte normativa não equivalem a homologação ou produção.

## Evidência local

Os testes desta revisão exercitam a matriz temporal, cálculo legado, contexto
inválido, prontidão e apresentação dos bloqueios em pt-BR/en-US. Os resultados
de execução e a atestação do conjunto devem acompanhar o recibo da integração.

Execuções locais desta subetapa:

- `pnpm --filter api test:unit --runTestsByPath` com `fiscal-tax-period`,
  `fiscal-tax-rules`, `nfce-tax`, `fiscal-readiness.service`, `fiscal-rejection`
  e `nfce-payload`: **6 suítes, 162 testes aprovados**.
- `node --test src/lib/fiscal-panel.behavior.test.mjs src/lib/fiscal-view.test.mjs
src/lib/fiscal-locale.behavior.test.mjs` em `apps/web`: **94 testes aprovados**.
- `git diff --check`: sem erros de whitespace.

Não foi executado um novo gate completo por esta subetapa nem feita chamada de
emissão à Focus/SEFAZ.
