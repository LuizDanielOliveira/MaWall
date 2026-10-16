# Preço, oferta e piloto do MaWall: proposta para o dono decidir

**15/10/2026, revisão 2: corrigida com os 19 achados do verificador.** **Isto é uma PROPOSTA. Nada aqui está decidido.** Preço, oferta e piloto são do dono. As quatro paredes continuam `BLOCKED_DECISION`: `BLK-PRICING-001`, `BLK-BILLING-001`, `BLK-DESIGN-PARTNERS-001` e `BLK-SELF-SERVICE-001` (`docs/program/blockers.md:821`, `:1143`, `:1164`, `:1212`).

**De onde vêm os números:** três pesquisas feitas hoje ([`preco-concorrentes.md`](proposta-preco-oferta-piloto-2026-10-15/preco-concorrentes.md), [`cobranca-saas.md`](proposta-preco-oferta-piloto-2026-10-15/cobranca-saas.md) e [`piloto.md`](proposta-preco-oferta-piloto-2026-10-15/piloto.md), na pasta ao lado), o rascunho dos termos de 25/09 (`docs/releases/termos-do-piloto-decisao-do-dono-PENDENTE-2026-09-25.md`, lido inteiro) e o plano W2 (`docs/releases/nota-fiscal-e-maquininha-decisao-do-dono-2026-10-15.md`). Todo preço de concorrente tem URL e foi lido em 15/10/2026. Nesta revisão foram relidas hoje por mim: Focus NFe (/precos), Saipos Garçom, Food Sistemas (home), Sischef (/planos), Yooga (/planos), a matéria da Payby e as fontes da Resolução CGSN 191/2026.

**Marcas:** **NÃO ACHADO** quer dizer que procurei e não existe número público. **INFERÊNCIA** é conta ou conclusão minha, sem fonte que a afirme. **ESTIMATIVA** é número calculado sobre premissa. **NÃO MEDIDO** é número que existe mas não li. O código foi só lido (worktree `plano-fiscal`, caminhos relativos a `restaurant-os/services/api/` quando começam por `src/` ou `prisma/`).

---

## Adendo de 16/10/2026: quanto custa a nota, de verdade

O dono perguntou se a nota pode sair de graça. Duas pesquisas e um verificador independente releram as páginas em 16/10/2026 ([`nfce-provedores-e-precos.md`](proposta-preco-oferta-piloto-2026-10-15/nfce-provedores-e-precos.md) e [`nfce-emissor-proprio.md`](proposta-preco-oferta-piloto-2026-10-15/nfce-emissor-proprio.md)). O que muda nesta proposta:

- **Não existe NFC-e de graça com API.** A SEFAZ não cobra, mas o **certificado A1 é inevitável e é do restaurante: R$ 150 a 350 por ano**. O único "grátis" oficial (app Nota Fiscal Fácil da SEFAZ, para MEI e Simples em UFs aderentes) é manual, sem API, e não serve ao MaWall. O Free da Notaas (50 notas) não prova produção.
- **A Focus tem duas tabelas.** A geral (Solo R$ 94,90, Start R$ 119,90, Growth R$ 572) cobra R$ 0,11 a 0,125 por documento. A que vale para a NFC-e é a **Retail: R$ 62,90/mês por CNPJ com 500 NFC-e e R$ 0,055 por extra; Retail+ R$ 657,90/mês com CNPJs ilimitados, 9.000 NFC-e e R$ 0,065 por extra** (confirmado valor a valor). "Vários Retail numa conta" segue **NÃO ACHADO** (a FAQ diz "um ou mais CNPJs", o cartão diz "1 CNPJ"); os Termos preveem plano de parceiros sem preço público. Pergunta ao comercial (D-P16).
- **Custo por restaurante por mês, sem o certificado:** 1 restaurante R$ 62,90 / 84,90 / 200,40 (300 / 900 / 3.000 notas); 10 restaurantes no Retail+ R$ 65,79; 100 restaurantes no Retail+ **R$ 20,23 / 59,23 / ~200**. A conta da margem da §3.4 (que usou R$ 62,90 a 84,90) **se sustenta**.
- **Alternativas:** NFE.io Base R$ 220/mês (2.000 notas) e Crescimento R$ 410 (5.000), ~R$ 41-59 por restaurante, excedente não publicado; Notaas SaaS Pro R$ 249 (2.000, R$ 0,15 extra); eNotas, Webmania e PlugNotas só sob consulta; Nuvem Fiscal desativada; ACBr API manda a tabela por e-mail.
- **Emitir sozinho, direto na SEFAZ:** R$ 40-100 mil para construir (8-12 semanas) e R$ 22-150 mil por ano de manutenção (INFERÊNCIA; nenhum relato real de horas), com ponto de equilíbrio **entre 60 e 250 restaurantes**. Não há biblioteca TypeScript madura e permissiva (a nfewizard-io é GPL-3 e só testada em SP); o caminho seria um serviço auxiliar em PHP (sped-nfe). Com a reforma tributária mudando o leiaute até 2027, **não construir agora**; o adaptador da Focus (`FiscalProvider`) deixa a troca para depois.
- **Riscos novos:** (1) **Santa Catarina exige credenciamento da software house (PAF-NFC-e, Ato DIAT 54/2026, publicado 11/09/2026) com taxa, mesmo usando a Focus**; antes de vender em SC, credenciar. (2) Ajuste SINIEF 9/2026: endereço obrigatório na NFC-e em toda venda não presencial desde 03/08/2026 (o delivery já prevê). (3) A vedação de NFC-e para CNPJ foi revogada (Ajuste SINIEF 12/2026).
- **D-P3 revisada (proposta padrão):** nota inclusa até **1.000 notas por mês por filial** (cobre o restaurante de 30 notas por dia) e **R$ 0,10 por nota extra** na fatura. Alternativas: 1.500 inclusas (como antes) ou ilimitada.
- **Os 30 dias grátis da Focus** contam a partir da abertura da conta. Abrir só quando a emissão e o assistente estiverem prontos no MaWall, para o período cobrir a homologação na SEFAZ e as primeiras notas reais do piloto. O MaWall avisa a hora.

## 1. Em uma página

**O preço proposto.** O plano **MaWall** custa **R$ 349 por mês por filial**, sem fidelidade. Inclui salão, mesas e garçom; caixa e balcão; cozinha (KDS); delivery próprio e loja pública com Pix e cartão; iFood; estoque e relatórios; a Sinapse com teto; e a **NFC-e até 1.500 notas por mês** quando a nota estiver em produção (GO W2). Sem taxa de implantação, sem custo por usuário ou por aparelho e **sem taxa sobre as vendas**: o dinheiro entra direto na conta Mercado Pago do restaurante. O anual (R$ 299 por mês) fica para depois da v1 da cobrança, com devolução dos meses não usados (§5.3, D-P6). O preço fica entre o Opdv (a partir de R$ 189) e a Food Sistemas (R$ 890), abaixo dos R$ 490 + R$ 1.500 de referência, que nunca foram aprovados.

**Os planos.** **MaWall** (1 filial): R$ 349. **MaWall Rede** (2 filiais ou mais): R$ 299 por filial, com painel da rede. Acima de 1.500 notas, **R$ 0,07 por nota**, cobrada à mão na v1 (§5.4). Teste de **30 dias grátis**. **Implantação grátis e assistida, em até 2 dias** (véspera e dia), enquanto as peças G1 a G6 não estiverem prontas e medidas. Pagamento integrado exige conta Mercado Pago; sem ela, o cartão da maquininha de outra marca é registrado à mão.

**A margem.** Num restaurante típico (900 notas, mensalidade por Pix a 0,99%, Anexo III, Sinapse no Haiku com teto de R$ 1 por dia), sobram **cerca de R$ 205 por mês, ou 59%**, antes do custo fixo e do suporte. Dois riscos mudam a conta:
- **A IA.** Com o teto de R$ 1 por dia, só o Haiku funciona: no Opus e no Sonnet a reserva de pior caso de UMA chamada (R$ 2,10 a R$ 6,20) já passa do teto e a primeira conversa é negada (§3.5). Com o Opus e o uso típico, a sobra cai para ~R$ 85 (24%).
- **A Focus.** O plano Retail (R$ 62,90) é "para empresas com 1 CNPJ/CPF". Se a Focus não deixar empilhar vários Retail na conta do MaWall, o custo vai para o Retail+ (R$ 657,90 ÷ clientes): **com 1 cliente pago a margem é de −R$ 368; o empate vem com 8 clientes** (§3.4). Precisa de contato comercial com a Focus (D-P16).

**A cobrança.** Primeiro **Pix mensal**, com o QR no painel e no e-mail. O motor existe e está desligado, e **hoje nenhum restaurante consegue pagar** (§5.2). A v1 leva **2,5 a 3,5 semanas de código** (ESTIMATIVA) e só entra em produção depois do GO W2, num escopo próprio (D-P15). A suspensão por falta de pagamento só acontece de madrugada e nunca com mesa ou caixa aberto (proposta nova).

**O piloto.** **3 restaurantes** com salão e garçom, 1 filial cada, um por semana; **90 dias**; **R$ 0**; carta de conversão a **R$ 245 por mês por 12 meses**, assinada com os termos. **O piloto depende da nota:** um restaurante que já emite NFC-e não pode vender sem nota, e no `main` de produção o passo fiscal ainda é obrigatório (o O1 só está no ramo). Proposta: o **R1** opera a partir da produção controlada da nota (T7 do plano W2) e o **R2 e o R3** depois do GO W2. A alternativa é começar antes com o emissor antigo em paralelo, com a digitação dupla medida (§6.7).

