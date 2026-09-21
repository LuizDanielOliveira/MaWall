# Triagem do OWASP ZAP — baseline passivo de produção

**Alvo canônico:** `https://restaurant-os.up.railway.app` (painel administrativo).
**Base desta triagem:** execução `33600973930` do workflow `restaurant-os-security`
(02/09/2026 06:56:15 UTC), SHA `ccfe0f7ad5a100ef69c08d7d1b572f0442fa2e18`,
artifact `restaurant-os-zap-baseline-33600973930-1`
(`report_json.json`, `sha256:61dfb3c96049e0509949d80d5baff25623422ff2004591b65a3576a5154065f6`).
**Resultado:** `C0 / H0 / M4 / L2 / I6` — 12 alertas, 47 ocorrências.

Até 02/09/2026 este relatório era retido e ninguém precisava olhar: o produtor
semântico só reprovava Critical/High, e os quatro Medium nunca tinham sido
nomeados. "ZAP verde" queria dizer "o ZAP terminou".

Agora o job `dast-baseline` reprova quando **qualquer** alerta Medium não tiver
linha em [`.zap/rules.tsv`](../../../.zap/rules.tsv) com decisão, dono, prazo e
seção deste documento — e quando o prazo já tiver vencido no instante da
varredura. A catraca é `restaurant-os/scripts/check-zap-triage.mjs`.

Desde 03/09/2026 ela também afirma três coisas que faltavam:

- **Varredura que não mediu nada reprova.** Um relatório com zero alertas passava
  como `C0/H0/M0/L0/I0 — OK`, e alvo fora do ar, DNS errado ou container do ZAP
  morto ficavam com a mesma cara de um site impecável. O baseline passivo que
  alcança o alvo sempre emite ao menos a família informativa; zero significa que
  ele não chegou lá. O piso é **um** alerta, e não os doze desta base — piso alto
  reprovaria a boa notícia de um alerta a menos. É o mesmo critério que a lane do
  Semgrep já aplicava do lado do SAST, onde `exit ≥ 2` ou SARIF vazio reprovam.
- **O prazo tem teto: um ano depois da varredura.** `ate=2099-01-01` passava — uma
  aceitação permanente escrita com cara de prazo. O teto vale para toda linha,
  inclusive as informativas.
- **`ref=` precisa apontar para uma seção que existe** neste documento (o título
  `### <ref>` dos Medium/Low ou a linha da tabela dos informativos). Antes era
  conferido só o formato do número, e a triagem podia prometer uma análise que
  ninguém escreveu.

## Rodada de 03/09/2026 — de onde vem cada ocorrência

A primeira triagem nomeou os doze alertas e decidiu cada um. A segunda leitura,
sobre o mesmo `report_json.json`, perguntou outra coisa: **de onde vem cada
ocorrência?** A resposta mudou o desfecho de nove alertas, porque metade das
ocorrências do relatório não descreve o painel — descreve um caminho que **não
deveria estar respondendo com o painel**.

`/robots.txt` e `/sitemap.xml` **não existiam** no artefato e mesmo assim
responderam **200 com o HTML do painel**. A evidência está no próprio relatório,
em três alertas independentes sobre esses dois URIs:

- `10109` (Modern Web Application) — evidência `<script src="/theme-boot.js"></script>`;
- `10027` (Suspicious Comments) — os comentários HTML do `index.html` do painel;
- `10055-12` (CSP: Header & Meta) — `<meta>` de CSP só existe dentro de HTML.

A causa está no `Caddyfile`: `try_files {path} {path}.html {path}/index.html
/index.html` terminava no `index.html` para **qualquer** caminho. O
`apps/web/serve.mjs` — servidor local e de preview — nunca fez isso, e o motivo
está escrito nele desde sempre: _"Assets ausentes NÃO caem aqui — devolver HTML
com content-type de JS quebraria o carregamento de chunk em silêncio"_. Os dois
servidores discordavam, e quem serve em produção é o Caddy.

Dois danos, além do ruído no relatório:

