# Loja App v5 — continuidade verificada em 30/09/2026

Este adendo registra a retomada no Codex. O pedido atual do dono continua sendo
fidelidade ao design, funcionalidades reais, configuração completa e pagamento
sem mudança. Anexos e relatos anteriores são evidência; não concedem autorização
por si mesmos. O dono autorizou diretamente os ajustes necessários na Railway
via CLI e depois determinou configurar serviços externos somente quando a
implementação estiver pronta. O esclarecimento posterior sobre pagamento abaixo
define a finalidade do freeze: preservar função e comportamento financeiro.

### Diretrizes atuais do dono

- Todas as telas, funções, configurações e serviços são para o link público
  nesta campanha; o app próprio futuro não adia essas entregas.
- Login definido como **telefone + código por SMS**, sem WhatsApp como canal
  de autenticação/mensageria automática nesta etapa. Contato externo configurável
  da loja é uma função distinta do provedor de login.
- O dono informou possuir **Twilio, conta trial**. Implementar o transporte SMS
  sobre a porta existente, preservando geração/HMAC/consumo do OTP. Trial não
  comprova entrega de código personalizado nem liberação para clientes públicos.
  Não oferecer login privado por número solto, nem ativar `fake`/`noop` em produção.
- Atualização posterior: **até sair do trial, entrada apenas pelo telefone**.
  Implementar como perfil local do aparelho, sem desafio SMS. Não emitir sessão
  de conta verificada nem procurar conta existente por telefone. Endereços e
  pedidos do próprio aparelho permanecem disponíveis. Histórico/saldo privado
  e sincronização entre aparelhos exigirão SMS real após upgrade e prova.
- Cloudflare/Turnstile e R2 disponíveis; configurar quando houver implementação
  e provas prontas para recebê-los. A autorização Railway já dada persiste.
- Pagamento: o dono esclareceu diretamente que "congelado" significa não quebrar
  a função do pagamento. Visual e integrações auxiliares necessárias podem mudar
  com revisão e regressão completa. Hashes detectam mudança no núcleo; não são
  uma proibição absoluta de alterar CSP, UI ou transporte auxiliar. Preservar
  valores, provider, tokenização, confirmações, idempotência e recuperação.

## 1. Base e material importado

- Checkout autoritativo: `C:/Users/Luiz/Documents/GitHub/MaWall`.
- Branch solicitada e mantida: `feat/loja-app-v5`.
- HEAD inicial da implementação anterior: `b829f80f8ea48d9fef35a70f9f4282588c9d9378`.
- `origin/main` observado: `6c7438109b13b9beae59aa724747ddf21289b233`.
- Antes da continuação, o conteúdo de produto dessas duas referências era
  idêntico. A única diferença era o arquivo `CONTINUAR-LOJA-APP-V5.md`.
- Merge local, sem reescrever os commits anteriores:
  `cbee8d2a8af438c54a8d1e6edd39c328ab1fcb67`. O conflito add/add do arquivo de
  continuidade foi resolvido com a versão de `origin/main`. Nenhum outro
  arquivo teve conflito. O produto permaneceu idêntico a `origin/main`.
- O `pnpm-lock.yaml` de 114 bytes não rastreado na raiz já existia e foi
  preservado. Não incluí-lo em commits. Nenhum clone/worktree novo foi criado.

A sessão autenticada do navegador foi inspecionada. O MCP `claude_design` não
está entre as ferramentas chamáveis desta sessão. A importação foi feita pelos
HTMLs exportados e fornecidos pelo dono, com comparação contra os mockups
versionados. O manifesto e o ZIP ficam em `outputs` do chat projectless.

`Loja App - Telas.dc.html` e `support.js` conferem após normalizar EOL. Em
`Loja App.dc.html`, `AppLoja.dc.html` e `Loja Atual.dc.html`, a diferença é a
ausência de uma linha vazia depois de `<head>`. Não foi encontrada diferença de
conteúdo visual/comportamental. A autoridade visual permanece
`Loja App.dc.html`; o índice define os 25 estados. `support.js` é runtime do
editor e não entra no produto. `AppLoja` e `Loja Atual` são históricos.