**O que o dono precisa decidir (detalhe no §8):**
1. **Preço de lista**: R$ 349, ou R$ 490, ou R$ 249 (D-P1).
2. **Nota fiscal**: inclusa até 1.500 por mês, ou ilimitada (D-P3).
3. **Implantação grátis, assistida, em até 2 dias** no lugar dos R$ 1.500 (D-P4).
4. **Sinapse**: Haiku com R$ 1 por dia, ou Sonnet/Opus com teto maior e margem menor (D-P7).
5. **Garçom entra por PIN**, sem e-mail (D-P8).
6. **Pix primeiro** e nunca suspender no meio do serviço (D-P9, D-P10).
7. **Piloto**: quando cada restaurante começa (depois da nota, ou com emissor em paralelo); nomear os restaurantes, os sponsors e a cidade (D-P12, D-P13).
8. **Suporte do plano pago**: horário real e teto de implantações por semana (D-P18).
9. **Contatos de fora**, que só o dono faz: **Focus comercial**, Mercado Pago comercial, **contador (urgente: a NFS-e nacional vale a partir de 01/11/2026)** e jurídico (D-P16).

---

## 2. Onde o MaWall está contra os concorrentes

### 2.1 Tabela curta

Preços lidos em 15/10/2026. "Inclui" é o que a própria página diz.

