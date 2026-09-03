# RUM — a medida de campo (LCP, INP, CLS)

## Objetivo e limite

Este runbook cobre a única medida do MaWall que **não vem do nosso relógio**: o
tempo que o cliente e o garçom de fato esperam, medido no navegador deles.

Todo o resto da observabilidade daqui é medido do lado do servidor.
`restaurant_os_http_request_duration_seconds` conta o tempo do handler, e o TTFB
observado de produção fica entre 0,27 s e 0,85 s. Nenhum dos dois responde à
pergunta que decide a venda: **quanto tempo a foto do prato leva para pintar num
Android básico em 4G?** Entre um handler de 40 ms e uma vitrine que demora 6 s no
celular não existe nenhuma relação que a API consiga observar.

O que este mecanismo **não** é: não é APM, não é sessão gravada, não é
identificação de visitante. Não há cookie, não há id de usuário, não há URL e não
há nada gravado em banco — a medida nasce e morre no carregamento da página, e o
que chega ao servidor é vocabulário fechado.

## O caminho, ponta a ponta

1. `apps/menu/src/rum.ts` e `apps/web/src/lib/rum.ts` montam três
   `PerformanceObserver` (`largest-contentful-paint`, `event`, `layout-shift`)
   com `buffered: true`, guardam **o pior valor de cada métrica** e mandam tudo
   de uma vez no `pagehide` (com `visibilitychange` como rede de segurança no
   iOS e no tablet que fica aberto o turno inteiro).
2. O envio é `fetch` com `keepalive: true` e `credentials: "omit"`.
3. `POST /api/public/v1/rum` (`services/api/src/observability/rum.controller.ts`)
   valida, colapsa a rota contra uma lista fechada e responde **204 sem corpo**.
4. `MetricsService.observeRumSample` soma em histograma na memória do processo.
5. `GET /api/metrics` publica, autenticado por `METRICS_TOKEN` como o resto.

### Por que `fetch(keepalive)` e não `navigator.sendBeacon`

`sendBeacon` envia **sempre com credenciais** (é o que a especificação manda) e
não aceita cabeçalho. Do painel, isso significa cookie de sessão na requisição —
e aí o `CsrfOriginGuard` passa a exigir `x-csrf-token`, que o `sendBeacon` não
tem como mandar, e responde 403 **em silêncio**. A medida sumiria sem ninguém
perceber. `credentials: "omit"` fecha essa porta e `keepalive` dá a mesma
garantia de entrega no descarregamento da página.

## Ligar e desligar

| Variável               | Onde                    | Padrão | Efeito                                                        |
| ---------------------- | ----------------------- | ------ | ------------------------------------------------------------- |
| `VITE_RUM_SAMPLE_RATE` | build da loja/do painel | (0)    | fração de carregamentos que medem; `0.1` mede 1 em cada 10    |
| `RUM_ENABLED`          | API                     | `true` | `false` faz a rota descartar a amostra, ainda respondendo 204 |

**A amostragem nasce em ZERO, e isso é deliberado.** Medir custa uma requisição
por carregamento amostrado e uma série no coletor. Enquanto não existir um
Prometheus coletando produção (parede aberta, `docs/observabilidade-homologacao.md`),
ligar a amostragem gastaria rede do celular do cliente para alimentar um
`/metrics` que ninguém lê. Ligar é decisão de quem já tem para onde olhar.

`VITE_RUM_SAMPLE_RATE` é lida **no build** (é uma variável do Vite), então mudá-la
exige publicar a loja e o painel de novo. `RUM_ENABLED=false` existe justamente
para o caminho inverso: calar a coleta em minutos, sem esperar uma esteira, se a
série virar custo ou ruído.

Teste e desenvolvimento **nunca** medem, mesmo com a variável definida: um teste
não dispara requisição de rede, e a máquina de quem desenvolve não é campo — a
medida dela contaminaria a série com um desktop ligado na tomada.

## As séries

| Métrica                                | Tipo      | Rótulos                                       |
| -------------------------------------- | --------- | --------------------------------------------- |
| `restaurant_os_rum_web_vital_seconds`  | histogram | `app`, `route`, `metric` (lcp/inp)            |
| `restaurant_os_rum_layout_shift_score` | histogram | `app`, `route`                                |
| `restaurant_os_rum_samples_total`      | counter   | `app`, `metric`, `connection`, `device_class` |

Os cortes dos buckets são os limiares do Core Web Vitals — `0.2`/`0.5` para INP,
`2.5`/`4` para LCP, `0.1`/`0.25` para CLS. Isso é o que permite ler "que fração
dos clientes ficou dentro do SLO" com uma divisão simples, em vez de interpolar
um quantil dentro de um bucket largo e chamar o palpite de medida.

**As séries só aparecem depois da primeira amostra.** A ausência é deliberada:
"nunca medido" não pode ser lido como "todo mundo dentro do SLO". Uma série
zerada diria que ninguém passou do limiar; a ausência diz que ninguém mediu — e
só a segunda é verdade enquanto a amostragem estiver em zero.