1. o chunk pedido por um HTML em cache (`/assets/index-VELHO.js`, depois de um
   deploy) voltava **HTML** em vez de 404 — erro de sintaxe no console em vez de
   recarregamento limpo;
2. esse HTML saía **sem `Cache-Control`**: o matcher `@spa` é por forma do
   caminho (`^/([^.]*|.*\.html)$`) e não alcança quem tem extensão. É o que o
   `10049-3` mediu — _"In the absence of an explicitly specified caching lifetime
   directive in the response, a liberal lifetime heuristic of 1 year was
   assumed"_ — enquanto `/` e `/realtime` saíam corretamente com `no-store`
   (`10049-1`).

**Corrigido na origem em 03/09/2026** (prazo para estar no ar: **2026-10-15**, o
mesmo do `10055-13`, porque é o mesmo deploy):

- `Caddyfile`: dentro de um `route` — diretiva solta seria **reordenada** pelo
  Caddy, e `try_files` roda antes de qualquer `handle`, então a regra existiria
  no arquivo e não no efeito —, caminho **com extensão que não existe** responde
  **404 com `no-store`**, nunca o HTML. Rota de SPA não tem ponto: o próprio
  `@spa` já dependia disso, e o roteador do painel só conhece prefixos (`/app`,
  `/kds`, `/waiter`, `/platform`, `/signup`, `/auth/set-password`);
- `apps/web/public/robots.txt` passa a existir, com `Disallow: /` (origem
  administrativa não tem conteúdo público) e cache explícito de uma hora — o
  arquivo não tem hash no nome, e a política de indexação muda sem mudar o
  build;
- `/manifest.webmanifest` ganha `no-cache` no Caddy, que o `serve.mjs` já
  emitia: sem isso a mesma heurística de um ano congelava o manifesto do PWA;
- `apps/web/serve.mjs` passa a emitir `no-store` no 404 — o próximo build pode
  publicar o caminho, e um 404 congelado responderia "não existe" por um ano.

Prova: `apps/web/src/lib/spa-headers-contract.test.mjs` ganhou o contrato dos
dois lados — o servidor respondendo 404 sem HTML para `/robots.txt`,
`/sitemap.xml` e asset ausente, e o texto do `Caddyfile` com o matcher, o
`respond 404` e a ordem dentro do `route`. Quatro casos falhavam antes.

Efeito esperado na próxima varredura: as ocorrências em `/robots.txt` e
`/sitemap.xml` **desaparecem** de `10055-13`, `10055-4`, `10055-5`, `10055-6`,
`10055-12`, `10109`, `10027`, `10015`, `10049-3` e `90004-2`. As contagens deste
documento são as do baseline de 02/09/2026 e vão cair; contagem menor é boa
notícia, e a catraca só avisa (linha órfã), nunca reprova por isso.

E as premissas das decisões deixaram de ser palavra: `10055-5` é falso positivo
**porque** a `<meta>` declara `script-src` sem `'unsafe-inline'`, e `10055-4` /
`10055-6` são aceites de **escopo nomeado**. Os três fatos passaram a ser
presos por `apps/web/src/lib/csp-triage-contract.test.mjs` sobre o
`buildCsp` de `apps/web/vite.config.ts`: nenhuma diretiva nova pode ganhar
curinga, `'unsafe-inline'` só existe em `style-src`, e `script-src` não aceita
inline nem eval. Uma triagem cuja premissa não está presa envelhece calada — o
mesmo defeito que a catraca do relatório veio corrigir, agora fechado do lado
do código.

Linha órfã — o alerta sumiu do relatório — sai como **aviso**, não como
reprovação: o gatilho da orfandade é a correção do alerta, e portão que reprova
conserto é portão que alguém desliga. Quando isso aparecer, apague a linha da
tabela e a seção correspondente daqui na mesma mudança que corrigiu o alerta.

A tabela fica no formato de rules file do `zap-baseline.py`, mas **não** é
entregue à action: o `zap_common.py` casa a primeira coluna somente por
`pluginId`, e os quatro Medium de CSP dividem o pluginid `10055` — só o
`alertRef` os distingue. Entregá-la decidiria pelos quatro de uma vez ou por
nenhum, que é o oposto de triagem. `IGNORE` é proibido na tabela pelo mesmo
motivo de fundo: alerta apagado do relatório não pode ser conferido contra a
triagem que o cita.

