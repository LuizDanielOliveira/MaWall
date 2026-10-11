# Escopo do GO W1: o que está ligado em produção, e nada além — decisão do dono (11/10/2026)

## A decisão

Em 11/10/2026, na sessão da nuvem, o dono pediu o GO formal e deixou a forma
com a sessão:

> "faça o melhor para o sistema! precisa ser inteligente!"
>
> "fazer ficar GO formal"

e, sobre o GitHub Actions:

> "github actions nao sera liberado agora, só daqui 1 mes, mas precisa ficar go
> SEM ELE!"
>
> "nao pode depender dele!"

A primeira coisa que o GO formal precisava, e nunca teve, era um **escopo**.
`BLK-RELEASE-SCOPE-001` dizia que o escopo W1 era um TEMPLATE não observável;
sem ele, toda parede contava, inclusive as de capacidades que estão
**desligadas** em produção (maquininha, NFC-e, iFood, WhatsApp, segundo
marketplace, IA autônoma, ajuda). Um GO que exige provar o que não está ligado
nunca chega.

Decisão (delegada pelo dono à sessão): **o escopo W1 é o que está ligado em
produção hoje, e nada além.** Ele está versionado e legível por máquina em
[`release-scope-w1.json`](./release-scope-w1.json). O avaliador do release
(`scripts/lib/release-scope.mjs`) o carrega da árvore do candidato no
preflight, recusa o escopo que deixe de classificar qualquer parede, P0 ou
capacidade, e avalia os gates G-1 a G6 sobre ele.

## O que está DENTRO do W1

| Superfície | Flag de release | Por que está dentro |
| --- | --- | --- |
| Salão: mesas, comandas, transferência e fechamento | núcleo, sem flag | produto publicado |
| Garçom no celular, KDS da cozinha | núcleo (painel web) | produto publicado |
| Caixa: abertura, fechamento, recebimentos, estornos | núcleo | produto publicado |
| Cardápio, ficha técnica e estoque no painel | núcleo | produto publicado |
| Loja pública (link de pedidos) | `PUBLIC_STOREFRONT` | ligada desde o REL-00 |
| Retirada | `PUBLIC_PICKUP` | ligada |
| Delivery público e mapa do endereço | `PUBLIC_DELIVERY`, `PUBLIC_ADDRESS_MAP` | decisão de 27/08; `true` nos cinco serviços desde 10/10 |
| Pix online | `PUBLIC_PIX_ONLINE` | canário de 25/08; Pix e estorno reais lidos no PSP |
| Cartão online | `PUBLIC_CARD_ONLINE` | decisão de 26/08; cartão real capturado e estornado |
| Cupom e vale na porta | `PUBLIC_COUPON`, `PUBLIC_VOUCHER_ON_DELIVERY` | `true` nos cinco serviços desde 26/09 |
| Entregas e link do entregador | `DELIVERY_ENABLED`, `COURIER_LINK` | DL-01 e decisão de 09/10 |
| Sinapse somente leitura, motor determinístico | `AI_MODE=read-only` | certificado em 14/08 |
| E-mail transacional | `MAIL_ENABLED` (fora do catálogo) | ligado na API |

## O que está FORA do W1, e o que o segura desligado

| Superfície | O que segura | Tipo da trava |
| --- | --- | --- |
| Maquininha (TEF) | `TERMINAL_PAYMENTS` resolve `false` em produção (`BLK_TEF_001_NOT_CERTIFIED`); `TEF_ENABLED` exige certificação no schema | parede de código |
| NFC-e e fiscal | `NFCE_ISSUANCE_ENABLED` exige certificação no schema; `NUVEM_FISCAL_ENABLED` | variável + schema |
| Pedidos do iFood | **zero grant de produção** ativo (`IntegrationProductionGrant`); `IFOOD_ENABLED`/`INTEGRATION_WRITES_ENABLED` atrás de `INT_01_NOT_CERTIFIED` | grant por loja + parede |
| WhatsApp, conta do cliente por código | `PUBLIC_CUSTOMER_LOGIN` resolve `false` sem captcha + canal real + cofre | pré-requisito de runtime |
| Segundo marketplace | não existe no código; escrita externa atrás de INT-01 | parede |
| IA com Claude por conta, modos confirm/shadow/autonomous | `AI_LLM_ENABLED` em zero contas; `AI_MODE=read-only`; shadow/autonomous resolvem `off` (`AI_01_AI_02_NOT_CERTIFIED`) | flag por conta + parede |
| Central de ajuda | `HELP_CENTER_ENABLED` em zero contas | flag por conta |
| Cadastro sozinho | `SELF_SERVICE_ONBOARDING` resolve `false` e `SELF_SIGNUP_ENABLED` é recusado em produção | parede + schema |
| Cobrança SaaS | `BILLING_LIFECYCLE_ENABLED=false` | variável |
| Suporte agindo como o cliente | `IMPERSONATION_ENABLED` resolve `false` (`SUP_01_NOT_CERTIFIED`) | parede |
| Mesa pelo QR, senha do cliente | `PUBLIC_TABLE`, `PUBLIC_CUSTOMER_PASSWORD_LOGIN` resolvem `false` | **ver "confira"** |
| MaWall Desktop Windows | piloto sem distribuição pública e sem assinatura | sem distribuição |