## 2. O que foi comprovado nesta retomada

| Prova atual | Resultado | Limite |
| --- | --- | --- |
| Freeze do cliente | 6/6 | Compara arquivos/blocos congelados; não substitui jornada real |
| Freeze da API | 23/23 | Mesmo limite; nenhum processamento de pagamento novo executado |
| Isolamento público | 32 self-tests; 73 arquivos, 280 queries, 0 violações | Gate estático; não é teste de concorrência |
| `git diff --check` antes de implementar | Passou | Higiene do diff |
| Docker local | PostgreSQL, Redis e Kafka em execução; somente Kafka mostrou healthy | Execução não comprova saúde funcional de PostgreSQL/Redis |
| Railway | Último deploy `SUCCESS` dos sete serviços em `1ed8e8ad70f7c13091f41eefaf48fb2361e0a96a` | Estado de deploy, não certificação funcional completa |
| Loja e painel `version.json` | HTTP 200, commit `1ed8e8ad` | Leitura externa atual |
| API `/api/health` | HTTP 200, `status: ok` | Saúde básica |

Os deploys mais recentes de `6c743810` aparecem como `SKIPPED` nos sete serviços:
o commit altera documentação, compatível com os watch patterns. Isso não é
produção executando `6c743810`, nem falha do produto.

Os 9.797 testes unitários de API, 1.094 de integração, 1.071 de menu e o gate
local de 53 etapas são provas históricas do handoff. Não foram todos reexecutados
para certificar as Ondas 2–5 nesta leitura inicial. O workflow lint que travou
no Windows continua sendo uma limitação registrada, não um check aprovado.

## 3. Correções no roteiro de execução

Os arquivos `wave2-3.workflow.js` e `wave4.workflow.js` são roteiros do executor
Claude. Não são scripts Node autônomos. No Codex a execução usa agentes e gates
equivalentes, com dependências explícitas.

1. **S1 sozinho:** casca, Home, identidade, navegação, abas, fila de overlays,
   troca de filial, stories, banners, cupom de boas-vindas e contrato do shell.
   Conservar os percursos atuais enquanto as telas seguintes são implementadas.
2. **Estabilizar interfaces:** shell, estados de navegação, tipos dos serviços,
   estados de submissão e conta definidos antes dos agentes consumidores.
3. **S2 / S3a / S3b em paralelo:** posse exclusiva de arquivos. O integrador
   mantém App, rotas/lazy registry, tokens, dicionários compartilhados, budgets
   e harness base. Os agentes enviam patches/propostas nesses arquivos.
4. **I1:** só começa com handoffs presentes e verificações válidas. Não continuar
   diante de resultado vermelho, ausente ou indeterminado.
5. **S4 / S5 em paralelo:** pedidos/cupons e conta/login; interfaces de
   `me/orders` já definidas. Integrador mantém a mesma posse dos arquivos comuns.
6. **I2:** builds e gates em árvore estável, capturas dos 25 estados, revisão
   independente de fidelidade e engenharia. Corrigir achados e medir novamente.
7. **Onda 4:** painel por áreas disjuntas, com um integrador para API types,
   SettingsCenter, i18n e harness. Preservar os campos e controles atuais.
8. **Onda 5:** prova completa do candidato, orçamento final, evidências e lista
   explícita de desvios/integrações pendentes. Publicação exige decisão do dono.

Não registrar nove placeholders como telas completas. Um chunk só entra na
assertiva quando existe. Não rodar build/gate global enquanto agentes alteram
as fontes. Não atualizar baseline apenas para transformar regressão em verde.
Registrar baseline e comparar o mesmo artefato, nos perfis exigidos.

O arquivo real de FulfillmentPicker está em `src/screens`, e não no caminho
`components` mencionado pelo roteiro. A posse deve seguir o caminho real.
`performance-budget.test.mjs`, `pub03-contract.test.mjs`, dicionários e harness
têm um único dono por etapa. Não deduzir sucesso pela ausência de um relatório.