## Como ler as decisões

| Decisão               | Significa                                                                                                |
| --------------------- | -------------------------------------------------------------------------------------------------------- |
| `corrigido-na-origem` | o cabeçalho/config foi mudado no repositório; o prazo é a data em que a correção precisa estar **no ar** |
| `aceito`              | o risco fica de pé com justificativa; o prazo é a data da próxima decisão, não uma promessa de conserto  |
| `falso-positivo`      | o alerta descreve algo que não existe no efeito real; o prazo é a data de re-triagem obrigatória         |

## O detalhe que explica metade do relatório: duas CSPs

O painel entrega **duas** políticas de CSP na mesma resposta:

1. o cabeçalho da origem (Caddy em produção, `serve.mjs` local), que carrega
   apenas as diretivas **sem fallback para `default-src`**;
2. a `<meta http-equiv="Content-Security-Policy">` injetada no build
   (`apps/web/vite.config.ts`), com a política estrita completa.

O navegador aplica a **interseção** das duas — o resultado é sempre o mais
restritivo. O ZAP avalia **cada política isoladamente**, então toda diretiva
ausente do cabeçalho parcial vira alerta, mesmo quando a `<meta>` a declara de
forma estrita. Isso não é desculpa: é a razão pela qual metade das ocorrências
Medium abaixo são artefato de leitura, e a outra metade é real.

A separação é deliberada e não pode ser desfeita sem quebrar o painel:
`frame-ancestors` é **ignorado** quando entregue por `<meta>` (por
especificação), então precisa vir por cabeçalho; e declarar `default-src`/
`script-src` no cabeçalho estreitaria a `<meta>` por interseção, cortando o
`https://api.mapbox.com` de que a Central de Rotas depende.

---

## Medium

### 10055-13 — CSP: Failure to Define Directive with No Fallback

- **Risco/confiança:** Medium (High) · **ocorrências:** 2 (`/`, `/robots.txt`)
- **Evidência:** cabeçalho `Content-Security-Policy: frame-ancestors 'none'`;
  `otherinfo` do ZAP: _"The directive(s): form-action is/are among the
  directives that do not fallback to default-src."_
- **Decisão: `corrigido-na-origem`** · dono `engenharia-plataforma` · prazo **2026-10-15**

`form-action` é uma das poucas diretivas que **não** cai em `default-src`: não
declará-la equivale a permitir qualquer destino de `<form>`. A `<meta>` do build
já declarava `form-action 'self'`, mas a `<meta>` só existe no HTML —
`/robots.txt`, `/version.json`, `/manifest.webmanifest` e todo 404 saíam sem
nada.

Corrigido em 02/09/2026 no `Caddyfile` (bloco principal e `handle_errors 503`) e
em `apps/web/serve.mjs`: o cabeçalho passa a ser
`frame-ancestors 'none'; form-action 'self'`. Só entram ali diretivas sem
fallback, pelo motivo explicado acima. O painel não tem nenhum `<form>` nativo
com `action=` (verificado em `apps/web/src`), então a interseção `'self' ∩ 'self'`
não muda comportamento nenhum.

O prazo é a data em que o `Caddyfile` corrigido precisa estar publicado; até lá
o alerta continua aparecendo no baseline, porque o ZAP mede **produção**, não o
candidato.

### 10055-4 — CSP: Wildcard Directive

- **Risco/confiança:** Medium (High) · **ocorrências:** 4 (2 em `/`, 2 em `/robots.txt`)
- **Decisão: `aceito`** · dono `engenharia-plataforma` · prazo **2026-12-15**
- **Re-triagem de 03/09/2026:** das quatro ocorrências, **duas são falso
  positivo** (artefato de leitura do cabeçalho parcial — a evidência abaixo é do
  próprio relatório) e **duas caem pela metade** com a correção de origem desta
  data: as de `/robots.txt` medem o mesmo HTML servido onde não devia. Restam
  **duas** ocorrências reais, em `/`, e essas continuam aceitas — com o escopo
  agora **preso por teste**.

