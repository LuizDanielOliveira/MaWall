# Piloto com restaurantes parceiros e entrada em 1 dia (proposta para o dono)

15/10/2026. Lido no worktree `plano-fiscal`, ramo `feat/nota-fiscal-maquininha`, sem editar nada.
Marcas: **NÃO ACHADO** = procurei e não existe; **INFERÊNCIA** = conta minha, sem medição.
Toda fonte da web foi lida em 15/10/2026.

O dono decide preço, oferta e piloto. Este arquivo só propõe.

---

## 0. Em uma página

1. **Hoje um restaurante novo leva cerca de 1 dia útil de trabalho para começar, mais a espera pelo MaWall** (INFERÊNCIA, contada pelos passos reais da §A2). A conta nasce só pelo super-admin. O cardápio é digitado produto a produto, cada garçom precisa de e-mail e senha, e o Mercado Pago pede autenticação em dois fatores antes de vincular.
2. **O que mais pesa é o cardápio**: 1 a 4 horas. Não existe importação por planilha nem por foto. Só existe a importação a partir de uma conexão iFood.
3. **Para caber em "horas"**, faltam 8 coisas pequenas (§A3). As três maiores:
   - cardápio em lote, por planilha e foto, que a equipe do MaWall carrega na véspera;
   - entrada do garçom sem e-mail;
   - um passo de pagamentos que confira o vínculo do Mercado Pago, coisa que o verificador de hoje não faz.
4. **Piloto proposto:** 3 restaurantes com salão e garçom, 1 filial cada, na região do dono. Começam um por semana, e mais 2 entram depois do dia 30 se o suporte aguentar. São 90 dias em 3 blocos de 30, como no rascunho de 25/09.
5. **Preço proposto:** R$ 0 nos 90 dias, porque o MaWall não tem como cobrar hoje (§B4). O preço de conversão fica **assinado no primeiro dia**: X% do preço de lista por 12 meses, e a decisão é binária no dia 90.
6. **O que medir** (§B5): tempo entre a pré-conta impressa e a conta paga, diferença de caixa, giro de mesa, parcela dos pedidos lançados pelo garçom, NPS do dono e da equipe e horas até a primeira venda. Todos menos o NPS saem do próprio banco do MaWall. A base de comparação é coletada 7 dias antes, com cronômetro e a planilha de caixa do restaurante.
7. **O rascunho dos termos está desatualizado** em 3 pontos (§A4):
   - deixa a nota fiscal fora e cita a Nuvem Fiscal;
   - o trial de 30 dias exige renovação manual;
   - a "prova de 90 dias" foi escrita para um MaWall que não troca o PDV, e agora o MaWall é o PDV.

---

## Parte A — O repositório

### A1. O que foi lido

