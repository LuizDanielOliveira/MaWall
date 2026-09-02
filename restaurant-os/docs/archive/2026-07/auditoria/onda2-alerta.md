# ALERTA IMPOSSÍVEL DE IGNORAR — desenho completo

## 0. Fatos do código que restringem o desenho (verificados, não assumidos)

| Fato | Onde | Consequência |
|---|---|---|
| `RealtimeProvider` envolve `<App/>`, dentro de `AuthProvider`/`SettingsProvider`/`ToastProvider` | `apps/web/src/app/providers.tsx:42-50` | **Único ponto acima de todas as seções.** É aqui que o alarme monta. |
| `App` bifurca em 4 subárvores: `/platform`, `/waiter`, `/kds`, dashboard | `apps/web/src/app/App.tsx:76,86,96,110` | `AppShell` **não** existe em 3 delas → montar no AppShell deixaria KDS, garçom e plataforma mudos. |
| `AppShell` só é montado pelo dashboard | `apps/web/src/pages/OperationalDashboard.tsx:1061` | idem acima. Além disso a seção remonta por `key={activeSection}` (`OperationalDashboard.tsx:1094`) — estado de alarme seria zerado a cada troca de aba. |
| `useRealtime().events` é `eventsRef.current` e o memo só recomputa quando `lastEventAt` muda | `RealtimeProvider.tsx:290,301` + throttle de 1 s em `scheduleEventRender` (`:111-127`) | **O contexto de realtime não serve de barramento de eventos.** Rajada de 3 pedidos em 1 s colapsa. Precisa de um bus real. |
| `public_order.received` carrega só `{ ticketId, totalCents }` | `services/api/src/public-store/public-order.service.ts:179-184` | O alarme **não pode esperar** nome/itens para tocar. Toca com contagem+valor, hidrata depois. |
| O evento é emitido só para quem tem `order.view` | `services/api/src/realtime/realtime.service.ts:273-275` | Alarme visível a `order.view`; **aceitar/recusar exige `order.create`** (`public-order-inbox.controller.ts:39,45`). |
| `public_order.accepted` / `public_order.rejected` também são emitidos | `public-order-inbox.service.ts:148,198` | **É o sinal de parada global** — para o alarme em todos os dispositivos sem inventar endpoint novo. |
| Router já mapeia `public_order.*` → `storefront-inbox` + chaves de pedido | `realtime/realtime-query-router.ts:99,150-155` | A query `["storefront-inbox"]` é a fonte de verdade reconciliadora. |
| `resyncOperationalQueries` refaz tudo após queda de socket | `realtime-query-router.ts:73-80` | Cobre o caso "aba dormiu e perdeu o evento" — o alarme **também** deriva do snapshot, não só do evento. |
| `useDialogLifecycle` **rouba foco, trava Tab e trava o scroll do body** | `apps/web/src/ui/dialog-lifecycle.ts:114-166` | ⚠️ Se o alarme usar isso, arranca o foco do caixa no meio de digitar o valor. **O alarme não pode usar `useDialogLifecycle`.** Mas pode *ler* `activeDialogs` para saber que há outro modal aberto. |
| Já existem **dois** `AudioContext` distintos | `lib/alert-sound.ts:8` e `kds/kds-sounds.ts:33` | Chrome limita ~6 contextos/página, cada um com thread de áudio. Consolidar. |
| `void ctx.resume()` sem checar retorno nem `state` | `lib/alert-sound.ts:27,50` | **Este é exatamente o bug do "fica mudo e ninguém sabe".** A promise é descartada. |
| `unlocked = true` é setado mesmo se o `resume()` falhar | `lib/alert-sound.ts:23-29` | `isKdsAudioBlocked()` (`kds-sounds.ts:126`) mente nesse caso. |
| PWA com `scope: '/'`, `start_url: '/waiter'`, `generateSW` | `apps/web/vite.config.ts:136-166` | O escopo `/` cobre o dashboard → **instalar o PWA isenta da política de autoplay no Chrome**. Mas `generateSW` não aceita handler `push` custom sem trocar para `injectManifest`. |
| Padrão de navegação: `pushState` + listener de `popstate` | `OperationalDashboard.tsx:296-313` e `:492-494` | Um provider acima de `App` navega sem prop-drilling: `pushState(...)` + `dispatchEvent(new PopStateEvent("popstate"))`. |

