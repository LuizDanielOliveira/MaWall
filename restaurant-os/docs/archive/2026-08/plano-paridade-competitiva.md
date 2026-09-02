# Plano de paridade competitiva — Restaurant OS × BeeFood

> **HISTÓRICO** — baseline declarado: 28/07/2026, 206 capacidades. Superado, como fonte de ESTADO do programa, por [`docs/program/README.md`](../../program/README.md). Continua válido como contexto e evidência. Índice completo: [`docs/archive/README.md`](../README.md).

> **Status:** superado como fonte de DECISÃO por [`plano-paridade-consolidado.md`](./plano-paridade-consolidado.md) (v2.0, 28/07/2026).
> Continua sendo a fonte de EVIDÊNCIA: é o único registro linha a linha das 206 capacidades, e a
> v2.0 depende dele para reconciliar os totais em `AUD-REG-001`. Não apagar antes desse registry existir.

> Auditoria: 28/07/2026 · 206 capacidades verificadas contra o código, com citação de arquivo
> Método: 10 agentes auditaram, 10 agentes refutaram adversarialmente cada "já existe"
> Origem do alvo: página pública do BeeFood (produtos, integrações, delivery, presencial)

## 0. O número

| estado | quantas | o que significa |
| --- | ---: | --- |
| **COMPLETO** | 27 (13%) | existe, está ligado numa tela e funciona fim-a-fim |
| **PARCIAL** | 51 (25%) | existe modelo/serviço/rota, falta ligação, tela ou fluxo |
| **ESQUELETO** | 39 (19%) | existe só o nome: enum órfão, adapter que nunca rodou, rota que sempre falha |
| **AUSENTE** | 89 (43%) | não existe nada |

**128 capacidades faltam.** Delas, **67 dependem de terceiro** — credenciamento, homologação,
conta de parceiro, certificado. Essas não respondem a esforço de engenharia.

Peso relativo do que falta (P=1, M=3, G=8, GG=20): **978 pontos**, sendo 22 itens GG.

### A distinção que mais importa

`ESQUELETO` não é "quase pronto". São 39 lugares onde o sistema **parece** ter a capacidade
e não tem. Três exemplos verificados, porque eles mudam a leitura do resto:

1. **A integração iFood não pode nem ser criada pela tela.** `apps/web/src/lib/integration-ui.js:15`
   envia sempre `mode: SHADOW_READ_ONLY`; `ifood.adapter.ts:57` declara `READ_ONLY`;
   `integration-connections.service.ts:266` lança `INTEGRATION_MODE_NOT_ALLOWED`. Não existe
   caminho executável. E `test()` — único jeito de a conexão sair de `DRAFT` — faz um GET real
   em `merchant-api.ifood.com.br`, então sem credencial o código nunca rodou uma vez.

2. **Nenhum pedido de marketplace vira pedido.** `integration-sync.service.ts:1027` só grava em
   `integrationExternalRecord`; a única materialização (`:1546`) começa com
   `if (entry.record.entityType !== FISCAL_DOCUMENT) continue`. O pedido do iFood seria um JSON
   espelhado, nunca um `Order`.

3. **O webhook de entrada é 400 garantido em produção.** A rota existe
   (`integration-provider-webhook.controller.ts:30`), mas exige assinatura HMAC **nossa**, que
   nenhum marketplace produz; e o único adapter com `handleWebhook` é o fixture, que
   `integrations.module.ts:88` **exclui em produção**.

Isso não é crítica ao trabalho anterior — a arquitetura de integração é boa e foi escrita para
ser segura por padrão. É que ela nunca encontrou um provedor real.

---

## 1. O que você tem que o BeeFood não anuncia

Não é pouco, e é o que sustenta preço:

| capacidade | onde | por que importa |
| --- | --- | --- |
| **Event sourcing + projeções + Kafka** | `domain-events/` (24 arq.), `projections/` | reconstrói estado, audita qualquer divergência, replay |
| **Sinapse / IA operacional** | `core-ai/` (72 arq.), `brain/` | recomendação → ação → **outcome medido**, não chat |
| **Impact Cockpit** | `impact/` | mede o ROI da própria IA com qualidade de evidência |
| **Isolamento multi-tenant com gate de CI** | `check:tenant-isolation` (125 modelos) | vazamento entre restaurantes é impossível por construção |
| **Torre de controle de alertas** | `operational-alerts/` | prioridade explicável, responsável, adiamento, motivo |
| **MFA/TOTP + step-up + RBAC granular** | `auth/` | exigido por rede/franquia; a maioria dos PDVs não tem |
| **Partner API + webhooks de saída** | `partner-api/` (16 arq.) | o BeeFood *consome* integrações; você pode *ser* uma |
| **Mapa do salão editável** | `floor-maps/` | |
| **Forense, retenção, LGPD** | `forensics/`, `data-retention/` | |
| **Observabilidade OTel/Prometheus/Tempo** | `observability/`, `deploy/observability/` | |
| **Simulador de operação** | `simulator/` | |
| **Carteira do caixa + resolução de contas** | `cash-registers/` | entregue nesta semana; nenhum concorrente tem |

