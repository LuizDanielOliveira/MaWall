# Parâmetros tributários e prontidão da NFC-e

Referência desta implementação: 21/10/2026. Testes locais de cálculo, persistência e transporte simulado não equivalem a autorização ou homologação Focus/SEFAZ.

## Cadastro

O contador confirma o enquadramento e os parâmetros por categoria ou produto. Não há alíquotas preenchidas automaticamente. A migração `20261021010000_fiscal_tax_parameters` é aditiva: colunas novas anuláveis, sem alterar códigos existentes nem inventar parâmetros.

Os percentuais são **pontos percentuais** em texto: `18.0000` significa 18%, `0.1000` significa 0,1%. Tela e CSV aceitam vírgula decimal; a API persiste quatro casas, sem arredondar entrada com precisão maior. Zero informado é diferente de parâmetro ausente.

A herança continua por campo: valor próprio prevalece, nulo no produto volta a herdar da categoria. Ao alterar um CST, revisar também parâmetros herdados: mudar para isenção não deve conservar uma alíquota cobrada por engano. Taxas de serviço/entrega/resíduos no modo ITEM usam os mesmos campos em `nonProductLineCodes`.

| Campos | Significado |
| --- | --- |
| `icmsRate`, `icmsBaseReduction` | Alíquota própria e redução da base de ICMS |
| `fcpRate`, `fcpBaseReduction` | FCP e sua redução de base, independente da redução de ICMS |
| `icmsBenefitCode` | cBenef confirmado para UF/CST, quando aplicável |
| `pisCst`, `pisRate`, `cofinsCst`, `cofinsRate` | CST e alíquotas das contribuições |
| `pisCofinsBaseMode` | Base confirmada: GROSS, NET_OF_ICMS ou NET_OF_ICMS_FCP |
| `cstIbsCbs`, `cClassTrib` | Situação e classificação oficiais compatíveis com NFC-e |
| `ibsUfRate`, `ibsMunRate`, `cbsRate` | Alíquotas nominais explicitamente informadas |
| `ibsReduction`, `cbsReduction` | Reduções de alíquota compatíveis com cClassTrib |

## Matriz implementada

| Regime/grupo | Suporte e limites |
| --- | --- |
| CRT1, Simples | CSOSN102/103/300/400/500; 900 com ICMS próprio e FCP zero. 103/400/900 dependem também da aceitação da UF. |
| CRT4, MEI | Somente CSOSN102/300 e CFOP5102 para modelo65 (N12a-81/N12a-91). |
| CRT2, excesso de sublimite | CST normal do ICMS; não é automaticamente regime normal de PIS/COFINS. Grupos federais são opcionais e explícitos. |
| CRT3, normal | CST00/20/40/41/60/90; 90 depende da UF. PIS/COFINS e classificação IBS/CBS exigidos. |
| ICMS próprio 00/20/90/900 | Base e valor calculados. CST20 exige redução explícita. FCP exige decisão explícita, inclusive zero; FCP positivo em 20/90 exige sua própria redução de base. |
| PIS/COFINS | 01/02/49/99 por percentual, com base escolhida; 04/06/07/08/09 sem grupo de valores. Quantidade (03) e ST (05) são bloqueados, não convertidos em outro CST. |
| IBS/CBS, CRT3 | CST000, 200 e 410, somente classificações com `indNFCe=true` na tabela oficial capturada. Grupos adicionais não implementados são bloqueados. |

CSOSN101/201/202/203 e CST10/30/50/51/70 não são liberados apenas porque existem alíquotas: não pertencem à matriz NFC-e suportada. CST61/combustíveis monofásicos, ISSQN, IPI, importação, crédito presumido, tributação regular adicional, diferimento e grupos de estorno/monofasia estão fora deste modelo de venda.

CFOP ordinários: 5101/5102/5103/5104/5115/5910; CST60/CSOSN500: 5405/5910. As exceções 5949 dependem conjuntamente da UF e do código: RS/ES com90/900; SP/AM com40/900. CE5405 com90/900 é aceito; não há suporte genérico a outros CFOP. A permissão técnica não escolhe a natureza da operação nem substitui a confirmação contábil e a regra estadual. CEST informado é validado; a regra nacional N23-10 de obrigatoriedade para ST é do modelo55, não é aplicada indiscriminadamente ao modelo65.

O cadastro de cBenef não contém a tabela de benefícios de cada UF. Conferência de sua vigência, exigência/compatibilidade, ICMS efetivo em operações ST e demais exigências estaduais continua no enquadramento e na homologação específica. Não tratar ausência de bloqueio local como certificação legal de todas as operações.

## Cálculo e período RTC

