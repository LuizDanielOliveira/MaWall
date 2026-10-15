# Nota fiscal (NFC-e) e maquininha antes do GO

Plano de 15/10/2026, medido na `main` `873f71a7` e conferido por um verificador independente (72 citações; as erradas foram corrigidas).

## As regras do dono (15/10/2026)

1. _"Prefiro colocar a nota fiscal e a maquininha antes do GO."_
2. _"Mantenha a Focus NFe como está no plano; o contador entrega os códigos de cada produto."_
3. _"Pode fazer as coisas, e as coisas que dependem de mim, deixe para o final!"_ e _"eu só tenho a POINT MINI NFC 2"_.
4. _"Isso precisa ser 100% simplificado, para no máximo ter 1 dia ou horas para alguém se interessar pelo sistema e começar a usar ele!"_
5. _"Tem que também funcionar com maquininhas com tela, daí direto o app do garçom já implementado ... nas telas tudo mais"_ e _"precisa ser bem inteligente esse fluxo e cenários"_ (15/10, à tarde). A maquininha com tela (Apêndice A) deixa de ser adiada e entra neste plano.
6. _"Tudo o que você fizer de design novo e frontend novo precisa ser bem detalhado com motions, bonito, UI/UX extremamente bem feito e trabalhado seguindo o padrão e elevando os motions sempre."_
7. _"E sim, desenho aprovado por mim!! Pode aprovar e dar início!"_ (15/10, depois do resumo da [especificação da maquininha](../design/maquininha/especificacao.md)). Fecha a decisão D-1 da especificação: o desenho é lei visual e o código de tela começa.
8. _"Em restaurantes o garçom só vem com a máquina, não com o celular ... adicionar mais um aparelho na mão do garçom é regresso!"_ e _"rodar dentro da máquina é o ideal"_ (15/10). Depois das [pesquisas](../design/maquininha/pesquisas/), o dono escolheu o caminho: _"Sim, siga por esse caminho: envio para a Smart agora, Conta na Mesa, Mini sem nada a mais, e o SmartApp quando o Mercado Pago responder. Vou mandar a mensagem para eles."_
   - **Envio para a Smart agora:** o garçom vai à mesa só com a Point Smart; o valor chega nela pela API de Orders (pelo caixa, ou sozinho quando a mesa pede a conta), com a pré-conta impressa na própria Smart.
   - **Conta na Mesa** (modo novo do MaWall): a pré-conta traz um QR da conta; quem quiser paga a sua parte pelo celular (Pix); a maquininha recebe só o que falta; a mesa fecha quando o último centavo entra.
   - **Mini sem nada a mais:** o garçom cobra na Mini como sempre; o MaWall acha o pagamento na conta do Mercado Pago e o caixa confirma com um toque.
   - **SmartApp** (o MaWall dentro da Point Smart 2, app Android nativo) só depois da resposta do time de Negócios do Mercado Pago, que o dono vai contatar (T9).

Elas substituem duas decisões anteriores: a ordem de 26/08/2026 ("nota fiscal só depois que o pagamento inteiro funcionar") e o escopo W1 de 11/10/2026, que deixava nota e maquininha fora do GO.

## Em uma página

1. **O restaurante começa a usar o MaWall no mesmo dia, sem nota.** A nota é um módulo que cada filial liga quando quiser e nunca trava o começo. Hoje o passo fiscal do onboarding é obrigatório e a conclusão falha sempre ("Go-live bloqueado"); isso muda primeiro (passo O1).
2. **Ligar a nota leva uns 15 minutos para quem já emite nota hoje**, que já tem certificado, CSC e códigos:
   - envia o certificado A1 e o CSC no próprio MaWall;
   - o MaWall cadastra a empresa na Focus NFe pela API, e o restaurante nunca abre conta lá;
   - os produtos herdam os códigos fiscais da categoria, que o contador confirma uma vez por categoria e não produto a produto;
   - uma nota de teste sai na homologação, e a filial liga.

   Quem ainda não tem os três itens continua usando o MaWall enquanto providencia; o A1 sai online, em geral em até 24 h.
3. **Provedor: Focus NFe**, uma conta do MaWall para todos os restaurantes. A Nuvem Fiscal, para quem o código antigo foi escrito, acabou em 31/07/2026.
4. **Maquininha: a Point Mini NFC 2 que o dono tem, sem integração de aparelho.**
   - Nenhum sistema comanda a Mini: ela fica fora da API de integração do Mercado Pago.
   - O caixa cobra na Mini como sempre e toca "Cartão na maquininha" no MaWall. O MaWall acha o pagamento na conta do Mercado Pago da filial e o vincula à conta, trazendo bandeira, autorização, taxa e data de liberação.
   - Não há nada para configurar além do vínculo da conta do Mercado Pago, o mesmo que o Pix já usa.
   - **Maquininha com tela (Point Smart 1/2, Pro 2/3), regra 5:** o MaWall manda o valor para o aparelho pela API de Orders, de todas as telas de cobrança (mesa/PDV, balcão, caixa, Conta e app do garçom), e a conta baixa sozinha quando o cartão é aprovado. Caminho no Apêndice A; a especificação do fluxo e dos cenários sai do desenho de 15/10 e entra aqui antes do código.