O BeeFood vende **amplitude** (muitos canais). Você tem **profundidade** (correção, auditoria,
inteligência). São teses diferentes, e a sua é mais difícil de copiar.

---

## 2. A tensão que você precisa decidir antes de executar

`docs/plano-mestre-execucao-2026.md`, escrito em julho, diz textualmente:

> A suíte completa — fiscal, TEF, offline, hardware, marketplaces e canais de cliente —
> permanece como opção. Ela só deve ser escolhida após um **gate explícito**, quando houver:
> retenção e ROI comprovados nos pilotos; demanda repetida por substituição do PDV; capital e
> equipe para certificação, suporte e contingência; parceiro fiscal/adquirente.
>
> **Não executar simultaneamente a estratégia de control plane e a construção integral de um
> novo PDV fiscal.**

Pedir "tudo do BeeFood" é abrir esse gate. O plano abaixo assume que você abriu — mas o
sequenciamento foi desenhado para que **você possa parar em qualquer onda** e ainda ter um
produto coerente. Cada onda termina num estado vendável.

O que o gate custa, em uma frase: **fiscal e TEF sozinhos somam 219 pontos de esforço e 22
dependências de terceiro.** São dois projetos com prazo que engenharia não controla.

---

## 3. As dez frentes, por quanto falta

| frente | falta | pontos | com terceiro | leitura |
| --- | ---: | ---: | ---: | --- |
| Marketplaces | 19/20 | 139 | 14 | quase tudo por fazer; é o coração do BeeFood |
| Fiscal | 16/20 | 127 | 14 | homologação, não engenharia |
| Fidelidade/Marketing | 18/22 | 116 | 7 | barato por item, muitos itens |
| Estoque/Produção | 15/40 | 107 | 1 | **sua base é forte**; falta profundidade |
| Pagamentos | 11/15 | 92 | 8 | Pix online é o desbloqueador |
| Plataforma/SaaS | 11/26 | 87 | 7 | falta o funil comercial inteiro |
| Apps de operação | 9/15 | 86 | 4 | garçom existe; entregador e POS não |
| WhatsApp/IA | 13/16 | 80 | 6 | o motor de IA existe; falta o canal |
| Presencial | 7/9 | 80 | 3 | QR na mesa é barato e falta |
| Financeiro/BI | 9/23 | 64 | 3 | falta o financeiro de verdade |

---

## 4. O plano, em ondas

Regra de ouro do sequenciamento: **o que depende de terceiro começa no dia 1, em paralelo**,
porque o relógio é deles. O que depende só de código entra na ordem de valor.

### Onda 0 — Destravar o relógio de terceiros (dia 1, esforço quase zero)

Nada disso é código. Tudo isso tem fila.

| ação | prazo típico | destrava |
| --- | --- | --- |
| Abrir conta iFood Developer, pedir credencial do módulo Order | semanas | toda a Onda 2 |
| Escolher parceiro fiscal (Nuvem Fiscal / Focus / PlugNotas) e contratar | semanas | toda a Onda 4 |
| Emitir certificado digital A1 do emitente | dias | NFC-e |
| Iniciar verificação Meta WhatsApp Business (ou contratar BSP) | 2–6 semanas | Onda 3 |
| Abrir conta PagBank/Stone/Mercado Pago e pedir credencial de produção | dias–semanas | Onda 1 |
| Contratar provedor de e-mail transacional (Resend/SES) + DNS | horas | cadastro self-service |

> Se você fizer só esta onda hoje, todas as outras encurtam.

### Onda 1 — Fechar o ciclo do dinheiro (o que você já quase tem)

Objetivo: sair de "registro pagamento offline" para "recebo de verdade".