### Rótulos, e o que eles deliberadamente não têm

`route` é uma **classe**, tirada de uma lista fechada de dez valores
(`RUM_ROUTES` em `services/api/src/observability/rum-sample.dto.ts`):

```
/    /app    /auth    /kds    /login
/pedir/:slug    /pedir/:slug/p/:token    /platform    /waiter    other
```

O slug da loja e o token de acompanhamento já são colapsados no navegador, e o
servidor **colapsa de novo**: o que não casa exato vira o primeiro segmento, e o
que não casa nem assim vira `other`. Nenhuma string vinda do fio atravessa. Isso
não é zelo estético — o destino do campo é um rótulo de métrica, e rótulo aceito
de fora é cardinalidade aceita de fora: bastaria mandar um caminho diferente por
requisição para criar uma série nova a cada chamada e derrubar o coletor sem uma
única linha de erro.

As seções do painel (`/app/orders`, `/app/reports`, …) entram **colapsadas em
`/app`**. Abri-las multiplicaria por vinte a cardinalidade para responder uma
pergunta que ninguém está fazendo — a primeira pergunta do SLO de campo é "o
garçom e o cliente estão esperando?", não "qual das vinte telas administrativas".
Abrir a resolução deve ser uma decisão consciente, com leitor definido.

`connection` e `device_class` ficam **só no contador**, e não nos histogramas. O
cruzamento rede × aparelho × rota seria a leitura mais rica e também a mais cara
(400 séries por métrica) para responder algo que só se pergunta depois de a
primeira leitura acusar problema.

Não há rótulo de tenant nem de filial, pela mesma regra que o resto do
`/metrics` já segue e que um teste afirma: uma série por loja cresceria com o
número de clientes da plataforma.

## Como ler

Percentil 75 do LCP da vitrine (é o percentil que o padrão do Core Web Vitals
usa), na última hora:

```promql
histogram_quantile(
  0.75,
  sum by (le) (
    rate(restaurant_os_rum_web_vital_seconds_bucket{app="menu",route="/pedir/:slug",metric="lcp"}[1h])
  )
)
```

Fração de carregamentos da vitrine **dentro do SLO** de 2,5 s — a leitura que o
plano pede, e a que não depende de interpolação:

```promql
sum(rate(restaurant_os_rum_web_vital_seconds_bucket{app="menu",metric="lcp",le="2.5"}[1h]))
/
sum(rate(restaurant_os_rum_web_vital_seconds_count{app="menu",metric="lcp"}[1h]))
```

O mesmo para INP em 200 ms (`metric="inp"`, `le="0.2"`) e para CLS em 0,1:

```promql
sum(rate(restaurant_os_rum_layout_shift_score_bucket{le="0.1"}[1h]))
/
sum(rate(restaurant_os_rum_layout_shift_score_count[1h]))
```

**Sempre olhe o denominador antes de acreditar no numerador.** Um p75 excelente
colhido só de aparelho bom em 4G não descreve a clientela de um bairro:

```promql
sum by (device_class, connection) (rate(restaurant_os_rum_samples_total{app="menu"}[1h]))
```

Se `device_class="low"` some da distribuição, a medida não melhorou — a coorte
que interessa parou de aparecer.

## O que as três medidas significam quando pioram

| Sinal               | O que o cliente vive                              | Onde olhar primeiro                                                                                        |
| ------------------- | ------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| LCP acima de 2,5 s  | a tela fica cinza; ele fecha antes de ver o preço | peso do bundle de entrada (`apps/menu/performance-budget.test.mjs`), foto do primeiro produto, TTFB da API |
| INP acima de 200 ms | o toque "não pega"; ele toca de novo e duplica    | trabalho síncrono no clique, re-render de lista grande                                                     |
| CLS acima de 0,1    | o botão pula e ele clica no item errado           | imagem ou faixa sem espaço reservado, fonte trocando depois do render                                      |

## Limites honestos desta medida

- **INP é aproximado por MÁXIMO, não pelo p98 das interações** que o padrão
  define. O máximo é sempre igual ou pior que o p98: o erro é para o lado de
  acusar lentidão que talvez não seja típica, nunca para o lado de esconder.
- **CLS soma todos os deslocamentos**, e não apenas a maior janela de 5 s do
  padrão. A soma inteira é sempre igual ou maior. Mesma direção de erro, e pelo
  mesmo motivo: um relatório que exagera o próprio defeito é seguro; um que o
  suaviza não é.
- **O número é de quem chegou.** Quem desistiu antes de a página carregar nunca
  chega ao `pagehide` com amostra útil, e navegador sem `PerformanceObserver`
  simplesmente não mede. Isso enviesa a série para melhor, e é a razão de ela
  nunca ser prova sozinha de que "está rápido" — só de que "está lento".
- **Ninguém é avisado automaticamente.** Não existe regra de alerta sobre estas
  séries porque não existe Prometheus avaliando produção
  (`docs/observabilidade-homologacao.md`). Enquanto essa parede estiver de pé, a
  leitura é manual, sob demanda, com as consultas acima.
