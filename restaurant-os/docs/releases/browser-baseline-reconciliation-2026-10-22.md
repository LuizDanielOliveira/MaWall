# Reconciliação das referências de navegador — 2026-10-22

Esta revisão preserva os critérios do gate. Ela corrige dois defeitos reais e
reconcilia referências estruturais anteriores a mudanças já integradas à main.
Não constitui deploy, teste com credenciais reais, homologação fiscal/iFood ou
prova de Safari em aparelhos Apple.

## Evidência que motivou a revisão

O candidato `2ce77d4c11ad9df35f5c5f690aa8deab16068166` concluiu os 185 casos
individuais de cada tema, mas o agregador oficial **reprovou** a matriz: 100
diferenças estruturais, sendo 50 por tema. As fases individuais adiavam a
comparação com a baseline; portanto, suas saídas zero não aprovavam o conjunto.

Artefatos locais preservados em
`artifacts/fiscal-completion-20261021/browser-linux/fiscal-ifood-2ce77d4c-final-20261021/`:

- `aggregate.log`, `aggregate-execution.json` e
  `evidence/fiscal-ifood-2ce77d4c-final-20261021/final.json`: reprovação original.
- `manifest.json`: origem, imagem e hashes dos snapshots montados somente para leitura.
- Dist SHA-256: `684cc504426089ec4d61b235022c3ddf12a60f30ab6928f17d627275bde2b1b2`.
- Scripts SHA-256: `dc4573072124c6cd7d122072d267d558f9f3ef55772fc3bc431efb1261e8a05b`.

As diferenças estavam limitadas a oito rotas:

| Rota | Entradas por tema |
| --- | ---: |
| `/app/billing` | 6 |
| `/app/settings` | 7 |
| `/app/settings/subscription` | 7 |
| `/platform/tenants/quality-tenant/plan` | 6 |
| `/waiter/orders` | 9 |
| `/waiter/tables` | 9 |
| `/waiter/tables/quality-waiter-table-5` | 3 |
| `/waiter/tables/quality-waiter-table-6/checkout` | 3 |

## Histórico e classificação

A referência anterior foi gravada em `ecd0fc11` (2026-10-17). O histórico
posterior contém mudanças de Configurações (`d0129b34`, `adb4777a`, `4d42503f`,
`b180df22`), Conta (`ea9e0d50`) e Garçom (`fae068da`, `0f87870c`). Os arquivos
`BillingCenter.tsx`, `SettingsCenter.tsx` e a árvore `src/waiter` são idênticos
entre a main de origem `0e8b6ce9` e o candidato original `2ce77d4c`.

A entrega atual também torna a autorização iFood acessível no painel do
administrador da plataforma antes de ativar as capacidades; o novo controle é
intencional. O rótulo de plano usa a cor de texto principal para corrigir seu
contraste. Essas mudanças foram conferidas visualmente, sem tratar a mera
diferença de assinatura como motivo suficiente para atualizar a referência.

Foram inspecionadas capturas claras e escuras de Conta em desktop e tablet,
Configurações em desktop/tablet/celular, Assinatura em celular e viewport baixo,
Plano da plataforma em viewport compacto, e as quatro rotas de Garçom em
celular. A revisão observou legibilidade, disposição dos controles, rolagem e
ausência de sobreposição indevida. As capturas originais estão em
`artifacts/fiscal-completion-20261021/browser-baseline-review-20261022/`.

## Defeitos corrigidos antes da reconciliação

1. **Configurações no celular:** o seletor da animação de saída da prévia
   sobrescrevia `display:none` de `[hidden]`; a prévia fechada cobria os ajustes.
   A regra de saída agora se aplica somente a `:not([hidden])`, preservando a
   animação de fechamento enquanto a superfície está retida. O teste de
   interação do navegador verifica que nenhuma prévia com `[hidden]` permanece
   visível. A captura corrigida mostra os ajustes e o botão “Ver como aparece”.
2. **Plano no painel da plataforma:** `UsageMeter` buscava quatro traduções de
   um módulo carregado somente pela rota de Configurações. A tela exibia a chave
   `settings.businessWorkspace.plan.included`. As quatro chaves usadas pelo
   componente compartilhado (`included`, `notIncluded`, `used`, `cents`) agora
   pertencem ao catálogo comercial comum em português e inglês.

A inspeção das novas capturas também revelou uma falha no critério de
prontidão de Configurações: `.set-page` envolve o `Suspense` e já existe durante
o fallback “Carregando configurações…”. Algumas capturas de tablet registravam
esse fallback, mesmo com a interação posterior aprovada. O seletor dessa rota
passou a exigir `.set-page .skit-shell`, que existe somente após montar o editor.
O teste de contrato prova que os sete viewports rejeitam o fallback e aceitam a
superfície montada. Os **18/18** testes do arquivo
`scripts/tests/web-browser-quality-evidence.test.mjs` passaram. Essa alteração
torna a espera mais estrita; não altera o orçamento ou a contagem da matriz.