---

## 1. A armadilha do autoplay — como os navegadores realmente decidem

**Chrome/Edge.** `AudioContext` nasce `suspended`; `resume()` só passa a `running` se houver *sticky activation* (qualquer clique/tecla desde o load), ou se o MEI (Media Engagement Index, `chrome://media-engagement/`) do site for alto, ou se a permissão de Som do site estiver em "Permitir", ou — decisivo para nós — **se for um PWA instalado, dentro do escopo do manifest**. Elemento `<audio>` rejeita a promise de `play()` com `NotAllowedError`.

**Firefox.** Bloqueia por padrão; não tem MEI. A cura é a permissão por site ("Autoplay: Allow Audio and Video") — permanente, feita uma vez no cadeado.

**Safari.** Sem MEI. Gesto obrigatório, com whitelist por site em Preferências → Sites → Reprodução automática → "Permitir toda reprodução automática". No iOS o botão de silencioso físico mute o Web Audio (o caminho de `<audio>` sobrevive melhor). Wake Lock existe desde 16.4.

**Cenário do dono ("gerente abriu o painel e não clicou em nada") é real e comum.** É literalmente a reclamação recorrente dos parceiros iFood sobre o Gestor de Pedidos não tocar.

### Detecção honesta — o que dá e o que NÃO dá para saber

Dá para detectar: `navigator.userActivation.hasBeenActive` (sticky activation, *antes* de tentar); `await ctx.resume()` seguido de `ctx.state !== "running"`; rejeição de `play()`.

**Não dá para detectar:** aba mutada pelo usuário, volume do SO em zero, mixer do Windows com o Chrome mudo, saída de áudio no HDMI da TV desligada. Nenhuma API web reporta "o humano ouviu". Um `AnalyserNode` mede o *grafo*, não a saída — não resolve.

Conclusão de projeto: **a verificação final é humana e precisa ser ritualizada**, não deduzida. Botão "Testar som" + **checagem obrigatória na abertura de turno** ("Você ouviu? Sim / Não ouvi"), que é o que Toast/iFood mandam o parceiro fazer na marra. Se responder "não ouvi", abre o checklist do terminal (L4 abaixo).

### As 5 camadas de garantia

| Camada | O quê | Arquivo |
|---|---|---|
| **L0 — Prevenir** | Um único `AudioContext` global destravado no **primeiro** `pointerdown`/`keydown` da sessão, em qualquer lugar do app (hoje isso só acontece se `soundEnabled`, dentro do sino — `AlertsBell.tsx:78-87`). Login já é um gesto: destravar no submit do login resolve ~90% dos casos. | `lib/audio-engine.ts` |
| **L1 — Verificar** | `await ctx.resume()`; se `state !== "running"` → estado `BLOCKED` publicado num store observável. Nunca engolir a promise. | `lib/audio-engine.ts` |
| **L2 — Degradar visível** | Se `BLOCKED`, o alarme não pede desculpa: vira **takeover de tela cheia** com botão primário gigante `ATIVAR SOM E VER PEDIDO`. É seguro ser agressivo porque, se não há gesto, não há ninguém operando — não atrapalha ninguém. Um clique destrava e toca o alarme imediatamente. | `StorefrontAlarmSurface.tsx` |
| **L3 — Fora da aba** | `Notification` com `tag:"mawall-public-order"`, `renotify:true`, `requireInteraction:true`. **O som da notificação é do SO e não passa pela política de autoplay** — é o único canal audível numa aba de fundo bloqueada. Pedir permissão na **abertura de turno**, nunca no load (prompt no load = negado). | `lib/tab-notifier.ts` |
| **L4 — Curar de vez** | Checklist "Preparar este terminal", em Configurações: (1) instalar o PWA (isenção de autoplay do Chrome, `scope:'/'` já cobre o dashboard); (2) Som do site = Permitir; (3) permitir notificações; (4) testar som. | `features/commerce/TerminalReadinessCard.tsx` |

**Web Push real** (servidor → aba fechada) exigiria VAPID + handler `push` no SW, o que **quebra com `generateSW`** em `vite.config.ts:136`. Precisaria migrar para `strategies:'injectManifest'`. Fora da v1 — mas registre a dívida.

