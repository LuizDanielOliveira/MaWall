# Salão 3D integrado ao Mawall

Entrega de produção na branch `codex/salao-3d-producao`, baseada na main
`97e39d44bd6ed7fb1a6e7e16b4eb20e2a82d79f9`.

A entrega contém a integração aprovada do mapa e sua persistência gráfica.
Os ajustes posteriores de diagnóstico local (Prisma/watch, Kafka, encerramento
Redis e console) permanecem na branch de desenvolvimento original.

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

Os móveis de cada mesa e as peças de cozinha, bar e caixa são desenhados em
lotes: cor, rugosidade e metalicidade vão por vértice, e cada acabamento usa um
só material no salão inteiro. No showroom, isso levou o quadro de 544 para 389
chamadas de desenho e de 520 para 307 materiais, com a mesma imagem.
Durante um arrasto que já baixou a resolução, ela só volta ao soltar; em
aparelho lento o canvas não alterna mais entre nítido e borrado a cada quadro.
Passar o ponteiro ou o foco no botão **Salão 3D** já começa o download da cena.

Falha de WebGL ou perda de contexto desmonta a cena e oferece o mapa atual.
A operação real não tenta o renderer SVG pesado usado pelo protótipo.

## Ativação e homologação

A migração é aditiva e está em
`services/api/prisma/migrations/20260908143000_floor_map_studio/migration.sql`.
Ela foi criada nesta branch; não foi aplicada ao banco de produção.

O manifesto `deploy/railway/api/railway.json` já executa `db:migrate:deploy`
no preDeploy, entre os preflights existentes. A API é a única responsável pela
migração; os workers aguardam os preflights. Usar esse fluxo antes de servir a API
nova. O comando equivalente no ambiente de destino é:

```sh
pnpm --filter api db:migrate:deploy
```

Homologar em uma filial de teste: alternar as visões, abrir/retornar de comanda,
transferir uma mesa, personalizar e recarregar, criar/remover mesas, alternar
ambientes, testar duas sessões editando e conferir telas pequenas/fullscreen.
Medir também fluidez e uso de memória em um computador/tablet com WebGL real.
Os testes automatizados de scheduling não são uma medição de FPS em GPU.

Para recuar a interface imediatamente, usar **Mapa atual**. A tabela aditiva
pode permanecer: não é necessário apagar a personalização 3D. Uma reversão dos
artefatos publicados segue o planejamento e os gates de rollback já existentes
no repositório, incluindo a compatibilidade com o banco migrado.

## Verificação local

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