**A trava não é declarada, é lida.** A prova `escopo-producao` (etapa do mesmo
nome no roteiro) lê, só leitura: as capacidades **resolvidas** na API
(`/api/health/version`), a frota sem divergência (`/api/health/fleet`), as
flags por conta no banco (sessão somente leitura), os grants ativos do iFood e
as variáveis da allowlist nos cinco serviços de backend. Qualquer capacidade
fora do W1 ligada, ou dentro dele desligada, reprova a prova — e sem ela os
gates G2 e o GO não fecham.

## As 30 paredes, uma por uma

| Parede | W1 | Por quê | Prova ou trava |
| --- | --- | --- | --- |
| `BLK-GITHUB-GOV-001` | IN | governança do merge | atestação do gate, assinatura |
| `BLK-RELEASE-SCOPE-001` | IN | é este escopo | `escopo-producao`, Program Truth |
| `BLK-SUPPORT-ACCESS-001` | OUT | impersonação desligada por parede | `SUP_01_NOT_CERTIFIED` |
| `BLK-ACTIONS-DISABLED-001` | IN | CI e promoção locais | atestação, `security:local`, preflight, verify |
| `BLK-ALERT-OWNER-001` | IN | o dono precisa saber quando quebra | `vigia-pos-release`, `canario-sintetico` |
| `BLK-TENANT-ENFORCE-001` | IN | isolamento entre contas | `frota` (enforce nos cinco) |
| `BLK-DLQ-AUTH-001` | IN | estorno parado é dinheiro | `estornos-disposicao` |
| `BLK-BACKUP-001` | IN | recuperação da produção viva | três backups, verify, restore, rollback |
| `BLK-IFOOD-001` | OUT | sem loja autorizada, sem grant | grant zero + INT-01 |
| `BLK-MAPBOX-001` | IN | mapa na loja | `smoke-producao`, varredura de segredo |
| `BLK-EMAIL-001` | IN | e-mail ligado | `escopo-producao` |
| `BLK-META-001` | OUT | sem WhatsApp | pré-requisito do login do cliente |
| `BLK-MARKETPLACE-002` | OUT | não existe | INT-01 |
| `BLK-PUBLIC-LINK-001` | IN | cupom e vale ligados | navegador da loja W1, `smoke-producao` |
| `BLK-PIX-001` | IN | Pix recebe dinheiro real | estorno Pix real, D+1, estornos |
| `BLK-BILLING-001` | OUT | sem cobrança SaaS | `BILLING_LIFECYCLE_ENABLED` |
| `BLK-FISCAL-001` | OUT | sem NFC-e | `NFCE_ISSUANCE_ENABLED` |
| `BLK-TEF-001` | OUT | sem maquininha | `BLK_TEF_001_NOT_CERTIFIED` |
| `BLK-CARD-001` | IN | cartão recebe dinheiro real | D+1, estornos, navegador |
| `BLK-PRIVACY-001` | OUT | as 21 capacidades dela estão fora | flags por conta zeradas |
| `BLK-AI-CLAUDE-001` | OUT | Sinapse determinística | `AI_LLM_ENABLED` em zero contas |
| `BLK-AI-RETIRE-001` | OUT | limpeza, não capacidade | OpenAI recusada no preflight |
| `BLK-HELP-CONTENT-001` | OUT | ajuda desligada | `HELP_CENTER_ENABLED` zero |
| `BLK-HELP-SCOPE-001` | OUT | ajuda desligada | `HELP_CENTER_ENABLED` zero |
| `BLK-AI-MODES-001` | OUT | só read-only | `AI_01_AI_02_NOT_CERTIFIED`, `AI_MODE` lido |
| `BLK-DESIGN-PARTNERS-001` | OUT | W1 não é piloto medido | sem capacidade |
| `BLK-PRICING-001` | OUT | sem oferta paga | `BILLING_LIFECYCLE_ENABLED` |
| `BLK-HARDWARE-LAB-001` | OUT | W1 não certifica aparelho | Desktop sem distribuição; TEF |
| `BLK-PENTEST-001` | OUT | certificação G6 | sem capacidade |
| `BLK-SELF-SERVICE-001` | OUT | cadastro sozinho desligado | parede + schema |