| Peça | Onde | O que diz |
| --- | --- | --- |
| Rascunho dos termos do piloto | `docs/releases/termos-do-piloto-decisao-do-dono-PENDENTE-2026-09-25.md` (227 linhas, lido inteiro) | 90 dias em 3 blocos (`:32-44`). R$ 0 sem cobrança automática (`:46-58`). Plano `FOUNDATION_TRIAL` v1 com 10 usuários, 1 filial e 1 conexão de canal (`:60-95`). Trial de 30 dias renovado à mão (`:97-100`). Suporte por severidade, sem SLA (`:118-136`). Nota fiscal fora (`:187`). Autoatendimento fora (`:197`). Pré-requisitos: DPA, aviso de privacidade, MAIL, retenção e tabletop (`:203-217`). Aceite do dono PENDENTE (`:227`). |
| `BLK-DESIGN-PARTNERS-001` | `docs/program/blockers.md:1143-1162` | `BLOCKED_DECISION`. Ação humana: "recrutar 3–5 restaurantes, uma unidade e sponsor". Fecha com "baseline, piloto pago/assistido, métricas antes/depois e revisão". |
| `BLK-SELF-SERVICE-001` | `docs/program/blockers.md:1212-1226` | `BLOCKED_DECISION`, dono a nomear. Depende de `BLK-PRICING-001` e de uma decisão de risco sobre entrada sem verificação. |
| `BLK-PRICING-001` / `BLK-BILLING-001` | `blockers.md:1164-1182`, `:821-832` | Sem oferta paga nem cobrança automática. R$ 490 por filial/mês + R$ 1.500 é "referência não aprovada". |
| Runbook do onboarding assistido | `docs/onboarding-assistido-runbook.md` (109 linhas) | `POST /platform/tenants` com step-up (`:7-28`) cria numa transação o tenant, o trial, a filial, o salão, os cargos e o convite de 24 h. O passo fiscal é opcional desde 15/10 (`:84-95`). |
| Passos do onboarding | `services/api/src/onboarding/onboarding-steps.ts:11-34` | 9 passos: 7 obrigatórios e 2 opcionais (`fiscal_setup:26`, `pos_integration:27-31`). |
| Verificadores | `services/api/src/onboarding/onboarding.service.ts:437-762` | Cada passo é conferido por fatos do sistema (detalhe em A2). |
| Funil de cadastro sozinho | `onboarding/self-signup.service.ts:15-44`, `config/env.schema.ts:1076, 2263-2273` | Existe, mas nasce desligado. O schema **recusa** `SELF_SIGNUP_ENABLED=true` em produção sem e-mail real e cobrança definida. |
| Plano do GO W2 | `docs/releases/nota-fiscal-e-maquininha-decisao-do-dono-2026-10-15.md` | O W2 é o W1 mais a NFC-e pela Focus (§1.3, §5.4), com duas provas novas: `nfce-homologacao` e `nfce-producao`. A Point Smart só entra com aparelho real (T8). A Mini vai pelo vínculo P1. O cadastro sozinho fica fora (§7, `:269`). |
| Prova de 90 dias | `docs/prova-operacional-90-dias.md` | Scorecard de confiança, adoção e resultado (`:51-81`). Critério de conversão: benefício ≥3× a mensalidade (`:105-111`). Premissa "sem exigir a troca imediata do PDV" (`:5-6`). |

### A2. Quanto tempo leva hoje, passo a passo

Não há registro medido de horas de onboarding: **NÃO ACHADO**. A prova de 90 dias pede essa medição (`prova-operacional-90-dias.md:88`), mas nada a grava. Os tempos abaixo são **INFERÊNCIA** a partir do que cada passo exige no código.

| # | Passo | O que o código exige | Quem faz | Tempo estimado |
| --- | --- | --- | --- | --- |
| 0 | Conta criada | Só o super-admin, por `POST /platform/tenants` com step-up (runbook `:7-28`). O cadastro sozinho está desligado (`env.schema.ts:2263-2273`). | Equipe do MaWall (hoje o dono do MaWall) | 10 min de trabalho, **mais a espera** até alguém do MaWall estar livre |
| 1 | Convite e ativação | O link vale 24 h e é de uso único (runbook `:24-25`). `MAIL_ENABLED` nasce `false` (`env.schema.ts:1033`). Sem e-mail ligado, o link vai pelo WhatsApp. O valor em produção precisa ser confirmado (termos `:212-214`). | Dono do restaurante | 2–5 min |
| 2 | `business_profile` | Passa sozinho: basta o tenant ter nome e slug e existir uma filial (`onboarding.service.ts:462-480`). | — | 0 |
| 3 | `branch_operations`, mesas | O provisionamento já cria o salão com **8 mesas**, Cozinha e Bar (`tenants/tenants.service.ts:823`, `floor-maps/default-floor-map.ts:10-23, 111-125`). O verificador pede configuração e planta (`onboarding.service.ts:482-516`). | Dono do restaurante | 10–30 min para ajustar ao número real de mesas no editor |
| 4 | `catalog`, cardápio | O verificador passa com **1 produto** ativo (`:518-554`, `passed = products > 0` em `:540`). Na prática, o restaurante precisa do cardápio inteiro, com categorias, complementos e praça. Importação por planilha ou foto: **NÃO ACHADO** (busca por csv/xlsx/planilha em `products`, `categories` e `apps/web/src/components/menu` voltou vazia). Só há importação de uma conexão iFood (`integrations/catalog-import.controller.ts:105`, com step-up), que depende de a loja do iFood estar conectada. | Dono, ou o MaWall com o dono | **1–4 h** para 40–120 itens (1–2 min por item mais os complementos) |
| 5 | `team_access`, equipe | Cada usuário precisa de **e-mail**, senha de 8 ou mais caracteres e cargo (`users/dto/user.dto.ts:13-31`). Entrada por PIN: **NÃO ACHADO**. Teto de 10 usuários no trial (termos `:71`). O verificador pede 1 usuário ativado com cargo (`onboarding.service.ts:556-584`). | Dono | 15–40 min para 5 a 10 pessoas. O atrito real é o garçom sem e-mail. |
| 6 | `payments_setup` | O verificador só confere que a configuração da filial foi **salva uma vez** (`:586-630`, `passed` em `:613`). **Não confere o vínculo do Mercado Pago.** O vínculo é por OAuth e exige **2FA ativo** antes (`auth/financial-step-up-policy.service.ts:59-75`, `MFA_ENROLLMENT_REQUIRED`). | Dono, com o celular e o acesso à conta do Mercado Pago | 10–20 min |
| 7 | Maquininha | A **Mini** não precisa de nada além do vínculo do passo 6. O P1 está em construção (plano W2 `:177-182`). A **Smart** depende de pareamento e está atrás da trava `BLK_TEF_001_NOT_CERTIFIED` (plano W2 `:74`). | — | 0 (Mini) |
| 8 | Impressora | A impressão pelo navegador existe (`apps/web/src/lib/print-paper-confirmation.ts`). O ESC/POS pelo Desktop existe (`apps/web/src/lib/desktop-bridge.ts:29`), mas o W1 não distribui o Desktop publicamente (`blockers.md:1186-1189`). | Dono e MaWall | 15–30 min se a térmica já tiver driver (INFERÊNCIA) |
| 9 | Nota fiscal (opcional) | Passo opcional (`onboarding-steps.ts:26`). O assistente F6 promete 15 min para quem já tem A1, CSC e os códigos do contador (plano W2 `:219-227`), **mas ainda não está construído**. O A1 sai em até 24 h (plano W2 E10). | Dono e contador | 15 min (futuro); 0 se ficar para depois |
| 10 | `impact_baseline` e `go_live_review` | Passam sozinhos depois dos anteriores (`:662-718`). | — | 0 |
| 11 | Treino da equipe | Não é passo do sistema. | MaWall na loja | 30–60 min por função: garçom, caixa e cozinha (INFERÊNCIA) |

