# Salão 3D integrado ao Mawall

Implementação na branch `codex/salao-vivo-personalizavel`, baseada na main
`97e39d44bd6ed7fb1a6e7e16b4eb20e2a82d79f9`.

## Comportamento

- O salão abre no **Mapa atual**. O switch **Mapa atual / Salão 3D** lembra a
  preferência por usuário, restaurante, filial e mapa.
- As duas visões usam o mesmo atendimento: inspector, comandas, transferência,
  junção, status, busca, filtros, riscos, fluxo, permissões e sinais de estações.
- **Personalizar** abre o editor 3D. A aba **Prévia** mostra o ambiente; o botão
  de voltar retorna ao atendimento e confirma o descarte de alterações pendentes.
- Ambientes, móveis, pisos, materiais, iluminação, letreiro, portas e posição dos
  funcionários continuam personalizáveis. Cozinheiros, caixas e bartenders são
  vinculados às peças; os clientes são uma representação arcade dos estados reais.
- Mesas criadas depois de salvar aparecem em **Mesas sem posição**, continuam
  operáveis e podem ser posicionadas no editor. Mesas removidas exigem correção
  explícita do vínculo antes de salvar.
- Na primeira abertura, a configuração 3D usa as posições do mapa existente.
  Cozinha, bar e caixa genéricos recebem variantes detalhadas. Não se gravam
  mudanças ao simplesmente alternar a visão.

## Preservação de dados

`FloorMapStudio` guarda apenas gráficos, separado de `FloorMap.data` e
`FloorObject`. Editar uma visão não substitui a geometria da outra. As duas
compartilham a versão do mapa para detectar edições simultâneas.

| Recurso | Contrato |
| --- | --- |
| Ler 3D | `GET /api/floor-maps/:id/studio` |
| Salvar 3D | `PUT /api/floor-maps/:id/studio`, com `expectedVersion` e `layout` |
| Sem configuração salva | Resposta válida com `layout: null` |
| Conflito | HTTP 409; rascunho preservado, exportação e recarga explícita |
| Limites | 500 peças, 20 ambientes, 768 KB de gráficos |
| Permissões | `floor_map.view` e `floor_map.edit`, com isolamento de filial |

Metadados operacionais, contas e sessões não são gravados no layout. Modelos GLB
locais ficam restritos ao protótipo: a integração aceita o catálogo e projetos
JSON válidos, para que o projeto salvo seja reproduzível nos outros dispositivos.

Rascunhos são privados ao escopo do operador. Perda de permissão mostra a versão
canônica; respostas atrasadas de outra sessão não restauram dados no cache.
Sem conexão, alterações pendentes são preservadas e o salvamento fica bloqueado.

## Carregamento e animações

A visão clássica não carrega Three, a cena ou o editor. A operação 3D carrega a
cena sob demanda; catálogo e ferramentas de edição entram ao personalizar.
O PWA não faz precache desses recursos 3D.

O build local passou pelos orçamentos existentes, sem aumentar os limites:

| Medida | Resultado | Limite |
| --- | ---: | ---: |
| Scripts iniciais do salão clássico, Brotli + cabeçalhos | 351,39 KiB | 400 KiB |
| JavaScript de entrada, Gzip | 157,55 KiB | 165 KiB |
| Maior módulo carregado sob demanda, Gzip | 65,09 KiB | 70 KiB |

O motor e os modelos são divididos por subsistema para reaproveitar o cache.
Importadores GLTF e o renderer SVG também ficam fora da operação 3D.
A ordem estrita de execução dos módulos é necessária: removê-la reduzia bytes,
mas causava falha real de inicialização por dependência circular no Three.
O gate de runtime importa cada módulo do motor em processos isolados para
detectar essa regressão antes do release.

A cena usa renderização sob demanda, sombras reaproveitadas e resolução limitada
a DPR 1,5. Funcionários compartilham o relógio de animação e os redraws por canvas;
aba/canvas ocultos, movimento reduzido e personagens fora da câmera interrompem
esse relógio. Miniaturas são construídas quando visíveis e em períodos ociosos.

Falha de WebGL ou perda de contexto desmonta a cena e oferece o mapa atual.
A operação real não tenta o renderer SVG pesado usado pelo protótipo.

## Ativação e homologação

A migração é aditiva e está em
`services/api/prisma/migrations/20260908143000_floor_map_studio/migration.sql`.
Ela foi criada nesta branch; não foi aplicada ao banco de produção.

No ambiente de destino, usar o fluxo de release existente, aplicando a migração
antes de servir a API nova e o frontend correspondente:

```sh
pnpm --filter api db:migrate:deploy
```

Homologar em uma filial de teste: alternar as visões, abrir/retornar de comanda,
transferir uma mesa, personalizar e recarregar, criar/remover mesas, alternar
ambientes, testar duas sessões editando e conferir telas pequenas/fullscreen.
Medir também fluidez e uso de memória em um computador/tablet com WebGL real.
Os testes automatizados de scheduling não são uma medição de FPS em GPU.

Para recuar a interface, usar **Mapa atual** ou publicar a versão anterior do
frontend/API. A tabela aditiva pode permanecer: não é necessário apagar a
personalização 3D para voltar ao mapa clássico.

## Verificação local

