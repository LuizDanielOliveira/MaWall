# Entregas V2 — procedimentos das provas que esta máquina não pode fazer

O roteiro (§25.1, §26.2) pede que, sem ambiente adequado, a implementação e os scripts sejam
entregues, a prova fique marcada como pendente e os comandos/procedimentos sejam fornecidos. Este
documento é esse procedimento. Nada aqui foi executado: a máquina de desenvolvimento não tem aparelho
físico, sandbox do iFood, rede para o Mapbox/tiles, GPU dedicada nem acesso a produção. Cada seção
diz o que provar, como, com qual comando e onde anotar o resultado (nível do roteiro na matriz).

## 1. Aparelho físico (U16, U17, U18, U19, P37)

**O que provar.** Portal do motoboy num celular real com rede ruim (U18, U19); doca num tablet e num
notebook baixo (U16); celular com teclado virtual e zoom de 200% (U17); fluidez com GPU real (P37).

**Como.**
1. Subir o ambiente local (`docs/desenvolvimento-local.md`) com a API, o painel e o storefront.
2. Portal: despachar uma corrida de duas paradas para um entregador com link; abrir o link no
   celular. Com o DevTools remoto do Chrome (`chrome://inspect` no computador, cabo USB), aplicar
   throttling "Slow 3G" e depois "Offline"; tocar "Entreguei" na parada A. Esperado: rascunho
   preservado, estado "pendente" claro, reenvio com a mesma chave ao voltar a rede; a central mostra
   a moto seguindo para B sem baixa (A01/U18).
3. Doca: abrir `/app/delivery` num tablet (e num notebook de 768 px de altura). Recolher uma corrida
   em um toque; conferir alvos de 44 px, CTA visível sem rolagem, inspetor sem esconder o CTA (U13).
4. Celular: `/app/delivery` com zoom 200% e teclado virtual aberto na busca: sem rolagem horizontal,
   sem botão encoberto, foco não preso (U17).
5. Fluidez com GPU: no aparelho de referência, rodar o benchmark contra o build local com o
   navegador do próprio aparelho, sem `--disable-gpu`:

   ```bash
   pnpm --filter @restaurant-os/web build
   CHROME_BIN=/caminho/do/chrome node scripts/bench-delivery-dock.mjs \
     --profiles=pequeno,operacao,pico --runs=5 --warmup=1 --headful \
     --out=docs/reviews/entregas-v2-2026-09-26/bench/aparelho-<modelo>
   ```

   Comparar `rAF p95` e long tasks sob gestos com `bench/dock.md` (laboratório sem GPU).

**Onde anotar.** `matriz-rastreabilidade.md` §2, nível "validado em aparelho", com modelo, sistema,
navegador, rede e o arquivo de resultado.

## 2. Mapbox real (A09, M15, P02, P25, P26, P28)

**O que provar.** O motor Mapbox com tiles reais: uma instância, pinos leves, qualidade adaptativa,
perda de contexto WebGL e queda de tiles com o selo de mapa simplificado.

**Como.** Com um token de desenvolvimento do Mapbox configurado na filial de teste, abrir
`/app/delivery`; ligar o diagnóstico (`localStorage.setItem("mawall.mapDiag","on")`) e ler
`window.__mawallMapDiag` antes e depois de 5 minutos de operação (contadores `mapCreated`,
`mapDestroyed`, `loopsAlive`, `setDataCalls`, `sourceGeometryRebuilds`, `resizes`, `lastQuality`).
Para queda de tiles: bloquear `api.mapbox.com` no DevTools (Request blocking) e conferir o selo e a
volta ao motor completo pelo botão. Para WebGL: `WEBGL_lose_context` pelo console
(`map.getCanvas().getContext("webgl2").getExtension("WEBGL_lose_context").loseContext()`).

**Onde anotar.** Nível "validado visualmente" (composição) e "medido em laboratório" (contadores),
com o navegador e a GPU.

## 3. Sandbox do iFood (C07, C09, C10, C11)

**O que provar.** Que o reporte logístico chega ao parceiro na ordem da escada, sem "chegou à
origem" com o motoboy na rua, e que a varredura retoma depois do worker parado.

**Como.** Seguir `docs/ifood-homologacao-runbook.md` §4 (ensaio no sandbox) com a conexão de teste:
1. C07: motoboy com uma corrida na rua recebe a atribuição de um pedido do iFood; conferir no diário
   de comandos que `REPORT_ARRIVED_AT_ORIGIN` só sai no despacho desse pedido.
2. C09: parar o worker de integração por 40 minutos com transições acontecendo; religar; conferir que
   todas as transições foram reportadas uma vez (checkpoint em `BackgroundJobWatermark`,
   linha `scheduler:channel-logistics-reporter`).
3. C10: mais de 200 transições entre dois ticks; conferir paginação e ausência de perda.
4. C11: simular perda de resposta (timeout no proxy) num aceite; conferir que a reconciliação não
   recria o comando (`integration-provider-command-replay`).

**Onde anotar.** Nível "validado com parceiro", com a conexão, os ids de pedido de teste e o trecho
do diário.

## 4. Produção (liberação) — NÃO autorizado por este documento

Este PR não foi liberado em produção. Um merge na `main` dispara os builds observados pela Railway
(`deploy/railway/*/railway.json`, `watchPatterns`) e o pre-deploy da API aplica as migrations
(`prisma migrate deploy`). Por isso o merge é uma decisão do titular, não do agente.

**Migrations deste PR.** `20260926150000_delivery_run_e_recolhimento` (tabela `DeliveryRun`, quatro
colunas em `DeliveryOrder`, FKs `NOT VALID` + `VALIDATE`, índices) e
`20260926160000_delivery_order_updated_at_cursor` (índice). Ambas aditivas. Ensaio feito: `migrate
deploy` em banco descartável + `migrate diff` sem drift novo (registro de execução, Incremento 8a).
Em tabela grande, o `VALIDATE CONSTRAINT` e o `CREATE INDEX` podem levar tempo: medir o tamanho de
`DeliveryOrder` antes.

**Flags e modos.** A Sinapse nasce em `OBSERVE` (sem `SINAPSE_ARRIVAL_MODE`): calcula e registra, a
doca e o KDS não mostram nada. `ASSIST` só por decisão explícita, por ambiente.

**Checagens depois do deploy (somente leitura).**
- `GET /delivery/map-snapshot` responde com `runs[]` e as entregas com `runId`.
- Corridas despachadas antes do deploy aparecem como legadas (`legacy:<courier>@<iso>`) e continuam
  recolhíveis (materialização sob trava no primeiro recolhimento).
- Portal de um link emitido antes do deploy continua abrindo e aceitando "Entreguei".
- `GET /delivery/sinapse/departures` responde `mode: OBSERVE` e `suggestion: null`.

**Rollback.** Ver `arquitetura-corrida-e-recolhimento.md` §7: reverter o código mantém os dados
íntegros (as paradas recolhidas guardam `settledAt`/`returnedAt`, que o legado lê); as migrations são
aditivas e não precisam ser desfeitas para o código antigo funcionar. Nenhum evento financeiro ou
físico é apagado.