1. Descontos e despesas da conta são rateados por item em centavos, pelo maior resto, antes dos tributos.
2. ICMS próprio usa o líquido do item e sua redução de base; FCP usa sua base confirmada.
3. PIS/COFINS usam a base explicitamente selecionada.
4. Em 2026, a base IBS/CBS segue UB16-10: líquido do item menos ICMS próprio, FCP e PIS/COFINS calculados. Os demais tributos/grupos que alterariam esta fórmula estão fora do modelo suportado.
5. As alíquotas nominais gerais de 2026 são validadas: IBS UF0,1%, município0%, CBS0,9%. Não são usadas como valores implícitos; exceções geográficas de CBS exigem suporte específico.
6. CST200 exige reduções iguais às da classificação oficial. Exemplo de teste, sem sugestão de enquadramento: 200047 (bares/restaurantes) tem redução40% e alíquotas efetivas0,06%/0%/0,54%.
7. Cálculos usam inteiros BigInt, arredondamento de metade para cima e texto decimal. Base negativa ou quantia fora do intervalo seguro bloqueia a emissão.
8. Em 2026 IBS/CBS não são adicionados ao valor cobrado da nota. A Focus totaliza os grupos a partir dos itens.

**Limite temporal explícito:** o motor implementa a transição RTC2026. A partir de 01/01/2027, pela data civil da UF, prontidão e emissão bloqueiam com `TAX_RULES_YEAR_UNSUPPORTED` (responsabilidade MaWall). É necessário atualizar a matriz de alíquotas, tratamento do Simples e composição dos totais antes de liberar 2027. Alterar alíquotas no cadastro não remove esse bloqueio.

## Antes de ativar

1. Confirmar emitente, ambiente, certificado, CSC/empresa/token no provedor e armazenamento privado de XML.
2. Revisar códigos, campos herdados, parâmetros e modos das taxas com o contador; importar o CSV e resolver `taxIssues`. Não trocar enquadramento apenas para eliminar uma recusa.
3. Para combinação não suportada, solicitar suporte do produto; não omitir o grupo tributário nem escolher outro CST para contornar a limitação.
4. Executar homologação representativa na UF: venda normal/ST, descontos, taxas conforme modos usados, pagamentos reais do estabelecimento, destinatário e entrega, cancelamento, reenvio idempotente e DANFE/XML. Conferir no XML bases, alíquotas, valores e totais calculados com o contador.
5. Guardar a prova de autorização/XML da mesma filial/CNPJ. Só então avaliar ativação de produção; deploy do código, cadastro e ativação são etapas distintas.

## Fontes oficiais verificadas

- [Focus: emitir NFC-e](https://doc.focusnfe.com.br/reference/emitir_nfce.md) e [schema completo de campos](https://campos.focusnfe.com.br/nfe/NotaFiscalXML.html).
- [Focus: tributos e totalização](https://doc.focusnfe.com.br/docs/os-tributos.md) e [grupos ICMS](https://doc.focusnfe.com.br/docs/icms-imposto-sobre-circulacao-de-mercadorias-e-servicos.md).
- [MOC7, leiaute e regras](https://dfe-portal.svrs.rs.gov.br/NFE/DownloadArquivoEstatico/?sistema=NFE&tipoArquivo=1&nomeArquivo=moc7-anexo-i-leiaute-e-rv.pdf).
- [NT2026.002v1.11](https://dfe-portal.svrs.rs.gov.br/NFE/DownloadArquivoEstatico/?sistema=NFE&tipoArquivo=3&nomeArquivo=NT_2026.002_v1.11_DANFE_Simpl_Tp2_Emi_Offline_Autoriz_Alerta.pdf): I08-150, N12-30/34/40/44, N12a-20/30/34/40/44/81/91.
- [NT2023.003v1.40](https://dfe-portal.svrs.rs.gov.br/NFE/DownloadArquivoEstatico/?sistema=NFE&tipoArquivo=3&nomeArquivo=NT_2023.003_v1.40_CFOP_NFCe.pdf): exceções regionais, incluindo ES e AM.
- [NT2025.002v1.52 RTC](https://dfe-portal.svrs.rs.gov.br/NFE/DownloadArquivoEstatico/?sistema=NFE&tipoArquivo=3&nomeArquivo=NT_2025.002_v1.52_RTC_NF-e_IBS_CBS_IS.pdf): UB16-10, UB18-10, UB37-10, UB56-10, reduções e exceção de totalização2025/2026.
- [Tabela cClassTrib SVRS](https://dfe-portal.svrs.rs.gov.br/DFE/TabelaClassificacaoTributaria): snapshot dos códigos permitidos para NFC-e em `fiscal-ibs-cbs-classification.ts`, com hash da fonte e datas de vigência.