Depois de atualizar esta branch, pare a API em watch (`Ctrl+C`) e abra o Docker
Desktop. Execute os comandos abaixo na pasta `restaurant-os`.

Para preparar o ambiente padrão completo (PostgreSQL e Redis do Compose,
Prisma e migrações, preservando os dados existentes):

```sh
pnpm dev:bootstrap
```

Se você já usa outro PostgreSQL configurado, mantenha esse banco e prepare
somente o Redis local e as migrações da API:

```sh
docker compose up -d redis
docker compose exec -T redis redis-cli ping
pnpm --filter api db:migrate:deploy
```

O ping precisa retornar `PONG`. Para esse Redis local, use `REDIS_URL=""`,
`REDIS_HOST=127.0.0.1` e `REDIS_PORT=6379` em `services/api/.env`.

Se `KAFKA_BROKERS` aponta para `127.0.0.1:9092`, prepare também o broker local
antes de iniciar a API:

```sh
pnpm infra:kafka
```

Esse comando sobe o perfil Kafka de desenvolvimento, espera o broker responder
e prepara os tópicos do sistema. Pode ser repetido sem apagar tópicos ou dados.
O broker atende a API executada no Windows/Linux em `127.0.0.1:9092`; sua conexão
local usa `KAFKA_SSL=false`. O perfil é opcional: o Compose padrão de PostgreSQL
e Redis continua funcionando sozinho. A configuração de produção não é alterada.

Com as dependências prontas:

```sh
pnpm --filter api start:dev
```

O terminal fica aberto enquanto a API funciona. Aguarde **API iniciada em
http://localhost:3333/api** (a porta acompanha `PORT`); isso confirma que HTTP
começou a escutar. A prontidão das dependências pode ser consultada em
`http://localhost:3333/api/health/ready`. Em outro terminal, execute
`pnpm --filter @restaurant-os/web dev` e abra o endereço mostrado pelo Vite, normalmente
`http://localhost:5173`. `Ctrl+C` encerra o servidor; não é uma etapa para abrir
o sistema no navegador.

### Console de desenvolvimento

`background_job_completed` com `attempts: 1` e `executed: true` indica sucesso.
Jobs como integração/outbox rodam a cada segundo; projeções, a cada dois segundos.
Cada verificação da lease também registra `system_scope_entered`, por isso
um único job pode produzir várias linhas. Essa atividade continua mesmo sem
ninguém usando a interface.

O comando `start:dev` agora resume apenas essas rotinas conhecidas a cada
30 segundos de atividade. Compilação, falhas, retries, avisos, demais escopos e
stderr continuam visíveis. O logger da API e os contadores de auditoria
permanecem intactos: somente a apresentação local é alterada.

Cada registro agrupado é salvo primeiro, com seus campos completos já
sanitizados, em `services/api/.cache/api-dev.log`. Há rotação de 5 MiB por
arquivo e um backup `api-dev.previous.log`, mantendo cerca de 10 MiB de histórico
recente. São arquivos locais ignorados pelo Git. Se a gravação falhar, o console
avisa uma vez e volta a mostrar as linhas originais, sem escondê-las.

Para acompanhar todos os detalhes diretamente no terminal:

```sh
pnpm --filter api start:dev:full
```

Os comandos de produção e de workers permanecem iguais. O modo resumido também
fica desativado fora de `NODE_ENV=development` e ao informar `--env-file` ao Nest.
O watch continua recompilando após alterações e informa `API iniciada` a cada
inicialização concluída. Esse evento não substitui o endpoint de prontidão.

`ECONNREFUSED` na porta `6379` aponta para o Redis configurado; na porta `9092`,
para o Kafka. Iniciar apenas a API não inicia esses serviços. Se o Docker informar
que `dockerDesktopLinuxEngine` não existe, conclua a inicialização do Docker
Desktop antes de executar os comandos de infraestrutura.

Os comandos de build, typecheck e inicialização por código-fonte da API agora
geram o Prisma Client antes de compilar. Isso evita reutilizar os tipos de outra
branch em `node_modules` (erros como campos `studio`/`attempts` ou enum `DISPUTED`
inexistentes). A geração usa o schema local e não altera o banco; as migrações
continuam sendo uma etapa explícita. Reinicie o watch depois de trocar de branch
ou alterar o schema. Para gerar somente o cliente: `pnpm --filter api db:generate`.

Testes montam os componentes reais com React Query, validam seleção e comandos,
preservação de rascunhos, conflitos, revogação de acesso, carregamento e falhas do
renderer. Na API, verificam permissões, isolamento, CAS, transação/auditoria,
validação do catálogo e limite HTTP específico. O catálogo completo também é
serializado pelo cliente e validado pelo código real do servidor.

Da pasta `apps/web`:

```sh
node --test src/lib/salon-*.test.mjs src/lib/floor-*.test.mjs
pnpm build
pnpm lint
```

Da pasta `restaurant-os`:

```sh
pnpm --filter api build
node scripts/check-web-bundle-budget.mjs
node scripts/check-salon-studio-bundle.mjs
node scripts/check-salon-studio-runtime.mjs
```

O ambiente desta sessão usa Node 24; o projeto declara Node 22.23.1. A validação
final do release deve usar o runtime e o banco do pipeline existente.
