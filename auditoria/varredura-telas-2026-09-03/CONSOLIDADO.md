# Varredura das 25 telas (03/09/2026) — consolidado

Estado de cada achado das notas da varredura (`tela-*.md` e `agente-*.md`,
branch `claude/plano/varredura-notas`) contra a `main` de 03/09/2026 à noite
(`fb69cf5`, já com #187). As linhas citadas são da `main` desse instante.

Legenda de estado:

- **fechado em #N** — o PR já está na `main`.
- **fechado em #N (aberto)** — o PR existe, ainda não foi mesclado; nada a refazer.
- **aberto → PR 1/2/3** — corrigido nesta rodada, no branch indicado
  (`claude/plano/varredura-restante-1`, `-2`, `-3`).
- **não é defeito** — com o argumento.
- **do dono / de terceiro** — depende de credencial, hardware ou contrato; não vira PR.

PRs desta rodada: **PR 1 = #197** (casca de Configurações + este arquivo);
**PR 2 = #200** (Visão geral); **PR 3 = #201** (maquininha Point, resíduos do
painel da conta e sobras das outras telas). Os três estão em rascunho, cada um
com o portão local `--required` verde (42 etapas).

## Placar

| família | achados | fechados antes | fechados nesta rodada | não é defeito / do dono | ficam abertos |
|---|---:|---:|---:|---:|---:|
| Configurações (casca) | 18 | 0 | 18 (PR 1, #197) | 0 | 0 |
| Visão geral | 22 | 1 (#189, aberto) | 21 (PR 2, #200) | 0 | 0 |
| Maquininha Point | 16 | 1 (#189, aberto) | 15 (PR 3, #201) | 0 | 0 |
| Conta de recebimento | 17 | 17 (#187, #185) | 2 resíduos (PR 3, #201) | 0 | 0 |
| Entrada, MFA e segurança | 11 | 11 (#185, #182, #188 aberto) | 0 | 0 | 0 |
| Telas escritas à mão (17 notas) | 22 | 17 | 5 (PR 3, #201) | 3 do dono | 2 parciais (dia no turno; SalonView inteiro) |

## /app/settings — Centro de Configurações, a casca (`agente-centro-de-configura-es-a-casca-apps.md`)

Nenhum PR anterior tocou o comportamento da casca (#192 troca um import; #194 move chaves de i18n). Todos os 18 estavam abertos na `main` e fecham no **PR 1**.

| # | achado | gravidade | estado | evidência na main / o que muda |
|---|---|---|---|---|
| 1 | Sair da aba apaga toda alteração não salva, em silêncio | sério | aberto → PR 1 | `SettingsCenter.tsx:179-189` (`selectPanel` não olha `dirty`), `:383` (`key={active}` remonta o painel), sem `beforeunload`. O rascunho (`baseline` + `draft`) passa a morar na casca, sobrevive à troca de aba, a aba com rascunho ganha um ponto, e `beforeunload` pergunta antes de recarregar. |
| 2 | Trocar a moeda não converte preço algum e a tela não avisa | sério | aberto → PR 1 | `settings.config.ts:67-74` (select sem `warningKey`); servidor `settings.service.ts:156-169` só grava a moeda na Branch. Aviso "Sensível" na linha + `ConfirmDialog` antes de salvar dizendo que nenhum preço é convertido. |
| 3 | Fuso, moeda e idioma salvam, dizem "aplicado", e o app continua no valor antigo | sério | aberto → PR 1 | `SettingsCenter.tsx:493-494` invalida `["settings"]`, chave que nenhuma consulta usa; a formatação vem de `["branch-regionalization", …]` (`settings-context.tsx:50-55`). Salvar invalida `branch-regionalization`; o evento `settings.updated` também (`realtime-query-router.ts:232`). |
| 4 | A tela deixa montar quatro estados que o servidor rejeita, e a recusa derruba o lote | sério | aberto → PR 1 | Cinco recusas em `settings.service.ts:213-266`, zero no cliente. `lib/settings-cross-rules.js` replica as cinco; a tela marca as linhas, lista o que o servidor recusaria e trava o Salvar. Contrato lê `validateSettings` para reprovar se as listas divergirem. |
| 5 | Campo numérico aceita valor fora do limite e devolve erro em inglês com o nome cru do campo | sério | aberto → PR 1 | `SettingsCenter.tsx:642-654` (`min`/`max` soltos, sem `<form>`), `ValidationPipe` sem `exceptionFactory` (`api.bootstrap.ts:80-84`). `numberFieldProblem` marca o campo (`aria-invalid`, frase própria) e o Salvar não sai com problema. |
| 6 | Interruptor de 27px e abas de ~38px | sério | aberto → PR 1 | `settings.css:213-215` (46×27), `:44-56` (abas sem `min-height`). Abas com `min-height: 44px`; o toggle vira alvo de 56×44 com o trilho desenhado por `::before` — o desenho não muda. |
| 7 | Campos a 13,5px: o iOS dá zoom ao focar | sério | aberto → PR 1 | `settings.css:275` (`0.84375rem`). `font-size: 1rem` e `min-height: 44px` em input/select do painel. |
| 8 | Descrição e aviso "Sensível" não são lidos por leitor de tela | menor | aberto → PR 1 | `SettingsCenter.tsx:602-616` (span/em soltos, `title=` duplicado). `id`s + `aria-describedby` nos quatro tipos de controle; erro de campo também entra. |
| 9 | "Descartar" apaga tudo com um clique, encostado no "Salvar" | menor | aberto → PR 1 | `SettingsCenter.tsx:556-558`. `ConfirmDialog` com a contagem de alterações que deixam de existir. |
| 10 | Grupo desconhecido mostra "Não foi possível carregar" | menor | aberto → PR 1 | `SettingsCenter.tsx:511-513`. Frase própria (`settings.unknownGroup`); e a rota só aceita ids conhecidos. |
| 11 | Cargo só com `delivery.config.manage` entra e não encontra nada | menor | aberto → PR 1 | `section-access.js:381-389` admite; `SettingsCenter.tsx:113-123` e `:375-380` só olham `canViewDelivery`. `canReachDelivery = view \|\| manage` abre a aba Geral e monta o cartão; se a leitura for recusada, o cartão diz por quê. |
| 12 | "Configuração aplicada" nunca desaparece | menor | aberto → PR 1 | `SettingsCenter.tsx:497` sem reset. Some em 6 s. |
| 13 | A aba escolhida não vai para a URL | menor | aberto → PR 1 | `SettingsCenter.tsx:181-187` (só `subscription`), `dashboard-route.js:103-109`. Toda aba vai para `/app/settings/<id>` e volta dela (`DASHBOARD_SETTINGS_PANEL_IDS`). |
| 14 | O painel de impressoras diz não depender de permissão, mas está atrás de `settings.view` | menor | aberto → PR 1 | `SettingsCenter.tsx:541-547` (dentro do `SettingsPanel`, atrás da consulta). Sai para a casca: abre mesmo com a consulta das configurações falhando; a aba continua exigindo `settings.view`, e o comentário agora diz isso. |
| 15 | Campo numérico não pode ficar vazio: apagar escreve 0 | menor | aberto → PR 1 | `SettingsCenter.tsx:649-651` (`Number("")`). Vazio vira `null`, marcado como "Informe um número"; nunca sai como 0. |
| 16 | A cada 150 s os valores não tocados podem mudar sob o dedo, e a barra de salvar pode sumir | suspeita | aberto → PR 1 | `SettingsCenter.tsx:451, :471-477`. `dirty` compara contra o `baseline` congelado no primeiro toque; quando o servidor diverge do baseline numa chave do rascunho, a tela avisa o conflito. Valor não tocado continua acompanhando o servidor (é o valor em vigor). |
| 17 | Quem só pode ver não recebe explicação de por que tudo está apagado | melhoria | aberto → PR 1 | `SettingsCenter.tsx:535`. Nota "só leitura: falta a permissão de gerenciar" no topo do painel. |
| 18 | Erro montado no `mutationFn` é inalcançável e sua mensagem é descartada | melhoria | aberto → PR 1 | `SettingsCenter.tsx:481-483`. O `throw` saiu; o guarda continua no botão e no `setField`. |

## /app (Visão geral) — `agente-painel.md`

| # | achado | gravidade | estado | evidência na main / o que muda |
|---|---|---|---|---|
| 1 | Detalhamento de pagamentos esconde 3 métodos que entram no faturamento | bloqueante | fechado em #189 (aberto) | `OverviewSection.tsx:1039-1057` lista 7; `#189` troca por `OVERVIEW_PAYMENT_METHODS` (enum inteiro menos `PENDING`) com contrato. |
| 2 | "X em curso" no delivery conta uma faixa que o detalhamento nunca mostra | sério | aberto → PR 2 | `OverviewSection.tsx:1059-1062` soma `assigned`; `:1118-1122` não o mostra. Linha "Atribuídas" entra no detalhamento. |
| 3 | Falha do salão vira "prepare a operação" no herói e em três painéis | sério | aberto → PR 2 | `:147-159` (`stateTone` cai em `neutral` com `tables=[]`), `:260-293`, `:948-1015` sem estado. Herói, fluxo e "Agora" passam a ler `sourceStates.floor`: em falha dizem falha, não zero. |
| 4 | Recomendação afirma "Confiança: Alta" sem nenhuma fonte respondendo | sério | aberto → PR 2 | `buildOverviewRecommendation` (`:622-757`) só recebe `cashState`. Recebe as fontes; sem salão confirmado devolve "sem base" (sem confiança e sem ação). |
| 5 | Histórico de caixa que falhou aparece como "Base em formação" | sério | aberto → PR 2 | `OperationalDashboard.tsx:977-978` (`?? null` engole erro e 403). Fonte `cashHistory` ganha estado próprio e a Tendência distingue falha de "sem fechamento". |
| 6 | Sessões abertas é uma fonte sem estado: falha e permissão viram "0" | sério | aberto → PR 2 | `OperationalDashboard.tsx:788` (`?? []`), sem chave em `sourceStates`. Fonte `sessions` ganha estado; os três pontos mostram o estado em vez de 0. |
| 7 | Três números para a mesma coisa: 6 frentes no título, 4 na fila | sério | aberto → PR 2 | `:132-135` vs `.slice(0, 4)` em `:604-612`. Cartão diz "4 de N" e oferece "ver as N restantes" na central de alertas. |
| 8 | Botões de navegação que não fazem nada quando falta permissão | sério | aberto → PR 2 | `OperationalDashboard.tsx:481-487` (`return` silencioso). O painel recebe quais seções são alcançáveis e desabilita os botões cujo destino não é. |
| 9 | "Abrir conta — Mesa 7" leva ao Caixa e perde a mesa | sério | aberto → PR 2 | `:566-572` (`payment` → `onGoToCash()` antes de `onFocusTable`). Alerta de pagamento com mesa foca a mesa. |
| 10 | Permissão revogada em execução vira "a fonte não respondeu" com retry eterno | sério | aberto → PR 2 | `OverviewSourceState` sem `forbidden` (`:450`); `OperationalDashboard.tsx:1211-1265` joga 403 em `error`. Estado `forbidden` derivado de `isRemoteForbiddenError`, sem botão de repetir. |
| 11 | "Ready" mascara "error" no cartão de decisões | sério | aberto → PR 2 | `mergeOverviewStates` (`:517-525`) devolve `ready` se qualquer fonte estiver pronta. Passa a devolver o pior estado. |
| 12 | Retry sem retorno visual | menor | aberto → PR 2 | `onRetry` descarta a promessa (`OperationalDashboard.tsx:1268-1270`); nenhum `aria-busy`. Os botões de repetir ficam `disabled` + `aria-busy` enquanto o refresh roda. |
| 13 | Dado velho e "Indisponível" para a mesma fonte | menor | aberto → PR 2 | `:289` (`closedBills ?? 0` do cache) e `:325` com `cash` em erro. Fluxo e aside mostram o estado quando `cash !== ready`. |
| 14 | Ocupação: porcentagem e legenda com bases diferentes | menor | aberto → PR 2 | `floor-intel.ts:300-314` (ativas) vs `:183-186` (`total - free`, inclui sujas/bloqueadas). Legenda usa a mesma base do percentual. |
| 15 | Alvos de toque abaixo de 44px | menor | aberto → PR 2 | `overview-v2.css:217` (40px base), `:1037` (34px), `:1144` (sem altura), `:903-909`. Piso de 44px nos quatro. |
| 16 | "Restrita" concorda com uma das quatro fontes | menor | aberto → PR 2 | `pt-BR.ts:2127` e `:2187`. Forma invariável ("Acesso restrito") nas duas chaves, nos dois catálogos. |
| 17 | O sinal "Dados" da barra superior fica em "Não observados" na tela inicial | menor | aberto → PR 2 | `OperationalDashboard.tsx:832-842` (overview nunca reporta), `ui-01-honest-remote-contract.test.mjs:132-137` isenta. As fontes são agregadas e reportadas à barra. |
| 18 | Fila de decisões é um rolamento interno de 312px, inclusive no celular | menor | aberto → PR 2 | `overview-v2.css:715-722`, sem override nas media queries. `max-height: none` abaixo de 720px. |
| 19 | Diferença do último fechamento sem cor semântica | menor | aberto → PR 2 | `:1186-1190`. Classe de tom pelo sinal. |
| 20 | Valor de faturamento pode ser cortado com reticências | suspeita | aberto → PR 2 | `overview-v2.css:597-606` (`nowrap` + `ellipsis` em valor monetário). O valor quebra em vez de cortar. |
| 21 | Rótulos do fluxo podem truncar entre 720 e 980px | suspeita | aberto → PR 2 | `overview-v2.css:448-455`, 4 colunas até 980px. Quebra para 2 colunas em 980px. |
| 22 | Vocabulário de produto numa tela de dono de restaurante | melhoria | aberto → PR 2 (parcial) | Nomes de produto ("Sinapse", "Central operacional") ficam: aparecem em outras telas. O metatexto que descreve a própria interface (`pt-BR.ts:2249, :2324-2325`) e "Score determinístico" (`:2255`) são reescritos em termos do turno. |

## /app/settings (Recebimento) — Maquininha Point (`agente-maquininha-point-home-user-mawall-r.md`)

| # | achado | gravidade | estado | evidência na main / o que muda |
|---|---|---|---|---|
| 1 | Desemparelhar deixa a maquininha travada no modo integrado | bloqueante | fechado em #189 (aberto) | `payment-terminals.service.ts:276-285` só apaga a linha; `#189` acrescenta `disableRemoteOrders` e devolve o aparelho antes de apagar. |
| 2 | Parear e Reativar trocam a maquininha ativa da filial na hora, sem confirmação | sério | aberto → PR 3 | `PointTerminalPanel.tsx:295`, `:513-518` disparam direto; servidor desativa as outras em `payment-terminals.service.ts:151-154, :251-254`. Quando já existe outra ativa, a ação pede confirmação dizendo qual sai do ar. |
| 3 | A parede de release tranca também a porta de saída que o servidor deixou aberta | sério | aberto → PR 3 | `payment-terminals.controller.ts:94-98, :147-152` (panel e unpair fora da parede); `PointTerminalPanel.tsx:176-188` esconde tudo. Com a capability desligada a lista e o desemparelhar continuam; só procurar/parear/reativar somem. |
| 4 | "Pronta para cobrar" é um retrato do dia do pareamento | sério | aberto → PR 3 | `acceptsRemoteOrders` só é escrito como `true` (`payment-terminals.service.ts:212, :226, :259`); `MODO_AUTONOMO` inalcançável. `discover` passa a reconciliar o modo dos aparelhos já pareados com o que o provedor lista, e a cobrança recusada por `TERMINAL_NOT_ACCEPTING` grava `false`. |
| 5 | "Vista pela última vez" não é quando o provedor viu o aparelho | sério | aberto → PR 3 | `lastSeenAt` só é escrito no parear/reativar (`:214, :228, :260`); rótulo `pt-BR.settings.ts:223-224` afirma o provedor. O campo passa a ser atualizado pela reconciliação do `discover` e o rótulo diz o que ele é ("Confirmada pelo provedor em"). |
| 6 | Aparelho fora do ar e conta revogada viram "Internal server error" em inglês | sério | aberto → PR 3 (unpair já em #189) | `IntegrationAdapterError`/`PointTerminalUnavailableError` são `Error` puro; o `try/catch` de `payment-terminals.service.ts:287-300` só cobre `registry.for()`. Discover/pair/activate passam pelo mesmo tradutor (503 com `reason`), com o sétimo motivo `PROVIDER_UNREACHABLE` e frase nos dois catálogos. |
| 7 | O estado mais barulhento do painel não tem botão de saída | menor | aberto → PR 3 | `PointTerminalPanel.tsx:290` só mostra Reativar quando inativa. Aparelho ativo em modo autônomo ganha "Ligar o modo integrado" (mesmo `activate`). |
| 8 | Campo aceita 60 caracteres, servidor recusa acima de 40 | menor | aberto → PR 3 | `:485` (`maxLength={60}`) vs DTO `@MaxLength(40)` (`payment-terminals.controller.ts:39-42`). `maxLength={40}`, com contador. |
| 9 | Componentes declarados dentro do componente; confirmação destrutiva não anunciada | menor | aberto → PR 3 | `:221-232`, `:234-344`. `Cabecalho` e `Aparelho` saem para o módulo; o bloco de confirmação ganha `role="alertdialog"` e foco. |
| 10 | Dica de apelido obrigatório não ligada ao campo | menor | aberto → PR 3 | `:479-503`. `id` + `aria-describedby` + `aria-live`. |
| 11 | radiogroup com `<li>` no meio e sem setas | menor | aberto → PR 3 | `:432-442`. `role="none"` nos itens, `tabIndex` móvel e setas. |
| 12 | Card de busca vazia não tem como ser fechado | menor | aberto → PR 3 | `:426-429` (fechar só no outro ramo). Fechar nos dois ramos. |
| 13 | Texto manda ir ao app do Mercado Pago para algo que o botão faz | menor | aberto → PR 3 | `pt-BR.settings.ts:274-275` (`TERMINAL_NOT_ACCEPTING`). Aponta o botão desta tela. |
| 14 | Decisão de release pintada como erro, sob subtítulo que promete o recurso | menor | aberto → PR 3 | `:176-188` (`ptp__failure`), subtítulo `pt-BR.settings.ts:185-186`. Classe informativa própria e subtítulo condicional. |
| 15 | "Fechar" como botão de recuar da confirmação; dois textos para tentar de novo | menor | aberto → PR 3 | `:337` usa `actions.cancel` = "Fechar"; `actions.retry` não é usada. Rótulo "Manter pareada" na confirmação; a chave duplicada sai. |
| 16 | Reativar/desemparelhar sem "salvando"; qualquer ação desabilita o painel inteiro | melhoria | aberto → PR 3 | `:215-219` (`emTrabalho` em todos os botões). `aria-busy` e rótulo por ação; `disabled` escopado ao aparelho em voo. |

## /app/settings (Recebimento) — Conta de pagamento (`agente-conta-de-pagamento-aba-recebimento-d.md`)

Dezessete achados; #187 (mesclado) fecha 15, #185 fecha 2 no que era frase. Ficam dois resíduos.

| # | achado | gravidade | estado | evidência na main |
|---|---|---|---|---|
| 1 | "Recebendo" com três chaves em série, a tela olha uma | sério | fechado em #187 | `status.storefront` (`mercadopago-oauth.service.ts:678-713`); aviso em `PaymentAccountPanel.tsx:356-374`. |
| 2 | Autorização vencida e crachá verde | sério | fechado em #187 | `PaymentAccountPanel.tsx:284-303`, `pt-BR.settings.ts:104`. |
| 3 | "Trocar a conta" sem confirmação | sério | fechado em #187 | `PaymentAccountPanel.tsx:449-455, :499-527`; `relink.body` cita a conta atual. |
| 4 | Aviso de desvincular só cita o Pix | sério | fechado em #187 | `unlink.warning` (`pt-BR.settings.ts:174`) cita Pix, cartão e maquininha. |
| 5 | Suspenso manda ao suporte e oferece o botão que desfaz | sério | fechado em #187 | Botões escondidos (`:438-443`); servidor recusa antes de escrever (`mercadopago-oauth.service.ts:239-244`). |
| 6 | Sem MFA cadastrado o botão aparece e a frase é crua | sério | fechado em #185 (frase) · resíduo → PR 3 | A frase saiu (`MFA_ENROLLMENT_REQUIRED` → copy com saída, `pt-BR.ts:5560`). O lado preventivo continua: `PaymentAccountPanel.tsx` não lê o estado do MFA. O botão passa a dizer, antes do clique, que o segundo fator precisa estar cadastrado. |
| 7 | Sandbox com frase que diz que o dinheiro cai | sério | fechado em #187 | `VINCULADA_SANDBOX` (`:294-296, :351-353`). |
| 8 | Consulta falha depois do OAuth e o resultado some | sério | fechado em #187 | `avisos` renderizados também no ramo de erro (`:224-262`). |
| 9 | Sem "vinculando…" nem confirmação de desvínculo | menor | fechado em #187 | `actions.opening`, `unlink.working`, `unlink.done`. |
| 10 | "Erro HTTP 500 em /payments/…" | menor | fechado em #185 | `operatorErrorMessage` (`:209`). |
| 11 | "vence em 0 dia(s)" | menor | fechado em #187 | `renewal.today` + plural por `count` (`:409-413`). |
| 12 | Desvincular não invalida o painel da maquininha | menor | fechado em #187 | `invalidateQueries(["payment-terminals"])` (`:183`). |
| 13 | Confirmação abre sem foco | menor | fechado em #187 | `motivoRef` focado (`:148-152`), `aria-expanded`/`aria-controls`. A confirmação de troca (nova em #187) não move o foco; entra no PR 3 junto do resíduo 6. |
| 14 | Aviso verde só pelo parâmetro da URL | menor | fechado em #187 | Cruza com `consulta.data?.linked` (`:229-238`). |
| 15 | Desvincular pendência reportava "Vínculo revogado" | menor | fechado em #187 | "Cancelar autorização em andamento" (`:478-495`); servidor apaga a pendente. |
| 16 | Sem revalidação periódica | melhoria | fechado em #187 | `refetchInterval: 150_000` (`:121-124`) e "Estado lido às…". |
| 17 | A tela nunca mostra o nome da conta | melhoria | parcialmente aberto → PR 3 | A tela renderiza (`:378-383`) e o servidor expõe `displayName`, mas nenhum caminho o grava (`beginLink` só aceita como input; `completeLink` não consulta o provedor). `completeLink` passa a pedir o apelido da conta ao provedor e guardá-lo; se a chamada falhar, fica `null` como hoje. |

## Entrada, MFA e segurança (`tela-auth.md` e `agente-seguran-a-e-segundo-fator-apps-web-sr.md`)

As duas notas descrevem os mesmos onze achados. Todos fechados; nada nesta rodada.

| # | achado | gravidade | estado | evidência |
|---|---|---|---|---|
| 1 | Step-up trancado vira "expirou" (e código errado idem) | bloqueante | fechado em #185 | `mfa.service.ts:637-647` (`ACCOUNT_TEMPORARILY_LOCKED` + `retryAfterSeconds`), `:110-116` (`MFA_FACTOR_INVALID`); `auth-error-message.js:9,16`; copy `pt-BR.ts:3932-3937`. |
| 2 | Cliente repete o POST de step-up depois do 401 (conta dois no bloqueio) | sério | fechado em #185 | `api.ts:62-74` (`isAuthFlowPath` inclui `/auth/mfa/step-up` e `/auth/mfa/enrollment/confirm`). |
| 3 | "Gerar novos códigos" apaga os anteriores sem confirmar | sério | fechado em #188 (aberto) | `ConfirmDialog` com consequências (`pr188.diff:599-613`). |
| 4 | Inscrição expirada vira "não foi possível confirmar"; passo 2 trava | sério | fechado em #185 + #188 (aberto) | Código `MFA_ENROLLMENT_EXPIRED` (`mfa.service.ts:270`); `setEnrollment(null)` e copy própria no #188. |
| 5 | Passo 2 não sobrevive a F5 | sério | fechado em #188 (aberto) | `resumable = !enrollment && Boolean(enrollmentExpiresAt)`. |
| 6 | Impersonação: aba falha com 403 e oferece "Tentar novamente" | menor | fechado em #188 (aberto) | consulta desligada em sessão de suporte; retry escondido em 403. |
| 7 | Zero códigos diz "restam poucos" | menor | fechado em #188 (aberto) | ramo `recoveryCodesRemaining === 0`. |
| 8 | Erro solto em `<div role="alert">` | menor | fechado em #188 (aberto) | `Input.error` → `aria-invalid`/`aria-describedby`. |
| 9 | Step-up: input 15px e botões 38px | menor | fechado em #182 | `mfa-step-up.css:34` (44px), `:138` (1rem). |
| 10 | Chave manual sem QR | melhoria | fechado em #188 (aberto) | `qrcode-generator` por `import()` só no passo 1. |
| 11 | Desativar MFA sem "todos os aparelhos são desconectados" | melhoria | fechado em #188 (aberto) | `consequences` + `footnote`. |

Os hex fixos em `mfa.css:183, :346` citados no "não consegui" **não são defeito de portão**: a catraca mede `tsxHexLiterals` e `legacyVarRefs`, não hex em CSS (`check-token-adoption.mjs:247, :331-346`). Ficam como dívida de tema.

## Telas escritas à mão

### /app/ai — `tela-ai.md`

| achado | gravidade | estado | evidência |
|---|---|---|---|
| O teto do modo de IA não é dito a quem tem permissão | menor | fechado em #189 (aberto) | `ShiftAutonomy.tsx:215` só olha `!canManage`; `#189` lê `releaseCapabilities.AI_MODE` e mostra a frase do modo a quem pode gerir. |
| `BrainCenter.tsx:453-456` `error.message` cru | (padrão) | fechado em #185 | `BrainCenter.tsx:459-464` → `operatorErrorMessage`. |

### /app/alerts — `tela-alerts.md`

Nenhum achado de código. A pendência é de varredura (o painel "Entrega de alertas" não foi auditado).

### /app/billing — `tela-billing.md`

| achado | gravidade | estado | evidência / o que muda |
|---|---|---|---|
| "Em aberto" mostra menos dinheiro do que o cliente deve | sério | fechado em #181 | `GET /bills/outstanding` (`bills.controller.ts:60-62`, `bills.service.ts:250-282`, sem janela e sem teto); `BillingMetrics.tsx:54-69` consome o saldo do servidor e mostra "—" quando não veio. |
| Três definições de "hoje", nenhuma é o turno | sério | aberto → PR 3 (parcial) | A duplicação em `BillingMetrics` sumiu (#181), mas `billing.utils.ts:128` e `orders.utils.ts:180` seguem com `setHours(0,0,0,0)` no fuso do **aparelho**; o caixa conta por turno. No #201 as duas passam a calcular o dia no **fuso da filial** (uma função só, `lib/business-day.js`, com prova de virada de horário de verão), e o rótulo do período vira "Hoje (dia da filial)". **Fica aberto** ancorar o dia comercial no turno ou num "dia comercial da filial": é decisão de produto (que hora começa o dia?) e muda contratos de relatório — registrado, não feito. |
| Erro do servidor chega cru | menor | fechado em #185 | `billing.utils.ts:298-318` traduz por código (`BILL_*`). |
| Pagamento acima do total ficaria invisível | melhoria | fechado em #181 | `overpaidCents` (`bills.service.ts:264-282`), "A devolver" em `BillingMetrics.tsx:58-63`. |

### /app/cash — `tela-cash.md`

| achado | gravidade | estado | evidência |
|---|---|---|---|
| A conferência de caixa não é cega | sério | fechado em #181 | `CashDialogs.tsx:301` (`revealed`), `:384-387` (esperado só depois), `:541` (fechar exige contagem confirmada). |
| `cash.utils.ts:64-65` cru | (padrão) | fechado em #185 | `cash.utils.ts:65`. |

O que #181 deixou registrado como fora de escopo (linhas por método pré-preenchidas com o valor do sistema) continua fora: muda o contrato de `methodConfirmations` e fica listado aqui como **aberto, para PR próprio**.

### /app/customers — `tela-customers.md`

Nenhum achado de código. Telefone e e-mail sem máscara sob `customer.view` é decisão coerente com o uso; a matriz de tratamento é `BLK-PRIVACY-001` — **do dono**.

### /app/delivery — `tela-delivery.md`

| achado | gravidade | estado | evidência |
|---|---|---|---|
| Balcão cota por zona em linha reta (corrigido pela própria nota: só o preço prévio do candidato) | sério | fechado em #183 | `delivery.service.ts:3128-3133` (`feeEstimated: true`), `:3186, :3204`; `AddressPicker.tsx:248-258` ("≈ {{fee}}" + dica). A cotação do ponto escolhido já era por rota (`:3189-3205`). |
| Erros crus no módulo | (padrão) | fechado em #185 | `operator-error` nos quatro arquivos do módulo. |

### /app/floor — `tela-floor.md`

| achado | gravidade | estado | evidência / o que muda |
|---|---|---|---|
| Um arquivo de 4.703 linhas segura o salão inteiro | melhoria | aberto → PR 3 (parcial) | `SalonView.tsx` continua com 4.703 linhas; o que já saiu (`SalonLiveScene`, `FloorModal`, `SalonActionAlert`) não é o inspector. No #201 sai o bloco mais autocontido que dá para extrair sem mexer em `runPrimaryAction`: o plano espacial (498 linhas de funções puras) vai para `salon-spatial-plan.ts`, e o componente fica com 4.210. O resto **fica aberto**: extrair inspector/lista de espera/ações de IA inteiros é refatoração de dias, sem defeito de comportamento por trás, e não cabe numa rodada de correção. |

### /app/help — `tela-help.md`

Nenhum achado de código. Conteúdo revisado 0/30 é `BLK-HELP-CONTENT-001` — **do dono**.

### /app/integrations — `tela-integrations.md`

| achado | gravidade | estado | evidência |
|---|---|---|---|
| Erro cru em três lugares (`showError`, perfil do merchant, mapa de issues) | (padrão) | fechado em #185 | `IntegrationCenter.tsx:781-789, :3691-3695, :5581-5585`. |
| Ausência da tela de iFood em produção | — | do dono / de terceiro | `BLK-IFOOD-001` (credencial, homologação, custo do canal). |

### /app/inventory — `tela-inventory.md`

| achado | gravidade | estado | evidência |
|---|---|---|---|
| Perda sai do estoque sem motivo | sério | fechado em #183 | `InventoryDialogs.tsx:245-247` (`mode !== "in"` exige motivo). |
| `inventory.utils.ts:106-107` cru | (padrão) | fechado em #185 | `inventory.utils.ts:106`. |

### /app/kitchen e /app/bar — `tela-kitchen-bar.md`

| achado | gravidade | estado | evidência |
|---|---|---|---|
| O "bump" de item tem 28px | sério | fechado em #182 | `kds.css:1072-1078` (`var(--kds-action-h)` com `::before` compacto). |
| A ação principal fica 2px abaixo do piso | menor | fechado em #182 | `kds.css:17` (`--kds-action-h: 44px`). |
| Controles secundários entre 28 e 36px | menor | fechado em #182 | `kds.css:1118-1127` (`@media (pointer: coarse)` sobe os seis a 44px). A base fora de `pointer: coarse` continua menor, por decisão declarada em `kds.css:1116-1117` — mouse não precisa do piso. |

### Loja pública — `tela-loja-checkout.md`

Nenhum achado. O 3DS ponta a ponta contra emissor real é prova de campo, **de terceiro**.

### /app/menu — `tela-menu.md`

| achado | gravidade | estado | evidência |
|---|---|---|---|
| Cinco telas mostram a mensagem crua do servidor | sério | fechado em #185 | `billing.utils.ts:310-318`, `cash.utils.ts:65`, `inventory.utils.ts:106`, `menu.utils.ts:48`, `orders.utils.ts:330`; 42 arquivos importam `operator-error`. |

### /app/onboarding — `tela-onboarding.md`

| achado | gravidade | estado | evidência / o que muda |
|---|---|---|---|
| (sem achado) Estender o portão de deriva do catálogo de ajuda às superfícies de onboarding | melhoria | aberto → PR 3 | `check-help-catalog.mjs:41-55` compara três listas; `ONBOARDING_SURFACES` (`inventory.ts:108-118`) e `STANDARD_ONBOARDING_STEPS` (`onboarding.service.ts:19-38`) só batem à mão. A lista de passos sai para um módulo sem dependência e o portão ganha o quarto par. |

### /app/orders — `tela-orders.md`

| achado | gravidade | estado | evidência |
|---|---|---|---|
| `orders.utils.ts:319,338` cru | sério | fechado em #185 | `orders.utils.ts:330`. |
| `orders.utils.ts:180` — segunda cópia de "hoje" no fuso do aparelho | (derivado) | aberto → PR 3 | Ver billing. |

### /app/reports/gateway — `tela-reports-gateway.md`

Nenhum achado. O provedor devolvendo taxa parcial no meio da paginação é dado real, **de terceiro**.

### /app/reservations — `tela-reservations.md`

| achado | gravidade | estado | evidência / o que muda |
|---|---|---|---|
| Três textos fora do `t()`, sem acento para passar no portão | menor | fechado em #183 | `ReservationsCenter.tsx:1530, :2121-2122` em `t()`. |
| Portão de i18n: segunda heurística (texto entre `>` e `<`) | melhoria | fechado em #183 | `check-i18n-adoption.mjs:47-58` (`jsxText`). |
| Buraco que a segunda heurística não vê: texto cru em **prop** (`label="Mesas livres"`, `` `Maior espera ${n} min` ``) | menor | aberto → PR 3 | `ReservationsCenter.tsx:554-566`, `:1360`. Os textos vão para o catálogo; o portão ganha a terceira heurística (literal com duas palavras em `label=`, `title=`, `placeholder=`, `aria-label=`) com baseline própria, que só desce. |

## O que fica aberto depois desta rodada

- **Dia comercial ancorado no turno** (billing/orders): decisão de produto sobre "que hora começa o dia"; o PR 3 tira o fuso do aparelho, não o do calendário.
- **Linhas por método pré-preenchidas na conferência do caixa** (registrado por #181): muda o contrato de `methodConfirmations`; PR próprio.
- **`SalonView.tsx`**: extração completa do inspector, lista de espera e ações de IA.
- **Hex fixos em `mfa.css`**: dívida de tema, fora de qualquer portão.
- **Do dono / de terceiro**: `BLK-PRIVACY-001`, `BLK-HELP-CONTENT-001`, `BLK-IFOOD-001`, `BLK-TEF-001` (a prova em aparelho real que o painel da maquininha cita), 3DS contra emissor real, taxa parcial do provedor.