### Web Audio vs `<audio>`, e sobrevivência em aba de fundo

Use **Web Audio** como caminho principal e **agende o ciclo inteiro no relógio do áudio** (`osc.start(ctx.currentTime + k)`), não em `setTimeout`. Motivo: aba oculta sofre throttling de timers (mín. 1 s, e *intensive throttling* de 1×/min após 5 min oculta). Uma aba **audível é isenta** desse throttling — mas isso só vale *depois* que o som começou; agendar 20 s de padrão à frente no grafo garante o arranque. `setTimeout` só faz o "top-up" a cada ~10 s.

Mantenha um `<audio>` mudo em loop como *keep-alive* opcional em terminais de balcão: ele marca a aba como audível e a mantém isenta de throttling. Custo baixo, ganho real. (No iOS, `<audio>` também é o caminho que ignora o botão de silencioso melhor que Web Audio.)

---

## 2. Desenho do som

Princípios que separam "alerta notado" de "alerta odiado":

- **Nada de tom contínuo.** Contínuo é lido como "defeito de equipamento" e é a razão nº 1 de alguém arrancar a caixa de som. Alarme = *rajadas*.
- **3 pulsos, não 2.** Dois bipes o cérebro classifica como "notificação"; três ou mais como "alarme" (mesma lógica da IEC 60601-1-8). O `newTicket` do KDS tem 2 (`kds-sounds.ts:135-138`) e está certo para o KDS — o pedido do link precisa ser **audivelmente diferente**, senão a cozinha aprende a ignorar.
- **Portadora ≥ 700 Hz.** Alto-falante de notebook/monitor não reproduz abaixo de ~300 Hz. Fundamental em **880 Hz** com parcial em 1760 Hz (triangle/square leve) põe energia na região de máxima sensibilidade do ouvido (2–4 kHz) e corta ruído de exaustor.
- **Ataque ≥ 15 ms.** `exponentialRampToValueAtTime` já é usado (`alert-sound.ts:39`); manter, senão estala em caixa barata.
- **Escalar o *padrão*, não só o volume.** O ouvido habitua a estímulo idêntico repetido. Mudar o ritmo no estágio 2 recaptura atenção melhor que +6 dB.

```
Estágio 1 (0–30 s)   : [880,880,1174] · 110 ms cada, gap 90 ms · repete a cada 6 s · ganho 0.6
Estágio 2 (30–90 s)  : [880,1174,880,1174] · 100 ms · repete a cada 4 s · ganho 0.8
Estágio 3 (90 s–10 min): estágio 2 + pip grave 520 Hz de fecho · repete a cada 3 s · ganho 1.0
Estágio 4            : NÃO EXISTE. Teto rígido.
Novo pedido durante alarme ativo: 1 chirp curto (1318 Hz, 80 ms) e a contagem sobe.
                                  O CICLO NÃO REINICIA.
```

Tudo gerado por oscillator, zero arquivo — como `kds-sounds.ts:156-188` já faz. Um `GainNode` master único para o volume valer para todos os canais.

---

## 3. Múltiplas abas / dispositivos

**Mesmo dispositivo (3 abas ≠ 3 sons):** eleição de líder por **Web Locks**. Uma aba pede `navigator.locks.request("mawall:alarm-audio", {mode:"exclusive"}, () => new Promise(()=>{}))` e segura pela vida toda; quem obtém é **o único que emite som**. Ao fechar, a próxima assume instantaneamente, sem heartbeat e sem janela de silêncio. Fallback para navegador sem Web Locks: `BroadcastChannel("mawall-alarm")` com heartbeat de 1,5 s e menor `startedAt` vence.

**Todas as abas mostram a superfície visual** — só o som é exclusivo. Três telas devem *ver*; uma deve *tocar*.

**Só a aba visível/focada promove para modal.** As ocultas ficam em modo docked. Assim ninguém volta pra aba de relatório e leva um modal na cara.

Snooze/ack viajam pelo mesmo `BroadcastChannel`: silenciar num lugar silencia o dispositivo inteiro.