| Sistema | Preço publicado (R$/mês) | O que o preço inclui | NFC-e | Implantação | Fidelidade e teste | Fonte |
|---|---|---|---|---|---|---|
| **Consumer** | 59,90 / 179,90 / 269,90 (**valores do anual**; o mensal não é publicado) | Profissional: PDV em rede + comanda do garçom + cardápio digital. Alta Performance: + totem e 1 TEF; TEF extra R$ 21 | ilimitada desde o Essencial (exige A1 e CSC do cliente) | grátis | garantia de 7 dias; "cancele quando quiser" | [loja.consumer.com.br](https://loja.consumer.com.br/) [OFICIAL] |
| **Saipos** (do iFood desde abr/2025) | "a partir de R$ 240,79" | "mais de 70 recursos", entre eles emissão fiscal, estoque e financeiro; bot e roteirização à parte, sem preço. O app Saipos Garçom roda em celular, tablet "ou a maquininha SmartPOS" | sim | "4 dias úteis" | só demonstração; fidelidade NÃO ACHADO | [saipos.com/planos-e-precos](https://saipos.com/planos-e-precos), [saipos.com/saipos-garcom](https://saipos.com/saipos-garcom) [OFICIAL] |
| **Opdv** (do iFood) | "a partir de R$ 189" | Starter: caixa, mesas, delivery, loja, Pix, usuários ilimitados; KDS só no Enterprise | ilimitada desde o Starter | NÃO ACHADO | NÃO ACHADO | [opdv.com.br/planos](https://www.opdv.com.br/planos) [OFICIAL] |
| **Yooga Clube** | **preço publicado em 09/2025: 257 sem fidelidade, 205 no anual. A página /planos de hoje não mostra preço** (só "Plano Fixo" e "Falar com especialista") | todos os módulos, os atuais e os futuros | sim | "sem custo de instalação" | sem multa | [blog.yooga.com.br/clube-yooga](https://blog.yooga.com.br/clube-yooga/) [OFICIAL, 03/09/2025]; [yooga.com.br/planos](https://yooga.com.br/planos) [OFICIAL, sem preço] |
| **Grand Chef** | 199,90 / 299,90 (169,92 / 254,92 no anual) | salão, estoque e financeiro; + marketplaces | **"em breve"** | NÃO ACHADO | 15 dias sem cartão | [grandchef.com.br](https://www.grandchef.com.br) [OFICIAL] |
| **Goomer** | 99,90 / 184,90 / 299,90 (+ QR de mesa a R$ 70 ou R$ 99,90) | cardápio e pedido; KDS e "ver e fechar a conta" pelo QR no Automatizar | **não tem** | NÃO ACHADO | sem fidelidade | [goomer.com.br/planos](https://goomer.com.br/planos) [OFICIAL] |
| **Sischef** | NÃO ACHADO (relato de R$ 500-600) | KDS e delivery só no Enterprise. **TEF: opcional no Economy, 1 terminal no Enterprise, 3 no Premium**; terminal extra +R$ 99,90 | sim | **obrigatória, de R$ 499,90 a R$ 1.500** | NÃO ACHADO | [sischef.com/planos](https://sischef.com/planos) [OFICIAL] + relato [SECUNDÁRIA] |
| **Food Sistemas** | **890** (a home relida hoje não mostra preço) | plano único com tudo: garçom, KDS, iFood, NFC-e, "maquininha integrada", divisão de conta, IA; suporte 24/7 | sim | **grátis, "no mesmo dia"** | sem fidelidade; **"testar por 30 dias grátis"** | [foodsistemas.com.br/precos](https://foodsistemas.com.br/precos/), [foodsistemas.com.br](https://foodsistemas.com.br/) (FAQ) [OFICIAL] |
| **TOTVS Chef** | "a partir de R$ 349" | não detalha | NÃO ACHADO | NÃO ACHADO | NÃO ACHADO | [mhi.com.br](https://mhi.com.br/sistema-totvs-chef/) [SECUNDÁRIA, canal] |
| Colibri, Linx Degust/Menew, CPlug, Hiper | sob consulta | — | declarada | — | — | NÃO ACHADO |
| **MaWall (proposta)** | **349** (anual depois da v1) | tudo, num plano só; sem custo por usuário ou aparelho; sem taxa sobre venda | **inclusa até 1.500 por mês, a partir do GO W2** | **grátis, assistida, até 2 dias** | 30 dias; sem fidelidade no mensal | esta proposta |

**Pista não verificada (fora da âncora de preço):** uma página da Sisfood dizia que o custo real da Saipos "pode passar de R$ 400" com módulos ([sisfood](https://www.sisfood.com.br/saiba-mais/comparativos/saipos-vs-sisfood)). Ela deu 403 em 15/10 e é de concorrente; não sustenta nenhum número desta proposta.

Leitura (INFERÊNCIA a partir da tabela):
- **A faixa do restaurante médio com salão vai de R$ 190 a R$ 890 por loja** nos preços publicados hoje. Pequenos sistemas de delivery cobram de R$ 60 a R$ 300 (`preco-concorrentes.md` §3).
- **Três coisas já viraram padrão:** NFC-e inclusa, implantação grátis e nenhuma fidelidade. Cobrar implantação de R$ 1.500 ou a nota à parte deixaria o MaWall pior que a média.
- **O mercado vai para o plano único:** Yooga Clube, Food Sistemas e Anota AI (set/2026).
- **O iFood é dono de três concorrentes diretos** (Saipos, Opdv e 3S). O MaWall não deve tentar ganhar por ser o mais barato.

### 2.2 O argumento de valor: fatos verificáveis, não "só o MaWall"

A versão anterior dizia "só o MaWall faz". Três itens caíram com fonte pública lida hoje, e por isso a oferta vende **fatos que o cliente confere**, não exclusividade.

**O que o MaWall vende:**
1. **Sem taxa sobre a venda.** Pix, cartão online e maquininha caem na conta Mercado Pago do restaurante (termos de 25/09, §5). A Anota AI cobra uma taxa sobre o pagamento online, com percentual não publicado ([anota.ai](https://anota.ai/)).
2. **NFC-e e KDS no mesmo preço**, sem módulo à parte. Concorrentes cobram à parte: Sischef (TEF extra +R$ 99,90 e implantação obrigatória), Consumer (TEF +R$ 21), Goomer (QR de mesa +R$ 70 a R$ 99,90), Opdv (KDS só no Enterprise).
3. **Sem custo por usuário nem por aparelho** (celular, tablet, tela da cozinha). **Limite técnico de hoje:** 1 maquininha Point Smart integrada por filial; a Point Mini, por vínculo, não tem limite (§3.1).
4. **A Sinapse**, um gerente com IA que aponta exceções e registra a decisão e o resultado. A Food Sistemas cita "IA" sem detalhar; não achei descrição igual nas páginas lidas (INFERÊNCIA).

**O que o MaWall também faz, mas não é exclusivo:**
- **Cobrança na maquininha.** A Smart recebe o valor pela API de Orders e a conta baixa sozinha; a Mini tem o pagamento achado na conta do Mercado Pago e confirmado pelo caixa com um toque. **Já existe no mercado:** o Saipos Garçom roda "na maquininha SmartPOS" ([saipos.com/saipos-garcom](https://saipos.com/saipos-garcom)) e a Food Sistemas anuncia "maquininha integrada" ([foodsistemas.com.br/precos](https://foodsistemas.com.br/precos/)).
- **Conta na Mesa** (QR na pré-conta, cada um paga a sua parte por Pix, a máquina recebe o que falta). **Já existe no mercado:** a Payby faz QR na mesa com divisão por pessoa e Pix ou cartão ([BPMoney, 22/09/2024](https://bpmoney.com.br/bpm-escuta/payby-usa-tecnologia-para-solucionar-pepino-dos-restaurantes)) e a Goomer tem "ver e fechar a conta" pelo QR no Automatizar.
- **Começar rápido.** A Food Sistemas também promete "no mesmo dia"; a Saipos diz 4 dias úteis. O MaWall, hoje, leva de 1 a 2 dias (§4.1).

**"O garçom só com a máquina" ainda não é verdade.** Com a Smart sem SmartApp, o garçom lança o pedido no celular e cobra na Smart: **dois aparelhos**. Com a Mini, o mesmo. A regra do dono ("o garçom só vem com a máquina") só fica completa com o MaWall dentro da Smart (SmartApp, T9), que depende da resposta do Mercado Pago. A oferta não promete isso antes.

**Onde o MaWall perde hoje** (para não vender o que não tem):
- **sem internet, não fecha conta** (E12 do plano W2);
- **o iFood ainda está em homologação**;
- **a NFC-e ainda não está em produção** (é o GO W2);
- **o restaurante não consegue entrar sozinho** (`BLK-SELF-SERVICE-001`);
- **não há integração com balança** (NÃO ACHADO no código);
- **o suporte é uma pessoa só**, contra o 24/7 anunciado por Saipos e Food Sistemas;
- **várias Point Smart integradas por filial** quando a maquininha com tela for liberada: o desenho põe cada aparelho em serviço pela coluna `inService`, e o índice antigo `PaymentTerminal_one_active_per_branch` passa a marcar só o aparelho padrão (`docs/design/maquininha/especificacao.md` §5.2).

---

## 3. Planos propostos

### 3.1 Os dois planos

| | **MaWall** | **MaWall Rede** |
|---|---|---|
| Para quem | 1 filial, com salão, balcão e delivery | 2 filiais ou mais do mesmo dono |
| Mensal | **R$ 349 por filial** | **R$ 299 por filial** |
| Anual | **depois da v1 da cobrança**: R$ 299 por mês, com devolução dos meses não usados (D-P6) | R$ 259 por filial por mês, mesma regra |
| O que inclui | salão e mesas, app do garçom, cobrança na maquininha (Mini por vínculo; Smart quando liberada no T8), Conta na Mesa (quando pronta), caixa e fechamento, balcão, KDS, delivery próprio com mapa, loja pública (link e QR) com Pix e cartão online, iFood (1 conexão), estoque, relatórios, central de alertas, Sinapse com teto, desktop quando distribuído | tudo do MaWall + painel da rede, filiais comparadas e um contato fixo no MaWall |
| Usuários | **sem limite**. Hoje o teste tem 10 (`prisma/migrations/20260714120000_*/migration.sql:1098`); o plano pago abre | sem limite |
| Aparelhos | **sem cobrança por aparelho**, nem Smart nem Mini. A Smart integrada entra quando passar a prova no aparelho real; antes disso, cobra-se na Mini | igual |
| Pagamentos integrados | exigem **conta Mercado Pago** do restaurante. Quem usa Stone, Cielo ou Rede abre a conta e recebe a Point (dias), ou registra o cartão à mão no caixa | igual |
| NFC-e | **inclusa até 1.500 notas por mês por filial** (cerca de 50 contas por dia), a partir do GO W2. Acima: **R$ 0,07 por nota**, cobrada à mão na v1 (§5.4) | igual, por filial |
| Suporte | **WhatsApp no horário de suporte publicado** (o dono define, D-P18), sem prazo de resposta publicado por gravidade até existir uma segunda pessoa. Os prazos SEV0 5 min / SEV1 10 min ficam **só no piloto** (termos de 25/09, §6) | igual, mais o contato fixo |
| Teste grátis | **30 dias**, já no código (`src/commercial/commercial-provisioning.service.ts:9`), com a implantação assistida | igual |
| Implantação | **grátis, assistida, em até 2 dias** (véspera e dia). **Teto: 1 implantação nova por semana** enquanto o suporte for uma pessoa (D-P18) | grátis; uma filial por dia |
| Fidelidade | **nenhuma no mensal** | igual |
| Sinapse (IA) | inclusa, **no Haiku, com teto de R$ 1 por dia por filial** (D-P7; §3.5) | igual; teto da conta = N filiais × R$ 1 |

**Por que dois planos e não três.** A regra do dono é "100% simplificado". Um terceiro plano, só de balcão e delivery por cerca de R$ 199, competiria com Goomer e Anota AI, onde o MaWall não tem vantagem. Fica como alternativa no D-P2.

**Como o código cobra a Rede sem esperar o "preço por filial".** Hoje a fatura é o preço fixo do plano (`src/commercial/subscription-lifecycle.service.ts:912`). Dá para criar versões fixas por quantidade de filiais ("Rede 2", "Rede 3"...), cada uma com o seu `branches.max`, o preço já multiplicado e o `ai.cost.daily.cents` já multiplicado, sem mudar o motor (INFERÊNCIA pela leitura de `PlanVersion`/`PlanEntitlement`, `prisma/schema.prisma:6607-6649`).

### 3.2 NFC-e: inclusa até um limite, porque a nota do MaWall custa por unidade

O MaWall paga a Focus NFe por CNPJ emissor. Relido hoje em [focusnfe.com.br/precos](https://focusnfe.com.br/precos/):
- **Retail:** R$ 62,90 por mês, **"Para empresas com 1 CNPJ/CPF"**, 500 NFC-e e R$ 0,055 por nota extra;
- **Retail+:** R$ 657,90 por mês, **"Para empresas com muitos CNPJs/CPFs"**, CNPJs ilimitados, 9.000 NFC-e e R$ 0,065 por nota extra;
- **NFS-e só no Solo**, a R$ 94,90.

**A dúvida que muda a margem.** O FAQ da mesma página diz que "Todos os nossos planos permitem" emissão "por um ou mais CNPJs", o que contradiz o card do Retail. **NÃO ACHADO na página:** contratar vários Retail numa conta, condição para revenda ou software house, e cadastro de empresas pela API (Token Master) no Retail. Até a Focus responder (D-P16), a proposta mostra os dois cenários.

Custo por filial **se** o Retail puder ser empilhado (ESTIMATIVA, pela tabela):

| Notas por mês | Contas por dia | Custo Focus |
|---|---|---|
| 300 | 10 | R$ 62,90 |
| 900 | 30 | R$ 84,90 |
| 1.500 | 50 | R$ 117,90 |
| 3.000 | 100 | R$ 200,40 |
| 7.500 | 250 | R$ 447,90 |

Custo por filial **se** for preciso o Retail+ (ESTIMATIVA, 900 notas por filial):

| Clientes com nota | Custo Focus por filial |
|---|---|
| 1 | R$ 657,90 |
| 3 | R$ 219,30 |
| 5 | R$ 131,58 |
| 8 | R$ 82,24 (empata com o Retail) |
| 20 | R$ 62,15 |

**Por que não "NFC-e ilimitada" como a Consumer.** Uma casa de 250 contas por dia custaria ao MaWall R$ 448 por mês só de nota no Retail, mais que a mensalidade. Concorrentes que emitem direto na SEFAZ não pagam por nota (INFERÊNCIA). O limite de 1.500 cobre o restaurante típico.

### 3.3 Custos variáveis por restaurante

| Item | Valor por mês | Fonte | Tipo |
|---|---|---|---|
| NFC-e (Focus) | Retail: R$ 62,90 a R$ 117,90 (300 a 1.500 notas). Retail+: R$ 657,90 ÷ clientes | [focusnfe.com.br/precos](https://focusnfe.com.br/precos/), relida hoje | ESTIMATIVA de volume |
| Tarifa do Mercado Pago sobre a mensalidade | **Pix 0,99% no cenário típico** (venda online e assinatura); cartão 3,99% a 4,99%; boleto R$ 3,49 | **trecho de busca**: o [blog MP](https://www.mercadopago.com.br/blog/quanto-custa-receber-pagamentos-via-pix-e-codigo-qr) deu 403; Tecnoblog (`cobranca-saas.md` B4). A página de Assinaturas do MP confirma 4,49% / 4,99% / 3,99% no cartão | **a conferir na tela de tarifas da conta do MaWall** (D-P16) |
| IA (Claude) | Haiku: **até R$ 30** (teto). Opus: ~R$ 150 a 20 conversas por dia | tabela do código (`src/core-ai/common/ai-cost.ts:53-75`); o padrão de hoje é `claude-opus-5-5` nos três papéis (`src/config/env.schema.ts:1308-1319`) | ESTIMATIVA de uso (§3.5) |
| Mapbox | R$ 0 até cerca de 50 restaurantes | [mapbox.com/pricing](https://www.mapbox.com/pricing) | ESTIMATIVA |
| Railway, parte variável | ~R$ 5 | [railway.com/pricing](https://railway.com/pricing); **a fatura real NÃO foi MEDIDA** | ESTIMATIVA |
| Suporte e implantação | horas × valor-hora | **NÃO MEDIDO**; o piloto mede (§6.4) | entra no ponto de equilíbrio |
| NFS-e da mensalidade | R$ 0 pelo Emissor Nacional, à mão | [gov.br/nfse](https://www.gov.br/nfse/pt-br/nt-2023-001-obrigatoriedade-da-nfs-e-nacional-para-o-mei.pdf) | — |
| Imposto sobre a receita | Simples, Anexo III com 6% inicial ou Anexo V com 15,5% inicial | [Tributo Devido](https://tributodevido.com.br/portal/tributacao-no-simples-nacional-para-licenciamento-e-assinatura-de-software/); **o regime do MaWall NÃO foi ACHADO** | depende do contador |

### 3.4 A conta da margem por restaurante

Todas as linhas são ESTIMATIVA. Pix a 0,99%. Railway variável R$ 5. IA no Haiku = o teto cheio de R$ 30 por mês (o gasto real deve ser menor; NÃO MEDIDO).

| Cenário | Preço | Imposto | NFC-e | Tarifa MP | IA | Railway | **Sobra** | **%** |
|---|---|---|---|---|---|---|---|---|
| **Típico:** 900 notas, Pix, Anexo III, Haiku, Focus Retail | 349 | 20,94 | 84,90 | 3,46 | 30 | 5 | **204,70** | **59%** |
| Franquia cheia: 1.500 notas | 349 | 20,94 | 117,90 | 3,46 | 30 | 5 | 171,70 | 49% |
| Pior com teto: 1.500 notas, cartão a 4,99%, Anexo V | 349 | 54,09 | 117,90 | 17,42 | 30 | 5 | 124,59 | 36% |
| **Típico com Opus** (~20 conversas por dia) | 349 | 20,94 | 84,90 | 3,46 | **150** | 5 | **84,70** | **24%** |
| Pior de tudo: Opus + 1.500 notas + cartão + Anexo V | 349 | 54,09 | 117,90 | 17,42 | 150 | 5 | 4,59 | 1% |
| **Focus Retail+ com 1 cliente pago** | 349 | 20,94 | **657,90** | 3,46 | 30 | 5 | **−368,30** | — |
| Focus Retail+ com 3 clientes | 349 | 20,94 | 219,30 | 3,46 | 30 | 5 | 70,30 | 20% |
| Focus Retail+ com 8 clientes | 349 | 20,94 | 82,24 | 3,46 | 30 | 5 | 207,36 | 59% |
| Focus Retail+ com 20 clientes | 349 | 20,94 | 62,15 | 3,46 | 30 | 5 | 227,45 | 65% |
| Anual (depois da v1): 900 notas | 299 | 17,94 | 84,90 | 2,96 | 30 | 5 | 158,20 | 53% |
| Parceiro do piloto (R$ 245): 900 notas | 245 | 14,70 | 84,90 | 2,43 | 30 | 5 | 107,97 | 44% |
| Referência antiga de R$ 490: 900 notas | 490 | 29,40 | 84,90 | 4,85 | 30 | 5 | 335,85 | 69% |

**O que a tabela mostra:**
1. **A Focus é o maior risco no começo.** Se o Retail não puder ser empilhado, os primeiros 7 clientes dão margem baixa ou negativa. A pergunta à Focus (D-P16) vem antes de publicar preço.
2. **A IA é a segunda alavanca.** No Opus, o típico cai de 59% para 24%. "Margem perto de zero" só acontece juntando o pior de tudo (Opus, 1.500 notas, cartão e Anexo V).
3. **O teste de hoje não é "R$ 1.500 por mês de IA".** O plano de teste tem `ai.cost.daily.cents = 5000` (R$ 50 por dia), mas também `ai.requests.month = 1000` (`migration.sql:1102` e `:1105` da migração `20260714120000`), e existe o teto global por conta `AI_DAILY_COST_CAP_CENTS` (`src/config/env.schema.ts:1380-1385`), cujo valor em produção **NÃO foi MEDIDO**. O gasto máximo real do teste é o menor desses três.
4. **Fica de fora o custo fixo e o suporte:** Railway base, horas de suporte e de implantação, deslocamento e o tempo do dono. **Ponto de equilíbrio = (custo fixo do mês + custo do suporte) ÷ ~R$ 205.** Nenhum dos dois foi MEDIDO: a Railway e a Anthropic pedem leitura autorizada pelo dono; o suporte, o piloto mede.

### 3.5 Por que o teto de R$ 1 por dia só funciona no Haiku

Antes de cada chamada, o gateway reserva o custo do **pior caso**: toda a entrada como escrita de cache e toda a saída permitida (`src/core-ai/providers/ai-provider.gateway.ts:103-131`, `src/core-ai/common/ai-cost.ts:144-161`). A entrada é contada como os bytes do pedido em JSON, 1 byte = 1 token (`ai-cost.ts:217-270`). No Opus e no Sonnet, com o fallback de recusa ligado (padrão `ANTHROPIC_REFUSAL_FALLBACK=default`, `env.schema.ts:1327`), a reserva é **dobrada** (`src/core-ai/providers/anthropic/anthropic-messages.adapter.ts:71-74` e `:186-188`). O chat pede no mínimo 16.000 tokens de saída (low), 24.000 (medium) ou 32.000 (high) (`src/core-ai/chat/chat-effort.ts:57-70`).

Reserva de UMA chamada do chat no esforço low (ESTIMATIVA; o tamanho do pedido, de 20 mil a 60 mil bytes, **NÃO foi MEDIDO**):

| Modelo | Reserva por chamada | Cabe em R$ 1 por dia? |
|---|---|---|
| Opus (×2 pelo fallback) | R$ 4,20 a R$ 6,20 | **não**: a primeira conversa é negada |
| Sonnet (×2 pelo fallback) | R$ 2,10 a R$ 3,10 | **não** |
| Haiku | R$ 0,06 a R$ 0,08 (até ~R$ 0,60 com anexo acima de 100 mil tokens, onde o preço sobe 5×) | **sim** |

Quando a reserva estoura o teto, `reserveWithin` lança `QuotaExceeded` (`src/commercial/usage-reservations.service.ts:163-169`), que o gateway devolve como `quota_denied` (`ai-provider.gateway.ts:123-131`). **Regra prática:** com teto T e reserva r, a Sinapse para de responder quando o gasto do dia passa de T − r.

**Mais três pontos do código:**
- **O teto é por conta, não por filial.** O consumo é somado por `tenantId` (`usage-reservations.service.ts:138-160`; `cost-guard.service.ts:70-75`). No Rede, `ai.cost.daily.cents` tem de ser N × o teto.
- **Existe um segundo teto, global por conta:** `AI_DAILY_COST_CAP_CENTS`, que com 0 bloqueia tudo (`env.schema.ts:1380-1385`; `cost-guard.service.ts:34-44`). Ele tem de ser maior ou igual ao maior teto de conta.
- **As chamadas automáticas gastam do mesmo teto:** o resumo do dia (`src/core-ai/daily/daily-summary.service.ts:245`, 2.000 tokens de saída) e a leitura de anexos (`src/core-ai/chat/chat-attachments.service.ts:185`, 8.000 tokens). Cada chamada custa no mínimo 1 centavo (`ai-cost.ts:141`).

**Premissa de uso refeita (ESTIMATIVA):** 20 conversas por dia × até 3 rodadas de ferramenta + 1 resumo do dia + anexos ≈ 60 a 80 chamadas por dia, ou 1.800 a 2.400 por mês. Isso passa da cota de 1.000 requisições do teste: o plano pago precisa de `ai.requests.month` de ~3.000 por filial. **A qualidade da Sinapse no Haiku NÃO foi MEDIDA**: precisa de um eval antes de trocar o modelo.

---

## 4. Implantação

### 4.1 Hoje (ESTIMATIVA, pelos passos do código, `piloto.md` §A2)

| Passo | O que acontece | Quanto custa em tempo |
|---|---|---|
| Criar a conta | Só o super-admin cria (`POST /platform/tenants`), e o cadastro sozinho está desligado | 10 min **mais a espera** |
| Cardápio | Digitado item por item. A importação existe só a partir do iFood | **1 a 4 h** |
| Equipe | Cada garçom precisa de e-mail e senha (`src/users/dto/user.dto.ts:13-31`) | 15 a 40 min |
| Mercado Pago | Exige 2FA antes de vincular (`src/auth/financial-step-up-policy.service.ts:59-75`). O verificador do passo passa sem conferir o vínculo (`src/onboarding/onboarding.service.ts:586-630`) | 10 a 20 min |
| Mesas | O salão nasce com 8 mesas (`src/floor-maps/default-floor-map.ts:14`) | 10 a 30 min de ajuste |
| Treino | Não é passo do sistema | 30 min por função |
| **Passo fiscal** | **Na `main` de produção (69e65a54), `fiscal_setup` ainda é `required: true`** e a conclusão do onboarding falha ("Go-live bloqueado", plano W2 `:24`). O O1 (nota opcional) só existe no commit `8e723ed3` do ramo `feat/nota-fiscal-maquininha` | bloqueia até o O1 chegar a produção |

**Total:** 3 a 6 h de trabalho, mais a espera. Na prática, **1 a 2 dias**, e o onboarding não fecha em produção até o O1 sair.

### 4.2 O roteiro (2 dias de calendário)

| Quando | O que acontece | Quem | Tempo do dono do restaurante |
|---|---|---|---|
| **Primeiro contato** | Demonstração de 20 min no celular. O restaurante manda foto ou PDF do cardápio (ou autoriza o iFood), a lista da equipe (nome e função), o número de mesas e diz se tem conta Mercado Pago | dono e MaWall | 20 min |
| **Véspera, remoto** | O MaWall cria a conta com o número real de mesas, importa o cardápio, cria a equipe por nome e PIN e manda o convite. O dono ativa a conta, cadastra o 2FA e vincula o Mercado Pago. Um Pix de teste é pago e estornado | MaWall, com o dono | **30 min com G4 e G5 prontos; 60 min hoje** |
| **Dia, 2 h antes de abrir** | Conferência do cardápio e das mesas (15 min, com o dono). Treino de 30 min por função, um depois do outro: caixa (com o dono), garçom e cozinha (sem o dono) | MaWall na loja | **45 min** |
| **Dia, serviço** | Primeiro serviço real, com o papel na gaveta como plano B | todos | — |
| **Nota** | A nota liga no onboarding quando o módulo estiver em produção (T7 para o R1; GO W2 para os demais): uns 15 min para quem já tem A1, CSC e os códigos do contador (assistente F6 do plano W2) | dono e contador | 15 min |

**Conta de horas do dono do restaurante:** 20 + 30 + 45 + 15 = **1 h 50 min** com G4 e G5 prontos; **2 h 20 min** hoje. O teto de 2 h só se cumpre com G4 e G5.

**Meta:** do "sim" à primeira conta fechada em **2 dias de calendário** (véspera e dia), com **no máximo 2 horas** do dono do restaurante. "No mesmo dia" só depois de G1 a G6 prontos e medidos no piloto.

**Quem não tem conta Mercado Pago:** abre a conta e pede a Point (dias de entrega), ou começa registrando o cartão da maquininha antiga à mão no caixa. A oferta diz isso.

### 4.3 O que já existe e o que falta

**Já existe:**
- o provisionamento numa transação: conta, teste, filial, salão, cargos e convite (`docs/onboarding-assistido-runbook.md:7-28`);
- o onboarding guiado, com 9 passos conferidos por fatos do sistema (`src/onboarding/onboarding-steps.ts:11-34`);
- a importação de cardápio do iFood (`src/integrations/catalog-import.controller.ts:105`);
- a impressão pelo navegador, o vínculo OAuth do Mercado Pago e o teste de 30 dias.

**Falta.** Tamanhos ESTIMATIVA: **P** = até 1 dia de código, **M** = 2 a 3 dias, **G** = 4 a 7 dias.

| # | Peça | Tamanho | Precisa do dono? |
|---|---|---|---|
| O1 | Nota opcional no onboarding: **já escrita** (commit `8e723ed3`), falta chegar a produção | merge e deploy | **sim**: merge e acompanhamento na Railway |
| G1a | Cardápio por planilha modelo | M | não |
| G1b | Cardápio por foto ou PDF, lido pela IA, como rascunho para conferir | G | não |
| G2 | Garçom por nome e PIN, preso à filial, sem permissão financeira e com bloqueio por tentativas | M a G | **sim** (D-P8) |
| G4 | O passo "pagamentos" confere o vínculo real do Mercado Pago, ou "esta filial só recebe dinheiro e maquininha manual" | P | não |
| G5 | 2FA guiado dentro do onboarding, em vez do erro `MFA_ENROLLMENT_REQUIRED` | P a M | não |
| G6 | Pergunta "quantas mesas?" na criação da conta (`seedDefaultFloorMap` já aceita `tableCount`; `src/tenants/tenants.service.ts:823` não passa o valor) | P | não |
| G8 | Plano de piloto de 90 dias | P | **sim** (D-P14) |
| — | Registro das horas de implantação e de suporte (`prova-operacional-90-dias.md:88`) | P | não |
| G7 | E-mail ligado em produção (`MAIL_ENABLED`) | configuração | **sim** |

**Soma:** cerca de **2 a 3 semanas de código** para G1 a G6 (ESTIMATIVA), um item por vez, cada um com `gate:local`.

**O que não entra aqui:** o restaurante que entra **sozinho** (`BLK-SELF-SERVICE-001`). O schema recusa `SELF_SIGNUP_ENABLED=true` em produção sem preço, cobrança e e-mail (`src/config/env.schema.ts:1076`). Proposta: é o passo seguinte ao piloto.

### 4.4 Cobra implantação?

**Proposta: não.** A referência de R$ 1.500 (`prova-operacional-90-dias.md:98-101`) contradiz "1 dia ou horas"; implantação grátis é padrão (Consumer, Yooga, Food Sistemas); quem cobra vende operação complexa (Sischef). **Exceção possível (D-P4):** fora da região do dono, cobrar só o deslocamento.

---

## 5. Cobrança da mensalidade (o MaWall cobrando os restaurantes)

### 5.1 O que já existe no código

O motor está quase todo pronto e **desligado** (`cobranca-saas.md` §A): catálogo de planos com versões e limites (`prisma/schema.prisma:6607-6649`); assinatura, fatura, pagamento e recibo de evento (`:6651-6820`); régua de atraso de D+1 a D+60 (`src/commercial/subscription-lifecycle.service.ts:79-98`); adaptador do Mercado Pago para cartão salvo, Pix e boleto (`mercadopago-billing-charge.provider.ts`); webhook com HMAC (`mercadopago-billing-webhook.controller.ts:53-199`); reconciliador e e-mail de fatura. O desligamento é por `BILLING_LIFECYCLE_ENABLED`, padrão `false` (`src/config/env.schema.ts:1084`); o escopo W1 só aceita `false` (`docs/releases/release-scope-w1.json:234`).

### 5.2 Por que hoje ninguém consegue pagar (defeitos medidos)

| # | Defeito | Prova |
|---|---|---|
| D1 | Nenhum código grava o meio de pagamento do restaurante (`SaasBillingCustomer`), e não existe tela para isso | 0 escritas fora dos testes |
| D2 | O cartão salvo é cobrado com o `card_id` no lugar do token | `mercadopago-billing-charge.provider.ts:310` |
| D3 | O Pix e o boleto saem com o e-mail do próprio MaWall como pagador | mesmo arquivo, `:348` e `:593` |
| D4 | O restaurante não vê a fatura nem o QR do Pix | só o super-admin vê (`PlatformTenantPanels.tsx:1152-1169`) |
| D6 | Não existe plano pago: a troca de plano responde `BILLING_PRICE_CATALOG_EMPTY` | `subscription-lifecycle.service.ts:618` |
| D7 | No fim do teste, conta sem meio de pagamento cai direto na régua de inadimplente | INFERÊNCIA pela leitura de `openDueCycles` |
| D8 | **A fatura é só o preço fixo do plano**: não há métrica de NFC-e nem linha variável | `subscription-lifecycle.service.ts:912`; capacidades do plano sem nota fiscal (`migration.sql:1096-1116` da `20260714120000`) |
| D9 | **O ciclo é fixo em 30 dias**: um anual pago de uma vez seria seguido de nova fatura mensal | `src/commercial/commercial.types.ts:13` |

### 5.3 Como cobrar pelo Mercado Pago (proposta em 3 passos)

1. **v1, Pix mensal.** É o meio que o restaurante já usa e não pede cartão. Tarifa de 0% a 0,99% (trecho de busca; usar 0,99% na conta). O código de cobrança avulsa existe. Falta mostrar o QR e o copia-e-cola no painel e no e-mail, e pôr o restaurante como pagador.
2. **v2, cartão e anual.** Corrigir o adaptador (D2) e cadastrar o cartão pelos Bricks (D1), mantendo a régua própria. A API de Assinaturas do Mercado Pago (`/preapproval`) cancela sozinha depois de 3 parcelas recusadas ([documentação](https://www.mercadopago.com.br/developers/en/docs/subscriptions/integration-configuration/subscription-no-associated-plan/authorized-payments)), o que briga com a régua de 25/08. **O anual entra aqui**, com crédito de 12 meses no ciclo (D9) e devolução dos meses não usados.
3. **v3, Pix Automático**, quando o Mercado Pago confirmar a API. **NÃO ACHADA** na documentação oficial; há relato de que precisa ser habilitada pelo suporte ([relato](https://github.com/Georlan/sistema-gourmet-bistro/issues/603)). Pergunta para o comercial (D-P16).

### 5.4 O que falta construir

Tamanhos ESTIMATIVA. Nada aqui depende do dono, menos a C6 (depois do D-P1 e do D-P7).

| # | Peça | Tamanho |
|---|---|---|
| C1 | Cadastro do meio de pagamento: Pix na v1, cartão pelos Bricks na v2 (D1) | P (Pix) / G (cartão) |
| C2 | Restaurante como pagador, com e-mail e CNPJ (D3) | P |
| C3 | Fatura visível: `GET /commercial/invoices`, cartão no painel com valor, vencimento, QR e copia-e-cola, e e-mail novo (D4) | M |
| C4 | Aviso em D-7 e D-3 do fim do teste e estado próprio para "sem meio de pagamento", fora da régua de inadimplente (D7) | M |
| C5 | **Suspensão em hora segura (proposta nova).** Hoje a verificação roda de hora em hora e suspende assim que o prazo vence (INFERÊNCIA pela leitura de `suspendExpiredGrace`, `subscription-lifecycle.service.ts:1261-1300`). Proposta: só entre 3h e 6h no fuso da filial e nunca com mesa, conta ou caixa aberto | P a M |
| C6 | Planos pagos na migração (MaWall, Rede 2, Rede 3...), com usuários sem limite, `ai.cost.daily.cents` = N × teto, `ai.requests.month` ~3.000 por filial, e **um teste que prova que a primeira conversa do chat (low, medium e high, com e sem anexo) e o resumo do dia passam com o modelo e o teto escolhidos** (§3.5) | P a M, depois do D-P1 e do D-P7 |
| C7 | Ler o `status_detail` do Mercado Pago: recusa permanente pede troca de cartão no mesmo dia | P (v2) |
| C8 | Modelos de e-mail para D+25 e para a suspensão (`billing-notifications.service.ts:28-33`) | P |
| C9 | Lista mensal "a faturar" para a NFS-e feita à mão, **com as NFC-e autorizadas por filial no mês e o excedente acima de 1.500 calculado** | P |
| C10 | Prova no sandbox do Mercado Pago (assinatura, fatura, webhook e reconciliação), a evidência da `BLK-BILLING-001` | M |
| C11 | **Contar as NFC-e autorizadas por filial** num `UsageEvent` (métrica nova, por exemplo `fiscal.nfce.monthly`), a partir dos documentos fiscais | P a M |
| C12 | **Linha variável na fatura** para o excedente de NFC-e (D8) | M (v2) |

**Na v1, o excedente de NFC-e é cobrado à mão:** a lista C9 mostra quem passou de 1.500 e o MaWall emite um Pix avulso com o valor. Isso fica escrito na oferta.

**Soma da v1 (Pix + C11):** cerca de **2,5 a 3,5 semanas** de código. **v2 (cartão, anual e C12):** mais 2 a 3 semanas.

Para ligar em produção, o dono configura `MERCADOPAGO_SAAS_ACCESS_TOKEN`, a URL e o segredo do webhook e, por último, `BILLING_LIFECYCLE_ENABLED=true`. Antes, decide que a cobrança entra num escopo: o W1 proíbe e o W2 não inclui (D-P15).

### 5.5 A NFS-e do MaWall (a nota da mensalidade)

- **Quem emite:** a Mawall Tecnologia LTDA, CNPJ 68.980.106/0001-32 (termos de 25/09, §1).
- **Imposto:** ISS do município da sede, de 2% a 5%. Item 1.05 ou 1.03 da LC 116, **quem decide é o contador**. Sede, regime e CNAE do MaWall **NÃO ACHADOS**.
- **Proposta:** começar **à mão no Emissor Nacional** (gratuito), com a lista C9. Automatizar depois de uns 20 clientes, pela Focus Solo (R$ 94,90) ou pela API nacional.
- **Prazo, confirmado por várias fontes:** a Resolução CGSN 191/2026, de 04/08/2026, obriga ME e EPP do Simples a emitir a NFS-e pelo Emissor Nacional **a partir de 01/11/2026** (revogou a CGSN 189/2026, que previa 01/09) ([Fenacon](https://fenacon.org.br/reforma-tributaria/simples-nacional-nfs-e-nacional-sera-obrigatoria-para-me-e-epp-a-partir-de-1o-de-novembro-de-2026/); [CRCSP](https://online.crcsp.org.br/portal/noticias/noticia.asp?c=11276); [Jornal Contábil](https://jornalcontabil.com.br/noticia/obrigatoriedade-da-nfs-e-nacional-sera-em-novembro-para-o-simples/amp/); texto em [economia.df.gov.br](https://economia.df.gov.br/documents/d/seec/resol-cgsn-n-191-2026-pdf)). **Faltam 17 dias.** Toda fatura paga do MaWall já cai no Emissor Nacional; o contador entra como **urgente** no D-P16.

### 5.6 Inadimplência e suspensão sem parar o serviço

A régua aprovada em 25/08 já protege a operação (`subscription-lifecycle.service.ts:79-98`; `subscription-access.ts:73-82`):

| Dia de atraso | O que acontece |
|---|---|
| D+1, D+3 e D+5 | novas tentativas; a operação segue inteira |
| D+7 | alerta forte |
| D+15 | `LIMITED`: só bloqueia a expansão; a operação segue inteira |
| D+25 | aviso com data e hora |
| D+30 | `SUSPENDED`: sem pedido novo; os pedidos em andamento terminam; os dados ficam |
| D+60 | `CANCELLED`, sem apagar nada |

**Proposta:** (a) suspensão só de madrugada e nunca com mesa ou caixa aberto (C5); (b) aviso no painel do caixa a partir de D+7, sem toast, no próprio elemento; (c) loja pública e canais respeitam o mesmo bloqueio, como já fazem (`public-store/store-account-gate.ts`, `integrations/channel-account-gate.ts`); (d) pagar reativa na hora, pelo webhook.

---

## 6. Piloto

### 6.1 Perfil

**Entram:**
- restaurante à la carte ou bar com **salão, mesas e garçom**, entre 10 e 30 mesas;
- **1 filial**; **até 10 pessoas**, ou mais se o PIN do garçom (G2) e o limite de usuários estiverem resolvidos;
- de 50 a 250 contas por dia;
- **já recebe pelo Mercado Pago** ou aceita receber, de preferência com a Point Mini. **A dizer na conversa:** a Point Smart integrada só entra depois da prova no aparelho real; até lá, a cobrança é na Mini ou no caixa;
- um dono ou gerente presente, que vira o sponsor;
- uma dor que o restaurante reconhece: fila para pagar, diferença de caixa, comanda perdida ou conta dividida demorada;
- **já emite NFC-e** (contador, A1 e CSC). Isso vale para os 3: quem emite nota não pode vender sem ela.

**Mistura sugerida:** **R1** à la carte, jantar, o restaurante da homologação e da produção controlada da nota (T1 a T4 e T7); **R2** bar com muitas comandas; **R3** almoço executivo com balcão e delivery próprio.

**Ficam fora:** rede com PDV imposto; self-service por quilo (não há balança); quem depende do iFood em mais da metade das vendas; quem fica a mais de 45 min do dono do MaWall.

### 6.2 Quantidade e duração

- **3 restaurantes**, um por semana. **Mais 2** só depois do dia 30 do R1, e só se não houver SEV1 sem resposta no prazo. As fontes falam em 3 a 12 parceiros ([BVP](https://www.bvp.com/atlas/design-partners-the-pre-launch-edge-most-ai-founders-ignore); [pravinkumar.co](https://pravinkumar.co/blog/how-to-run-a-design-partner-program-before-launch-2026)); a `BLK-DESIGN-PARTNERS-001` fala em 3 a 5. O limite real é o suporte, que é uma pessoa.
- **90 dias em 3 blocos de 30**, como no rascunho: **bloco 1** salão, caixa, Mini e nota; **bloco 2** link público e delivery, Conta na Mesa e iFood quando prontos; **bloco 3** sem assistência diária.
- Antes do bloco 1, **7 dias de base**, e não as 2 a 4 semanas do rascunho.

### 6.3 Preço e contrato

- **R$ 0 nos 90 dias.** O MaWall paga a Focus da filial: R$ 63 a R$ 118 por mês no Retail, ou **R$ 219 a R$ 658 por restaurante no Retail+** se a Focus não deixar empilhar o Retail (§3.2).
- **Carta de conversão:** R$ 245 por mês (30% abaixo da lista de R$ 349) por 12 meses, e decisão binária no dia 90. Formato sustentado por BVP ("go paid, or don't") e koji.so (30% a 50% por 12 a 24 meses, [koji.so](https://www.koji.so/docs/design-partner-program)).
- **Como a conversão é cobrada:** **só pelo sistema se o GO W2 e o escopo de cobrança (D-P15) saírem antes do dia 90; senão, a 1ª fatura é emitida à mão (Pix avulso + NFS-e manual no Emissor Nacional).** Isso fica escrito na carta.
- **O risco do R$ 0** é o restaurante se acostumar com o grátis. A carta com o número escrito corrige isso.
- **Contrato:** os termos de 25/09 com as mudanças do §6.9 e o DPA anexo; **uma página** de resumo; saída com 15 dias de aviso, ou imediata na revisão do bloco, sem multa.

### 6.4 O que medir, antes e depois

Tudo sai do banco do MaWall, menos o NPS, a base em papel e as horas do MaWall.

| Indicador | Antes (7 dias) | Depois | Meta-hipótese (INFERÊNCIA) |
|---|---|---|---|
| Tempo para fechar a conta (da pré-conta à conta paga) | cronômetro em 20 contas por turno | impressão da pré-conta (`src/documents/documents.service.ts:705`) até `Bill.closedAt` (`prisma/schema.prisma:4471`) | −30% |
| Diferença de caixa | folha do restaurante | `CashRegister.differenceCents` (`schema.prisma:5215`) | −20% (`prova-operacional-90-dias.md:77`) |
| Giro de mesa | contagem por turno | `TableSession.openedAt` e `closedAt` (`schema.prisma:2574-2575`) | +5% |
| Pedidos lançados pelo garçom | — | `Order.createdBy` com cargo de garçom | ≥80% na semana 3 |
| Contas fora do MaWall | — | declaradas pelo sponsor | ≤10% na semana 2 |
| Horas até a primeira venda | — | da criação da conta ao primeiro `Bill.closedAt` | ≤2 dias de calendário e ≤2 h do restaurante |
| Erros de dinheiro | — | pagamento duplicado, estorno errado, conta fechada com saldo | zero |
| **NFC-e por mês por filial** | notas do mês anterior no emissor antigo | documentos fiscais autorizados (`FiscalDocumentMirror`, `schema.prisma:7255`, status em `:608`, ou o modelo da emissão pela Focus) | mede a premissa de 900 que sustenta a margem |
| **Saúde da nota** (do T7/GO W2 em diante) | — | autorizadas, rejeitadas, pendentes, em contingência e canceladas; tempo de emissão | toda conta fechada com nota autorizada (critério do T7, plano W2 `:242-244`) |
| **Custo de IA por filial e por dia** | — | `UsageEvent` da métrica `ai.cost.daily.cents` e `AiPromptLog.costCents` (`schema.prisma:5680`, `:6822`) | ≤ o teto escolhido (D-P7); conversas negadas por cota = 0 |
| **Horas de suporte e de implantação** por restaurante | — | registro novo (§4.3) | queda semana a semana; entra no ponto de equilíbrio |
| **CAC** | — | horas do dono do MaWall × valor-hora + deslocamento, por restaurante | fecha a `BLK-PRICING-001` (`blockers.md:1172-1173`) |
| NPS do dono e da equipe | pergunta sobre o sistema antigo no dia 0 | dias 30, 60 e 90 | **NPS do MaWall no dia 90 maior que o do sistema antigo no dia 0**, e o dono como promotor (9 ou 10) |

**Benefício em R$ por mês (fórmula escrita, para o critério de conversão):**

> B = (diferença de caixa da base − diferença de caixa no piloto) + (contas a mais por mês pelo giro × ticket médio × margem de contribuição do restaurante) + (horas economizadas no fechamento × custo-hora da equipe) + (mensalidade e taxas do sistema antigo que deixam de ser pagas)

Os valores de ticket médio, margem de contribuição e custo-hora vêm do sponsor no dia 0, por escrito. O critério de conversão é B ≥ 3 × R$ 245 = **R$ 735 por mês**.

**Falta construir** (sem o dono): relatório do piloto por filial e por turno (M), carimbo "conta pedida" (P), registro de horas de suporte e implantação (P) e a contagem de NFC-e (C11).

### 6.5 Roteiro da primeira semana (por restaurante)

| Dia | O que acontece |
|---|---|
| D−8 | **Carta de intenção de uma página** (não vinculante, sem dados pessoais de clientes); sponsor nomeado; começa a base |
| D−7 a D−1 | Base de 7 dias, com um fim de semana, feita pelo restaurante em papel; o MaWall coleta o cardápio e a equipe |
| D−1 | **Base recebida → assinatura dos termos, do DPA e da carta de conversão** (cumpre o item 5 do §11 do rascunho sem mudá-lo). Véspera remota (§4.2); onboarding `COMPLETED` (exige o O1 em produção ou a nota ligada); 1 Pix de teste pago e estornado |
| D0 | Conferência e treino 2 h antes de abrir; primeiro serviço com o MaWall no salão e a nota ligada |
| D1 | Segundo dia na loja; primeiro fechamento de caixa conferido junto |
| D2 a D4 | Suporte remoto pelo grupo, com leitura diária dos números (inclusive notas rejeitadas e custo de IA) |
| D5 ou D6 | Na loja no primeiro pico (sexta à noite ou sábado) |
| D7 | Revisão de 45 min com o sponsor: números contra a base, pedidos de mudança, NPS da equipe |

Regra de carga: só 1 restaurante em "semana 1" por vez.

### 6.6 Critério de saída

| Saída | Quando |
|---|---|
| **Converte** | Mantido de `prova-operacional-90-dias.md:107-109`: o benefício B (fórmula do §6.4) é pelo menos R$ 735 por mês, o uso se sustenta sozinho e o restaurante diz por escrito que pagaria |
| **Estende por 30 dias, uma vez** | A dor é real, mas falta uma peça prometida, por exemplo a Smart ou o iFood |
| **Encerra antes** (proposta) | Um SEV0 de dinheiro sem correção em 24 h; nota fiscal parada sem contingência por mais de 1 serviço; mais de 30% das contas fora do MaWall na semana 4; ou o sponsor ausente em 2 revisões seguidas |

### 6.7 Como encaixa com o GO W2 (o que depende de quê)

**O piloto depende da nota.** Um restaurante que já emite NFC-e não pode passar a vender sem documento fiscal. E a `main` de produção (69e65a54) ainda tem `fiscal_setup` obrigatório; o O1 só existe no ramo (commit `8e723ed3`), e sem ele a conclusão do onboarding falha ("Go-live bloqueado", plano W2 `:24`).

| Restaurante | Começa a operar no MaWall quando | Depende de |
|---|---|---|
| **R1** | na **produção controlada da nota (T7)**, com a nota ligada na filial dele | O1 e P1 (Mini) mesclados e em produção; T1 a T4 (homologação com o CNPJ do R1) concluídos. Antes do T7, o R1 só cede CNPJ, A1 e CSC para a homologação e faz a base |
| **R2 e R3** | depois do **GO W2**, com a nota ligada no onboarding | GO W2 (data **NÃO definida**) |

- O piloto **não trava o GO W2**: o R1 é parte do caminho dele (T1 a T4 e T7). O que trava o começo do piloto é o O1 em produção e a nota.
- **Alternativa (D-P13):** começar antes, com o **emissor antigo em paralelo**. Custo: cada conta lançada duas vezes (no MaWall e no emissor), com o custo e o tempo medidos; "contas fora do MaWall" e o tempo de fechamento ficam contaminados e só valem a partir do dia em que a nota liga; e o sistema antigo segue pago. Contradiz "o MaWall é o PDV" (§6.9 #9). Só faz sentido se o GO W2 atrasar muito.
- O piloto é a evidência que fecha `BLK-DESIGN-PARTNERS-001` (base, piloto, antes e depois) e alimenta `BLK-PRICING-001` (margem, CAC e suporte medidos).
- **Congelamento do GO W2:** a `main` só recebe correção depois do último deploy com migration (plano W2 `:249`). A cobrança v1 (C6 tem migration) não entra nessa janela; vai num escopo próprio depois (D-P15).

### 6.8 Pré-requisitos para assinar

Os mesmos do rascunho, §11, **sem mudança**:
1. DPA revisado, com o endereço da sede **e a cláusula de transferência internacional** (§6.9 #11);
2. aviso de privacidade publicado;
3. `MAIL_ENABLED`, a região e a retenção (`RETENTION_*`) confirmados na Railway;
4. tabletop de incidente;
5. restaurante e sponsor nomeados, **e base recebida** (por isso a assinatura é no D−1, §6.5).

Mais, por esta proposta: **O1 e P1 em produção**, e a nota da filial pronta para ligar (T7 para o R1; GO W2 para os demais).

### 6.9 O que muda no rascunho de 25/09

| # | No rascunho | Proposta |
|---|---|---|
| 1 | "Nota fiscal via Nuvem Fiscal: desligada" (`:187`) | NFC-e pela **Focus**, ligada na filial do piloto; o R1 é o restaurante da homologação e da produção controlada (a Nuvem Fiscal acabou em 31/07/2026) |
| 2 | "Maquininha Point é a única presencial" (`:189`) | A Mini entra pelo vínculo P1. A Smart só depois do T8, **uma por filial**. Conta na Mesa quando pronta. **"Garçom só com a máquina" só com o SmartApp (T9)**; até lá, celular para o pedido e máquina para cobrar |
| 3 | "`AI_MODE=read-only`, sem provedor" (`:156`) | Desde 12/10 a IA é `confirm` com o Claude. A **Anthropic** entra na lista de suboperadores (aviso de 15 dias, cláusula 6 do DPA) |
| 4 | Base de 2 a 4 semanas (`:141-142`) | 7 dias |
| 5 | Teste de 30 dias renovado à mão (`:97-100`) | Plano de piloto de 90 dias (G8) |
| 6 | "Preço de lista: a definir" (`:52-56`) | Carta de conversão com número: R$ 245 por 12 meses, se o D-P1 for R$ 349; cobrança à mão se o sistema não estiver no ar no dia 90 |
| 7 | Limite de 10 usuários e e-mail para cada um (`:71`, `:148-149`) | Garçom por PIN (G2), ou limite maior registrado |
| 8 | Cita `env.schema.ts:911` (`:50`) | A linha certa hoje é `:1084` |
| 9 | Premissa da prova de 90 dias: "sem trocar o PDV" | O MaWall **é** o PDV, com a nota. As métricas de PDV e de nota entram (§6.4) |
| 10 | **§10.5: "IA além de leitura: `shadow` e `autonomous` continuam bloqueados; só recomendações de leitura"** (`:193-194`) | Reescrever: a IA opera em modo **`confirm`** (sugere a ação, a pessoa confirma); `shadow` e `autonomous` seguem bloqueados (`BLK-AI-MODES-001`); teto de custo diário por filial |
| 11 | **Sem cláusula de transferência internacional** | Acrescentar ao DPA: os dados enviados à Sinapse são processados pela Anthropic nos EUA (transferência internacional, LGPD art. 33), com a base legal e as salvaguardas que o jurídico escolher |
| 12 | §6 Suporte (`:118-136`) | Prazos por severidade valem **só no piloto**; horas de suporte registradas |

---

## 7. Riscos e premissas

| Risco ou premissa | Efeito | O que a proposta faz |
|---|---|---|
| **A Focus não deixa empilhar vários Retail** (card "1 CNPJ/CPF" × FAQ "um ou mais") | com 1 a 7 clientes a margem fica entre −R$ 368 e ~R$ 190 | contato comercial antes de publicar preço (D-P16); cenário Retail+ no §3.4 |
| **O teto de R$ 1 por dia nega a Sinapse no Opus e no Sonnet** (reserva de pior caso, ×2 pelo fallback) | a primeira conversa dá `quota_denied` | Haiku com R$ 1, ou teto maior com margem menor (D-P7); teste na C6 |
| **O teto da IA é por conta**, e há um segundo teto global (`AI_DAILY_COST_CAP_CENTS`) | no Rede, N filiais dividem R$ 1; com o global em 0, nada funciona | `ai.cost.daily.cents` = N × teto; global ≥ maior teto de conta (valor em produção NÃO MEDIDO) |
| **A qualidade da Sinapse no Haiku** | respostas piores que no Opus | eval antes da troca; NÃO MEDIDO |
| **O piloto depende do O1 em produção e da nota** | sem eles, o onboarding não fecha e o restaurante vende sem nota | R1 no T7, R2 e R3 depois do GO W2 (§6.7) |
| **Suporte de uma pessoa só** | limita o piloto e qualquer venda | teto de 1 implantação por semana; prazos por severidade só no piloto; horário publicado (D-P18); custo do suporte no ponto de equilíbrio |
| **O iFood é dono de Saipos, Opdv e 3S** | pode empacotar a Saipos com desconto (INFERÊNCIA) | vender fatos verificáveis (§2.2), não o preço |
| **Diferenciais copiáveis** (garçom na SmartPOS, QR na mesa) | "só o MaWall" cairia na primeira comparação | a oferta não usa "só o MaWall" |
| **Sem internet, não fecha conta** (E12) | um serviço parado | plano B no papel, escrito nos termos |
| **Tarifas do Mercado Pago não lidas na fonte oficial** (403) | a margem muda de 0% a 5% | 0,99% no Pix na conta; conferir na tela da conta (D-P16) |
| **Regime tributário do MaWall não achado** | imposto de 6% ou 15,5% | contador (D-P16) |
| **NFS-e nacional obrigatória em 01/11/2026** (confirmada) | a primeira fatura paga já cai no Emissor Nacional | contador urgente (D-P16) |
| **Custo fixo e de suporte não medidos** | ponto de equilíbrio desconhecido | leitura autorizada pelo dono; o piloto mede o suporte |
| **Pix Automático pela API não achado** | cobrança recorrente por Pix fica manual | Pix avulso mensal na v1 |
| **GO W2 sem data** | o começo do piloto e a cobrança no dia 90 ficam sem data | fallback escrito: cobrança à mão |
| **Preços de concorrentes mudam e muitos são "sob consulta"** (a Yooga tirou o preço da página) | a tabela envelhece | data de leitura em cada linha |
| **"Suit"**, o concorrente citado | NÃO ACHADO | o dono confirma o nome ou o site |
| **O restaurante não entra sozinho** (`BLK-SELF-SERVICE-001`) | "se interessar e começar" depende do MaWall | assistido no piloto; cadastro sozinho é o passo seguinte |
| **R$ 0 no piloto ancora o preço em zero** | conversão baixa | carta com número |

**Premissas das contas:**
- 900 notas por mês no restaurante típico (o piloto mede);
- 20 conversas de IA por dia, mais o resumo do dia e os anexos: ~60 a 80 chamadas por dia;
- tamanho do pedido do chat de 20 mil a 60 mil bytes (NÃO MEDIDO);
- US$ 1 = R$ 5 (`ai-cost.ts:3`);
- Simples Nacional; Pix da mensalidade a 0,99%.

---

## 8. Decisões do dono

Cada decisão traz a **proposta padrão** e a **alternativa**. Basta responder "padrão" ou "alternativa", ou mudar o número.

| # | Decisão | Proposta padrão | Alternativa |
|---|---|---|---|
| **D-P1** | Preço de lista | R$ 349 por mês por filial, sem fidelidade | (a) R$ 490, a referência antiga, com 69% de sobra no típico, mais perto da Food Sistemas (R$ 890) que do Opdv (R$ 189); (b) R$ 249, perto de Saipos (R$ 240,79) e Grand Chef (R$ 199,90 a 299,90), com ~45% de sobra |
| **D-P2** | Quantos planos | 2: MaWall e MaWall Rede (R$ 299 por filial) | 3 planos, com um "Balcão e Delivery" de ~R$ 199 sem salão |
| **D-P3** | NFC-e | inclusa até 1.500 notas por mês por filial, a partir do GO W2; R$ 0,07 por nota extra, cobrada à mão na v1 | (a) ilimitada, com o MaWall absorvendo o risco da casa grande; (b) sempre por nota, pior que a média do mercado |
| **D-P4** | Implantação | grátis, assistida, em até 2 dias; "no mesmo dia" só depois de G1 a G6 medidos | R$ 1.500 (referência); ou grátis na região e só o deslocamento fora dela |
| **D-P5** | Teste grátis | 30 dias, com a implantação assistida; a Focus do teste é absorvida | 14 dias; ou garantia de 7 dias como a Consumer |
| **D-P6** | Fidelidade e anual | nenhuma fidelidade no mensal; **o anual fica fora da v1** e entra na v2 com devolução dos meses não usados | anual pré-pago já na v1, por fatura avulsa e crédito manual, com 7 dias para desistir (na prática, 12 meses de fidelidade) |
| **D-P7** | Sinapse (IA) | **os três papéis no Haiku** (`ANTHROPIC_DEFAULT_MODEL`, `_COMPLEX_MODEL` e `_FAST_MODEL` = `claude-haiku-5-5`, troca por variável), teto de **R$ 1 por dia por filial** (no Rede, N × R$ 1 por conta), `AI_DAILY_COST_CAP_CENTS` ≥ o maior teto de conta, `ai.requests.month` ~3.000 por filial; eval de qualidade e o teste da C6 antes de ligar. Margem típica 59% | (a) **Sonnet** com teto de R$ 5 por dia por filial (reserva de R$ 2,10 a R$ 3,10 por chamada; até R$ 150 por mês; margem típica de 24% a 46%); (b) **Opus** com teto de pelo menos R$ 10 por dia (reserva de R$ 4,20 a R$ 6,20 por chamada; uso típico ~R$ 150 por mês, margem 24%; com o teto cheio, R$ 300 por mês e margem negativa); (c) a Sinapse como adicional pago |
| **D-P8** | Usuários e garçom | usuários sem limite; o garçom entra por nome e PIN, sem permissão financeira | manter e-mail para todos e o limite de 10 |
| **D-P9** | Como cobrar a mensalidade | v1 Pix mensal (excedente de nota à mão); v2 cartão, anual e linha variável; v3 Pix Automático | cartão primeiro, como na decisão de 25/08 |
| **D-P10** | Suspensão | manter a régua de 25/08 (D+30 suspende, D+60 cancela) **e** suspender só de madrugada, nunca com mesa ou caixa aberto | manter a régua como está |
| **D-P11** | NFS-e do MaWall | à mão no Emissor Nacional (obrigatório desde 01/11/2026) até ~20 clientes, depois automatizar | Focus Solo (R$ 94,90 por mês) desde o início |
| **D-P12** | Piloto | 3 restaurantes que já emitem NFC-e, 90 dias, R$ 0, carta de conversão a R$ 245 por 12 meses; conversão cobrada à mão se o sistema de cobrança não estiver no ar no dia 90 | (a) taxa simbólica de 10% a 20% a partir do bloco 2; (b) pago com desconto desde o dia 1 |
| **D-P13** | Quem entra e quando | nomear R1, R2 e R3, os sponsors e a cidade. **R1 opera a partir do T7** (nota em produção controlada); **R2 e R3 depois do GO W2**. Pré-requisito: O1 e P1 em produção | (a) começar antes com o **emissor antigo em paralelo**, com a digitação dupla medida e as métricas de PDV valendo só depois da nota; (b) começar só com o R1 e abrir os outros depois do dia 30 |
| **D-P14** | Duração do teste no piloto | plano de piloto de 90 dias (G8) | renovar à mão a cada 30 dias, escrito no runbook |
| **D-P15** | Quando a cobrança entra em produção | depois do GO W2, num escopo próprio, com a prova no sandbox (C10); fora da janela de congelamento | junto do GO W2, o que atrasa o GO |
| **D-P16** | Contatos de fora (só o dono faz) | **Focus NFe comercial (antes de publicar preço):** vários Retail numa conta? cadastro de empresas pela API (Token Master) no Retail? preço de parceiro ou software house? **Contador (urgente, NFS-e nacional a partir de 01/11/2026, faltam 17 dias):** regime, Fator R, município e ISS, item 1.05 ou 1.03, CNAE. **Mercado Pago comercial:** Pix Automático por API, "pagamentos automáticos" com cartão salvo, tarifas da conta (Pix em assinatura), token de produção e segredo do webhook. **Jurídico:** DPA com transferência internacional, termos de uso com a régua escrita, endereço da sede | — |
| **D-P17** | Termos do piloto | aceitar as 12 mudanças do §6.9; carta de intenção no D−8; **assinar termos, DPA e carta de conversão no D−1, depois da base recebida**, cumprindo o §11 do rascunho sem mudá-lo | assinar no D−8 e mudar, por escrito, o item 5 do §11 ("baseline recebida") |
| **D-P18** | Suporte do plano pago | horário de suporte publicado (o dono escolhe, por exemplo das 10h às 23h), sem prazo por gravidade publicado até existir uma segunda pessoa; **teto de 1 implantação nova por semana** | publicar SEV0 5 min / SEV1 10 min para todo cliente, o que exige uma segunda pessoa antes de vender |

**Leituras que só o dono autoriza** e que fecham números desta proposta: a fatura atual da Railway, o gasto da Anthropic, o valor de `AI_DAILY_COST_CAP_CENTS` em produção e o plano e o estado das contas de produção.

---

## 9. Achados recusados

**Nenhum achado foi recusado.** Os 19 foram conferidos e corrigidos. Em dois, a correção foi diferente da sugerida, com prova:

1. **Teto da IA (bloqueante 1): a reserva do Opus é maior que os "~R$ 2,50" do achado.** Com o fallback de recusa no padrão (`ANTHROPIC_REFUSAL_FALLBACK=default`, `src/config/env.schema.ts:1327`), Opus e Sonnet estão em `MODELS_WITH_SERVER_FALLBACK` (`src/core-ai/providers/anthropic/anthropic-messages.adapter.ts:71-74`), e `billableAttempts` devolve 2 (`:186-188`). O gateway multiplica a reserva por esse número (`src/core-ai/providers/ai-provider.gateway.ts:105-115`). A reserva fica entre R$ 4,20 e R$ 6,20 por chamada no Opus, e o D-P7 usa esses números.
2. **Índice da maquininha (importante 5): não é defeito.** A especificação da maquininha decidiu não remover `PaymentTerminal_one_active_per_branch` (§5.2: remover índice é achado bloqueante pela política de migrações). Ele passa a marcar o aparelho padrão da filial, e várias Smart ficam em serviço ao mesmo tempo pela coluna `inService`. Conferido por Claude depois da proposta, em 15/10; a D-P19 saiu.

**Conferências feitas hoje para aceitar os achados:** Focus /precos (card do Retail e FAQ), Saipos Garçom ("maquininha SmartPOS"), Food Sistemas (home sem preço e "30 dias grátis"), Sischef (TEF opcional no Economy, 1 no Enterprise, 3 no Premium), Yooga /planos (sem preço), Payby (BPMoney, 22/09/2024), Resolução CGSN 191/2026 (Fenacon, CRCSP, Jornal Contábil); no código: `onboarding-steps.ts` na `origin/main` 69e65a54 (`required: true`, `:21`) contra o ramo (`required: false`, `:26`, commit `8e723ed3` só em `feat/nota-fiscal-maquininha`), `chat-effort.ts:57-70`, `ai-cost.ts:53-75` e `:144-161`, `usage-reservations.service.ts:138-169`, `cost-guard.service.ts:34-75`, `env.schema.ts:1308-1327` e `:1380-1385`, `migration.sql:1096-1116` da `20260714120000`, `commercial.types.ts:13`, `subscription-lifecycle.service.ts:912`, termos de 25/09 `:186-194` e `:217`, plano W2 `:24` e `:236-249`, `blockers.md:1172-1173`.
