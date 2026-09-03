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

### 10055-6 — CSP: style-src unsafe-inline

- **Risco/confiança:** Medium (High) · **ocorrências:** 4 (2 em `/`, 2 em `/robots.txt`)
- **Decisão: `aceito`** · dono `engenharia-plataforma` · prazo **2026-12-15**

Duas ocorrências são o mesmo artefato do cabeçalho parcial descrito acima. As
outras duas (evidência `default-src 'self'; …`) são **reais**: a `<meta>` declara
`style-src 'self' 'unsafe-inline' https://api.mapbox.com`.

Fica de pé porque o painel aplica estilo inline por toda parte (React e o CSS do
mapbox-gl). Trocar por nonce/hash exige varrer o `style=` de todo o painel e
gerar nonce por resposta — o que o build estático atual não consegue fazer, já
que a CSP vem de uma `<meta>` fixa no artefato.

O risco concreto é limitado a exfiltração por CSS injetado; `script-src`
continua sem `'unsafe-inline'`, então isto **não** abre execução de script.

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

| Ref        | Alerta                                       | Ocorrências | Decisão          | Por quê                                                                                                                                                                            |
| ---------- | -------------------------------------------- | ----------- | ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `10055-12` | CSP: Header & Meta                           | 2           | `falso-positivo` | é exatamente o desenho descrito na seção "duas CSPs"; o ZAP apenas registra que as duas existem                                                                                    |
| `10027`    | Information Disclosure - Suspicious Comments | 8           | `aceito`         | os padrões `\bTODO\b` e `\bQUERY\b` casaram dentro de dois comentários HTML em português que explicam `interactive-widget` e `Referrer-Policy`; não há segredo nem caminho interno |
| `10109`    | Modern Web Application                       | 4           | `falso-positivo` | o painel é uma SPA; a "ausência de links com scripts presentes" é a definição de SPA                                                                                               |
| `10049-1`  | Non-Storable Content                         | 2           | `falso-positivo` | `no-store` no HTML de entrada é deliberado: o service worker precisa enxergar build novo                                                                                           |
| `10015`    | Re-examine Cache-control Directives          | 5           | `aceito`         | o ZAP pede releitura; a política está escrita e testada no `Caddyfile` e em `spa-headers-contract.test.mjs`                                                                        |
| `10049-3`  | Storable and Cacheable Content               | 5           | `aceito`         | assets com hash no nome são `immutable` por desenho; `/robots.txt` e `/sitemap.xml` são públicos e estáticos                                                                       |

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