5. **A nota sai na tela:** QR e link no celular ou tablet, porque a Mini não imprime. Papel só para quem tiver impressora, e ele é obrigatório quando a SEFAZ cai.
6. **GO:** escopo W2 = W1 + nota fiscal, com duas provas novas. A maquininha integrada (Point Smart) é feita e provada no simulador do Mercado Pago, mas só entra no GO com a prova num aparelho real; sem aparelho, ela fica liberada só por filial e fora do escopo. O GO sai três dias depois do último deploy com migration.
7. **O que depende do dono fica no fim** (§3).

---

## 1. O que foi medido

### 1.1 Nota fiscal

| Peça | Existe? | Onde | O que falta |
| --- | --- | --- | --- |
| Montador do conteúdo da nota | parcial, sem chamador | `services/api/src/integrations/fiscal/nfce-2026-payload.ts:96-209` (7 testes) | Formato da Focus NFe. Identificação, emitente e destinatário completos. ICMS do regime normal, PIS/COFINS, unidade, GTIN, CEST, origem, desconto por item, troco. Grupo de cartão e tradução dos 12 meios de pagamento. **Dois defeitos medidos:** uma conta com taxa de serviço reprova (o montador exige pagamentos = itens − desconto em `:123`; a conta é subtotal + serviço − desconto em `bills/bills.service.ts:2976-2990`); e vale-refeição sai como 05, "crédito loja" (`:67-75`), quando a migração `20260818010000_vale_refeicao_no_link` diz que VOUCHER é vale-refeição (código 11). |
| Emissor | só a porta | `integrations/fiscal/regulated-fiscal-emitter.ts:32-53`: `DisabledFiscalEmitter` recusa tudo; só um teste o usa, e nenhum módulo o registra | Emissor real |
| Provedor | espelho de leitura, sandbox | `integrations/adapters/nuvem-fiscal.adapter.ts`: só `GET /nfce/{id}`, recusa produção (`:331-345`). Um CHECK no banco prende o espelho ao sandbox (`migrations/20260714120000_onda3_commercial_integration_platform/migration.sql:341-365`). | Tudo, na Focus NFe |
| Variáveis `NFCE_ISSUANCE_*` | validadas, sem efeito em runtime | `config/env.schema.ts:1752-1758`; regra de certificação em `:2332-2358` | Ligar ao emissor |
| Dados fiscais da filial | não | `prisma/schema.prisma:738-821` (Tenant) e `:823-987` (Branch): endereço só em texto livre | CNPJ, IE, regime (CRT), endereço com código IBGE, série |
| Dados fiscais do produto | não | `schema.prisma:4026-4100` | NCM, CFOP, CSOSN/CST, CEST, origem, unidade, GTIN, cClassTrib e CST de IBS/CBS |
| Documento fiscal ligado à conta ou ao pedido | não | o espelho (`schema.prisma:7130-7161`) é projeção reconstruível, apagada em cascata com a conexão (`data-retention/retention-policy.ts:1929-1940`) | Modelo próprio, guarda de 5 anos e XML em local privado (o bucket de mídia é público: `media/media-storage.ts:24-27`) |
| Disparo | gancho existe, **sem consumidor fiscal** | `bills.service.ts:2800-2904`: `closeBillWithin` é o único escritor de conta fechada e emite `bill.closed`. Os consumidores de hoje são a projeção, os webhooks públicos e a animação da IA. Há três chamadores: fechar conta paga, baixa da entrega (`delivery/delivery.service.ts:5471-5485`) e mesa zerada. | Consumidor fiscal e job. No delivery, a conta só fecha na baixa, **depois** de a comida sair; o despacho tem carimbo próprio (`dispatchedAt`, `schema.prisma:3226`). |
| Cancelamento | só a porta, que recusa | `regulated-fiscal-emitter.ts:21-25, 49-52` | Tudo |
| Inutilização, contingência, CSC, DANFE | não | zero ocorrências em código | Tudo |
| Telas | não | Configurações sem seção fiscal (`apps/web/src/components/settings/settings.config.ts:57-263`); produto sem campos fiscais (`ProductForm.tsx:86`) | Configuração, campos, estado da nota, lista de notas |
| Impressão | base sem QR | o codificador ESC/POS não tem comando de QR (`printing/escpos-encoder.ts:69-135`); a ponte do Desktop já imprime ESC/POS (`apps/web/src/lib/desktop-bridge.ts:29`) | QR no ESC/POS |
| **Onboarding** | **trava todo restaurante novo** | `fiscal_setup` é obrigatório (`onboarding/onboarding-steps.ts:21`). A conclusão reavalia o passo e falha (`onboarding.service.ts:310-319`), porque o verificador tem `issuanceAdapterImplemented = false` fixo (`:741-756`). | Passo opcional, com o estado real (O1) |
| Texto enganoso | sim | Com a autoridade fiscal ligada (`integrations/integration-authority.ts:181`), o painel diz "Emitir a nota fiscal: Sim" e "O documento fiscal sai por aqui" (`apps/web/src/i18n/locales/parts/pt-BR.integrations.ts:896, 898`), e nada é emitido. A seção fica escondida em produção. | Corrigir no F5 |