1. **Pix online real ligado ao PDV e à loja pública** — `PaymentCharge` já existe e o adapter
   PagSeguro também (`payments/pagseguro.client.ts`); falta credencial de produção, webhook de
   confirmação e a tela. **[M, destrava totem e autopagamento]**
2. **Conciliação de cobrança presa** (paga no provedor, não baixada) — **[M]**
3. **Estorno pela API** — **[M]**
4. **E-mail transacional** — base para tudo que notifica. **[M]**
5. **Cadastro self-service "Comece grátis"** — hoje `AUSENTE`; o funil comercial inteiro
   depende dele. **[G]**
6. **Cobrança recorrente do SaaS** — você tem `Plan/PlanVersion/TenantSubscription` e o
   livro-razão, mas o gateway não existe: nenhuma fatura é cobrada de verdade. **[GG]**

*Estado ao fim da onda:* você vende sozinho e recebe sozinho. Sem isso, tudo o mais é custo.

### Onda 2 — A espinha de canais + iFood de verdade

Esta onda é o BeeFood. Faça na ordem, porque cada item depende do anterior.

1. **Identidade externa no domínio** — `provider` + `externalId` em `Order` e `DeliveryOrder`;
   novos membros em `OrderChannel` (migração aditiva; cuidado com o índice
   `[tenantId, branchId, channel]` e com o prefixo do código de pedido). **[M]**
2. **De-para de cardápio** (item do canal ↔ produto local, com modificadores). **[M]**
3. **Materialização**: `IntegrationExternalRecord(ORDER)` → `Order` + `OrderItem` +
   `KitchenTicket` + `Bill`, idempotente por `externalId`. **[GG — é o coração]**
4. **Destravar a criação da conexão pela tela** (o bug `SHADOW_READ_ONLY` × `READ_ONLY`) e
   subir a cota do plano, que hoje é 1 conexão por tenant. **[P — mas bloqueia tudo]**
5. **Escrita de volta ao iFood**: confirmar, despachar, concluir, cancelar. **[G]**
6. **Publicação de cardápio no canal** e **sincronização de disponibilidade (86)**. **[GG + M]**
7. **Pausar/despausar a loja no canal.** **[M]**
8. **Painel unificado de pedidos por canal.** **[M]**
9. **Conciliação financeira do marketplace** (comissão, repasse). **[G]**

*Depois disso*, cada marketplace novo (Rappi, 99Food, Keeta, Aiqfome, Delivery Much, UaiRango)
é **[G] cada**, mas reusa toda a espinha. Não faça o segundo antes de o primeiro estar em
produção com um cliente real.

### Onda 3 — WhatsApp

Você já tem o motor de IA (`core-ai/`, 72 arquivos). Falta o **canal**.

1. **Webhook de entrada** (Meta verify token, App Secret, assinatura). **[G]**
2. **Envio de template** (notificação transacional: aceito, pronto, saiu). **[G]**
3. **Opt-in/consentimento LGPD** — obrigatório antes de enviar qualquer coisa. **[P]**
4. **Bot que monta o pedido** conversando com o cardápio. **[GG]** ← só depois dos três acima
5. Atalho barato enquanto isso: **botão "avisar cliente"** que abre `wa.me` com a mensagem
   pronta. **[P]** — entrega 60% do valor percebido em um dia.

### Onda 4 — Fiscal (comece o credenciamento na Onda 0)

Ordem obrigatória; cada item é pré-requisito do seguinte.

1. **Cadastro fiscal do emitente** (CNPJ, IE, CRT/regime). **[M]**
2. **Certificado digital A1** — upload, custódia lacrada, alerta de expiração. **[M]**
3. **Tributação por produto** (NCM, CFOP, CEST, origem, CST/CSOSN). **[G]** ← precisa do
   contador do cliente; é trabalho de dados, não só de código
4. **Modelo de documento fiscal persistido** (chave, série, número, status). **[G]**
5. **Emissão de NFC-e no fechamento**. **[GG]**
6. **Impressão do DANFE NFC-e** (QR Code, chave). **[M]**
7. **Cancelamento** **[G]** e **inutilização de faixa** **[M]**.
8. **Contingência** (offline, EPEC/FS-DA/SVC) **[G]** — é o que separa "emite" de "opera".
9. **Exportação para o contador** (XML autorizado, SPED). **[G]**

Fora de escopo recomendado: **SAT-CF-e (SP) e MFE (CE)** **[GG]** — hardware fiscal local, e
NFC-e cobre a maioria dos casos.

### Onda 5 — Financeiro de verdade

Hoje você tem caixa e relatórios; não tem financeiro.