Na execução atual, A1 pode preparar o painel em paralelo com S1 porque possui
apenas arquivos web. Depois do checkpoint S1, S2 assume produto/sacola e o
integrador assume S5 e arquivos comuns. Essa antecipação não certifica a Onda 4:
suas jornadas e revisão só fecham sobre os contratos e artefatos integrados.

## 4. Pagamento, conta e mesa

Os hashes e as invariantes originais continuam valendo. Não mudar hashes,
duplicar políticas financeiras, interceptar fetch globalmente, inferir conta
por telefone digitado ou esconder mudança de protocolo num wrapper.

### 4.1 Limite encontrado

O `App.submit` existente constrói pedido PICKUP/DELIVERY sem `tableToken`.
O sender congelado não acrescenta Bearer de conta. As APIs novas de conta e mesa
não ficam completamente conectadas ao checkout só por criar telas.

`App.completePlacement` prefere o `fulfillment` antigo do tracking e não resolve
TABLE por `serviceMode`. O recuperador antigo não injeta QR no envio, mesmo que
o contexto seja restaurado após F5 pelo resolver novo.
Essas são costuras de integração reais, não uma indicação para mudar o trilho.

### 4.2 Candidato TABLE aditivo — ainda não provado

- Dispatcher explícito fora dos blocos congelados, com admissão e conclusão
  presenciais próprias; compartilha lock, storage, UUID e transições do motor.
- Snapshot durável do comando sem QR/Bearer/cartão. QR anexado explicitamente
  no último envio ao endpoint atual, usando o contrato de admissão existente.
- Preservar D28: fragmento `#mesa=`, leitura única, `replaceState` para URL limpa,
  `sessionStorage` com TTL de quatro horas e escopo da loja. Isso é distinto do
  snapshot/journal durável em localStorage, que não recebe o QR.
- Sem pagamento online, cupom ou agendamento em TABLE. Sessão OPEN exigida;
  ticket aguarda aceite e nunca entra no automático.
- A política de pré-pagamento continua valendo: TABLE recusa online, mas não
  recebe uma exceção no bloco financeiro congelado que exige pré-pagamento em
  certas combinações de configuração/valor. Nesses casos o pedido presencial
  pode ser indisponível. Explicar a recusa e testar a combinação; não contornar
  a política nem alterar configurações financeiras para habilitar mesa.
- Retry unknown conserva o comando e UUID, jamais gera pedido novo. Recuperação
  distingue TABLE de pedidos antigos e não sobrescreve um comando em aberto.

Testar timeout antes/depois da gravação, F5, QR ausente/expirado/rotacionado,
duas abas, comando antigo unresolved, storage indisponível, modo desativado,
mesa fechada/reaberta e total confirmado → aceite. Freeze verde é necessário,
mas insuficiente para provar essa arquitetura.

### 4.3 Conta no checkout

Claim posterior autenticado pode ligar um ticket possuído pelo tracking token à
mesma conta/telefone verificado, com CAS e escopo tenant/branch. Não deve importar
histórico apenas por telefone. Ele não substitui autenticação no placement:
cupom de conta e `firstOrderOnly` precisam da conta no instante da cotação/envio.
Crédito tardio e bônus de avaliação exigem reconciliação idempotente própria.

Antes de implementar essa costura, registrar proposta concreta de transporte
autenticado, conta estável durante retry/recovery, expiração/logout e matriz de
regressão. O esclarecimento atual do dono permite mudanças auxiliares necessárias
à integração, preservando a função financeira. Revisar mudanças concretas e
provar os fluxos; não usar atualização silenciosa de hashes como certificação.

## 5. Achados de backend a validar antes de ativar as superfícies

Estes itens vieram de leitura atual do código. Não chamar corrida inferida de
falha reproduzida. A proposta de transporte registra caminhos e linhas.

- Nome da rede altera o Tenant no endpoint protegido por `branch.manage`.
  Onda 4 deve resolver a autorização global antes de expor esse campo a gestores
  limitados à filial; ocultação no cliente não substitui autorização da API.
