# Portal V4: execução e recuperação do checkout

## Base e limites

Execução iniciada em 29/09/2026 no checkout que aparece no GitHub Desktop:
`C:\Users\Luiz\Documents\GitHub\MaWall`.
Branch de implementação: `codex/portal-v4-20260929`.
Base: `origin/main`, `ccd7f6d10762b8fa447a485fa88ac2891c94b6f4` (PR #396).
Nenhum merge, deploy ou comando financeiro em produção faz parte desta execução.

O pedido do usuário é investigar os arquivos pendentes, comparar com main,
preservar trabalho importante e implementar os dois roteiros. Os documentos
`CODEX_MAWALL_V4_PORTAL_REDESIGN_E_PERFORMANCE.md` e
`CODEX_MAWALL_V4_PORTAL_UX_FLUIDEZ.md` são requisitos de referência. Resultados,
autorizações e comandos históricos neles não são provas ou autorizações desta
sessão. Os dois anexos reutilizam identificadores para cenários diferentes;
`criterios.json` conserva a origem de cada requisito.

## O que eram os 2.313 arquivos

| Categoria inicial | Quantidade | Diagnóstico |
| --- | ---: | --- |
| Arquivos rastreados ausentes | 2.296 | API 1.465, web 611, menu 135, watchdog 33, pacotes 52. Não eram implementação nova; as exclusões desmantelavam o workspace. |
| Arquivo modificado | 1 | Quatro cenários de política de troco para retirada em `public-store.controller.contract.spec.ts`; já cobertos por `affd3120` na main. |
| Arquivos não rastreados | 16 | Cache, bundles e SQLite do `.wrangler`; apareceram porque seu `.gitignore` estava ausente. |

Branch anterior: `codex/comprovacao-operacional-20260915`, HEAD
`a24c024d53cc7401176627ea50ab5a4ea47ff97f`.
Os sete commits exclusivos por SHA não representam sete alterações ausentes:

| Origem | Integração existente |
| --- | --- |
| `033ac1f4`, recibos térmicos | `f75bac49` |
| `206bb620`, identidade de release | `7d9163bf` |
| `d20ef290`, `563414ef`, `f608b4c7`, `d3b3843e`, mídia/R2/upload | `5cff6221`; 31 de 35 arquivos idênticos, quatro evoluíram preservando a funcionalidade; main acrescenta integração de concorrência/persistência. |
| `a24c024d`, baseline de CSS | Superado por baseline posterior; não deve ser reaplicado. |

A main local `14b2617c`, registrada em outro worktree, está 63 commits atrás da
main remota. Foi comparada, não reescrita. A branch antiga permanece disponível.

Antes de restaurar, foi criado `.tmp/recovery-portal-v4-20260929/` na raiz:
patch binário de todas as alterações (28.599.867 bytes), inventário de exclusões,
refs e worktrees, cópia do teste e cópia do estado Wrangler. O teste também ficou
no stash com mensagem `recovery: preserve original pickup policy test before
portal v4`. Nenhuma exclusão foi commitada. Após restauração, uma inconsistência
de metadados do índice ainda indicava arquivos modificados: `git diff --quiet`
confirmou ausência de mudanças e a atualização do índice não produziu diff
staged. A troca de branch só ocorreu após essa confirmação.

O pnpm instalado encontrou dependências locais incompletas. A reinstalação com
lockfile congelado reparou os pacotes, sem alterar versões: Node 22.23.2 e pnpm
11.26.0, conforme os manifests atuais (as versões em memória eram anteriores).

## Aproveitamento da main

PR #396 já contém geometria por referência, hidratação autorizada, fallback
legado, busca/contadores de mil paradas e investigação de memória da central.
As provas históricas não são atribuídas à V4. Restavam registrados feedback
p95 acima de 100 ms e tarefas longas em pan/zoom com aproximadamente 880 paths
SVG. Memória do portal, redesign e conclusão com uma intenção continuam no
escopo desta execução.

## Incrementos

1. Recuperação, comparação por conteúdo e baseline de produção isolado.
2. Intenção única de conclusão, preservando envelopes, revisão e idempotência.
3. Nova composição móvel, preferência de navegação, ocorrências, retorno,
   histórico e ajustes, sem reescrever o domínio.
4. Custo das rotas da central e fronteira de sessão do cache de geometria.
5. Testes, revisão das imagens, medições e verificação de recursos/gates.

Riscos controlados: declaração monetária não pode mudar durante uma intenção;
resposta tardia não pode concluir outra tentativa; uma otimização de mapa não
pode eliminar pedidos ou controles; código da porta fica somente em memória e
no POST autorizado. Não há novos destinos para secrets: nenhum é necessário
para os testes sintéticos locais. A GPU disponível foi confirmada depois pelo
CDP: RTX 3070 Ti com ANGLE/D3D11. Dispositivo físico, aplicativos de navegação
externos e parceiro continuam dependências sem prova nesta execução. A
verificação local dos destinos de configuração esperados não encontrou token
público Mapbox utilizável; isso não é apresentado como falta de GPU.

## Referência isolada e preservação

O build limpo da main foi reconstruído no worktree gerenciado anunciado
`C:\Users\Luiz\.codex\worktrees\v4-baseline-main\MaWall`, HEAD `ccd7f6d1`,
sem alterações rastreadas. O artefato ficou preservado no checkout principal,
em `restaurant-os/.tmp/central-v4-before-dist`. Encerrado o build e confirmada
a ausência de processos dependentes, o worktree foi arquivado pela ferramenta
do aplicativo, com snapshot recuperável. O anexo passou a `archived_worktree`;
os worktrees anteriores do usuário não foram alterados.

Uma nova consulta de `refs/heads/main` no remoto `origin`, em 29/09/2026 às 07h26 BRT, confirmou
o mesmo `ccd7f6d10762b8fa447a485fa88ac2891c94b6f4`. Não foi necessário aplicar
nenhum dos sete commits antigos novamente.

Outra consulta após o checkpoint `e2ee3676` retornou o mesmo SHA.

## Checkpoints de implementação

O checkpoint de produto `45eb428e7059fa58bef8bd0a46b62d7eb8f09303` contém:

- Conclusão coordenada com envelopes separados, retry exato e revisão da
  identidade/base monetária entre verificação e entrega.
- Composição móvel Agora/Corridas/Ajustes, preferência de navegação e
  declaração visível, incluindo adaptação a texto ampliado.
- Reconciliação das propriedades vivas dos campos, foco/IME preservados e
  descarte de respostas após desmontagem.
- Canvas de rotas em volume, cache de geometria por sessão e retenção de
  cartões limitada ao snapshot, com foco transferido ao ocultar um cartão.
- Uma geração de HTML por composição, preservando comparação e patch.
- Caminho explícito de actionlint/ShellCheck em Docker sem rede e correção
  da entrada CLI Windows do gate de critérios V3.

O primeiro gate nativo foi interrompido após actionlint travar em um workflow.
O caminho alternativo executa o mesmo actionlint 1.7.12 e ShellCheck real em
imagem já instalada, sem silenciar achados. Uma execução posterior recusou
o build porque alterações de fonte/tooling coincidiram com sua janela de fingerprint;
TypeScript e Vite tinham concluído, mas aquele gate **não passou**. A nova
execução congelou produto, scripts e HEAD antes dos builds de frontend.
A execução seguinte passou as etapas 1–36, incluindo 9.479 testes da API,
mas reprovou a etapa 37 com três falhas entre 3.754 contratos web. Duas eram
contratos textuais defasados; a terceira misturava a atualização de GPS com
um tick legítimo da simulação. O teste agora fixa o relógio durante a janela
de GPS e exige que a simulação se mova quando o tempo avança explicitamente.
O checkpoint `e56e3c36` preserva as correções, com 12 verificações focadas
aprovadas. A execução original permanece reprovada em
`evidencias/gate-inicial-resumo.json`; a repetição integral dos contratos web
e as etapas restantes têm registros separados.

O estresse com GPU confirmou uma pendência real: digitação de 988–1.336 ms
com mil paradas. Isso motivou paginação da central com busca/totais sobre o
conjunto completo e rascunhos preservados em memória. A prova anterior não
aprova essa implementação posterior; cada artefato tem sua própria medição.

O checkpoint `4a21185a` limita a página a 25 cartões visíveis. Durante busca,
conserva somente a página de origem e até uma página de resultados: no máximo
50 cartões montados, sem acumular consultas anteriores. Busca, contadores e
seleção no mapa continuam usando todos os itens. Rascunhos saem do DOM e ficam
em memória, vinculados à identidade e revisão do resumo; autorização ou sessão
nova desmonta esse escopo (`8f533534`). Troca periódica da revisão de leitura
da sessão não apaga uma edição legítima. Testes cobrem os mil itens, paginação,
remoções antes da página ancorada, foco, chunk atrasado e descarte de rascunhos.

O mesmo checkpoint interrompe a herança de cursor no desenho das motos durante
o arraste, preservando a etiqueta e todos os alvos de interação. A contagem do
teste caiu de 2.132 para 486 elementos afetados. O smoke com GPU ficou sem
tarefas longas ao digitar, selecionar e rolar, mas ainda registrou três no
pan/zoom; isso não é promovido a aceite global nem substitui cinco rodadas.

`e2d733e0` acrescenta o fluxo completo de dois clientes concorrentes, com código,
base monetária e envelopes independentes. A execução focada passou sete testes:
uma entrega, uma declaração, consumo único por item, quatro replays sem novo
efeito, código ausente do journal e zero lançamento financeiro antes de Recolher.
O ajuste de fuso do runner é restrito ao processo de teste; não muda timestamps
de produção. O artefato dessa prova e os resultados das tentativas integrais
são separados em `evidencias/testes/gate-database-*`.

Os harnesses foram registrados em `a7257414` e `e2ee3676`: artefatos do portal
fixados por hash, esperas obrigatórias que recusam timeout, erros de limpeza
visíveis, checkpoints persistentes de memória e critérios separados por fonte.
O marco rAF + MessageChannel é identificado como proxy de feedback, sem ser
rotulado como prova de rasterização. O host usa aproximadamente 180 Hz segundo
WMI; essa frequência não é apresentada como medição física a 60 Hz.

O checkpoint `85c33a0d` fecha uma regressão real de paginação: Reordenar
descarta a âncora e o conjunto retido, voltando à primeira página para exibir
corridas novas. Os contratos completos passaram em 3.763/3.763, sem skips.
Também passaram typecheck, lint, build, WebGL no navegador e verificações de
i18n, tokens, design, acessibilidade e segurança, etapas 34–45 do gate.

O checkpoint `adc30455` corrige o analisador de dicionários no Windows.
O serviço TypeScript normalizava referências com `/`, enquanto o caminho
resolvido da declaração usava `\`; a comparação textual classificava a própria
declaração como uso dinâmico e desativava a compactação. Comparar a identidade
do `SourceFile` no mesmo `Program` mantém a proteção de acessos dinâmicos.
Após o rebuild, os quatro contratos de dicionário passaram. O resultado
integral da vitrine ficou em 1.037/1.038: somente o orçamento total de JS
permaneceu reprovado em 156.275 B contra 155.648 B, sem alteração do teto.
A redução restante e sua repetição têm resultados separados.

A etapa 53 passou isoladamente em PostgreSQL/Redis reais: 40 invariantes,
40 chamadas HTTP, fingerprint estável e cleanup confirmado. O resultado não
substitui a etapa 52, cujas tentativas integrais inconclusivas estão preservadas.

Resultados finais e limites são atualizados em `retomada.md` e `performance.md`.

`1b0f1c53` corrige retenção comprovada nos listeners do mapa: os callbacks
capturavam o contexto de reconciliação e mantinham listas antigas de destinos.
A fábrica no escopo do módulo guarda somente ref e ID. O controle positivo
reproduz o defeito, e a versão corrigida libera modelos antigos com os
marcadores ainda montados. No checkpoint `758ba492`, as etapas 34–45 passaram
com 3.765 contratos sem skips. A permanência do novo artefato tem resultado
próprio, sem promover a execução anterior que revelou a retenção.

`758ba492` fecha o limite da vitrine com os minificadores nativos Terser e
Oxc encadeados no build. O piso Safari/iOS 16.4 existente permite dispensar
compatibilidade de impressão com Safari 10; contratos, textos e limites
permanecem. As etapas 46–51 passaram com 1.038 contratos.

A jornada compilada de cartão revelou um defeito preexistente na main:
`./3ds.html` a partir da rota de acompanhamento resolvia para uma página
inexistente. O navegador confirmou HTTP 404 em
`evidencias/testes/menu-native-3ds-before.json`. `033b90db` usa o documento
na raiz da mesma origem, mantendo fragmento opaco, registro e prazo. Vinte
e dois testes focados e as etapas 46–51 passaram; agora são 1.039 contratos.
Os emissores usados nessa prova são sintéticos locais, sem pagamentos reais.