1. **Plano de contas / centro de custo / cadastro de despesas.** **[M]**
2. **Contas a pagar** (título, fornecedor, vencimento, baixa). **[G]**
3. **Contas a receber** (fiado, faturamento a prazo, conta de empresa). **[G]**
4. **Fluxo de caixa realizado.** **[M]**
5. **DRE.** **[G]**
6. **Conciliação de recebíveis de cartão** (MDR, valor líquido, prazo). **[GG]** — depende de
   API de extrato das adquirentes; é o item mais pedido por dono de restaurante.
7. **Fluxo de caixa projetado.** **[G]**

### Onda 6 — Presencial e autoatendimento

1. **QR Code na mesa** — pedido do celular do cliente **vinculado à mesa**. Hoje a loja
   pública só faz retirada/entrega. **[GG, mas é o maior ganho de ticket do presencial]**
2. **Geração/impressão do QR** (adesivo, cardápio). **[P]**
3. **Modo totem/quiosque.** **[GG]** — depende do Pix online da Onda 1
4. **Tablet na mesa.** **[G]**
5. **Produto por peso / balança.** **[G]** — depende de fabricante (Toledo/Filizola)

### Onda 7 — Apps

1. **App do Entregador** (rotas, entregas, valores). **[GG]**
2. **Rastreamento GPS ao vivo.** **[G]**
3. **Push para o garçom.** **[G]**
4. **Login por PIN / troca rápida de operador.** **[M]**
5. **APK do garçom** **[M]** e **maquininha Stone (Android POS)** **[GG]** — o POS depende de
   TEF, que é outro projeto inteiro.

### Onda 8 — Fidelidade e marketing

Barato por item, muitos itens, alto valor percebido.

1. **Identidade única do cliente entre canais.** **[M]** ← pré-requisito de tudo aqui
2. **Cupom / código promocional.** **[G]**
3. **Cashback / carteira do cliente.** **[G]**
4. **Segmentação (RFM, VIP, inativos, aniversariantes).** **[M]**
5. **Preço promocional / happy hour com vigência.** **[M]**
6. **Pixel/GTM/GA na loja pública + og:image no link.** **[P cada]** — o mais barato do plano
7. **Consentimento de marketing (LGPD).** **[M]**

### Onda 9 — Profundidade de estoque

Sua base já é forte. Isto é o que o BeeFood não tem e um ERP tem:

sub-receita **[G]**, consumo por modificador **[M]**, entrada de XML de compra **[G]**,
inventário cíclico **[G]**, curva ABC **[P]**, lote e validade/FEFO **[GG]**, fator de conversão
**[M]**, ordem de produção **[GG]**, transferência entre filiais **[G]**.

---

## 5. O que engenharia não acelera

Liste isto para quem cobrar prazo:

| item | quem manda no relógio |
| --- | --- |
| NFC-e | SEFAZ + provedor + contador do cliente (tributação por produto) |
| SAT / MFE | fabricante do equipamento |
| TEF | Software Express (SiTef) ou adquirente — homologação formal |
| iFood, Rappi, 99Food… | programa de parceiro de cada marketplace |
| WhatsApp oficial | verificação Meta Business + aprovação de template |
| Stone / Mercado Pago | credenciamento |
| Conciliação de cartão | API de extrato de cada adquirente |
| Balança | protocolo do fabricante |

**67 das 128 lacunas** têm uma dessas dependências.

---

## 6. Recomendação

Se a decisão fosse minha, eu não faria as nove ondas em paralelo. Faria:

**Agora:** Onda 0 inteira (custo ~zero, destrava tudo) + Onda 1 (você passa a vender e cobrar
sozinho — sem isso o resto é investimento sem retorno).

**Em seguida:** Onda 2 até o item 5, com **um** marketplace. Um iFood funcionando vale mais que
seis integrações pela metade, e prova a espinha que os outros cinco vão reusar.

**Em paralelo, sempre:** os itens **[P]** da Onda 8 (Pixel, GTM, og:image, aniversariantes) —
dias de trabalho, efeito comercial imediato.

**Só depois:** fiscal. Ele é o mais caro, o mais lento e o que mais amarra a equipe — e é
justamente o que o seu plano mestre pediu para adiar até haver "demanda repetida por
substituição do PDV".

O que eu evitaria: começar por fiscal ou por TEF porque o concorrente mostra na home. São os
dois itens onde seis meses de trabalho não produzem nenhuma tela nova para vender.