**Tamanho, como referência:** o plano arquivado estimava de 28 a 50 pessoa-semanas para a nota completa com uma equipe humana (FISC-001 a 003, `docs/archive/2026-08/plano-paridade-consolidado.md:1507-1509`). É estimativa antiga, não medida. Este plano entrega menos do que aquilo: o provedor faz a parte pesada e o cálculo vem do contador.

### 1.2 Maquininha

- **Todo o código de maquininha do MaWall é de aparelho comandado pelo sistema** (Point Smart, API legada de "payment-intents"):
  - pareamento em `PointTerminalPanel.tsx`;
  - cobrança em `payments/payment-charges.service.ts:2086-2306`;
  - tela só no checkout do garçom (`WaiterCheckout.tsx:925`, único chamador).

  Ele não serve para a Point Mini NFC 2. Continua desligado pela trava `BLK_TEF_001_NOT_CERTIFIED` (`config/release-capabilities.ts:305-315, 724-729`) e é a base da Point Smart integrada (Apêndice A, regra 5 do dono).
- **O que serve à Mini já existe:**
  - os pagamentos manuais de maquininha (`DEBIT_MACHINE`/`CREDIT_MACHINE`, `table-action/PaymentPanel.tsx:97-98`);
  - o vínculo da conta do Mercado Pago da filial por OAuth, que o Pix usa;
  - a consulta de pagamento com taxa, líquido e liberação (`GET /v1/payments`, `mercadopago.client.ts:331-408`);
  - os campos de cartão na cobrança: `cardBrand`, `cardLast4`, `installments`, `authorizationCode` (`prisma/schema.prisma:4727-4746`).
- **Fechamento de caixa:** a decisão de deixar fora da conferência da gaveta o cartão que cai na conta do Mercado Pago já está escrita no código (`cash-registers/cash-registers.service.ts:70-82`).

### 1.3 Escopo e GO