As quatro ocorrências são duas coisas diferentes:

- **2 delas** (evidência `frame-ancestors 'none'`) listam dez diretivas como
  "não definidas" — `script-src`, `style-src`, `img-src`, `connect-src`,
  `frame-src`, `font-src`, `media-src`, `object-src`, `manifest-src` e
  `worker-src`. É o cabeçalho parcial sendo lido isoladamente — ver a seção
  "duas CSPs". O efeito real é a interseção com a `<meta>`, que define todas
  elas.
- **2 delas** (evidência `default-src 'self'; script-src ...`) apontam a `<meta>`
  e são **reais**: `img-src 'self' data: blob: https:` e
  `connect-src 'self' https: wss: …`.

Por que ficam de pé hoje:

- `img-src … https:` é requisito de produto: `imageUrl` de produto aponta para
  qualquer host HTTPS que o cliente use (comentado no próprio
  `apps/web/vite.config.ts`). Estreitar exige antes uma lista de origens de
  imagem, que não existe.
- `connect-src … https: wss:` cobre "qualquer deploy": as origens de
  `VITE_API_URL`/`VITE_REALTIME_URL`/`VITE_SOCKET_URL` já são adicionadas
  explicitamente, e os curingas existem para o caso de elas não estarem
  presentes no build. Removê-los sem antes fixar as origens de API, de realtime
  e do Mapbox (tiles, estilo e telemetria) derruba o painel em produção.

Uma correção **parcial não é possível hoje**, e a razão é verificável no código:
`connectSources()` (em `apps/web/vite.config.ts`) semeia o conjunto com
`'self'`, `https:` e `wss:` **incondicionalmente** — o comentário antigo desta
seção dizia que os curingas existiam "para o caso de as origens não estarem
presentes no build", e isso descrevia a intenção, não o código. Torná-los
condicionais sem antes listar as origens do Mapbox (tiles, estilo e telemetria,
que o painel busca em runtime e o build não conhece) derrubaria a Central de
Rotas em produção. Por isso o aceite fica de pé e a ação continua sendo do dono.

O contrato `apps/web/src/lib/csp-triage-contract.test.mjs` prende o escopo.
Na atualização funcional de 14/09/2026, o cadastro passou a reproduzir vídeos
de produto enviados ao armazenamento ou informados por link HTTPS. A política
ganhou `media-src 'self' https:` para esse elemento de vídeo; a restrição
anterior herdada de `default-src 'self'` impedia a prévia remota. A leitura de
arquivos locais de imagem continua coberta pelo `blob:` já existente em
`img-src`. Não foi liberado `blob:`, HTTP ou execução de scripts em `media-src`.

O teste agora admite curingas literais somente em `img-src` e `media-src`;
a semente de `connectSources` continua exatamente `['self', https:, wss:]`.
Scripts, objetos e formulários conservam suas restrições. Essa revisão registra
o novo requisito e sua superfície de carregamento; não é evidência de uma nova
varredura DAST. Os números acima continuam pertencendo ao relatório de 03/09.
Outra diretiva com curinga ou outro esquema reprova o contrato.

**Ação do dono até 2026-12-15:** fixar a lista de origens de `connect-src`
(API + realtime + `*.mapbox.com`) e remover o curinga `https: wss:`; decidir se
`img-src https:` vira um proxy de imagem próprio.

### 10055-5 — CSP: script-src unsafe-inline

- **Risco/confiança:** Medium (High) · **ocorrências:** 2 (`/`, `/robots.txt`)
- **Evidência:** cabeçalho `frame-ancestors 'none'`; `otherinfo`: _"script-src
  includes unsafe-inline."_
- **Decisão: `falso-positivo`** · dono `engenharia-plataforma` · prazo **2027-03-31**