**Entre dispositivos:** Web Locks e BroadcastChannel são *same-origin, same-profile* — não atravessam máquinas, e isso é **desejado** (balcão e cozinha devem tocar). Todos param juntos quando chega `public_order.accepted|rejected` (`public-order-inbox.service.ts:148,198`) — latência de um round-trip de socket. Fase 2 opcional: um `public_order.claimed` ("Fulano está atendendo") para o balcão parar assim que alguém *abre*, antes de decidir.

---

## 4. Acessibilidade

- **Nunca só som.** A superfície visual é o canal primário; som é reforço. Pessoa surda tem exatamente a mesma cobertura.
- **`role="alertdialog"` + `aria-modal="false"`** e uma linha `aria-live="assertive"` com "N pedidos novos do link". Não usar `role="dialog"` com trap.
- **Zero focus trap.** O alarme **não importa `useDialogLifecycle`** (`ui/dialog-lifecycle.ts`) — nem o focus trap (`:125-163`) nem o `acquireBodyScrollLock` (`:114`). O foco só é movido para o botão "Aceitar" se `document.activeElement` for `body`/não editável **e** `activeDialogs` estiver vazio.
- **Hotkey global** (`Alt+P`) anunciada no próprio banner, para chegar ao alarme sem mouse de qualquer tela.
- **`prefers-reduced-motion`** (já detectado em `AlertsBell.tsx:34-40`): sem pulsação; faixa estática de alto contraste com contagem grande. A urgência vira *tipografia e cor*, não movimento.
- **Ambiente barulhento / "modo visual"**: opção que desliga o som e sobe a escalada visual (borda do shell inteiro pisca no estágio 3), + vibração via `lib/haptics.ts:46` no garçom (lembrar: `navigator.vibrate` também exige ativação do usuário e não existe no iOS).
- **Título e favicon**: `document.title = "(3) PEDIDO NOVO — …"` + badge desenhado em canvas → data URI. É o que o operador vê quando a aba está em segundo plano e o som falhou.
- **Screen Wake Lock** (`lib/screen-wake-lock.ts`): `navigator.wakeLock.request("screen")` enquanto o alarme está ativo, ou permanente no "modo balcão". **Wake lock é liberado quando o documento fica oculto** — obrigatório re-adquirir no `visibilitychange` com `visibilityState === "visible"`, e engolir `NotAllowedError` (bateria baixa).

---

## 5. Não virar tortura

O que o operador odeia, na ordem: (1) um modal por pedido; (2) som que recomeça do zero a cada evento; (3) não conseguir calar sem perder o pedido; (4) escalada infinita; (5) modal que aparece por cima do pagamento.

Invariantes:

1. **Uma superfície, N pedidos.** 10 pedidos no pico = 1 banner com contagem 10 e lista rolável. Nunca 10 modais.
2. **O ciclo não reinicia** com pedido novo — só 1 chirp e a contagem sobe.
3. **"Silenciar 5 min"** cala **apenas o som**. O banner permanece, fica vermelho, mostra "silenciado até 14:32" e continua contando. Silêncio sem rastro visível é como pedidos se perdem.
4. **Não existe "silenciar para sempre"** dentro do alarme. Só em Configurações, e com marcador permanente no shell.
5. **Teto de 10 minutos.** Passado `ALARM_MAX_MS`, o som **para sozinho** e o alarme vira barra vermelha permanente + abre um alerta operacional no backend ("pedido do link sem resposta há 10 min", severidade CRITICAL, roteado pela torre em `AlertsCenter`). **Escalar para um humano, não para mais decibéis** — esta é a regra que impede o alarme de ser desligado no disjuntor.
6. **Aceitar/recusar é o único fim natural**; "Estou vendo" cala o som e mantém o banner.

---

## 6. Onde montar — arquivo exato e por quê

```tsx
// apps/web/src/app/providers.tsx  (entre ToastProvider:45 e <App/>:46)
<ToastProvider>
  <StorefrontAlarmProvider>
    <App />
  </StorefrontAlarmProvider>
</ToastProvider>
```

Porquês, todos verificáveis:

- **Acima das 4 rotas** de `App.tsx:76,86,96,110` → cobre dashboard, `/waiter`, `/kds` kiosk e `/platform`. `AppShell` cobriria só o dashboard (`OperationalDashboard.tsx:1061`).
- **Dentro de `RealtimeProvider`** (`providers.tsx:42`) → acesso ao socket.
- **Dentro de `AuthProvider`** (`:39`) → `user.permissions` decide `order.view` vs `order.create`.
- **Dentro de `SettingsProvider`** (`:43`) → `enableSoundAlerts` / `enableBrowserNotifications` (schema `:774-775`).
- **Dentro de `ToastProvider`** (`:45`) → fallback de baixa severidade.
- **Sobrevive à troca de seção**: `OperationalDashboard.tsx:1094` remonta a subárvore por `key={activeSection}`; um provider acima não é remontado. Alarme não pode zerar porque alguém foi ver o relatório.
- **Não fica acima de `AuthProvider`**: sem sessão não há pedido; e o login precisa continuar leve.

**Bus de eventos (mudança mínima obrigatória).** Novo `apps/web/src/realtime/realtime-event-bus.ts` (Set de handlers, módulo) e **uma linha** dentro de `handleAnyEvent`, em `RealtimeProvider.tsx:213`, ao lado de `scheduleEventRender(emittedAt)`:

```ts
emitRealtimeEvent(event, payload);   // síncrono, sem throttle, sem perda
```

Sem isso o alarme depende de `useRealtime().events` — que é ref mutável republicada no máximo 1×/s (`RealtimeProvider.tsx:290,301` + `:111-127`) e perde rajadas.

**Reconciliação (garantia contra evento perdido):** o alarme dispara com **união** de duas fontes — o evento do bus (latência) e qualquer ticket `PENDING_REVIEW` da query `["storefront-inbox"]` ainda não marcado como "visto" localmente (verdade). Cobre aba dormindo, socket caído e `resyncOperationalQueries` (`realtime-query-router.ts:73`). Socket = velocidade; query = verdade.

**Navegar de cima de `App` sem prop-drilling:**
```ts
window.history.pushState({ restaurantOsDashboard: true }, "", dashboardSectionPath("orders"));
window.dispatchEvent(new PopStateEvent("popstate"));   // ouvido em OperationalDashboard.tsx:493
```

---

## 7. Conciliar "impossível de ignorar" com "não atrapalhe quem está no meio de algo"

Três estados de superfície, decididos por uma função **pura**:

| Estado | Quando | Comportamento |
|---|---|---|
| `takeover` | áudio `BLOCKED` **e** nenhuma operação crítica | Tela cheia, botão "ATIVAR SOM". Seguro: sem gesto não há operador. |
| `modal` | nenhuma operação crítica, `activeDialogs` vazio, aba visível | Overlay em portal, z-index **4000** (acima de `.doc-modal-backdrop: 3600`, `documents.print.css`), `role="alertdialog"`, **sem** focus trap, **sem** scroll lock, com botão "Continuar o que eu estava fazendo" que rebaixa para `docked` por 60 s. |
| `docked` | operação crítica em andamento | Faixa fixa no topo, ~64 px, empurra o layout (não cobre), sem roubar foco, **som continua** — som não bloqueia ninguém. Promove para `modal` só quando o registro esvazia **e** passa a carência de 2 s. |

"Operação crítica" precisa ser **explícita e observável**, não adivinhada. Novo `apps/web/src/lib/critical-operation.ts`:

```ts
beginCriticalOperation(id, label) / endCriticalOperation(id) / isCriticalOperationActive()
useCriticalOperation(active: boolean, label: string)  // hook
```

Registrar em: fluxo de pagamento/`PaymentPanel` e fechamento de conta em `components/table-action/TableOperationModal.tsx`; fechamento de caixa em `components/cash/CashDialogs.tsx`; conferência de caixa. Sinais complementares (só rebaixam, nunca promovem): `activeDialogs.length > 0` (`ui/dialog-lifecycle.ts:16`) e foco em `input`/`textarea` com valor não vazio.

Regra de ouro: **o som nunca é suprimido por operação crítica; apenas a superfície é rebaixada.** "Impossível de ignorar" mora no canal auditivo + faixa persistente; "não atrapalhe" mora no foco, no scroll e no z-index.

---

## 8. Manifesto de arquivos