- Endereços: count seguido de create, sem serialização por conta, pode exceder
  cinco sob concorrência. Reproduzir em PostgreSQL e corrigir a atomicidade.
- OTP: reemissão e consumo concorrentes precisam teste com interleaving real;
  caps atualmente são por tenant, não globais. Preflight que aceita SMS não
  prova que exista adaptador operacional de SMS.
- Nome de conta/pontos no agradecimento de avaliação precisa revisão de exposição
  ao possuidor do tracking token. Não acrescentar PII à tela por conveniência.
- Índice sourceIP de tickets falta para alguns scans de cupom/agendamento.
  Medir plano de consulta e criar migration aditiva se necessário.
- Emissão de QR tem rate limit que afeta impressão de mais de trinta mesas;
  listagem de histórico sem paginação precisa limite explícito.
- Realtime: revisar especificamente o caminho `OrdersService.createSentForSession`
  dentro da transação ambiente. O aceite externo já tem deferAfterCommit; não
  generalizar ausência de defer para todos os eventos TABLE.

## 6. Configuração do dono e prova da Onda 4

Manter publicação/slug/URLs, horários, pausas, pedido mínimo, entrega/retirada,
cupons, limites de defesa, aceitação/pagamentos e invalidação de cache existentes.
Adicionar identidade/variantes, imagens/preview, banners, stories, Clube,
avaliações, QR, privacidade e campos do cardápio com serviços reais.

- `branch.manage`: configuração da filial, banners, stories e avaliações.
- `tenant.manage`: Clube e decisões globais da rede.
- `customer.manage`: busca, exportação, exclusão LGPD e revogação de sessões.
  Retenção continua sendo executada pelos jobs do servidor.
- QR: leitura exige `branch.manage` + `table.view`; emissão/rotação exige
  `branch.manage` + `table.manage`; segredo retornado uma vez, sem retry automático.
- Upload: configuração `MEDIA_PUBLIC_BASE_URL` não prova R2 operacional.
  Exercitar upload, confirmação, erro, cancelamento e limpeza de órfãos.
  Limpeza com `null` é permitida mesmo sem armazenamento. `PRODUCT_PHOTO` usa
  `/v1/media/product-uploads` e `product.manage`, não a rota de identidade.
- Preview deve representar dados salvos/draft com distinção visível. Não oferecer
  foco da capa como persistente se não existe campo no DTO; usar crop de arquivo
  ou extensão explícita do contrato.
- `StorefrontPanel` precisa fronteira lazy. Configurações <400 KiB é teto existente,
  não resultado da nova implementação.

O gate web atual visita Configurações, mas não prova especificamente Loja pública.
Adicionar jornada dedicada: permissões/capabilities, carregar, editar/salvar,
erro/retry, upload, reorder acessível, preview, mobile, light/dark. Fixtures atuais
com nove campos antigos são insuficientes para essa prova.

## 7. Integrações externas e janela de tracking

Inventário atual da API na Railway, consultado via CLI sem imprimir segredos:
`PUBLIC_STOREFRONT=true`, `PUBLIC_COUPON=true`, `PUBLIC_CUSTOMER_LOGIN=false`,
`PUBLIC_TABLE=false`; `MEDIA_STORAGE_DRIVER=r2` e base pública configurada;
`MAPBOX_PUBLIC_TOKEN` configurado com prefixo público `pk.`; salt configurado.
Canal/provedor OTP e referência de credencial ausentes. Provider, secret e
sitekey de CAPTCHA ausentes. R2/Mapbox configurados não comprovam operação,
CORS ou restrições. Nenhuma variável foi alterada nesta consulta.

As paredes externas restantes incluem configuração/habilitação Twilio para SMS,
CAPTCHA e prova operacional R2/Mapbox. O dono disponibiliza Cloudflare/R2, mas pediu configuração somente
quando a implementação estiver pronta. Isso não impede construção e provas
locais com fixtures; não declarar cada integração ativa antes de sua prova.

Destino de segredo é servidor/configuração dos serviços correspondentes, jamais
`VITE_*` nem HTML. Token público de mapa, se aplicável, deve ter restrições de URL;
não usar token `sk.*` no cliente. Inspecionar nomes/estado sem divulgar valores.

