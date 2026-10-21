# NFC-e: vigência da matriz tributária e transição de 2027

Verificação em 21/10/2026. Escopo: NFC-e modelo 65 do MaWall, no conjunto de
CST/CSOSN, classificações e operações implementado. Não constitui homologação
na Focus/SEFAZ, nem habilita emissão ou altera flags de produção.

## Resultado

As regras implementadas cobrem o período de 2026. **Não há suporte
implementado para emissão a partir de 01/01/2027.** Esse limite exige manutenção
do MaWall; preencher CNPJ, certificado ou alíquotas no cadastro não o elimina.

O código agora informa a versão `nfce-rtc-2026-v1`, a data civil consultada e o
limite `2026-12-31` na prontidão. No último trimestre, a tela avisa da atualização
necessária, sem bloquear a ativação ou notas do período coberto. Na virada civil
da UF, a emissão é recusada antes de avaliar campos de itens e a prontidão deixa
de indicar `ENABLED`. O cadastro e a habilitação persistida são preservados.
Uma matriz expirada também deixa de solicitar parâmetros tributários de 2026
como se fossem uma correção a cargo do contador para uma nota de 2027.

## Evidência oficial e limite da implementação

O [Portal Nacional da NF-e — notas técnicas](https://www.nfe.fazenda.gov.br/portal/listaConteudo.aspx?tipoConteudo=04BIflQt1aY%3D)
listava a NT 2025.002 v1.52, publicada em 01/10/2026, na consulta desta revisão.
A [NT 2025.002 v1.52](https://www.nfe.fazenda.gov.br/portal/exibirArquivo.aspx?conteudo=HXPO8VLbh4o%3D)
define IBS estadual e municipal de 0,05% em 2027/28 (UB18-10, UB37-10), remete
a CBS à alíquota vigente (UB56-20) e altera a composição de `vItem` após 2026
(VB01-10). O cronograma ainda remete as orientações de CRT 1, 2 e 4 a publicação
futura. Essas partes não podem ser substituídas por uma alíquota presumida.

O [IT 2025.002 v1.70](https://www.nfe.fazenda.gov.br/portal/exibirArquivo.aspx?conteudo=h9o7idH%2BOcI%3D),
também publicado em 01/10/2026, mantém CBS de 2027/28 pendente de legislação.
O [IT 2026.002 v1.00](https://www.nfe.fazenda.gov.br/portal/exibirArquivo.aspx?conteudo=p3diw3stE7w%3D)
aponta a tabela de alíquotas publicada na seção Diversos. Na
[tabela CBS de 12/05/2026](https://www.nfe.fazenda.gov.br/portal/exibirArquivo.aspx?conteudo=LRksVAMl7nQ%3D)
baixada nesta revisão, a linha de 2026 contém 0,9% e a de 2027 contém
“aguarda legislação”. A existência da tabela não é evidência de uma alíquota
2027 liberada.

A [documentação do provedor Focus](https://focusnfe.com.br/guides/reforma-tributaria/)
confirma campos IBS/CBS na API, mas a disponibilidade de campos não substitui
a definição da alíquota, o cálculo, a formação de preço ou a homologação.

Os arquivos consultados foram preservados localmente em
`artifacts/fiscal-completion-20261021/`, sem credenciais:

| Arquivo                   | SHA-256                                                            |
| ------------------------- | ------------------------------------------------------------------ |
| `nt2025-002-v152.pdf`     | `54ed893327040a20a4a3c0562d342953542a1dc98e55d73dbe607d6c13d3d416` |
| `it2025-002-v170.pdf`     | `cbf61d15fce46101df9c17737a68fc577b058b3b81c0d9b78382f831ed56d83f` |
| `it2026-002-v100.pdf`     | `80a40a1a5fac20f0e798467eab4e5a3a68732211e5db850469a64bac75fd07ca` |
| `cbs-rates-20260512.xlsx` | `33f17aa3322de841c7cb7bd469a2785d34cea34fadd0571e18bd8f7c88872f3b` |

## Trabalho necessário antes de liberar 2027

1. Atualizar a matriz para a legislação e os layouts publicados, incluindo
   a alíquota CBS vigente e a opção/regra aplicável a cada regime. Validar
   novamente a tabela de classificação e suas datas de vigência.
2. Implementar a composição de preço, item, total e pagamento do novo período.
   O montador atual recebe o total final já cobrado da conta; simplesmente
   acrescentar IBS/CBS ao total da NFC-e mudaria o valor sem mudar o pagamento.
   A preservação desse contrato exige uma atualização explícita, com testes de
   descontos, serviço, entrega e arredondamento em centavos.
3. Validar a migração dos parâmetros existentes, os campos do provedor e as
   operações efetivamente suportadas. Só então mudar o limite de vigência,
   executar a atestação e homologar os cenários pertinentes.

Nenhuma dessas etapas foi marcada como concluída por esta revisão. O bloqueio
não é resolvido por deploy ou por documentação; deve permanecer até a evolução
de código e a validação do novo período.

## Verificação local

- Regras, prontidão, payload e cálculo: 4 suítes, 112 testes aprovados.
- Cobertura da mudança: CRT 1/2/3/4; aviso antecipado; ativação permitida em
  2026; bloqueio anterior à validação de itens em 2027; virada civil de SP,
  MT e AC; filial já habilitada; códigos e valores do período atual preservados.
- Interface e editor: 67 testes aprovados. O painel montado em pt-BR/en-US confirma as datas, a responsabilidade
  MaWall, ausência de ação de cadastro para resolver vigência e distinção entre
  aviso antecipado e bloqueio efetivo. O contrato aceita API antiga sem os
  novos metadados durante a atualização.
- Typecheck da API aprovado. O typecheck separado da interface foi interrompido
  para reduzir a pressão de memória do computador; sua verificação integral
  pertence ao gate de integração, não aos 67 testes de componentes acima.
- Sem chamada ao emissor fiscal, autorização de NFC-e real ou mudança de
  produção. A atestação integral da revisão é executada na integração principal.