12 dentro (5 abertas) e 18 fora (todas abertas). **Classificar não fecha
parede:** as de fora continuam abertas no Program Truth para qualquer escopo
que ligue a capacidade delas.

## Gates sobre o W1

G-1, G0, G1 e G2 se aplicam; G3 (piloto pago), G4 (decisão estratégica), G5
(integrações, IA com provedor, ajuda) e G6 (certificação) não, porque todas as
P0 e paredes deles estão fora do W1. O avaliador recusa um escopo que declare
não aplicável um gate com P0 dentro. A lista exata de provas por gate está em
`docs/program/README.md` ("Gates sobre o escopo W1").

## O dono confere (achados que pedem decisão sua)

1. **`PUBLIC_TABLE` e `PUBLIC_CUSTOMER_PASSWORD_LOGIN` estavam `true` nos
   cinco serviços na leitura de 10/10**
   ([recibo](./evidence/capacidades-publicas-alinhadas-2026-10-10.md)), mas o
   perfil beta diz `false` (Loja App v5, W6 e W8) e nenhuma decisão registra a
   mudança. Com a vitrine ligada, a mesa pelo QR **resolve `true`**. O W1
   exige `false`: desligue as duas na Railway (recomendado) ou decida trazê-las
   para o escopo, o que pede mudar o perfil e acrescentar prova.
2. **iFood:** `IFOOD_ORDERS_ENABLED` continua `true`. O W1 vale enquanto não
   houver grant de produção; não emita grant durante o W1, ou desligue a flag
   (o freio não custa evidência).
3. **Claude:** em 09/10 você liberou o Claude em produção por conta. Se alguma
   conta estiver com `AI_LLM_ENABLED`, a prova `escopo-producao` reprova.
   Desligue para o W1, ou traga `BLK-AI-CLAUDE-001` para o escopo com a prova
   do canário (custo no teto, latência abaixo de 24 s, sem incidente).
4. **`AI_MODE=confirm`** (10/10) não tem parede de código: é decisão sua. O W1
   exige `read-only`; trocar é mudança de escopo.
5. **Vale na porta** está ligado desde 26/09. Se não quiser no W1, desligue e
   tire do escopo.
6. **E-mail** entra no W1 sem prova nova de entrega: a parede está
   `RESOLVED_PROVEN` pela fonte legada, mas a evidência citada
   (`EV-20260825-MAIL-001-005`) não está no repositório.
7. **LGPD:** a produção trata dado pessoal hoje. O GO W1 **não** é declaração
   de conformidade LGPD: revisão jurídica do DPA e do aviso, endereço da sede e
   tabletop continuam pendentes (`BLK-PRIVACY-001`).
8. **Pentest:** produção sem pentest autenticado independente.
9. **Fila morta não financeira:** os 71.042 envelopes de 23/09 (ticks que se
   substituem, zero financeiro) não entram; só os estornos.
10. **3DS produtivo e chargeback** do cartão não são certificados pelo W1.
11. **Aparelhos:** o teste físico no celular (GPS, teclado, perda de conexão)
    continua pendente.

## Como mudar o escopo

Edite `release-scope-w1.json` num commit seu, com a decisão escrita aqui ou
num documento novo. O avaliador reprova escopo incoerente (parede sem
classificação, capacidade `IN` desligada no perfil, trava inexistente no
código, gate não aplicável com P0 dentro, prova órfã). Mudar o escopo muda o
sujeito do candidato: provas, atestação e recibo precisam ser refeitos.