- **Toda prova do GO se prende ao SHA de produção** (`scripts/lib/release-scope.mjs:1915-1919`).
  - A `main` já tem 14 merges (#433 a #446) e 11 migrations depois da produção do W1: 309 contra 298.
  - Se a Railway publicou esses merges, as provas do ramo `go/w1-provas` já morreram, com ou sem nota fiscal.
- **O ramo `go/w1-provas` está 16 commits à frente e 61 atrás.**
  - Um merge com a `main` dá 4 trechos em conflito em 2 arquivos.
  - O ramo exige IA só leitura, e a `main` exige `confirm`, decidido em 12/10.
- **Sobrevivem e precisam vir para a `main`:**
  - a chave do dono: na `main`, o arquivo de chaves autorizadas está vazio, e a promoção reprova (`go-local-promotion.mjs:595-611`);
  - as correções do roteiro `59afb1d6` e `97a0ac36`;
  - os fatos já conferidos, que só precisam ser relidos.
- **O número 298 está fixo em oito lugares:**
  - o manifesto `docs/releases/rel-00-beta-candidate.json:17`;
  - `scripts/sessao-local-go.mjs:102`;
  - `scripts/lib/migration-convergence.mjs:12, 22`;
  - o drill e a evidência de convergência;
  - `release-scope-w1.json:13`;
  - fixtures e testes;
  - documentos.

  Schema e lockfile mudados exigem novo alvo de rollback e novo drill.
- **O Program Truth da `main` está ancorado 63 commits atrás.** O teto é 25 (`scripts/check-program-truth.mjs:175`).
- **Escopo novo:**
  - O `scopeId` aceita `W2` (`release-scope.mjs:320`).
  - Caminhos e ids "w1" estão fixos em `release-scope.mjs:43-44, 47, 49, 76`, `program-truth.source.json:82`, `sessao-local-go.mjs:2382, 3063` e testes.
  - Os textos de `go-local-promotion.mjs:26, 268` citam o W1.
  - Os perfis de navegador (`go-local-promotion.mjs:74-78`) são revistos.
- **Ambiente `homologacao` da Railway:**
  - recusa credencial do Mercado Pago e dinheiro real;
  - exige o iFood ligado ("Um ambiente de ensaio nunca pode cobrar ninguém", `config/homologation-deploy-preflight.ts:51-53, 186-208, 261-269`).

  Não é usado por este plano.

### 1.4 Fatos de fora (lidos em 15/10/2026)

| # | Fato | Consequência | Fonte |
| --- | --- | --- | --- |
| E1 | A Nuvem Fiscal anunciou em 22/04/2026 a desativação do serviço em 31/07/2026. Hoje `www.nuvemfiscal.com.br` não existe no DNS. | O adaptador antigo aponta para um provedor encerrado. | [comunicado](https://www.projetoacbr.com.br/forum/topic/91922-comunicado-de-desativa%C3%A7%C3%A3o-do-servi%C3%A7o-nuvem-fiscal-22042026/), [suporte → ACBr](https://suporte.nuvemfiscal.com.br/t/encerramento-do-suporte-nuvemfiscal-e-migracao-para-o-acbr/5347) |
| E2 | Desde 01/01/2026, SP (fim do SAT) e CE (fim do MFE) usam só NFC-e no varejo. O CE exige NF-e (modelo 55) quando o destinatário é identificado por CNPJ. | A NFC-e é o documento em qualquer UF. | [SP](https://blog.tecnospeed.com.br/sefaz-sp-portaria-sre/), [CE](https://www.contabeis.com.br/noticias/73536/ceara-encerra-mfe-e-cf-e-migracao-para-nfc-e-comeca-em-2026/) |
| E3 | IBS/CBS são obrigatórios na NFC-e do regime normal (CRT 3) desde 03/08/2026 (NT 2025.002 v1.40). Simples Nacional e MEI começam em 2027. | O produto já guarda cClassTrib e CST para 2027. | [IOB](https://noticias.iob.com.br/reforma-tributaria-datas-nf-e-nfc-e/), [CGIBS](https://www.cgibs.gov.br/novo-marco-da-reforma-tributaria-inicia-em-03-de-agosto-com-preenchimento-obrigatorio-dos-campos-relativos-ao-ibs-e-a-cbs) |
| E4 | Delivery em NFC-e usa `indPres = 4` e exige destinatário identificado e endereço de entrega (rejeições 787 e 788). A UF pode recusar (785). | O pedido de entrega leva CPF e endereço até a nota quando a UF exigir. | [Oobj](https://oobj.com.br/bc/rejeicao-787-nfce-como-resolver/), [Receita/ENAT](https://enat.receita.economia.gov.br/pt-br/area_nacional/eventos/x-enat-encontro-nacional-de-administradores-tributarios/noticias/arquivos-pdf/nota-fiscal-de-consumidor-eletronica-nfc-e/at_download/file) |
| E5 | Cartão e Pix (`tPag` 03, 04, 17) exigem o grupo de cartão. Maquininha **não integrada**, caso da Mini, usa `tpIntegra = 2`. No Pix dinâmico, a autorização é o endToEndId. Mercado Pago Instituição de Pagamento: CNPJ 10.573.521/0001-91. | A Mini entra como não integrada; o vínculo do P1 completa bandeira e autorização. | [NT 2023.004](https://ajuda.sankhya.com.br/hc/pt-br/articles/24258905713815-Nota-T%C3%A9cnica-2023-004-v-1-11), [CNPJ](https://cnpj-api.com/en/cnpj/10573521000191) |
| E6 | O DANFE pode deixar de ser impresso se o consumidor concordar, informar CPF/CNPJ e a nota **não** estiver em contingência; cada UF regulamenta (Ajuste SINIEF 20/2023). | Papel é obrigatório em contingência. | [Portal SPED](https://portalspedbrasil.com.br/?p=18654) |
| E7 | Cancelamento até 30 min depois da autorização; por substituição (evento 110112), até 168 h. | A tela mostra o prazo. | [Tecnospeed](https://blog.tecnospeed.com.br/?p=6526) |
| E8 | **Point Mini NFC 2:** leitor Bluetooth ligado ao celular, sem Wi-Fi nem chip, sem impressora. A integração com sistema (API de Orders) lista só Point Smart 1/2 e Pro 2/3, e o deep link da Point está em descontinuação desde fev/2024. | Não há como o MaWall mandar o valor para a Mini; o caminho é vincular o pagamento depois (P1). | [Mini](https://www.idinheiro.com.br/negocios/point-mini-nfc/), [aparelhos integráveis](https://www.mercadopago.com.br/developers/pt/docs/mp-point/overview), [anúncio da API de Orders](https://www.mercadopago.com.br/developers/pt/news/2025/07/16/Transform-your-point-of-sale-with-the-new-integration-between-Point-and-the-Orders-API) |
| E9 | Focus NFe:<br>• cadastro de empresas pela API com o "Token Master";<br>• NFC-e síncrona;<br>• cancelamento em 30 min, inutilização, e-mail e webhooks;<br>• **não calcula imposto** (termos de uso, cláusula 10.1);<br>• Retail R$ 62,90/mês (1 CNPJ, 500 NFC-e, R$ 0,055 a extra) e Retail+ R$ 657,90/mês (CNPJs ilimitados, 9.000 NFC-e), com 30 dias de teste;<br>• mesmo em homologação, exige CNPJ real e A1 válido. | O MaWall cadastra cada restaurante sozinho; os códigos vêm do contador. | [cadastro de empresa](https://doc.focusnfe.com.br/docs/como-cadastrar-uma-empresa.md), [referência](https://doc.focusnfe.com.br/), [termos](https://focusnfe.com.br/termos-de-uso/), [preços](https://focusnfe.com.br/precos/) |
| E10 | O A1 (e-CNPJ) é emitido 100% online, com validação por vídeo de cerca de 15 min. Fica pronto em até 24 h (algumas fontes dizem 1 a 3 dias úteis), custa R$ 180 a R$ 280 por ano e vale 12 meses. | Quem não tem certificado resolve em um dia, sem parar de usar o MaWall. | [Razonet](https://razonet.com.br/contabilidade-digital/como-tirar-o-certificado-digital-e-cnpj-em-2026), [Omie](https://www.omie.com.br/blog/quanto-custa-um-certificado-digital-e-onde-fazer/) |
| E11 | O emissor do próprio Mercado Pago (Sistema de Gestão) emite NFC-e na Point Smart 2 ou pelo navegador, por R$ 79/mês, grátis no mês com R$ 10 mil em vendas pelo Mercado Pago. Não tem API. | Só serve de tapa-buraco fora do MaWall. | [Mercado Pago](https://www.mercadopago.com.br/blog/emitir-nfe-nfce-mercado-pago) |
| E12 | Queda da SEFAZ fica com o provedor (contingência `tpEmis = 9`). Queda da internet da loja não: a fila offline do MaWall exclui dinheiro e fiscal por construção. | Sem internet, a loja não fecha conta no MaWall. | `packages/offline-sync/src/index.ts`, cabeçalho |

---

## 2. Decisões que o plano toma (o dono pode vetar no fim)

| # | Decisão | O que vale |
| --- | --- | --- |
| D2 | Provedor | **Focus NFe**, confirmada pelo dono. O MaWall tem uma conta e cadastra cada restaurante pela API (E9). O motor de impostos da NFE.io foi oferecido e recusado; a NFE.io só volta se a Focus falhar na prova do fim. |
| D3 | Quando a nota sai | **Em toda venda, sozinha.** Mesa e balcão: no fechamento da conta. Delivery: no despacho, porque a comida sai antes da baixa. CPF opcional na mesa e no balcão; obrigatório no delivery quando a UF exigir (E4). |
| D4 | Onde o DANFE sai | **Na tela:** QR para o cliente apontar o celular, link na página do pedido e e-mail. Papel pela impressora do Desktop ou do navegador, para quem tiver. Em contingência, papel é obrigatório (E6); sem impressora, a nota fica pendente e sai sozinha quando a SEFAZ volta (risco a combinar com o contador, §6). |
| D5 | Maquininha | **Point Mini NFC 2, não integrada, com vínculo do pagamento** (P1). **Point Smart/Pro integrada pela API de Orders em todas as telas** (Apêndice A, regra 5 do dono), provada no simulador; aparelho real no fim. |
| D6 | Conta dividida | Uma nota por conta na primeira versão. |
| D7 | Códigos fiscais | **Por categoria, com exceção por produto.** O MaWall traz uma tabela de sugestões para categorias comuns de restaurante; o contador confirma ou corrige a tabela, e cada produto herda da sua categoria. Isso cumpre a regra 2 ("o contador entrega os códigos") em minutos, não em horas. |
| D8 | Onboarding | A nota é **opcional** no onboarding; o restaurante opera sem ela. |
| D9 | Liberação | A nota liga por filial, dentro de um teto global por variável (`NFCE_ISSUANCE_*`). Nada liga sozinho em produção. |

## 3. O que depende do dono (fica para o fim)

Tudo abaixo espera o código ficar pronto. Nenhum item trava o trabalho dos passos do §4.

| # | O quê | Para quê |
| --- | --- | --- |
| T1 | Dados do restaurante piloto: CNPJ, UF, município, regime tributário, inscrição estadual | Prova e primeira nota real |
| T2 | Conta do MaWall na Focus NFe, num plano com o "Token Master" (cadastro de empresas pela API). Os tokens vão como variáveis de ambiente, **nunca pelo chat**. | Emitir por todos os restaurantes |
| T3 | Certificado A1 e CSC (homologação e produção) do restaurante piloto, enviados pelo assistente do MaWall (F6) | Prova na homologação e primeira nota |
| T4 | O contador confirma a tabela de categorias e as exceções | "Matriz assinada" de BLK-FISCAL-001 |
| T5 | Um pagamento real pequeno na Point Mini, com estorno | Confirmar que o vínculo do P1 acha o pagamento |
| T6 | Dizer se a loja tem impressora (D4) | Contingência |
| T7 | Autorizações escritas, uma por vez: merge de cada PR, variáveis na Railway, ligar a nota na filial piloto | Regra da casa para produção e dinheiro real |
| T9 | Mandar ao time de Negócios do Mercado Pago a consulta sobre SmartApps (distribuição para vários restaurantes, homologação, terminal de desenvolvimento, Pix no SDK, o que a tela mostra na order, custo). O dono disse em 15/10: "Vou mandar a mensagem para eles." | Fase 2: o MaWall dentro da Point Smart 2 |
| T8 | Quando houver uma Point Smart/Pro: parear o aparelho na filial piloto e fazer a bateria do Apêndice A (débito, crédito, parcelado, cancelar, recusado, queda de rede, estorno, nota de qualidade ≥ 73) | Liberar a maquininha com tela por filial e tirar BLK-TEF-001 |

## 4. Passos sem o dono, na ordem

Regras de todo passo:
- **PR desligada.** Nada muda para os restaurantes até a liberação por filial.
- **`gate:local` atestado em cada PR, um por vez na máquina.** O repositório não roda GitHub Actions.
- **Nunca alterar migração antiga.** As exceções de release estão amarradas ao SHA do arquivo.
- **Aceite medido.** Teste ou recibo, nunca "pronto" de boca.

**O1. Onboarding sem trava fiscal.**
- `fiscal_setup` deixa de ser obrigatório e mostra o estado real: "não ligada", "pronta para ligar" ou "ligada".
- A conclusão do onboarding não depende dele.
- **Aceite:** um restaurante novo conclui o onboarding sem nota; os testes do verificador fiscal mudam junto.

**P1. Vínculo do pagamento da Point Mini.**
- No registro de "Cartão na maquininha" (mesa, balcão, garçom, caixa), o MaWall consulta os pagamentos aprovados da conta do Mercado Pago da filial (`/v1/payments/search`, mesmo valor, últimos minutos) e mostra os candidatos.
- Com um toque, o pagamento fica vinculado: id, bandeira, últimos 4, parcelas, autorização, taxa, líquido e liberação.
- Sem candidato (outra maquininha, atraso), o registro continua manual, como hoje.
- O pagamento vinculado sai da conferência de papel do caixa, pelo mesmo motivo já escrito em `cash-registers.service.ts:70-82`. O dia seguinte casa pelo id do pagamento.
- **Aceite:** testes com respostas falsas do Mercado Pago (achou um, achou vários, não achou, conta desvinculada); o mesmo pagamento nunca vincula a duas contas. A confirmação com pagamento real é o T5.

**F1. Cadastro fiscal.**
- **Filial:** CNPJ, IE, CRT, razão social, endereço estruturado (CEP, IBGE, UF), série, ambiente da SEFAZ, referência da empresa na Focus e validade do certificado.
- **Categoria:** códigos padrão (NCM, CFOP, CSOSN/CST, CEST, origem, unidade, cClassTrib, CST de IBS/CBS), com a tabela de sugestões do D7 marcada como "a confirmar pelo contador".
- **Produto:** os mesmos campos, opcionais; vazio herda da categoria.
- **Linhas sem produto:** regra para taxa de entrega, taxa de serviço e linha residual.
- **Telas:**
  - Configurações > Nota fiscal;
  - códigos na categoria e no produto;
  - importação CSV do contador, com validação de formato.
- **Trava:** a filial só liga a nota quando todo produto ativo tiver código, próprio ou herdado. A tela lista o que falta.

**F2. Documento fiscal.**
- **Modelo:** documento ligado à conta ou ao pedido (série, número, chave, protocolo, situação, ambiente, total, CPF/CNPJ do destinatário, `indPres`, prazo de cancelamento, referências do XML e do DANFE), mais tentativas (chave idempotente) e eventos.
- **Guarda:** classe de retenção de 1.825 dias, só arquivo, no molde de `COMMERCIAL_LEDGER` (`data-retention/retention-policy.ts:757-811`). XML em bucket privado.
- **Permissões:** isolamento por tenant e permissões de ver, reemitir, cancelar e configurar.

**F3. Emissão.**
- **Adaptador da Focus** escrito pela referência pública da API e provado com transporte falso; a prova real é o fim (§5).
- **Disparo:** fechamento da conta (mesa e balcão) e despacho (delivery). Os dois viram o job `fiscal.issue`, com chave por conta.
- **Montador:** reescrito no formato da Focus, corrigindo os dois defeitos medidos (taxa de serviço e vale-refeição), com destinatário, troco, desconto por item e `indPres` por canal.
- **Pagamentos na nota:** grupo de cartão com os dados da cobrança online e do vínculo da Mini (`tpIntegra = 2`); Pix guardando o endToEndId, que hoje não existe no código.
- **Rejeição:** explicada em português simples, no próprio lugar.

**F4. Cancelar, DANFE e contingência.**
- **Cancelamento:** até 30 min, com motivo e permissão, e fica na auditoria.
- **DANFE:** QR na tela, link na página do pedido, e-mail, impressão pelo navegador e comando de QR no ESC/POS para o Desktop.
- **Contingência:** nota pendente com reenvio automático e papel quando houver impressora.

**F5. Operação.**
- Estado da nota na conta e no pedido.
- Lista de notas do dia.
- Exportação mensal para o contador (XML em ZIP e CSV).
- Alertas: certificado vencendo em 30 dias, rejeição repetida, nota pendente.
- **Aposentar a Nuvem Fiscal:** catálogo, adaptador, `NUVEM_FISCAL_ENABLED`, o texto "O documento fiscal sai por aqui" e a lista de suboperadores (`docs/lgpd/suboperadores.md:22`), trocando pela Focus.

**F6. Assistente "Ligar a nota fiscal" (os 15 minutos).**
1. Envia o A1 (arquivo e senha). O MaWall repassa à Focus pela API de empresas e guarda só a validade e a impressão digital do certificado, nunca o arquivo nem a senha.
2. Digita o CSC e o id.
3. Confere o regime e a série.
4. Revê a tabela de categorias.
5. Uma nota de teste sai na homologação.
6. Liga.

Para quem não tem um dos itens, o assistente explica como conseguir (E10 e o portal da SEFAZ da UF) e deixa a filial operando sem nota. O teto global `NFCE_ISSUANCE_*` e a liberação por filial (D9) entram aqui.

## 5. No fim, com o dono

1. **Homologação na SEFAZ** (T1 a T4): o assistente do F6 com o CNPJ do piloto.
   - **Casos:**
     - venda simples, com desconto, com taxa de serviço, com CPF;
     - delivery com endereço, no despacho;
     - cartão vinculado, Pix, dinheiro com troco, vale-refeição;
     - cancelamento em 30 min;
     - rejeição provocada;
     - contingência.
   - **Conferência:** o contador confere os XML.
   - **Fecha** a parte "rejeições/contingência/numeração homologadas" de BLK-FISCAL-001.
2. **Vínculo real na Mini** (T5): um pagamento pequeno, achado e vinculado, depois estornado.
3. **Produção controlada** (T7):
   - **Configuração:** filial piloto no ambiente de produção.
   - **Casos:** primeira nota real conferida pelo QR na consulta pública; um cancelamento real em 30 min; no dia seguinte, toda conta fechada com nota autorizada; a exportação conferida pelo contador.
   - **Fecha** a parte "XML reconciliado" de BLK-FISCAL-001.
4. **GO W2.**
   - **Já, pequeno (G0):** trazer para a `main` a chave do dono e as duas correções do roteiro.
   - **Escopo:** `release-scope-w2.json` e decisão escrita; NFC-e IN por variável e liberação por filial; BLK-FISCAL-001 IN_SCOPE; duas provas novas (`nfce-homologacao`, `nfce-producao`); recontar as migrations nos oito lugares do 298; novo alvo de rollback; Program Truth reancorado. `TERMINAL_PAYMENTS` e BLK-TEF-001 continuam fora.
   - **Congelamento:** a `main` só recebe correção depois do último deploy com migration; três backups naturais (pelo menos três dias).
   - **Roteiro completo:** 21 provas nas janelas, inventário com no máximo 24 h, gate, `security:local -- --todas`, preflight, verify, navegador, promoção, assinatura do dono e `release:verify-go HEAD`.

## 6. Riscos

| Risco | O que o plano faz |
| --- | --- |
| A Focus também some (a lição da Nuvem Fiscal) | Emissor atrás de porta, XML guardado no MaWall, exportação mensal ao contador. |
| A Focus não libera o cadastro de empresas no plano escolhido | Sem a API, o cadastro de cada restaurante vira um passo manual no painel da Focus, feito pela equipe do MaWall. Continua em horas. Conferido no T2. |
| Código fiscal errado na tabela de categorias | As sugestões vêm marcadas "a confirmar"; nada liga sem o contador (T4). |
| A busca de pagamentos não traz o pagamento da Mini, ou vem sem dados do cartão | O registro continua manual, como hoje, e a nota sai com `tpIntegra = 2` sem os dados. Conferido no T5. |
| SEFAZ fora do ar e loja sem impressora | Nota pendente com reenvio automático; o procedimento é combinado com o contador antes da produção (T6). |
| Internet da loja fora do ar | O MaWall não fecha conta offline (E12). Procedimento escrito com o contador. |
| O certificado A1 passa pelo MaWall no assistente | Só em memória, nunca gravado nem registrado em log; o MaWall guarda só validade e impressão digital. |
| CPF na nota é dado pessoal guardado por 5 anos | Base legal: obrigação legal. A retenção não apaga nota. A Focus entra na lista de suboperadores. |
| 2027: IBS/CBS também no Simples | Os campos já existem na categoria e no produto (F1); o leiaute é da Focus. |
| Custo | Pelos preços publicados, um restaurante com 30 vendas por dia (~900 notas/mês) sai por ~R$ 85/mês no Retail. O Retail+ compensa a partir de ~8 restaurantes nesse volume. Entra no preço do MaWall (BLK-PRICING-001). |

## 7. Fora deste plano

- **Cadastro sozinho de restaurante novo** (`SELF_SERVICE_ONBOARDING`, parede BLK-SELF-SERVICE-001). É a outra metade de "começar em horas": hoje a conta nasce pelo super-admin. Merece um plano próprio.
- NFS-e da mensalidade do MaWall.
- NF-e modelo 55, inclusive venda para CNPJ identificado no CE.
- Nota dos pedidos do iFood.
- TEF genérico (SiTef).
- Contingência offline local, com assinador no Desktop.
- Pix na maquininha.

---

## Apêndice A: maquininha integrada (Point Smart), em execução desde 15/10

Entrou no plano pela regra 5 do dono (15/10, à tarde). O código existente (26/08, revisado em setembro) cobre o caminho feliz contra transporte falso e tem estas lacunas medidas:

- usa a API legada (`/point/integration-api/.../payment-intents`, `payments/mercadopago-point.client.ts:57-58`) em vez da API de Orders;
- o resultado só chega por consulta: o webhook processa só `payment` e chargebacks (`mercadopago-webhook.controller.ts:208, 232`);
- erro do provedor vira HTTP 500 (`payment-charges.service.ts:2283-2293, 2337`; `mercadopago-point.client.ts:359-361`);
- resposta perdida vence a cobrança em 5 min com o aparelho ainda cobrando (`payment-charges.service.ts:4535-4568, 4597-4614`);
- recarregar a tela perde a cobrança (`bills.service.ts:1709-1742`);
- pagamento aprovado e não lançado fica consultando para sempre (`apps/web/src/lib/point-terminal.js:178-192`; `WaiterCheckout.tsx:833-901`);
- só o garçom cobra (`WaiterCheckout.tsx:925`);
- uma maquininha por filial (migração `20260826160000_maquininha_pareada_por_filial`, `:86-96`);
- crédito parcelado vira `DUPLICATE_RELEASE` na conciliação (`settlement/settlement-matcher.ts:438-456`);
- nada medido no provedor (`mercadopago-point.client.ts:24-33`).

O caminho:
1. adaptador na API de Orders com webhook `order` e o simulador do Mercado Pago (aparelho virtual `NEWLAND_N950__SBX0000001`, [testar a integração](https://www.mercadopago.com.br/developers/pt/docs/mp-point/integration-test));
2. queda e retomada (`action_required`);
3. telas em todos os pontos de cobrança;
4. liberação por filial em produção;
5. prova no aparelho real com nota de qualidade ≥ 73 ([qualidade](https://www.mercadopago.com.br/developers/pt/docs/mp-point/integration-quality));
6. só então tirar a trava BLK-TEF-001.