O handoff registra `TRACKING_V5_KEYS_EMIT_AFTER=2026-10-02T00:00:00Z`, isto é,
01/10/2026 às 21h em São Paulo. D30 é automático pela data, não espera a Onda 5.
A janela mínima se conta do último deploy que amplia `allowedKeys`, não de todo
reskin posterior. O valor registrado foi revalidado pela CLI nesta retomada;
isso não comprova qual valor o processo já iniciado carregou no boot.

### 7.1 CAPTCHA ainda exige integração do cliente

A leitura atual encontrou `CaptchaService.verify` validando apenas `success`,
sem vínculo de `action`/`hostname`, e nenhuma montagem de Turnstile no menu.
O CSP em `apps/menu/vite.config.ts` está congelado e não permite o domínio de
challenges do Cloudflare. Ativar as variáveis de CAPTCHA hoje faria o checkout
recusar pedidos sem token. Não configurar nem ativar essa dependência ainda.

O adaptador Twilio preparado no commit `c832d19a` não equivale a login SMS
operacional. A entrada temporária por telefone é local e permanece independente
dessa ativação. Antes de SMS real, apresentar a integração de widget/servidor,
reset de token de uso único e a alteração mínima de CSP para revisão explícita
sob a diretriz atual do dono; não contornar CSP por wrapper ou alterar hashes
silenciosamente. A configuração externa continua adiada até essa prova.

### 7.2 Limite reproduzido de interoperabilidade entre versões

O probe `ondas/wave2-legacy-protocol-probe.mjs` usa HTTP e parser/journal reais.
Um `503` sem `code` conserva o UUID e snapshot v5 no catch legado. Respostas
`403`/`429` sem code, `403 ORIGIN_REQUIRED_UNSIGNED_MUTATION` e
`503 RATE_LIMIT_DEPENDENCY_UNAVAILABLE` apagam o comando ativo no bundle antigo.
O primeiro APP_GUARD de protocolo evita guards Nest nesses pedidos incompatíveis;
middleware, WAF e upstream ainda podem responder antes dele. Não prometer
recuperação universal entre abas com bundles diferentes sem resolver esse limite.

## 8. Registro de conclusão

Cada checkpoint registra commit, arquivos, contratos, gates realmente executados,
capturas examinadas e limitações. Não declarar Onda pronta por testes de hash
somente. Não declarar release completa pelo subset `gate:local --required`.
`release:verify` e rebaseline possuem requisitos próprios; resolver a divergência
com a regra de não reinstalar dependências antes de executá-los.
O caminho manual admin é `pnpm check:web:browser:rebaseline`: grava e compara
light/dark no mesmo dist dentro do container. `release:verify` não seleciona
apenas fases browser/budget; checks parciais não equivalem a release certificada.

Estado até este checkpoint: leitura/importação e merge de base concluídos;
readiness backend corrigido e provado (69 unitários, 15 PG, 5 Redis, freeze
23/23), commit local `082d3d170b5f458933d54b53c2414c966355fa14`. Adaptador
Twilio preparado/testado no commit `c832d19a`, sem configuração externa.
S1 funcional passou build hermético, 1.088 testes, freeze/budgets 9/9,
probe funcional 8/8 e browser scoped verde (4 jornadas, 8 cenários PUB03,
CLS/runtime/CSP zero); regressão do recorte do harness passou 8/8 em Chrome.
Não houve rebaseline. O artefato foi construído com HEAD base `8a8bb7a0` e
fontes S1 locais identificadas no recibo/handoff, não é release publicada.
Três PNGs foram inspecionados pelo integrador. A barra PROMO não aparece no
PNG embora DOM/hit estejam corretos; causa não estabelecida, pendência visual.
Também restam diferenças de modalidade ativa, rótulo Cardápio e composição da
capa a resolver na revisão de fidelidade completa. Ondas 2–5 ainda não concluídas.
Sem push, PR novo, merge de
produção, alteração de variável ou credencial nesta retomada.
