# Suboperadores do MaWall

> Lista de 25/09/2026, lida do código (`services/api/src`) e do
> [inventário](../lgpd-inventario-dados-pessoais.md#6-o-que-sai-do-sistema-subprocessadores-no-caminho-do-dado-pessoal).
> Ela é a "lista publicada" da cláusula 6 do
> [contrato de operador](./contrato-de-operador.md): incluir ou trocar um
> fornecedor que recebe dado pessoal exige aviso com 15 dias de antecedência.

## Quem recebe dado pessoal

| Fornecedor       | Para quê                                                                                                           | Dado pessoal que passa                                                                                                                                             | Onde no código                                                                                               | Região                                                                               | Estado em produção                                                                                                                                                                                                                                                                                  |
| ---------------- | ------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Railway**      | Hospedagem da API, dos workers, do banco Postgres, do Redis e do broker                                            | Todos os dados do sistema (é onde o banco mora)                                                                                                                    | `deploy/railway/*`                                                                                           | Estados Unidos (`sfo`) pelo inventário de 23/09/2026; confirmar no painel do projeto | em uso                                                                                                                                                                                                                                                                                              |
| **Cloudflare**   | DNS, CDN e proteção do domínio; armazenamento R2 (mídia, instalador, backups); Workers (vigia externo)             | Tráfego do site e do app em trânsito; backups do banco; fotos e arquivos enviados                                                                                  | `media/r2-storage.adapter.ts`, backups                                                                       | global (rede da Cloudflare)                                                          | em uso                                                                                                                                                                                                                                                                                              |
| **Mercado Pago** | Pagamentos (Pix, cartão, maquininha Point), estornos e cobrança da assinatura                                      | Valor, referência do pedido e dados de cobrança do pagador                                                                                                         | `payments/mercadopago*.ts`, `commercial/mercadopago-billing-charge.provider.ts`                              | Brasil (empresa nacional; conferir nos termos onde o dado é processado)              | em uso                                                                                                                                                                                                                                                                                              |
| **iFood**        | Pedidos do marketplace, no piloto                                                                                  | Os dados que o pedido do iFood traz: nome e documento (CPF/CNPJ) do cliente, localizador do telefone, endereço de entrega, nome e foto do entregador               | `integrations/adapters/ifood.adapter.ts`                                                                     | Brasil (empresa nacional)                                                            | em uso a partir do piloto                                                                                                                                                                                                                                                                           |
| **Mapbox**       | Achar a coordenada de um endereço e calcular rota de entrega                                                       | Endereço digitado (rua, número, bairro, cidade)                                                                                                                    | `delivery/geocoding-provider.ts`, `public-store/public-geocoding.service.ts`, `delivery/routing-provider.ts` | Estados Unidos                                                                       | em uso ("ativo, com conta e contrato", inventário de 29/08)                                                                                                                                                                                                                                         |
| **ViaCEP**       | Completar o endereço a partir do CEP no link público                                                               | Só o CEP                                                                                                                                                           | `public-store/brazilian-address.ts`                                                                          | Brasil                                                                               | em uso no link público                                                                                                                                                                                                                                                                              |
| **OpenAI**       | Em retirada desde 09/10/2026 (o Claude passou a ser o provedor principal no código)                                | Fatos operacionais minimizados, se um dia for religada                                                                                                             | `core-ai/providers/openai/*`                                                                                 | Estados Unidos                                                                       | **desligado em produção**: o preflight recusa `AI_PROVIDER=openai` e `OPENAI_API_KEY`; conferido em 25/09/2026 (captura do dono + inventário de 23/09)                                                                                                                                              |
| **Anthropic**    | IA do MaWall (Sinapse) — **provedor principal no código desde 09/10/2026** (Claude), no modo `AI_MODE` do ambiente | Fatos operacionais minimizados. Pela regra do baseline, sem telefone, e-mail, documento nem endereço completo; texto livre passa pela redação de PII antes de sair | `core-ai/providers/anthropic/*`                                                                              | Estados Unidos                                                                       | **liberado em produção em 09/10/2026 por decisão do dono**: o preflight só aceita com `AI_PRODUCTION_APPROVED_PROVIDER=anthropic`, e cada conta liga a IA em Recursos (`AI_LLM_ENABLED`). O aviso de 15 dias desta lista (cláusula 6) fica com o dono; confirmar as variáveis no próximo inventário |
| **Resend**       | E-mail transacional (convite, recuperação de senha, fatura)                                                        | Nome e e-mail do destinatário e o conteúdo da mensagem                                                                                                             | `mail/resend.mailer.ts`                                                                                      | Estados Unidos                                                                       | **não confirmado**: o dono não viu `MAIL_ENABLED` na Railway em 25/09/2026; o inventário de 23/09 lista o nome no serviço `api`; o default do código é `false` (`env.schema.ts:860`); tratado como **desligado** até a leitura do valor                                                             |
| **Nuvem Fiscal** | Espelho somente leitura de documentos em sandbox                                                                                             | Dados da nota: comprador, quando informado, e itens                                                                                                                | `integrations/adapters/nuvem-fiscal.adapter.ts`                                                              | Brasil                                                                               | desligado por padrão (`NUVEM_FISCAL_ENABLED`)                                                                                                                                                                                                                                                       |
| **Focus NFe** | Cadastro de emitentes, emissão NFC-e, consulta, cancelamento, inutilização e envio de DANFE solicitado pelo operador | Dados do emitente, certificado A1/senha/CSC no cadastro, itens e CPF/CNPJ opcional; e-mail do destinatário somente no envio solicitado | `fiscal/emission/focus-nfe.client.ts` | Confirmar contrato e localização efetiva de processamento | Implementado no código. Conexão e consulta cadastral verificadas em 17/10/2026; nenhuma emissão real ou ativação em produção comprovada nesta entrega. Tokens de empresa só em memória privada. |

## Quem **não** recebe dado pessoal (e por quê)

- **OpenStreetMap / Nominatim público:** cortado em 29/08/2026 (decisão D-4 do
  inventário). O endereço só sai para um Nominatim **próprio**, declarado em
  `NOMINATIM_URL`.
- **Observabilidade:** a pilha de métricas e traços roda na própria
  infraestrutura, e os traços usam lista de atributos permitidos, sem corpo,
  cookie nem cabeçalho de autorização (baseline, regras de minimização).
- **GitHub:** guarda o código-fonte, sem dado de cliente.

## Transferência internacional

Railway (`sfo`, Estados Unidos, pelo inventário de 23/09), Cloudflare e Mapbox
processam dados fora do Brasil; a Anthropic (Claude) passa a processar os
fatos minimizados da IA nos Estados Unidos a partir de 09/10/2026, para as
contas que ligarem a IA; a OpenAI segue desligada e Resend está tratado como
desligado até a leitura de `MAIL_ENABLED`. Para cada um, registrar o mecanismo do art. 33
da LGPD. O preferencial são as cláusulas-padrão da ANPD (Resolução CD/ANPD nº
19/2024), anexadas ao contrato ou aos termos de cada fornecedor. A decisão é
jurídica e está no [README](./README.md#o-que-ainda-fica-em-aberto-e-não-trava-o-piloto).

## O que o dono confirma

1. **Região do projeto na Railway:** Settings do projeto → Region. **Pendente
   no painel**; até lá vale `sfo` (Estados Unidos) do
   [inventário de 23/09/2026](../releases/evidence/railway-inventory-close-five-2026-09-23.json).
2. **E-mail transacional ligado?** `MAIL_ENABLED` e `MAIL_PROVIDER` no serviço
   `api`. **Pendente**: em 25/09/2026 o dono disse não ter visto a variável;
   tratado como desligado. Se a leitura confirmar `false`, a linha da Resend
   passa a "desligado" com a data; se for `true`, a Resend recebe dado pessoal
   e entra na transferência internacional.
3. **IA ligada em produção?** **Conferido em 25/09/2026**: `AI_MODE=read-only`
   (captura do dono), sem `AI_PROVIDER` nem chave de provedor no inventário; o
   motor é o determinístico e nenhum dado sai para provedor externo.
   **Mudou em 09/10/2026**: o dono liberou o Claude (Anthropic) em produção
   com `AI_PRODUCTION_APPROVED_PROVIDER=anthropic` e aplicou as variáveis no
   serviço `intelligent-charm`. Cada conta ainda liga a IA em Recursos. O
   aviso de 15 dias da cláusula 6 é do dono; confira as variáveis no próximo
   inventário.
   **Disponível desde 10/10/2026, desligado até o dono trocar**: com
   `AI_MODE=confirm` a Sinapse também PREPARA ações (prato novo com ficha
   técnica, preço, configuração) que só acontecem quando a pessoa confirma.
   Não muda o que vai ao Claude: os mesmos dados do cardápio, estoque e
   configuração que ela já lia. A mudança é feita pelos serviços das telas,
   com a permissão de quem confirmou, e fica na auditoria
   (`ai.chat_action.executed`). Detalhes em
   [ai-confirm-mode-2026-10-10.md](../releases/ai-confirm-mode-2026-10-10.md).
   **Pesquisa na web, desde 11/10/2026**: quando a pessoa liga "Pesquisar na
   web" numa pergunta, a Sinapse pode mandar ao Claude uma CONSULTA curta para
   a busca da Anthropic (que usa um provedor de busca dela). A consulta é
   escrita pelo modelo a partir de dados já minimizados (sem nome, telefone,
   documento nem endereço de cliente) e passa de novo pela redação de PII
   antes de sair; a região vai só como país e fuso. Volta o texto da página
   citada, que é tratado como dado de terceiros. Custo: US$ 10 a cada 1.000
   buscas, além dos tokens. `AI_WEB_SEARCH=off` desliga para todos. Detalhes
   em [sinapse-nova-2026-10-11.md](../releases/sinapse-nova-2026-10-11.md).
   **Tudo ativado, desde 12/10/2026 (decisão do dono)**: a pesquisa na web
   começa ligada em toda pergunta (a pessoa desliga no globo), e a Sinapse
   pesquisa só quando a pergunta é sobre fora do restaurante. Junto com o país
   e o fuso, vão a **cidade e a UF da filial** (ex.: "Curitiba - PR"), tiradas
   do endereço cadastrado em Configurações: para "onde comprar", "concorrência
   na região" e "analise meu local" voltarem com resultado local. Sai só a
   cidade e a UF, que são dado da empresa e não de pessoa: rua, número,
   bairro e CEP nunca saem, e quando o endereço não deixa claro qual parte é a
   cidade, não sai nada (`core-ai/chat/branch-region.ts`). A mesma cidade entra
   no contexto da pergunta ("Cidade da filial"). O `AI_MODE` de produção passou
   a `confirm` no mesmo dia: a Sinapse prepara as ações e uma pessoa confirma
   cada uma.

Cada confirmação leva a data em que foi lida; relato do dono é relato, leitura
do painel é leitura. Registro da noite de 25/09:
[owner-reports-evening-2026-09-25.md](../releases/evidence/owner-reports-evening-2026-09-25.md).
