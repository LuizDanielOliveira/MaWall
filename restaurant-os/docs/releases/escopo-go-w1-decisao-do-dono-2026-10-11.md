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

## Decisões do dono sobre os achados (11/10/2026)

A primeira versão deste escopo trouxe três achados para o dono decidir. Ele
respondeu no mesmo dia, nesta sessão:

1. **Mesa pelo QR (`PUBLIC_TABLE`) e conta do cliente por senha
   (`PUBLIC_CUSTOMER_PASSWORD_LOGIN`):** _"Incluir no GO"_. As duas estavam
   `true` nos cinco serviços na leitura de 10/10
   ([recibo](./evidence/capacidades-publicas-alinhadas-2026-10-10.md)) e
   ficam ligadas. O perfil beta passou a declarar `"true"` para as duas, com o
   freio `"false"` em `BETA_PROFILE_CANARY_REVERSIBLE` (desligar continua não
   custando evidência). A conta por **código** (`PUBLIC_CUSTOMER_LOGIN`, SMS ou
   WhatsApp) continua `false` e fora.
2. **IA com o Claude:** _"Só leitura no GO"_. O Claude fica ligado, conta a
   conta (`AI_LLM_ENABLED`), para responder e sugerir; `AI_MODE=read-only` nos
   cinco serviços, então a IA não prepara nem executa ação nenhuma, e toda
   mudança continua sendo feita por uma pessoa nas telas. `confirm` (as ações
   confirmadas no chat da #425), `shadow` e `autonomous` ficam fora.
   **Substituída em 12/10/2026 quanto ao `confirm`:** ver a seção seguinte.
3. **Volume desanexado `postgres-volume-gYAq`:** _"Cópia e apagar"_. Não é
   escopo, é inventário: a sessão local faz um dump cifrado fora da Railway, o
   dono apaga o volume no painel e o inventário passa a ser capturado sem
   `--retained-volume`. Passos exatos em
   [`docs/runbooks/railway-inventory.md`](../runbooks/railway-inventory.md)
   ("Volume desanexado"), etapas `volume-copia` e `volume-desanexado` do
   roteiro.

## Decisão do dono de 12/10/2026 — tudo ativado

Em 12/10/2026 o dono decidiu:

> "tudo ativado"

Para a IA, isso troca a resposta de 11/10 ("Só leitura no GO"):
**`AI_MODE=confirm` entra no W1.** O dono já aplicou `AI_MODE=confirm` na
Railway nos cinco serviços de backend que leem a variável: `api`, `worker`,
`worker-analytics`, `worker-outbound` e `kafka-consumer`. Os cinco precisam
pedir o mesmo modo: `/api/health/fleet` reprova com `capability-drift` quando
dois processos divergem.

O que `confirm` faz (código da #425; detalhes em
[`ai-confirm-mode-2026-10-10.md`](./ai-confirm-mode-2026-10-10.md)):

- a Sinapse continua lendo e respondendo tudo o que o `read-only` lê;
- além disso, o Claude **prepara ações** que a pessoa pediu no chat: prato
  novo com a ficha técnica, com o insumo que ainda não existe entrando no
  estoque junto (`menu.create_dish`); mudança de nome, preço, descrição,
  disponibilidade, categoria ou praça de um prato (`menu.update_dish`); e
  mudança de configurações da filial a partir de uma lista fechada
  (`settings.update`; segurança, regionalização, usuários, pagamento,
  assinatura, link público e integrações ficam de fora);
- **nada acontece até uma pessoa confirmar** no botão do cartão. A
  confirmação confere de novo a permissão de quem clicou (`product.manage`,
  `inventory.manage`, `settings.manage`), executa pelos mesmos serviços das
  telas, na transação idempotente da rota (um segundo clique devolve o mesmo
  resultado), e fica na auditoria como `ai.chat_action.executed`, com quem
  confirmou. O rascunho vale uma hora; vencido ou cancelado, não executa;
- o mesmo modo libera o botão **Aplicar** das recomendações de um clique do
  Comando do turno, que também é um clique humano;
- sem provedor de rede o modo cai para `read-only` (o motor determinístico não
  prepara ação).

O que **continua fora**: `shadow` e `autonomous`, os modos em que a IA age sem
a confirmação de uma pessoa. Eles seguem na parede de código
(`BETA_BLOCKED_AI_MODES`, código `AI_01_AI_02_NOT_CERTIFIED`): em produção
resolvem `off` e o preflight recusa o boot. `BLK-AI-MODES-001` continua
`OUT_OF_SCOPE`, agora só por eles.

O que muda no que o GO exige:

- o perfil beta (`BETA_PROFILE.AI_MODE`, `rel-00-beta-candidate.json` e o
  modelo do REL-01) passa de `"read-only"` para `"confirm"`;
- no escopo, a capacidade `AI_MODE` passa a resolver `confirm`, a variável
  `AI_MODE` lida nos cinco serviços passa a aceitar só `confirm`, e a
  capacidade carrega as provas dela, como as outras decisões do dono sem parede
  própria: `ia-claude-producao` e `escopo-producao`, mais as suítes do gate das
  ações confirmadas (preparar só com `confirm`, permissão de quem clica, clique
  repetido, ação vencida, o cartão do prato e das configurações, e a resolução
  do modo com a parede de `shadow`/`autonomous`);
- a prova `ia-claude-producao` exige `AI_MODE=confirm` na API; `read-only`
  passa a reprovar;
- risco residual novo, `IA_ACOES_CONFIRMADAS_SEM_CANARIO_PROPRIO`: o canário do
  Claude mede conversa, custo, latência e privacidade, não a qualidade das
  ações preparadas; o que as segura é a confirmação humana.

**O freio** continua sendo uma variável: `AI_MODE=read-only` nos cinco serviços
tira as ferramentas de preparar ação do chat e a rota de confirmação passa a
responder 404, na hora. Ele **não** está em `BETA_PROFILE_CANARY_REVERSIBLE`
(o mapa é booleano por desenho e `AI_MODE` nunca esteve nele), então puxá-lo é
mudança de escopo: reprova o ensaio (`RELEASE_FEATURE_FLAG_MISMATCH:AI_MODE`) e
as provas `escopo-producao` e `ia-claude-producao` até o perfil e o escopo
voltarem junto.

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
| Pedido na mesa pelo QR, pago com o garçom | `PUBLIC_TABLE` (+ `publicOrderAcceptsTable` por filial) | decisão de 11/10 |
| Conta do cliente por telefone e senha | `PUBLIC_CUSTOMER_PASSWORD_LOGIN` (+ captcha ativo na API) | decisão de 11/10 |
| Sinapse: motor determinístico, ou o Claude nas contas com a IA ligada; o Claude também prepara ações que só acontecem quando uma pessoa com a permissão confirma | `AI_MODE=confirm`, `AI_LLM_ENABLED` por conta | `read-only` certificado em 14/08; Claude por decisão de 11/10 (só leitura); ações confirmadas por decisão de 12/10 |
| E-mail transacional | `MAIL_ENABLED` (fora do catálogo) | ligado na API |

## O que está FORA do W1, e o que o segura desligado

| Superfície | O que segura | Tipo da trava |
| --- | --- | --- |
| Maquininha (TEF) | `TERMINAL_PAYMENTS` resolve `false` em produção (`BLK_TEF_001_NOT_CERTIFIED`); `TEF_ENABLED` exige certificação no schema | parede de código |
| NFC-e e fiscal | `NFCE_ISSUANCE_ENABLED` exige certificação no schema; `NUVEM_FISCAL_ENABLED` | variável + schema |
| Pedidos do iFood | **zero grant de produção** ativo (`IntegrationProductionGrant`); `IFOOD_ENABLED`/`INTEGRATION_WRITES_ENABLED` atrás de `INT_01_NOT_CERTIFIED` | grant por loja + parede |
| WhatsApp, conta do cliente por código | `PUBLIC_CUSTOMER_LOGIN` resolve `false` sem captcha + canal real + cofre | pré-requisito de runtime |
| Segundo marketplace | não existe no código; escrita externa atrás de INT-01 | parede |
| IA que age sem a confirmação de uma pessoa (`shadow`, `autonomous`) | shadow/autonomous resolvem `off` em produção e o preflight recusa (`AI_01_AI_02_NOT_CERTIFIED`); `AI_MODE=confirm` lido nos cinco serviços. Até 12/10 esta linha também tirava o `confirm`, com `AI_MODE=read-only` | parede + variável |
| Central de ajuda | `HELP_CENTER_ENABLED` em zero contas | flag por conta |
| Cadastro sozinho | `SELF_SERVICE_ONBOARDING` resolve `false` e `SELF_SIGNUP_ENABLED` é recusado em produção | parede + schema |
| Cobrança SaaS | `BILLING_LIFECYCLE_ENABLED=false` | variável |
| Suporte agindo como o cliente | `IMPERSONATION_ENABLED` resolve `false` (`SUP_01_NOT_CERTIFIED`) | parede |
| MaWall Desktop Windows | piloto sem distribuição pública e sem assinatura | sem distribuição |

**A trava não é declarada, é lida.** A prova `escopo-producao` (etapa do mesmo
nome no roteiro) lê, só leitura: as capacidades **resolvidas** na API
(`/api/health/version`), a frota sem divergência (`/api/health/fleet`), as
flags por conta no banco (sessão somente leitura), os grants ativos do iFood e
as variáveis da allowlist nos cinco serviços de backend (inclusive
`AI_MODE=confirm`, que até 12/10 era `read-only`, e a purga de retenção
ligada). Qualquer capacidade fora do
W1 ligada, ou dentro dele desligada, reprova a prova — e sem ela os gates G2 e
o GO não fecham.

## Mesa e conta por senha: o que o GO exige delas

Nenhuma das duas é parede de certificação; as provas ficam na própria
capacidade, no escopo (`gateSuites`, `proofs`, `promotion`).

- **Suítes do gate.** A atestação local roda `gate:local --required`, que
  executa os unitários da API e a integração com Postgres real. O escopo
  nomeia os arquivos que provam o comportamento, e o avaliador confere na
  árvore do candidato que cada um existe e está numa suíte que o gate roda
  (arquivo apagado, renomeado ou tirado da lista de integração invalida o
  escopo):
  - conta por senha: Argon2id e limites de senha, teto por IP (/64) e por
    telefone, teto por conta, captcha, sessão presa à loja e ao tenant,
    capacidade desligada fechando as rotas, e a recusa de boot sem captcha
    (`PUBLIC_CUSTOMER_PASSWORD_CAPTCHA_REQUIRED`, teste novo de 11/10);
  - mesa: QR preso à mesa e à filial, mesa fechada recusando, aceite humano
    (o automático recusa pedido de mesa), cupom recusado na mesa, pagamento
    com o garçom na conta da mesa.
- **Leituras de produção, só leitura** (roteiro, fase B; a loja é um slug
  público):
  - `conta-cliente-senha`: uma entrada anônima **sem** token de captcha numa
    loja com a conta ligada precisa responder `400 CAPTCHA_FAILED` (a API
    conta o teto em Redis e recusa antes de olhar conta ou senha; nenhuma linha
    do banco muda), e nenhuma senha guardada pode estar fora do Argon2id.
    `node scripts/sessao-local-go.mjs --etapa=conta-cliente-senha --loja=<slug> --registrar`
  - `mesa-qr`: um QR ativo por mesa; nenhum pedido de mesa aceito pelo
    automático, com cupom ou com cobrança online; e um token que não existe
    responde `404 PUBLIC_TABLE_NOT_FOUND`.
    `node scripts/sessao-local-go.mjs --etapa=mesa-qr --loja=<slug> --registrar`
- **Na promoção:** atestação do gate e `release:verify` no mesmo sujeito.

As duas provas entram no G0 (dinheiro, dado e autoridade).

## Claude no GO: o que o GO exige

O que a #425 (`51edf937`) entregou e entrou no W1 em 11/10: as respostas do
chat que deixaram de ser recusadas, as ferramentas de leitura novas (finanças,
movimento, guia do sistema, configurações) e as sugestões rotuladas. Em 11/10
`AI_MODE=confirm` (ações preparadas no chat) ficou fora; **pela decisão de
12/10 ("tudo ativado") ele também entra**: o Claude prepara a ação e uma
pessoa com a permissão dela confirma (seção "Decisão do dono de 12/10/2026",
acima).

O que segura o Claude em produção já está no código e o roteiro lê: o
preflight só aceita o Claude com `AI_PROVIDER=anthropic` e
`AI_PRODUCTION_APPROVED_PROVIDER=anthropic` (`AI_CLAUDE_PRODUCTION_NOT_APPROVED`),
exige `AI_DAILY_COST_CAP_CENTS`, recusa provedor e chave da OpenAI; a flag
`AI_LLM_ENABLED` é relida a cada chamada (desligar a conta corta na hora); o
teto diário por conta bloqueia a chamada que passaria dele; o texto livre passa
pela redação de PII antes de sair; o registro de prompts guarda só metadados.

- **Suítes do gate:** gateway (flag por conta relida a cada chamada), adaptador
  do Claude, teto de custo, ações só com `confirm` (desligadas em `read-only`),
  preflight do Claude; e, pela privacidade, redação de PII, composição para o
  provedor, segurança do chat, política de retenção e anonimização da conta do
  cliente. Desde 12/10, a capacidade `AI_MODE` nomeia as suítes das ações
  confirmadas: permissão de quem clica, clique repetido sem duplicar, ação
  vencida ou cancelada sem executar, o cartão do prato e das configurações, e
  a resolução do modo com a parede de `shadow`/`autonomous`.
- **`ia-claude-producao`** (leitura de produção, só leitura): variáveis da API
  pela allowlist (as chaves só por presença, nunca o valor; `AI_MODE=confirm`
  desde 12/10, e `read-only` reprova); pelo menos uma
  conta com o Claude; **canário de 7 dias com no mínimo 10 conversas de chat**,
  p95 do chat abaixo do prazo de 24 s, nenhum dia de conta acima de
  `AI_DAILY_COST_CAP_CENTS`, até 5% de falha do provedor (recusa por política
  ou por guarda não conta) e nenhum erro de configuração ou de saldo; e o
  registro de prompts só com os campos de metadados e nada além dos 30 dias de
  retenção. `node scripts/sessao-local-go.mjs --etapa=ia-claude --registrar`
- **`ia-claude-avaliacao`**: o eval ao vivo (duas rodadas do dataset sintético,
  zero falha de segurança, taxa mínima de 85%, p95 abaixo de 24 s) e o teste ao
  vivo (`ai:claude:smoke`, todas as verificações), com a chave do dono, num
  checkout cujo código de IA (`services/api/src/core-ai` e `services/api/evals`)
  é idêntico ao de produção. Custo de centavos.
  `ANTHROPIC_API_KEY=... node scripts/sessao-local-go.mjs --etapa=ia-claude-eval --registrar`

As duas provas entram no G5, que passa a se aplicar ao W1 só pela IA com
provedor. `BLK-AI-CLAUDE-001` e `BLK-PRIVACY-001` passam a `IN_SCOPE`.
`AI_LLM_ENABLED` não tem teto de contas no escopo: o freio é a flag da conta e
o teto diário por conta. Os números do canário (10 conversas, 7 dias, 5%) são
decisão desta sessão, escritos em `release-scope.mjs` para o dono conferir.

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
| `BLK-META-001` | OUT | sem WhatsApp | pré-requisito do login do cliente por código |
| `BLK-MARKETPLACE-002` | OUT | não existe | INT-01 |
| `BLK-PUBLIC-LINK-001` | IN | cupom e vale ligados | navegador da loja W1, `smoke-producao` |
| `BLK-PIX-001` | IN | Pix recebe dinheiro real | estorno Pix real, D+1, estornos |
| `BLK-BILLING-001` | OUT | sem cobrança SaaS | `BILLING_LIFECYCLE_ENABLED` |
| `BLK-FISCAL-001` | OUT | sem NFC-e | `NFCE_ISSUANCE_ENABLED` |
| `BLK-TEF-001` | OUT | sem maquininha | `BLK_TEF_001_NOT_CERTIFIED` |
| `BLK-CARD-001` | IN | cartão recebe dinheiro real | D+1, estornos, navegador |
| `BLK-PRIVACY-001` | IN | conversa com o Claude e conta do cliente estão ligadas | `escopo-producao`, `ia-claude-producao`, `ia-claude-avaliacao`, suítes |
| `BLK-AI-CLAUDE-001` | IN | Claude: só leitura em 11/10; ações confirmadas (`confirm`) em 12/10 | `ia-claude-producao`, `ia-claude-avaliacao`, suítes |
| `BLK-AI-RETIRE-001` | OUT | limpeza, não capacidade | OpenAI recusada no preflight |
| `BLK-HELP-CONTENT-001` | OUT | ajuda desligada | `HELP_CENTER_ENABLED` zero |
| `BLK-HELP-SCOPE-001` | OUT | ajuda desligada | `HELP_CENTER_ENABLED` zero |
| `BLK-AI-MODES-001` | OUT | shadow e autonomous na parede; `confirm` entrou em 12/10 (até lá, só `read-only`) | `AI_01_AI_02_NOT_CERTIFIED`, `AI_MODE` lido |
| `BLK-DESIGN-PARTNERS-001` | OUT | W1 não é piloto medido | sem capacidade |
| `BLK-PRICING-001` | OUT | sem oferta paga | `BILLING_LIFECYCLE_ENABLED` |
| `BLK-HARDWARE-LAB-001` | OUT | W1 não certifica aparelho | Desktop sem distribuição; TEF |
| `BLK-PENTEST-001` | OUT | certificação G6 | sem capacidade |
| `BLK-SELF-SERVICE-001` | OUT | cadastro sozinho desligado | parede + schema |

14 dentro e 16 fora. **Classificar não fecha parede:** as de fora continuam
abertas no Program Truth para qualquer escopo que ligue a capacidade delas, e
as de dentro só fecham com a evidência que cada uma nomeia.

## Gates sobre o W1

G-1, G0, G1, G2 e G5 se aplicam; G3 (piloto pago), G4 (decisão estratégica) e
G6 (certificação) não, porque todas as P0 e paredes deles estão fora do W1. O
G5 se aplica só pela IA com provedor; iFood, segundo marketplace, WhatsApp e
ajuda continuam fora com a trava de cada um. O avaliador recusa um escopo que
declare não aplicável um gate com P0 dentro, ou que use uma parede `IN_SCOPE`
para justificar gate não aplicável. A lista exata de provas por gate está em
`docs/program/README.md` ("Gates sobre o escopo W1").

## O dono confere

1. **Aviso aos clientes sobre a Anthropic.** A cláusula 6 de
   [`docs/lgpd/suboperadores.md`](../lgpd/suboperadores.md) pede aviso com 15
   dias de antecedência sobre suboperador novo. O Claude está em produção desde
   09/10; confirme a data em que avisou.
2. **Canário do Claude:** use o chat com o Claude na sua conta pelo menos 10
   vezes em 7 dias antes de rodar `ia-claude`; sem volume, a prova reprova. O
   valor de `AI_DAILY_COST_CAP_CENTS` na API é o teto por conta e por dia:
   confira se é o que você quer pagar no pior caso, vezes o número de contas.
3. **Mesa:** só as filiais com `publicOrderAcceptsTable` recebem pedido pela
   mesa; a prova `mesa-qr` conta quantas são. Pedido de mesa é pago com o
   garçom: o link recusa Pix e cartão online na mesa.
4. **Conta por senha:** a API só sobe com o captcha ativo; escolha para a sonda
   uma loja cuja filial tem a conta do cliente ligada (sem ela a resposta é
   404 e a prova reprova).
5. **iFood:** `IFOOD_ORDERS_ENABLED` continua `true`. O W1 vale enquanto não
   houver grant de produção; não emita grant durante o W1, ou desligue a flag
   (o freio não custa evidência).
6. **`AI_MODE=confirm`** não tem parede de código: é a sua decisão de 12/10,
   aplicada nos cinco serviços (até 11/10 o W1 exigia `read-only`). O W1 exige
   `confirm` nos cinco; voltar para `read-only` desliga as ações na hora, mas é
   mudança de escopo e reprova `escopo-producao` e `ia-claude-producao` até o
   escopo e o perfil beta voltarem junto. `shadow` e `autonomous` continuam na
   parede (`AI_01_AI_02_NOT_CERTIFIED`).
7. **Vale na porta** está ligado desde 26/09. Se não quiser no W1, desligue e
   tire do escopo.
8. **E-mail** entra no W1 sem prova nova de entrega: a parede está
   `RESOLVED_PROVEN` pela fonte legada, mas a evidência citada
   (`EV-20260825-MAIL-001-005`) não está no repositório.
9. **LGPD:** a produção trata dado pessoal (endereço, telefone, conta do
   cliente, conversa com o Claude). O GO W1 **não** é declaração de
   conformidade LGPD: revisão jurídica do DPA e do aviso, endereço da sede,
   região no painel e tabletop continuam pendentes (`BLK-PRIVACY-001`, risco
   residual `LGPD_NAO_CERTIFICADA`).
10. **Pentest:** produção sem pentest autenticado independente; a entrada por
    senha é superfície pública nova para isso.
11. **Fila morta não financeira:** os 71.042 envelopes de 23/09 (ticks que se
    substituem, zero financeiro) não entram; só os estornos.
12. **3DS produtivo e chargeback** do cartão não são certificados pelo W1.
13. **Aparelhos:** o teste físico no celular (GPS, teclado, perda de conexão)
    continua pendente.

## Como mudar o escopo

Edite `release-scope-w1.json` num commit seu, com a decisão escrita aqui ou
num documento novo. O avaliador reprova escopo incoerente (parede sem
classificação, capacidade `IN` desligada no perfil, trava inexistente no
código, gate não aplicável com P0 ou parede de dentro, prova órfã, suíte do
gate ausente ou fora do gate). Mudar o escopo muda o sujeito do candidato:
provas, atestação e recibo precisam ser refeitos.