As **duas** ocorrências são contra o cabeçalho parcial, que não declara
`script-src` nem `default-src` — o ZAP trata "ausente" como "permite inline". A
política que o navegador realmente aplica inclui a `<meta>`, cujo
`script-src 'self' 'wasm-unsafe-eval' https://api.mapbox.com` **não tem**
`'unsafe-inline'`, e o gate `check-web-security-baseline` reprova qualquer
`<script>` inline no `index.html` de produção. Nenhuma ocorrência aponta para a
`<meta>`.

`'wasm-unsafe-eval'` não é `'unsafe-eval'`: libera apenas compilar WebAssembly
(exigido pelo mapbox-gl v3) e continua proibindo `eval()`/`new Function()` sobre
string.

Re-triagem obrigatória em 2027-03-31, ou antes se o cabeçalho da origem passar a
declarar `script-src`.

**03/09/2026:** a premissa deste falso positivo — a `<meta>` não tem
`'unsafe-inline'` em `script-src` — passou a ser presa por
`apps/web/src/lib/csp-triage-contract.test.mjs`. Enquanto era só texto, bastava
alguém liberar um script de terceiro para esta seção passar a mentir em
silêncio até a próxima varredura manual. A ocorrência em `/robots.txt` some com
a correção de origem desta data (ver a rodada de 03/09/2026, acima).

### 10055-6 — CSP: style-src unsafe-inline

- **Risco/confiança:** Medium (High) · **ocorrências:** 4 (2 em `/`, 2 em `/robots.txt`)
- **Decisão: `aceito`** · dono `engenharia-plataforma` · prazo **2026-12-15**
- **Re-triagem de 03/09/2026:** mesma partição do `10055-4` — **duas** são
  artefato de leitura (**falso positivo**), **duas** são reais e continuam
  aceitas, e as de `/robots.txt` somem com a correção de origem desta data. O
  escopo do aceite passou a ser **preso por teste**.

Duas ocorrências são o mesmo artefato do cabeçalho parcial descrito acima. As
outras duas (evidência `default-src 'self'; …`) são **reais**: a `<meta>` declara
`style-src 'self' 'unsafe-inline' https://api.mapbox.com`.

Fica de pé porque o painel aplica estilo inline por toda parte (React e o CSS do
mapbox-gl). Trocar por nonce/hash exige varrer o `style=` de todo o painel e
gerar nonce por resposta — o que o build estático atual não consegue fazer, já
que a CSP vem de uma `<meta>` fixa no artefato.

O risco concreto é limitado a exfiltração por CSS injetado; `script-src`
continua sem `'unsafe-inline'`, então isto **não** abre execução de script — e
essa frase deixou de ser promessa: `csp-triage-contract.test.mjs` reprova se
`'unsafe-inline'` aparecer em qualquer diretiva que não seja `style-src`. É a
mesma asserção que sustenta o falso positivo do `10055-5`.

**Ação do dono até 2026-12-15:** decidir entre (a) mover a CSP da `<meta>` para
o cabeçalho com nonce por resposta, o que exige servidor dinâmico no lugar do
Caddy estático, ou (b) manter `'unsafe-inline'` em `style-src` como aceite
permanente registrado.

---

## Low

### 90004-2 — Cross-Origin-Embedder-Policy Header Missing or Invalid

- **Risco/confiança:** Low (Medium) · **ocorrências:** 4 (`/`, `/realtime`, `/robots.txt`, `/sitemap.xml`)
- **Decisão: `aceito`** · dono `engenharia-plataforma` · prazo **2027-03-31**

`COEP: require-corp` bloquearia todo recurso cross-origin que não declare CORP
ou CORS — os tiles e o CSS do Mapbox e **toda** imagem de produto hospedada
fora da origem (que `img-src … https:` permite por requisito de produto). O
painel quebraria em troca de uma proteção cujo alvo (isolamento para
`SharedArrayBuffer`/timers de alta resolução) o painel não usa.

O que já está de pé e cobre o que importa aqui: `Cross-Origin-Opener-Policy:
same-origin` e `Cross-Origin-Resource-Policy: same-origin`, ambos no `Caddyfile`
e no `serve.mjs`.