**Novos**
- `apps/web/src/lib/audio-engine.ts` — `AudioContext` único, master gain, `unlock()` com verificação de `state`, `getAudioState(): "running"|"blocked"|"unsupported"`, `scheduleBurst(pattern, atSeconds)` no relógio do áudio, keep-alive opcional.
- `apps/web/src/lib/tab-leader.ts` — Web Locks + fallback BroadcastChannel.
- `apps/web/src/lib/screen-wake-lock.ts` — request + re-aquisição em `visibilitychange`.
- `apps/web/src/lib/tab-notifier.ts` — título, badge de favicon em canvas, `Notification` com `tag`/`renotify`/`requireInteraction`.
- `apps/web/src/lib/critical-operation.ts` — registro + hook.
- `apps/web/src/realtime/realtime-event-bus.ts` — bus síncrono.
- `apps/web/src/features/commerce/storefront-alarm.ts` — **reducer puro** `(state, action) => state`; ações `TICKET_RECEIVED | INBOX_SNAPSHOT | TICK | SNOOZE | ACK | RESOLVED | AUDIO_STATE | CRITICAL_OP`; saída `{ stage, ringing, surface, pendingIds, snoozedUntil, escalatedToHuman }`. **Zero DOM** — é o que os testes exercem.
- `apps/web/src/features/commerce/StorefrontAlarmProvider.tsx` — fiação.
- `apps/web/src/features/commerce/StorefrontAlarmSurface.tsx` — portal, 3 modos.
- `apps/web/src/features/commerce/storefront-alarm.css`.
- `apps/web/src/features/commerce/TerminalReadinessCard.tsx` — checklist L4 + "Testar som".

**Alterados (mínimo)**
- `apps/web/src/realtime/RealtimeProvider.tsx:213` — 1 linha (`emitRealtimeEvent`).
- `apps/web/src/app/providers.tsx:45-47` — envolver `<App/>`.
- `apps/web/src/lib/alert-sound.ts` e `apps/web/src/kds/kds-sounds.ts` — delegar ao `audio-engine` (elimina o 2º `AudioContext` e o `void ctx.resume()` mudo em `alert-sound.ts:27,50`).
- `apps/web/src/i18n/locales/pt-BR.ts` **e** `en-US.ts` — chaves nos **dois** catálogos (`scripts/check-i18n-adoption.mjs` cobra).
- `TableOperationModal.tsx` / `CashDialogs.tsx` — chamar `useCriticalOperation`.

---

## 9. O teste de cada garantia

**Unitários puros (`node:test`) — `apps/web/src/features/commerce/storefront-alarm.test.mjs`**

| Garantia | Teste |
|---|---|
| 10 pedidos no pico = 1 superfície | 10× `TICKET_RECEIVED` → `pendingIds.length === 10`, `surface` continua `"modal"`, um só. |
| Ciclo não reinicia | `TICKET_RECEIVED` no t=20 s → `stage` permanece 1 e `cycleStartedAt` inalterado. |
| Escalada tem teto | avançar `TICK` até 9 min → `stage === 3`; nunca 4. |
| Não vira tortura | `TICK` além de `ALARM_MAX_MS` → `ringing === false`, `escalatedToHuman === true`, `surface` ainda visível. |
| Silenciar não perde pedido | `SNOOZE(5min)` → `ringing:false`, `surface !== "hidden"`, `pendingIds` intacto; após 5 min de `TICK` volta a `ringing:true`. |
| Aceitar/recusar encerra | `RESOLVED(id)` para todos → `surface === "hidden"`. |
| Evento perdido é recuperado | só `INBOX_SNAPSHOT` com ticket `PENDING_REVIEW` desconhecido → alarme sobe sem nenhum `TICKET_RECEIVED`. |
| Não atrapalha operação crítica | `CRITICAL_OP(true)` → `surface === "docked"` e `ringing` continua `true`; `CRITICAL_OP(false)` + 2 s → `"modal"`. |
| Áudio bloqueado degrada | `AUDIO_STATE("blocked")` sem op crítica → `surface === "takeover"`. |

**Contrato estático — `apps/web/src/lib/storefront-alarm-contract.test.mjs`** (estilo de `operational-dialogs-contract.test.mjs`)