**Total de hoje (INFERÊNCIA):**
- **3 a 6 h de trabalho** do restaurante e do MaWall, mais o treino;
- **mais a espera pelo provisionamento**, que depende da agenda do único operador do MaWall;
- na prática, **1 a 2 dias** do "quero" até a primeira conta fechada.

Cabe em "1 dia" só se o MaWall montar o cardápio na véspera. Nunca é "sozinho".

**Referência de mercado** (lida em 15/10/2026):
- Saipos: "a implantação ocorre em 4 dias úteis" ([saipos.com](https://saipos.com)).
- Toast, no caminho assistido: 4 a 6 semanas, com 7 a 14 dias úteis de espera pelo hardware ([Toast, Remote & Onsite Onboarding Guide](https://support.toasttab.com/en/article/Remote-Onsite-Onboarding-Guide)).
- Toast, no caminho sozinho: cerca de 14 dias ([Toast, Self-Service Onboarding Guide](https://support.toasttab.com/en/article/Self-Service-Guide)).

"Horas" seria uma vantagem real sobre esses três (INFERÊNCIA a partir dessas páginas).

### A3. O que falta para caber em "1 dia ou horas"

Por ordem de tempo economizado (INFERÊNCIA):

| # | Lacuna | Proposta | Economia |
| --- | --- | --- | --- |
| G1 | Cardápio digitado à mão (§A2 passo 4) | Importação em lote: (a) planilha modelo (categoria, nome, preço, praça, complementos); (b) foto ou PDF do cardápio lido pela IA, que vira um rascunho para conferir; (c) a importação do iFood que já existe, para quem tem loja lá. No piloto, a equipe do MaWall carrega o cardápio **na véspera**. | 1–4 h → 15–30 min de conferência |
| G2 | Garçom precisa de e-mail (`user.dto.ts:20-25`) | Usuário de operação com nome e PIN curto, criado pelo dono e preso à filial. Tem implicação de segurança (cargo sem permissão financeira, bloqueio por tentativas); **decisão do dono**. | 20–40 min e o maior atrito no dia 1 |
| G3 | Teto de 10 usuários no trial (termos `:71`) | No perfil do piloto, escolher restaurantes com até 10 pessoas, ou o dono decide um override registrado. | Evita trava no meio do piloto |
| G4 | `payments_setup` passa sem o Mercado Pago (`onboarding.service.ts:586-630`) | O verificador passa a ler o vínculo ativo do Mercado Pago da filial, ou o fato explícito "esta filial só recebe dinheiro e maquininha manual". O onboarding hoje diz "pronto" sem Pix. | Evita descobrir no primeiro Pix |
| G5 | 2FA antes do vínculo (`financial-step-up-policy.service.ts:65-75`) | É segurança e fica. O onboarding guia o cadastro do 2FA no mesmo fluxo, em vez de o dono bater no erro `MFA_ENROLLMENT_REQUIRED`. | 5–10 min de confusão |
| G6 | Salão nasce com 8 mesas (`default-floor-map.ts:14`) | `seedDefaultFloorMap` já aceita `tableCount`; o provisionamento passa a perguntar "quantas mesas?" (`tenants.service.ts:823` chama sem o parâmetro). | 10–20 min |
| G7 | Convite depende de e-mail ligado (`env.schema.ts:1033`) | Confirmar `MAIL_ENABLED` em produção (pré-requisito dos termos, `:212-214`). No piloto, o link vai pelo WhatsApp do grupo de suporte. | 0–1 dia de espera |
| G8 | Trial de 30 dias com piloto de 90 (`commercial-provisioning.service.ts:9`; termos `:97-100`) | Um plano ou duração de piloto de 90 dias, para não depender de renovação manual a cada bloco. **Decisão do dono** (mexe em `BLK-PRICING-001`). | Tira um ponto de falha operacional |
| — | Cadastro sozinho (`BLK-SELF-SERVICE-001`) | **Não é preciso para o piloto.** Para "alguém se interessar e começar sozinho" depois do piloto, ele depende de preço, cobrança e e-mail (`env.schema.ts:2273`) e merece plano próprio, como o W2 já diz (`:269`). | — |

**Meta proposta** (INFERÊNCIA, a validar no piloto): do contrato à primeira conta fechada no MaWall **em até 8 horas corridas**, com **até 2 h de trabalho do dono do restaurante**. A equipe do MaWall prepara o cardápio na véspera.

### A4. O que o rascunho dos termos precisa mudar

1. **Nota fiscal.** O rascunho diz "Nota fiscal (NFC-e/NF-e via Nuvem Fiscal): desligada" (`:187`). O W2 coloca a NFC-e da Focus no GO e a Nuvem Fiscal acabou (plano W2 `:32`, E1). Proposta: a nota é **opcional por filial dentro do piloto**. O restaurante 1 é o mesmo do T1 a T4 do plano W2 (homologação e primeira nota real).
2. **Maquininha.** O rascunho diz "a maquininha Point do Mercado Pago é a única presencial" (`:189`). Proposta:
   - a Mini entra pelo vínculo P1;
   - a Smart fica fora até a prova no aparelho real (T8, plano W2 `:162`);
   - a regra do dono vale: o garçom anda só com a máquina, sem aparelho a mais.
3. **Premissa da prova de 90 dias.** A prova foi escrita como camada sobre o PDV existente (`prova-operacional-90-dias.md:5-6`, `:17`, `:35`). O piloto agora usa o MaWall **como PDV** (termos `:143-144`). O scorecard de adoção, com o gerente ativo e as recomendações avaliadas, é da Sinapse. Falta medir o PDV (§B5).
4. **Trial.** Resolver o G8 antes de assinar, ou escrever no runbook quem renova e quando.
5. **Preço.** Incluir a carta de conversão (§B4), em vez de "a definir" sem data.

---

## Parte B — Boas práticas da web e a proposta

### B1. O que as fontes dizem (lidas em 15/10/2026)

| Tema | O que dizem | Fonte |
| --- | --- | --- |
| Quantos | "Entre 5 e 12"; a Strella teve 12 e a Ada 7. | [BVP Atlas, design partners](https://www.bvp.com/atlas/design-partners-the-pre-launch-edge-most-ai-founders-ignore) |
| | 3 bastam quando todos têm o mesmo problema; 5 ou 6 quando se quer testar variedade. | [pravinkumar.co, 2026](https://pravinkumar.co/blog/how-to-run-a-design-partner-program-before-launch-2026) |
| | De 5 a 15, a maioria entre 7 e 10. Página de fornecedor, números não auditados. | [koji.so, design partner program](https://www.koji.so/docs/design-partner-program) |
| Duração | Janela fixa, com data de fim escrita: menos de 2 meses é curto, mais de 6 é longo. | pravinkumar.co |
| | Compromisso de 3 a 12 meses. | koji.so |
| Grátis ou pago | "Indefinite free access is an advisory relationship, not a validation signal" (BVP). Prazo duro de conversão: "go paid, or don't". | BVP |
| | Cobrar 10 a 20% do contrato, para criar um dono interno que precisa justificar o gasto. | pravinkumar.co |
| | Grátis na fase de desenho, depois 30 a 50% de desconto por 12 a 24 meses. | koji.so |
| Contrato | Uma página: prazo, cadência, preço, saída e o que acontece no fim, assinada antes de começar. | pravinkumar.co, koji.so |
| Saída | Qualquer lado sai com 30 dias de aviso, sem multa. | koji.so |
| Sucesso | Comportamento, não elogio: uso espontâneo, pedidos de mudança, indicação. "Conversion is the signal, not feedback." | pravinkumar.co, BVP |
| Restaurante: implantação | Toast: kickoff, cardápio, treino, instalação e go-live. No dia 1, suporte durante todo o horário da loja mais 1 h depois do fechamento. | [Toast, onboarding guide](https://support.toasttab.com/en/article/Remote-Onsite-Onboarding-Guide) |
| | Saipos: implantação em 4 dias úteis; "Demonstração gratuita e sem compromisso"; suporte 24/7 em todos os planos. | [saipos.com](https://saipos.com), [saipos.com/franquia](https://saipos.com/franquia) |
| Restaurante: preço de referência | Saipos: "a partir de R$240,79/mês". Inclui mais de 70 recursos: NFC-e, app do garçom, QR na mesa, delivery próprio, KDS e integração com SmartPOS. Implantação e contrato: **NÃO ACHADO** na página. | [saipos.com/planos-e-precos](https://saipos.com/planos-e-precos) |
| Espera pela conta | Pesquisa britânica (Streamline, 2012): o cliente espera 4 a 5 min pela conta; 65% não voltariam depois de demora. Dado antigo, de fora do Brasil, lido via resumo de busca. | [The Caterer](https://www.thecaterer.com/news/restaurant/restaurants-must-speed-up-payments-warns-survey) |
| NPS | Agregado de 2024 a 2026 para restaurantes e food service: média 42, quartil superior 65. Fonte secundária, metodologia pouco clara. | [koji.so, NPS benchmarks](https://www.koji.so/visuals/nps-benchmarks-saas-ecommerce-services-industries) |
| Giro de mesa | Grupos atendidos ÷ mesas, por turno. Separar almoço, jantar e fim de semana. | [cursa.app](https://cursa.app/pt/pagina/como-lidar-com-a-rotatividade-de-mesas) |

Programa de piloto publicado por sistema brasileiro para restaurante: **NÃO ACHADO**. Os concorrentes oferecem demonstração, e a Saipos fala em implantação em 4 dias úteis.

### B2. Perfil dos restaurantes

**Entram:**
- à la carte ou bar com **salão, mesas e garçom**, entre 10 e 30 mesas (é onde o "garçom só com a máquina" e a Conta na Mesa fazem diferença);
- **1 filial** (`branches.max = 1`, termos `:70`);
- **até 10 pessoas** com usuário (G3);
- entre 50 e 250 contas por dia, no meio da faixa da prova de 90 dias (`:14`, 80 a 500 por unidade);
- **já recebe pelo Mercado Pago** ou aceita receber, de preferência com a Point Mini, a mesma do dono do MaWall;
- dono ou gerente presente no salão, que vira o sponsor;
- uma dor que o restaurante mesmo reconhece: fila para pagar, diferença de caixa, comanda de papel perdida ou conta dividida demorada.

**Pelo menos 1 dos 3:**
- já emite NFC-e, com contador, A1 e CSC, e aceita ser o restaurante do T1 a T4 do plano W2;
- pode ser também o restaurante que testa a Point Smart, se tiver uma (T8).

**Cidade:** a mesma região metropolitana do dono do MaWall, a no máximo 30 a 45 min de carro, porque os termos prometem presença nos 2 primeiros dias (`:166-167`) e o suporte é uma pessoa só. A cidade do dono não está no repositório: `[preencher]`.

**Mistura para os 3 primeiros** (INFERÊNCIA, para ver padrões diferentes sem perder o foco):

| # | Tipo | Por quê |
| --- | --- | --- |
| R1 | Restaurante à la carte, jantar | Conta na mesa, divisão, taxa de serviço, nota fiscal |
| R2 | Bar ou boteco com muitas comandas | Volume de pedidos pelo garçom, conta aberta longa, pico de sexta e sábado |
| R3 | Almoço executivo com balcão e delivery próprio | Giro, balcão, link público com Pix, despacho |

**Ficam de fora do primeiro lote:**
- rede ou franquia com PDV imposto;
- self-service por quilo (integração com balança: **NÃO ACHADO** no código);
- quem depende do iFood para mais da metade das vendas (o iFood ainda está em homologação, e a conexão de canal tem teto 1);
- quem tem mais de 10 pessoas na escala.

**Quantos:** começar com **3**, um por semana. Abrir **mais 2 (R4 e R5)** só depois do dia 30, se nas 3 primeiras semanas não houver dia de SEV1 sem resposta no prazo. O motivo é a capacidade do suporte, que é uma pessoa (INFERÊNCIA): 3 casa com "o mesmo problema" (pravinkumar.co) e com os 3 a 5 do `BLK-DESIGN-PARTNERS-001`.

### B3. Duração

Os **90 dias em 3 blocos de 30** do rascunho (`:32-44`) ficam. Estão dentro da janela das fontes (2 a 6 meses) e cada bloco tem revisão de até 45 min e saída sem multa.

Ajuste proposto (INFERÊNCIA):
- **Semana 0:** 7 dias de base, não 2 a 4 semanas como no rascunho (`:141-142`). Sete dias pegam um fim de semana, e 2 a 4 semanas contradizem o "começar em 1 dia". O restaurante começa a usar o MaWall no dia 8.
- **Bloco 1, dias 1 a 30:** salão, caixa e Mini, com a nota opcional.
- **Bloco 2, dias 31 a 60:** link público e delivery; Conta na Mesa quando o Pix estiver pronto; iFood se estiver homologado.
- **Bloco 3, dias 61 a 90:** sem assistência diária. Nas 3 últimas semanas, o restaurante não depende do dono do MaWall no dia a dia (`prova-operacional-90-dias.md:68`).

### B4. Preço no piloto e depois

**Fatos que limitam:**
- a cobrança automática não existe: `BILLING_LIFECYCLE_ENABLED=false` (termos `:49-51`);
- a nota de serviço da mensalidade está fora do plano W2 (`:270`);
- cobrar no piloto exigiria fatura e NFS-e feitas à mão.

**Custos que o MaWall tem por restaurante:**
- Focus NFe Retail: R$ 62,90/mês para 1 CNPJ e 500 NFC-e, mais R$ 0,055 por nota extra. Para cerca de 900 notas por mês dá cerca de R$ 85 (plano W2 E9 e `:265`, com fonte [focusnfe.com.br/precos](https://focusnfe.com.br/precos/)).
- Infraestrutura: não medida por restaurante (**NÃO ACHADO**).

| Opção | No piloto | Depois | Prós | Contras |
| --- | --- | --- | --- | --- |
| **A (recomendada)** | R$ 0 por 90 dias. O MaWall paga a Focus da filial. | **Carta de conversão assinada no dia 1:** preço de parceiro de X% do preço de lista por 12 meses (as fontes falam em 30 a 50% de desconto, koji.so) e decisão binária no dia 90, "assina ou sai" (BVP). | Não depende de cobrança que não existe; tira o atrito de "1 dia"; o compromisso vem do sponsor, da base e da reunião semanal (termos `:138-150`). | Quem pagou R$ 0 tende a ancorar em R$ 0 (pravinkumar.co). A carta assinada com número é o que corrige isso. |
| B | Taxa simbólica a partir do bloco 2, por exemplo 10 a 20% do preço de lista (pravinkumar.co) | Igual à A | Cria um "dono interno" que justifica o gasto | Exige fatura e NFS-e manuais, o que é trabalho do MaWall sem produto; o risco de desistir antes de começar é maior |
| C | Pago com desconto desde o dia 1 | Preço de lista | É o sinal mais forte de que o restaurante pagaria | Exige `BLK-PRICING-001` e `BLK-BILLING-001` decididos antes; atrasa o piloto |

**O dono decide:**
- o preço de lista, que hoje é a referência não aprovada de R$ 490 por filial/mês mais R$ 1.500 (`prova-operacional-90-dias.md:98-101`);
- o X% de parceiro;
- se a taxa de onboarding existe.

Comparação de mercado: a Saipos anuncia "a partir de R$240,79/mês" ([saipos.com/planos-e-precos](https://saipos.com/planos-e-precos), lida em 15/10/2026), com NFC-e e app do garçom incluídos. A diferença para R$ 490 precisa ser justificada pelos números do piloto.

**Critério de conversão** (já escrito em `prova-operacional-90-dias.md:107-109`, mantido): o benefício estimado é pelo menos 3 vezes a mensalidade, o uso se sustenta sozinho e o restaurante diz por escrito que pagaria.

### B5. O que medir, antes e depois

| Indicador | Antes (semana 0) | Depois (dados do MaWall) | Meta-hipótese |
| --- | --- | --- | --- |
| **Tempo de fechamento da conta**: pré-conta pedida até conta paga | Cronômetro em 20 contas por turno, almoço e jantar (planilha simples) | Impressão da pré-conta registrada em auditoria (`documents/documents.service.ts:371-397` gera, `:705` registra `logPrint`) até `Bill.closedAt` (`prisma/schema.prisma`, `model Bill` `:4457`, `closedAt` `:4471`). "Conta pedida" sem impressão: **NÃO ACHADO**, porque o modelo não tem esse carimbo. | −30% (INFERÊNCIA; o cliente espera 4 a 5 min, The Caterer) |
| **Diferença de caixa** | Folha de fechamento do restaurante nos 7 dias | `CashRegister.differenceCents` (`schema.prisma:5201`, `:5215`) por fechamento | −20% (`prova-operacional-90-dias.md:77`) |
| **Giro de mesa** | Contagem de mesas ocupadas por turno (papel) | `TableSession.openedAt` e `closedAt` (`schema.prisma:2563`, `:2574-2575`) ÷ mesas, por turno | +5% (`prova-operacional-90-dias.md:73`) |
| **Adoção pelos garçons** | — | Parcela dos pedidos de mesa lançados por usuário com cargo de garçom (`Order.createdBy`, `schema.prisma:4853`), mais parcela das contas cobradas na mesa | ≥80% na semana 3 (INFERÊNCIA) |
| **Contas fora do MaWall** | — | Contas no papel declaradas pelo sponsor ÷ total | ≤10% na semana 2 (INFERÊNCIA) |
| **Horas até a primeira venda** | — | Do `run.accepted` do provisionamento (runbook `:55-57`) até o primeiro `Bill.closedAt` | ≤8 h corridas, ≤2 h de trabalho do restaurante (§A3) |
| **Suporte** | — | Chamados por semana e por severidade; tempo até a confirmação (termos `:125-130`) | Queda semana a semana; zero SEV1 fora do prazo |
| **NPS do dono do restaurante** | — | Pergunta 0 a 10 nos dias 30, 60 e 90 | ≥40, com média de restaurantes de 42 (koji.so, fonte secundária) |
| **NPS da equipe** (garçom, caixa, cozinha) | Pergunta sobre o sistema antigo no dia 0 | A mesma pergunta nos dias 30 e 90 | Subir em relação ao dia 0 |
| **Erros de dinheiro** | — | Pagamento duplicado, estorno errado, conta fechada com saldo | Zero (`prova-operacional-90-dias.md:56`) |

**Instrumentação que falta** (INFERÊNCIA, trabalho sem o dono):
- um relatório "piloto" que tire os números acima por filial e por turno;
- um carimbo "conta pedida", para não depender da impressão da pré-conta;
- o registro das horas de onboarding pedido pela prova (`:88`).

### B6. Suporte

- **Canal:** um grupo de WhatsApp por restaurante, como nos termos (`:120-122`).
- **Presença:**
  - dias 1 e 2 na loja, durante todo o horário de funcionamento mais 1 h depois do fechamento. É o mesmo desenho do "First Day Support" da Toast (Toast, onboarding guide);
  - o primeiro sábado também na loja (INFERÊNCIA: é o primeiro pico).
- **Prazos:** os de severidade dos termos (`:125-130`), sem SLA comercial.
- **Contorno no papel** sempre impresso e combinado: comanda e caixa manual (termos `:134-136`). Sem internet, o MaWall não fecha conta (plano W2 E12), e isso precisa estar escrito.
- **Teto de carga:** no máximo 1 restaurante em "semana 1" por vez, porque o suporte é uma pessoa (INFERÊNCIA).

### B7. Roteiro da primeira semana (por restaurante)

| Dia | O que acontece | Quem | Pronto quando |
| --- | --- | --- | --- |
| **D−8** | Termos de uma página assinados, com prazo, cadência, carta de conversão e saída (pravinkumar.co, koji.so), mais o DPA. Sponsor nomeado. | Dono do MaWall e sponsor | Assinado |
| **D−7 a D−1** | Base de 7 dias: cronômetro da conta, folha de caixa e giro por turno. O MaWall coleta o cardápio (foto, PDF ou iFood) e a lista da equipe (nome e função). | Restaurante; MaWall acompanha | Base com pelo menos 90% dos turnos |
| **D−1** | O MaWall provisiona a conta, com o número real de mesas (G6), carrega o cardápio (G1), cria os usuários (G2) e manda o convite pelo grupo. O dono do restaurante ativa a conta, cadastra o 2FA e vincula o Mercado Pago (passos 1, 5 e 6). Teste de impressão. | MaWall com o dono, 30 a 60 min remoto | Onboarding guiado `COMPLETED`; 1 Pix de teste pago e estornado |
| **D0, manhã** | 2 h antes de abrir: conferência do cardápio e das mesas, mais 30 min de treino por função (garçom na maquininha ou celular, caixa, cozinha no KDS). | MaWall na loja | Cada pessoa lançou um pedido de teste |
| **D0, serviço** | Primeiro serviço real. O papel fica na gaveta como contorno. | Todos; MaWall no salão | Primeira conta fechada (marca "horas até a primeira venda") |
| **D1** | Segundo dia na loja. Ajustes de cardápio e de praça. Primeiro fechamento de caixa conferido junto. | MaWall na loja | Caixa fechado com diferença registrada |
| **D2 a D4** | Remoto pelo grupo. Leitura diária dos números (contas fora do MaWall, chamados). | MaWall remoto | Nenhum SEV1 aberto |
| **D5 ou D6** (primeiro pico) | Na loja no sábado ou na sexta à noite. | MaWall na loja | Pico sem voltar ao papel |
| **D7** | Revisão de 45 min com o sponsor: números da semana contra a base, lista de pedidos de mudança, decisão de seguir ou ajustar. Pergunta de NPS da equipe. | Dono do MaWall e sponsor | Ata no grupo, com os números e a fonte |

---

## O que depende do dono (fica para o fim)

1. Aceitar, mudar ou recusar o rascunho dos termos, com as 5 mudanças da §A4.
2. Preço de lista e X% de parceiro, para a carta de conversão (§B4, `BLK-PRICING-001`).
3. Duração do trial no piloto: plano de 90 dias ou renovação manual (G8).
4. Entrada do garçom por PIN, sim ou não (G2), e override de usuários acima de 10 (G3).
5. Nomear os 3 restaurantes e os sponsors (`BLK-DESIGN-PARTNERS-001`), dizer a cidade e dizer qual deles é o restaurante do T1 a T4 da nota.
6. Confirmar na Railway o `MAIL_ENABLED` e a retenção (termos `:212-214`).
7. Revisão jurídica do DPA e endereço da sede (termos `:207-209`).

## Trabalho sem o dono, que encurta a entrada (proposta de ordem)

1. G4: verificador de pagamentos lendo o vínculo do Mercado Pago.
2. G6: "quantas mesas?" no provisionamento.
3. G5: 2FA guiado dentro do onboarding.
4. G1: importação do cardápio por planilha, depois por foto ou PDF.
5. Relatório do piloto com os indicadores da §B5.
6. Atualizar o texto do rascunho dos termos (§A4) para o dono só dizer sim ou não.