### 10096 — Timestamp Disclosure - Unix

- **Risco/confiança:** Low (Low) · **ocorrências:** 5 (todas em `/assets/index-*.js`)
- **Decisão: `falso-positivo`** · dono `engenharia-plataforma` · prazo **2027-03-31**

Os cinco valores (`1508970993`, `1555081692`, `1899447441`, `1925078388`,
`1996064986`) são literais numéricos dentro do bundle minificado, não carimbos
de tempo emitidos pelo servidor. Não descrevem estado do sistema nem permitem
agregação.

---

## Informational

Nenhum destes exige triagem para o job passar; ficam registrados porque um
alerta informativo hoje pode virar Medium quando a regra do ZAP mudar.

| Ref        | Alerta                                       | Ocorrências | Decisão          | Por quê                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| ---------- | -------------------------------------------- | ----------- | ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `10055-12` | CSP: Header & Meta                           | 2           | `falso-positivo` | a de `/` é o desenho descrito na seção "duas CSPs"; a de `/robots.txt` **não era** — só há `<meta>` dentro de HTML, e foi assim que a rodada de 03/09/2026 provou que o fallback do SPA respondia por um arquivo inexistente (corrigido na origem)                                                                                                                                                                                                      |
| `10027`    | Information Disclosure - Suspicious Comments | 8           | `aceito`         | os padrões `\bTODO\b` e `\bQUERY\b` casaram dentro de dois comentários HTML em português que explicam `interactive-widget` e `Referrer-Policy`; não há segredo nem caminho interno. **4 das 8** são o mesmo HTML ecoado em `/robots.txt` e `/sitemap.xml` e somem com a correção de 03/09/2026                                                                                                                                                          |
| `10109`    | Modern Web Application                       | 4           | `falso-positivo` | o painel é uma SPA; a "ausência de links com scripts presentes" é a definição de SPA. **2 das 4** (`/robots.txt`, `/sitemap.xml`) não eram rota de SPA nenhuma — evidência `<script src="/theme-boot.js">` em caminho inexistente; corrigido na origem em 03/09/2026                                                                                                                                                                                    |
| `10049-1`  | Non-Storable Content                         | 2           | `falso-positivo` | `no-store` no HTML de entrada é deliberado: o service worker precisa enxergar build novo                                                                                                                                                                                                                                                                                                                                                                |
| `10015`    | Re-examine Cache-control Directives          | 5           | `aceito`         | o ZAP pede releitura; a política está escrita e testada no `Caddyfile` e em `spa-headers-contract.test.mjs`. As de `/robots.txt` e `/sitemap.xml` eram HTML sem política e somem com a correção de 03/09/2026; `/manifest.webmanifest` passou a sair com `no-cache`                                                                                                                                                                                     |
| `10049-3`  | Storable and Cacheable Content               | 5           | `aceito`         | assets com hash no nome são `immutable` por desenho. A justificativa anterior — "`/robots.txt` e `/sitemap.xml` são públicos e estáticos" — **estava errada**: os dois nem existiam e respondiam o HTML do painel, sem `Cache-Control`, sujeitos à heurística liberal de um ano. Corrigido na origem em 03/09/2026 (404 com `no-store`, `robots.txt` real com 1h, manifesto com `no-cache`); ficam aceitos o `/assets/*` com hash e o `/icons/icon.svg` |

---

## Como reproduzir e como manter

```bash
# 1. baixar o artifact `restaurant-os-zap-baseline-<run>-<attempt>` da execução
#    mais recente de `restaurant-os-security` (evento workflow_dispatch)
# 2. conferir a triagem contra o relatório:
node ./scripts/check-zap-triage.mjs --report=report_json.json --rules=../.zap/rules.tsv
# 3. testes da catraca:
node --test scripts/tests/zap-triage.test.mjs
```

Quando um alerta novo aparecer: nomeie-o aqui com id, `alertRef`, contagem e
evidência, decida entre as três decisões acima, e acrescente a linha em
`.zap/rules.tsv` com dono e prazo. Sem a linha, o job reprova — que é o ponto.