- `providers.tsx` contém `<StorefrontAlarmProvider>` envolvendo `<App />`, **dentro** de `RealtimeProvider`.
- `AppShell.tsx` e `OperationalDashboard.tsx` **não** importam o alarme (regra "acima de qualquer seção").
- `StorefrontAlarmSurface.tsx`: tem `createPortal`, `role="alertdialog"`, `aria-live="assertive"`, `data-ui-version="2"`; **não** casa `/useDialogLifecycle/` nem `/acquireBodyScrollLock/` — é a garantia anti-trap, e é justamente o que ninguém lembra de checar em revisão.
- `storefront-alarm.css`: `z-index: 4000` na superfície (acima de 3600).
- `audio-engine.ts` casa `/state !== "running"/` — bloqueio é detectado, não engolido; e `alert-sound.ts`/`kds-sounds.ts` **não** contêm mais `new Ctor()` (um só `AudioContext` no app).
- `StorefrontAlarmProvider.tsx` casa `/order\.create/` (botões de ação sob permissão) e `/PopStateEvent/` (navegação sem prop-drilling).
- Reducer casa `/prefers-reduced-motion/` na superfície.

**Integração / manual (o autoplay não é testável em unidade)**

- Chrome com a política padrão, **sem tocar em nada**, emitir `public_order.received`: esperado `ctx.state === "suspended"`, `surface === "takeover"`, botão "ATIVAR SOM" presente; um clique → `state === "running"` e alarme audível. Validar por `preview_eval`, não por screenshot (screenshots dão timeout neste ambiente e a Browser pane congela a timeline de animação).
- Duas abas: exatamente um `document.querySelector("[data-alarm-audio-leader='true']")` no total; fechar a líder → a outra assume em < 500 ms.
- Aba oculta por 6 min + pedido novo: notificação do SO aparece (`tag` único, sem empilhar) e o título mostra `(1)`.
- Wake lock: `document.hidden = true` e volta → `wakeLockSentinel.released === false`.
- Caixa digitando valor no `TableOperationModal` quando o pedido chega: `document.activeElement` **não muda** e `surface === "docked"`.
- `scripts/check-i18n-adoption.mjs` e o gate `scripts/check-public-store-isolation.mjs` seguem verdes (nada aqui toca query do módulo público).

---

## 10. Riscos que eu registraria antes de codar

1. **`generateSW`** em `vite.config.ts:136` impede handler `push` — sem Web Push, aba fechada = sem alerta. É o furo real da v1; a mitigação é operacional (terminal com a aba sempre aberta + wake lock + PWA instalado).
2. **`start_url: '/waiter'`** (`vite.config.ts:145`): instalar o PWA no balcão abre no app do garçom. Ou um segundo manifest para o terminal, ou aceitar e navegar.
3. **Dois `AudioContext`** hoje: se o alarme criar um terceiro, o Chrome começa a recusar. Consolidar é pré-requisito, não faxina opcional.
4. **`public_order.received` só chega a quem tem `order.view`** (`realtime.service.ts:273`): se o único terminal ligado for de um garçom sem essa permissão, o pedido cai no silêncio absoluto. Vale um alerta operacional de configuração ("loja pública ligada, nenhum usuário com `order.view` conectado").

Sources: [Autoplay policy in Chrome](https://developer.chrome.com/blog/autoplay) · [Chromium Autoplay](https://www.chromium.org/audio-video/autoplay/) · [Media updates in Chrome 73 (isenção de PWA instalado)](https://developer.chrome.com/blog/media-updates-in-chrome-73/) · [Heavy throttling of chained JS timers in Chrome 88](https://developer.chrome.com/blog/timer-throttling-in-chrome-88) · [Background tabs in Chrome 57](https://developer.chrome.com/blog/background_tabs) · [MDN UserActivation](https://developer.mozilla.org/en-US/docs/Web/API/UserActivation) · [MDN Screen Wake Lock API](https://developer.mozilla.org/en-US/docs/Web/API/Screen_Wake_Lock_API) · [MDN Web Locks API](https://developer.mozilla.org/en-US/docs/Web/API/Web_Locks_API) · [tab-election (eleição de líder)](https://www.npmjs.com/package/tab-election/v/4.1.2) · [iFood — notificação sonora no Gestor de Pedidos](https://blog-parceiros.ifood.com.br/notificacao-sonora/) · [Reclamações "Gestor de pedidos não toca"](https://www.reclameaqui.com.br/ifood/gestor-de-pedidos-nao-toca_R5XEuwdEpB-fNNTM/)