# RUM — a medida de campo (LCP, INP, CLS)

Fonte: Plano Único de 02/09/2026, etapa E6 ("medir o que o cliente e o garçom
sentem"). Implementado em 03/09/2026.

Este runbook tem duas metades e elas têm leitores diferentes. **As seções 1 a 6
são para o dono**: o que a medida diz, onde ele a lê, o que fazer quando um
número piora e — principalmente — o que ela **não** sabe. A seção 7 é a
referência técnica de quem for mexer no código ou montar painel.

---

## 1. O que o RUM mede

RUM quer dizer _medida de usuário real_: o cronômetro não é o nosso, é o do
celular do cliente e o do tablet do garçom.

Tudo o mais que este sistema mede é medido **do lado de cá**. O relógio da API
conta o tempo do servidor — e o servidor não espera nada. Ele responde em 40
milissegundos e vai embora satisfeito, enquanto a foto do prato ainda não pintou
no celular de quem está com fome. Entre esses dois números não existe nenhuma
relação que a API consiga observar sozinha. O RUM é a única testemunha do lado
de lá.

São três perguntas, e cada uma é uma medida:

| Medida  | A pergunta do cliente, em português   | O que ela conta                                                       |
| ------- | ------------------------------------- | --------------------------------------------------------------------- |
| **LCP** | "abriu?"                              | quanto tempo até a maior peça da tela (a foto, o título) aparecer     |
| **INP** | "travou?"                             | quanto tempo entre o toque no botão e a tela reagir                   |
| **CLS** | "por que eu cliquei no que não quis?" | o quanto o conteúdo pulou de lugar embaixo do dedo enquanto carregava |

Mede-se **a vitrine** (o link que o cliente abre) e **o painel** (o aparelho de
quem trabalha: salão, KDS, garçom). São os dois lugares onde alguém espera.

---

## 2. Onde o dono vê

### Hoje: em lugar nenhum sozinho — e isso é decisão, não esquecimento

Não existe tela, e-mail ou alerta com esses números. Duas coisas faltam, e as
duas dependem do dono:

1. **A medida nasce desligada.** A amostragem começa em zero nos dois apps.
   Enquanto ninguém a ligar, nenhum celular mede nada e nenhuma série existe.
2. **Não há Prometheus coletando produção.** A pilha de observabilidade
   (Prometheus, Grafana, Alertmanager) foi validada só na máquina local; a
   promoção para homologação/produção continua em aberto
   (`docs/observabilidade-homologacao.md`). Sem ela, ninguém guarda histórico e
   ninguém é acordado.

Ligar a medida antes de existir para onde olhar gastaria rede do celular do
cliente para alimentar um endereço que ninguém lê. Por isso o padrão é não
medir.

### As duas chaves

| Chave                  | Onde                         | Padrão | O que faz                                                             |
| ---------------------- | ---------------------------- | ------ | --------------------------------------------------------------------- |
| `VITE_RUM_SAMPLE_RATE` | build da vitrine e do painel | (zero) | fração de aberturas de página que medem — `0.1` mede 1 em cada 10     |
| `RUM_ENABLED`          | API                          | `true` | `false` faz a API descartar tudo que chegar, ainda respondendo normal |

`VITE_RUM_SAMPLE_RATE` é lida **no momento de publicar** (é uma variável de
build). Mudar o número exige publicar a vitrine e o painel de novo — não vale
trocar a variável no Railway e esperar efeito. `RUM_ENABLED=false` existe
justamente para o caminho contrário: **calar a coleta em minutos**, sem esperar
uma esteira, se a série virar custo, ruído ou abuso.

Em teste e na máquina de quem desenvolve **nunca** se mede, mesmo com a variável
ligada: a medida de um desktop na tomada contaminaria a série que existe para
descrever um Android básico em 4G.

Quanto ligar? `0.1` (um em cada dez) é folgado para um piloto: com trezentas
aberturas de vitrine por dia, dá trinta medidas — o bastante para ver tendência,
pouco o bastante para não pesar. Cem por cento só faz sentido em teste dirigido.

### Ler sem Grafana (o caminho de hoje)

Os números vivem em `GET /api/metrics`, protegido pelo `METRICS_TOKEN` (o mesmo
segredo já obrigatório para a API subir):

```bash
curl -sS -H "Authorization: Bearer $METRICS_TOKEN" https://<api>/api/metrics \
  | grep restaurant_os_rum_
```

O que sai é texto, e dá para ler à mão. Para a pergunta que importa — **que
fração dos clientes abriu a vitrine dentro dos 2,5 segundos** — bastam duas
linhas e uma divisão:

```
restaurant_os_rum_web_vital_seconds_bucket{app="menu",route="/pedir/:slug",metric="lcp",le="2.5"} 84
restaurant_os_rum_web_vital_seconds_count{app="menu",route="/pedir/:slug",metric="lcp"}          100
```

84 ÷ 100 = **84% dentro do SLO**. A linha `le="2.5"` conta quem ficou abaixo do
limite; a linha `_count` conta todo mundo que mediu. A mesma conta serve para
INP (`metric="inp"`, `le="0.2"`) e para CLS (série
`restaurant_os_rum_layout_shift_score`, `le="0.1"`).

**Cuidado com um detalhe honesto:** esses números vivem na memória do processo
da API e **zeram quando a API reinicia** (todo deploy reinicia). Sem um
Prometheus guardando histórico, o que se lê é "desde o último deploy", não "no
último mês". Anote a data e a hora junto com o número, ou o número não quer
dizer nada daqui a uma semana.

---

## 3. O que significa cada número

Os cortes não são invenção nossa: são os limiares públicos do Core Web Vitals,
que é o mesmo padrão que o Google usa para classificar sites.

| Medida  | Bom      | Precisa melhorar | Ruim  | O que o cliente vive no vermelho                                  |
| ------- | -------- | ---------------- | ----- | ----------------------------------------------------------------- |
| **LCP** | ≤ 2,5 s  | até 4 s          | acima | tela cinza; ele fecha antes de ver o primeiro preço               |
| **INP** | ≤ 200 ms | até 500 ms       | acima | o toque "não pega"; ele toca de novo — e às vezes pede duas vezes |
| **CLS** | ≤ 0,1    | até 0,25         | acima | o botão pula na hora do dedo e ele clica no item errado           |

A leitura correta **não** é a média, é a fração: "84 de cada 100 aberturas
ficaram dentro de 2,5 s". Média esconde exatamente quem está sofrendo — um
cliente de 12 segundos e nove de 1 segundo dão média de 2,1 s, e a média diz
"verde" enquanto uma pessoa em dez desistiu.

### Antes de acreditar em qualquer número: olhe QUEM mediu

```bash
curl -sS -H "Authorization: Bearer $METRICS_TOKEN" https://<api>/api/metrics \
  | grep restaurant_os_rum_samples_total
```

Cada linha traz `device_class` (`low`/`mid`/`high` — a classe do aparelho) e
`connection` (`4g`, `3g`, `2g`, `slow-2g`, `unknown` — a classe da rede).

Um resultado excelente colhido só de aparelho bom em 4G **não descreve a
clientela de um bairro**. Se a fatia `device_class="low"` sumir de um dia para o
outro, a medida não melhorou: a coorte que interessa parou de aparecer — quase
sempre porque essas pessoas estão desistindo antes de a página terminar de
carregar, e quem desiste não manda medida.

---

## 4. O que fazer quando um número fica ruim

Regra zero, antes de qualquer coisa: **confira o denominador** (a seção acima).
Um número que piorou com a amostra do mesmo tamanho é um problema real; um
número que piorou junto com uma mudança na mistura de aparelhos pode ser só uma
promoção que trouxe gente nova.

### LCP alto (a vitrine demora a abrir)

1. Veja se é **só a vitrine** (`app="menu"`) ou também o painel (`app="web"`).
   Só a vitrine aponta para peso da página; os dois juntos apontam para rede ou
   para a API.
2. Confira o tempo do servidor no mesmo período
   (`restaurant_os_http_request_duration_seconds`). Se o servidor também piorou,
   o problema é de lá e o RUM é só o sintoma.
3. Se o servidor está bem, o suspeito é o **peso da primeira tela**: fotos de
   produto grandes demais e o tamanho do pacote de entrada. Existe um teto
   automático de tamanho de pacote (`apps/menu/performance-budget.test.mjs`) —
   se ele passou, a foto é o suspeito principal. Foto de cardápio recém-trocada
   por uma versão de câmera, sem redimensionar, é a causa mais comum e a mais
   barata de resolver.
4. Ação do dono: trocar as fotos pesadas do cardápio. É a alavanca que ele tem
   sem ninguém escrever código.

### INP alto (a tela trava no toque)

1. Quase sempre é **aparelho fraco + tela pesada**. Cruze com
   `restaurant_os_rum_samples_total`: se subiu junto com a fatia
   `device_class="low"`, é o tablet do salão que não dá conta.
2. No painel, o suspeito de sempre é uma lista grande redesenhada inteira a cada
   toque (comandas do KDS num dia cheio).
3. Ação do dono: **um tablet melhor no salão resolve INP mais rápido do que
   qualquer otimização**, e a medida serve exatamente para justificar a compra —
   ela mostra quantos segundos por turno o garçom perde esperando a tela.

### CLS alto (o conteúdo pula)

1. É sempre a mesma família de causa: imagem ou faixa que entra na tela **sem
   ter espaço reservado**, ou a fonte trocando depois que o texto já apareceu.
2. Vale mais pela consequência do que pelo número: pedido errado por clique
   errado chega ao restaurante como cancelamento e reclamação, não como
   lentidão. Se as reclamações de "veio o item errado" subirem junto com o CLS,
   provavelmente é o mesmo fato visto de dois lados.

### Quando o número está ruim e nada mudou do nosso lado

Aconteceu de a piora vir de fora: uma promoção que trouxe muita gente de rede
ruim, um bairro com 3G, um feriado. É por isso que `connection` e `device_class`
existem — sem eles, não há como distinguir "nosso produto piorou" de "nossa
clientela mudou", e as duas conclusões levam a decisões opostas.

---

## 5. O que este sistema NÃO mede

Esta seção existe para que ninguém prometa ao cliente algo que a medida não
sustenta.

- **Não mede quem desistiu.** A amostra sai quando a página é fechada, e quem
  fechou antes de a página carregar direito não manda nada útil. **A série é
  enviesada para melhor, sempre.** Ela serve para provar que _está lento_; ela
  nunca prova sozinha que _está rápido_.
- **Não mede iPhone.** As três medidas são funções de navegador que só o Chrome
  e o Edge (Android e desktop) implementam por inteiro. No Safari do iPhone o
  coletor sai calado, e o Firefox mede parte. Na prática, **a série descreve a
  clientela de Android** — e é justamente por isso que ela é útil (é lá que
  estão os aparelhos fracos), mas a leitura não vale como "todos os clientes".
- **Não diz QUAL loja está lenta.** Não há etiqueta de restaurante, filial nem
  cliente — de propósito, porque uma série por loja cresceria com o número de
  clientes da plataforma e derrubaria o coletor. Ela responde "a vitrine está
  lenta", não "a vitrine do Zé está lenta". Para investigar uma loja
  específica, o caminho continua sendo abrir o link dela num celular real.
- **Não diz QUAL tela do painel.** Todas as seções administrativas
  (`/app/orders`, `/app/reports`, …) entram somadas como `/app`, pelo mesmo
  motivo de cardinalidade. Abrir essa resolução é uma decisão consciente, não um
  efeito colateral de alguém criar uma tela nova.
- **Não acorda ninguém.** Não existe regra de alerta sobre estas séries, porque
  não existe Prometheus avaliando produção. A leitura é manual e sob demanda.
- **Não guarda histórico.** Nada é gravado em banco. Os números vivem na memória
  do processo da API e zeram a cada reinício/deploy. Enquanto não houver um
  Prometheus, não há "mês passado".
- **INP é aproximado por cima.** O padrão manda usar o percentil 98 das
  interações da página; nós usamos a **pior** interação, que é sempre igual ou
  pior. O erro é para o lado de acusar lentidão que talvez não seja típica —
  nunca para o lado de esconder.
- **CLS é somado por cima.** O padrão soma apenas a pior janela de 5 segundos;
  nós somamos a página inteira, que é sempre igual ou maior. Mesma direção de
  erro, e pelo mesmo motivo: um relatório que exagera o próprio defeito é
  seguro; um que o suaviza não é.
- **Não é gravação de sessão nem APM.** Não há vídeo, não há passo a passo do
  cliente, não há como reconstituir "o que aquela pessoa fez". Se um dia isso
  for desejado, é outro produto e outra conversa sobre privacidade.

---

## 6. Privacidade: o que sai do celular do cliente

O corpo enviado tem **sete campos e nenhum campo de texto livre**:

| Campo        | Valores possíveis                                  |
| ------------ | -------------------------------------------------- |
| `version`    | `1`                                                |
| `app`        | `menu` ou `web`                                    |
| `route`      | uma de dez classes fixas (ver seção 7), ou `other` |
| `metric`     | `lcp`, `inp` ou `cls`                              |
| `value`      | um número, com teto                                |
| `connection` | `slow-2g`, `2g`, `3g`, `4g` ou `unknown`           |
| `device`     | `low`, `mid`, `high` ou `unknown`                  |

**Não sai** — e não existe campo capaz de carregar: nome, telefone, e-mail,
endereço, CPF, número do pedido, token de acompanhamento, slug da loja, id de
usuário, id de sessão, cookie, URL completa, texto de busca, user agent ou
modelo do aparelho. A classe do aparelho é um degrau calculado de dois sinais
grossos (núcleos e memória), não uma impressão digital.

O envio é feito **sem cookie** (`credentials: "omit"`): mesmo o garçom logado no
painel manda a medida sem credencial nenhuma junto — a API não tem como ligar a
amostra a uma conta nem que quisesse.

O endereço da rota do cliente (`route`) é colapsado **duas vezes**: o navegador
já troca o slug e o token por `:slug` e `:token`, e a API colapsa de novo contra
uma lista fechada — o que não casa vira `other`. Nenhuma string vinda do
navegador atravessa até virar etiqueta. Isso não é zelo estético: etiqueta
aceita de fora é cardinalidade aceita de fora, e bastaria mandar um caminho
diferente por requisição para derrubar o coletor sem uma única linha de erro.

**Retenção.** Nada é persistido: a medida soma 1 num contador em memória e a
resposta é vazia. O que existe morre com o processo. **Se o dono promover um
Prometheus**, a retenção passa a ser a daquele Prometheus e vira uma decisão
dele (30 dias é o costume) — e o conteúdo continua sendo o mesmo vocabulário
fechado acima, que não descreve pessoa nenhuma.

**O que a API vê e não guarda:** o endereço IP chega, como em qualquer
requisição HTTP, e é usado só pelo limite de 60 chamadas por minuto por IP. Ele
não vira etiqueta, não vira log e não entra em nenhuma série.

---

## 7. Referência técnica

### O caminho, ponta a ponta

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

O sorteio da amostragem acontece **uma vez por carregamento**, não por métrica:
um carregamento amostrado mede as três ou nenhuma. Sortear por métrica
produziria coortes diferentes para LCP e INP e tornaria impossível a frase
"destes carregamentos, tantos por cento ficaram dentro do SLO".

### Por que `fetch(keepalive)` e não `navigator.sendBeacon`

`sendBeacon` envia **sempre com credenciais** (é o que a especificação manda) e
não aceita cabeçalho. Do painel, isso significa cookie de sessão na requisição —
e aí o `CsrfOriginGuard` passa a exigir `x-csrf-token`, que o `sendBeacon` não
tem como mandar, e responde 403 **em silêncio**. A medida sumiria sem ninguém
perceber. `credentials: "omit"` fecha essa porta e `keepalive` dá a mesma
garantia de entrega no descarregamento da página.

### As séries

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

O slug da loja e o token de acompanhamento já são colapsados no navegador
(`routeClassOf`), e o servidor **colapsa de novo**: o que não casa exato vira o
primeiro segmento, e o que não casa nem assim vira `other`.

`connection` e `device_class` ficam **só no contador**, e não nos histogramas. O
cruzamento rede × aparelho × rota seria a leitura mais rica e também a mais cara
(400 séries por métrica) para responder algo que só se pergunta depois de a
primeira leitura acusar problema.

Não há rótulo de tenant nem de filial, pela mesma regra que o resto do
`/metrics` já segue e que um teste afirma: uma série por loja cresceria com o
número de clientes da plataforma.

Cada réplica da API tem as suas séries em memória — um Prometheus precisa
coletar **todas** as réplicas, e os contadores reiniciam com o processo.

### Consultas prontas (quando houver Prometheus)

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

O denominador honesto, sempre junto:

```promql
sum by (device_class, connection) (rate(restaurant_os_rum_samples_total{app="menu"}[1h]))
```

### Vizinhos

- `docs/observabilidade-baseline.md` — todas as outras métricas (as do lado do
  servidor), a proteção do `/metrics` e a correlação de log de worker/job
  (`requestId`/`traceId` em execução de job, desde 03/09/2026).
- `docs/observabilidade-homologacao.md` — o que falta para existir um Prometheus
  de verdade coletando produção.
- `docs/runbooks/browsers-minimos.md` — o piso oficial de navegador dos dois
  apps, que é mais largo do que o suporte a estas três medidas.

---

## 8. Ações do dono

- [ ] **Decidir se liga a medida, e a que taxa.** `VITE_RUM_SAMPLE_RATE=0.1` nos
      builds da vitrine e do painel; exige republicar os dois. Enquanto ficar
      vazia, nada é medido — e isso é uma escolha legítima até existir para onde
      olhar.
- [ ] **Garantir `METRICS_TOKEN`** no serviço da API (já obrigatório para a API
      subir). Sem ele não há como ler nada, nem à mão nem por Prometheus.
- [ ] **Decidir sobre o Prometheus.** Sem ele: leitura manual, sem histórico e
      sem alerta. Com ele: histórico, alerta e uma decisão de retenção (30 dias
      é o costume) — ver `docs/observabilidade-homologacao.md`.
- [ ] **Decidir a retenção da telemetria** no dia em que o Prometheus existir.
      Hoje a resposta é "nenhuma": nada é gravado, tudo morre com o processo.
- [ ] **Saber onde é a chave de pânico.** `RUM_ENABLED=false` na API cala a
      coleta em minutos, sem esperar um build.
