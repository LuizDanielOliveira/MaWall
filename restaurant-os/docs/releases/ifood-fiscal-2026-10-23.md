# Emissão fiscal dos pedidos iFood

Esta entrega acrescenta a NFC-e para vendas iFood materializadas no MaWall. Não faz deploy, não habilita emissão e não altera credenciais, matriz de autoridade ou concessões de produção.

## Comportamento

- A ingestão preserva um retrato fiscal versionado dos dados originais do pedido. A leitura exige a mesma loja, filial, conexão, pedido e checksum do registro comprometido.
- A nota usa os produtos e complementos conferidos contra a conta. Desconto da loja reduz a venda; patrocínio do iFood é pagamento separado. O repasse líquido e a comissão não substituem a base fiscal da venda.
- Taxa de serviço identificada integralmente como receita do iFood e frete executado pelo iFood ficam fora da venda da loja. Frete da própria loja segue a configuração fiscal da filial. A retirada dessas parcelas reconcilia os pagamentos sem alterar a conta original.
- Pagamento online com cartão ou Pix exige os dados fiscais de autorização e instituição de pagamento. O CNPJ comercial do intermediador não é usado como credenciadora por suposição.
- Pedidos integralmente patrocinados pelo iFood podem ter conta do consumidor com saldo zero e nota positiva. Não se cria um recebimento fictício de valor zero nem se altera o caixa.
- Entrega fica devida no despacho comprovado, inclusive pelo diário de comandos do parceiro quando não existe entrega local. Retirada fica devida no fechamento da conta. A varredura fiscal existente reconcilia essas vendas.
- A entrega sem documento do destinatário aparece no alerta de CPF/CNPJ pendente. Informar o documento permite continuar com a mesma conta.
- O envio exige conexão ativa/degradada e autoridade fiscal explícita no modo de gestão do MaWall. A decisão de autoridade deve anteceder a materialização e a venda. Alterar essa responsabilidade não emite retroativamente vendas de outro sistema.
- Os limites globais de emissão, ambiente e ativação por filial permanecem em vigor. Notas em processamento continuam sendo consultadas antes de qualquer decisão de reenvio.

## Recusas que precisam de conferência

Pedidos antigos sem retrato fiscal, responsabilidade fiscal alterada, valores ou produtos divergentes, patrocínios não reconhecidos, taxas sem responsabilidade comprovada, estornos e dados de pagamento ausentes não são enviados com valores inventados. A nota mostra um motivo estruturado para correção e nova análise. A integração não busca dados históricos externos nem emite documento real durante os testes.

## Ativação e comprovação externa

Publicar o último commit não habilita automaticamente a nota. Ainda são necessários perfil e códigos fiscais revisados pelo contador, certificado/CSC, credencial da empresa no provedor, autoridade fiscal da conexão, concessões de produção e homologação aplicáveis. A aprovação de uma chamada simulada não substitui autorização na Focus/SEFAZ, nem a homologação dos módulos iFood.

As regras de 2027 e seus impedimentos oficiais estão em [Preparação RTC 2027](fiscal-rtc-2027-preparacao-2026-10-23.md). Não há promessa de liberação operacional de 2027 enquanto faltarem definição oficial e validação do cálculo correspondente.

## Fontes

- [iFood: detalhes de pedidos](https://developer.ifood.com.br/en-US/docs/food/guides/modules/order/details).
- [iFood: responsabilidade pelas taxas](https://blog-parceiros.ifood.com.br/taxas-ifood/).
- [iFood: nota fiscal e frete](https://blog-parceiros.ifood.com.br/nota-fiscal-ifood/comment-page-4/).
- [Focus: campos fiscais](https://campos.focusnfe.com.br/nfe/NotaFiscalXML.html).

As evidências de testes e o commit atestado constam na atestação local que acompanha a PR. Nenhuma autorização externa de emissão é alegada por este documento.
