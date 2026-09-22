# Watchdog: identidade d003aede publicada e ciclo natural saudável

Em 22/09/2026 às **21:58:17 UTC**, o watchdog externo passou a comparar API,
painel e cardápio com os artefatos `d003aede3342b9c7dfcaf435aa4d9bd96933ad18`.
A frota já havia convergido, conforme o
[snapshot autenticado](final-release-observation-2026-09-22T21-57-30-348Z-d003aede3342b9c7dfcaf435aa4d9bd96933ad18.json).
O roster anterior, de 18/09, mantinha outras versões e gerava divergência de
identidade mesmo após a publicação dos serviços atuais.

## Publicação

- [Plano sem mutação](watchdog-d003aede-plan-2026-09-22T18-32-11-605Z.json).
- [Recibo de publicação](watchdog-d003aede-publish-2026-09-22T21-57-57-041Z.json).
- Worker version: `9fe6d007-cb41-4f19-999f-80cf9243af1f`.
- Deployment: `08cd6102-a854-40e1-a0b5-cbddabee8b31`, 100% da versão.
- Source tree: `3a1ce70564b30ba24e23a4d4523108d55cad9159`, igual à árvore
  do watchdog no candidato.
- `keep_vars=true`; nomes de secrets preservados, valores não lidos/publicados.
- Digest dos demais bindings de texto permaneceu
  `e17391fea529ea17a1b484dffc58b451ff16ac08e81519ca82ffb0338b952c3e`.

O predeploy local executou 161 testes unitários, quatro testes de runtime e
build de simulação. O endpoint raiz respondeu 404, comportamento esperado da
configuração aceita. Isso, sozinho, não atesta os serviços monitorados.

## Observação natural

A [leitura das 22:06–22:07 UTC](watchdog-d003aede-observe-2026-09-22T22-06-54-490Z.json)
consultou a publicação, dois version.json públicos e 11 chaves KV. Não executou
cron manualmente, não escreveu KV e não enviou alerta manual.

O ciclo natural de **22:00:15.536 UTC** registrou:

- roster d003aede reconhecido em `release:production:first-seen`;
- `api-fleet`, `api-version`, `admin-health`, `admin-version`, `menu-health` e
  `menu-version`: `healthy`, `OK`, zero falhas consecutivas e SHA d003aede;
- recibo técnico Discord `DELIVERED` às 22:00:15.536 UTC.

Os oito estados consultados estavam saudáveis. Os estados sem comparação de
identidade, `api-live` e `api-ready`, mantinham `lastObservedAt=21:45:15.508Z`;
checks saudáveis sem alteração são persistidos no máximo uma vez por hora.
Portanto, não se apresenta esse timestamp como nova execução às 22:00.

Essa leitura ocorreu **dentro dos 20 minutos de tolerância da nova release**.
Não comprova execução posterior à tolerância; os seis checks de identidade
foram observados no ciclo informado. Um recibo do Discord é entrega técnica,
não reconhecimento humano. A chave `cron:production:last-error` preservava
um erro histórico de 17/09; ela não foi apagada para fabricar um histórico limpo.

O monitor sintético do Railway é outro componente: seus dois ciclos completos,
incluindo cancelamento e heartbeat, estão na
[prova de recuperação](synthetic-restored-2026-09-22.md). Nenhuma dessas provas
equivale a CI GitHub, observabilidade de vários dias ou decisão GO.
