# Suboperadores do MaWall

> Lista de 25/09/2026, lida do código (`services/api/src`) e do
> [inventário](../lgpd-inventario-dados-pessoais.md#6-o-que-sai-do-sistema-subprocessadores-no-caminho-do-dado-pessoal).
> Ela é a "lista publicada" da cláusula 6 do
> [contrato de operador](./contrato-de-operador.md): incluir ou trocar um
> fornecedor que recebe dado pessoal exige aviso com 15 dias de antecedência.

## Quem recebe dado pessoal

| Fornecedor       | Para quê                                                                                               | Dado pessoal que passa                                                                                                                               | Onde no código                                                                                               | Região                                                                  | Estado em produção                                          |
| ---------------- | ------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------- | ----------------------------------------------------------- |
| **Railway**      | Hospedagem da API, dos workers, do banco Postgres, do Redis e do broker                                | Todos os dados do sistema (é onde o banco mora)                                                                                                      | `deploy/railway/*`                                                                                           | `[confirmar: região do projeto]`                                        | em uso                                                      |
| **Cloudflare**   | DNS, CDN e proteção do domínio; armazenamento R2 (mídia, instalador, backups); Workers (vigia externo) | Tráfego do site e do app em trânsito; backups do banco; fotos e arquivos enviados                                                                    | `media/r2-storage.adapter.ts`, backups                                                                       | global (rede da Cloudflare)                                             | em uso                                                      |
| **Mercado Pago** | Pagamentos (Pix, cartão, maquininha Point), estornos e cobrança da assinatura                          | Valor, referência do pedido e dados de cobrança do pagador                                                                                           | `payments/mercadopago*.ts`, `commercial/mercadopago-billing-charge.provider.ts`                              | Brasil (empresa nacional; conferir nos termos onde o dado é processado) | em uso                                                      |
| **iFood**        | Pedidos do marketplace, no piloto                                                                      | Os dados que o pedido do iFood traz: nome e documento (CPF/CNPJ) do cliente, localizador do telefone, endereço de entrega, nome e foto do entregador | `integrations/adapters/ifood.adapter.ts`                                                                     | Brasil (empresa nacional)                                               | em uso a partir do piloto                                   |
| **Mapbox**       | Achar a coordenada de um endereço e calcular rota de entrega                                           | Endereço digitado (rua, número, bairro, cidade)                                                                                                      | `delivery/geocoding-provider.ts`, `public-store/public-geocoding.service.ts`, `delivery/routing-provider.ts` | Estados Unidos                                                          | em uso ("ativo, com conta e contrato", inventário de 29/08) |
| **ViaCEP**       | Completar o endereço a partir do CEP no link público                                                   | Só o CEP                                                                                                                                             | `public-store/brazilian-address.ts`                                                                          | Brasil                                                                  | em uso no link público                                      |
| **OpenAI**       | IA do MaWall (Sinapse), no modo `AI_MODE` do ambiente                                                  | Fatos operacionais minimizados. Pela regra do baseline, sem telefone, e-mail, documento nem endereço completo                                        | `core-ai/providers/openai/*`                                                                                 | Estados Unidos                                                          | `[confirmar: IA ligada]`                                    |
| **Anthropic**    | IA de contingência, só com `AI_ANTHROPIC_ROLLBACK_ENABLED`                                             | Os mesmos fatos minimizados                                                                                                                          | `core-ai/providers/anthropic/*`                                                                              | Estados Unidos                                                          | desligado por padrão                                        |
| **Resend**       | E-mail transacional (convite, recuperação de senha, fatura)                                            | Nome e e-mail do destinatário e o conteúdo da mensagem                                                                                               | `mail/resend.mailer.ts`                                                                                      | Estados Unidos                                                          | `[confirmar: MAIL_ENABLED]`                                 |
| **Nuvem Fiscal** | Emissão de nota fiscal                                                                                 | Dados da nota: comprador, quando informado, e itens                                                                                                  | `integrations/adapters/nuvem-fiscal.adapter.ts`                                                              | Brasil                                                                  | desligado por padrão (`NUVEM_FISCAL_ENABLED`)               |

## Quem **não** recebe dado pessoal (e por quê)

- **OpenStreetMap / Nominatim público:** cortado em 29/08/2026 (decisão D-4 do
  inventário). O endereço só sai para um Nominatim **próprio**, declarado em
  `NOMINATIM_URL`.
- **Observabilidade:** a pilha de métricas e traços roda na própria
  infraestrutura, e os traços usam lista de atributos permitidos, sem corpo,
  cookie nem cabeçalho de autorização (baseline, regras de minimização).
- **GitHub:** guarda o código-fonte, sem dado de cliente.

## Transferência internacional

Railway (conforme a região), Cloudflare, Mapbox, OpenAI, Anthropic e Resend
processam dados fora do Brasil. Para cada um, registrar o mecanismo do art. 33
da LGPD. O preferencial são as cláusulas-padrão da ANPD (Resolução CD/ANPD nº
19/2024), anexadas ao contrato ou aos termos de cada fornecedor. A decisão é
jurídica e está no [README](./README.md#o-que-ainda-fica-em-aberto-e-não-trava-o-piloto).

## O que o dono confirma

1. **Região do projeto na Railway:** Settings do projeto → Region.
2. **E-mail transacional ligado?** `MAIL_ENABLED` e `MAIL_PROVIDER` no serviço
   `api`. Se estiver desligado, a linha da Resend passa a "desligado".
3. **IA ligada em produção?** `AI_MODE` e `OPENAI_API_KEY` no serviço `api`.
   Se estiver ligada, confira também `OPENAI_STORE_RESPONSES=false`, para o
   provedor não guardar as respostas.

Depois de confirmar, troque os `[confirmar: …]` pelo valor e registre a data.