Os testes montam o componente com o catálogo efetivamente carregado por cada
rota, nos dois idiomas, e cobrem inclusão, exclusão, uso ilimitado e centavos.
Os três arquivos de testes relacionados concluíram **14/14** casos, com saída
zero: `commercial-locale-boundary`, `business-workspaces.behavior` e
`ai-unlimited-usage.behavior`. Log local:
`artifacts/fiscal-completion-20261021/release-review-usage-labels.log`.

## Recaptura do código corrigido

O build concluído pelo responsável está registrado em
`artifacts/fiscal-completion-20261021/web-build-baseline-review.log`.
Os snapshots da revisão estão em
`artifacts/fiscal-completion-20261021/browser-baseline-fixed-review-20261022-v2/`.
Trata-se de revisão do working tree construído, **não de atestação de um commit**:

- Base Git: `767ef4078fbb643e802c5e85332a02a2a8fd8e8a`.
- Diff de fontes SHA-256: `fd5105378b6221e6b58754e630a08f3e3de078049750eef586f22fb0f6e02eda`.
- Dist SHA-256: `27259883c4c7a01b5c38f6051503d74d38550b80979eae75394f9ef755f4ca42`.
- Scripts SHA-256: `880e5dc2e308cd491fc9a804178da0744c15cfaecdc9a751545fcd7a848f453c`.
- Imagem Linux/amd64: `sha256:9f6301cf5b679a9adf5b9cb803559d1f235609b4c1e9923ace88833c751859fc`.
- Runtime: Node `22.23.3`, Chrome `154.0.8037.97`.
- Rede do container desabilitada; APIs atendidas por fixtures explícitas.

A tentativa anterior de snapshot foi interrompida antes de abrir o navegador
porque a referência HEAD mudou durante a preparação. Ela foi preservada e não
conta como teste. A segunda tentativa fixa a base do diff e verifica os hashes
antes de começar.

O coletor oficial é executado nas oito rotas com cópias temporárias dos scripts
e das baselines. `--update-baseline` grava somente nessas cópias locais para
reter PNGs para revisão; não autoriza nem modifica as referências do repositório.
Os limiares de contraste, geometria, desempenho e interação permanecem iguais.

Os sete casos de Configurações por tema foram recapturados separadamente com o
seletor corrigido em
`artifacts/fiscal-completion-20261021/browser-settings-ready-review-20261022/`.
Essa recaptura reutiliza exatamente o dist acima e possui outro snapshot de
scripts, SHA-256
`598a316c996702097113b6312e7662ea381d1d253b62e5f02992f39419495344`.
Suas entradas substituem integralmente as sete entradas de Configurações da
primeira recaptura. As capturas do fallback foram preservadas como diagnóstico e
não foram aceitas como referência da tela pronta. As correções de produto e do
coletor foram salvas no commit `c4eb1a66` sem alterar os bytes do código revisado.

## Resultado da revisão e limites

- Primeira recaptura das oito rotas: **50/50 claro e 50/50 escuro**, saída zero.
- Recaptura com prontidão estrita de Configurações: **7/7 claro e 7/7 escuro**,
  saída zero; os 14 casos substituem os equivalentes da primeira recaptura.
- Inspeção visual confirmou Configurações em celular/tablet/desktop sem a
  cobertura da prévia fechada e Plano com “Incluído no plano” nos dois temas.
  O inventário `visual-review.json` registra caminhos e hashes de 38 capturas
  representativas examinadas, incluindo as imagens de diagnóstico rejeitadas.
- Foram atualizadas exatamente **50 entradas por tema**, somente nas oito
  rotas da tabela. Cada arquivo continua com **185 entradas**. As outras
  **135 entradas por tema** e os metadados permaneceram idênticos.
- Nenhum limite foi aumentado, caso removido ou falha do coletor ignorada.
  A espera de Configurações ficou mais estrita e ganhou o teste de fallback.

O arquivo local `browser-baseline-fixed-review-20261022-v2/reconciliation.json`
registra as chaves alteradas, os hashes anteriores/posteriores e a comprovação
das entradas preservadas. Hashes SHA-256 dos arquivos reconciliados:

| Referência | SHA-256 |
| --- | --- |
| Claro | `e788aa1d6a7e73fdade742dab80b86a4e91d2e97bf3caade8410dd2546d48f2a` |
| Escuro | `acedadde4dde4d57961ef024c8c74626b66cdf23a2c4255208e826ed22029dd0` |

Esta revisão autoriza as novas referências apenas para o conteúdo inspecionado.
A matriz completa de **370 casos e seu agregador ainda devem ser executados**
sobre o candidato final limpo, com um novo run-id, política e hashes atuais.
Os snapshots desta revisão não substituem essa atestação nem podem ser
combinados com os fragmentos antigos reprovados para declarar aprovação final.
