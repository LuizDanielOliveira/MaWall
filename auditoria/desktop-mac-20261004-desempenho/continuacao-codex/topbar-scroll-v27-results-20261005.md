# Topbar local: comparação normal de rolagem

2026-10-05. Candidato `cc888a3b58933a30b605d06a2696e162ccfd7db5`, build `resume-v27-scoped-topbar-build.json` SHA256 `21cded3bc86e48627200df58fc124f02a2ee1fe1f741d34950dc0b52c126e27a`, index `132f478413035c4e06d60e45a2a5ff887a6c4e85a13cbdb3f31408380b26f43e`. Controle V26 `86eb66933758acc465a26ef2ad4311e1e3e8c608`, sem a mudança Topbar. As sete alterações do commit são o hook/publishers, dois testes e o registro de escopo; nenhum outro candidato foi misturado.

Quatro rodadas sequenciais sob trava canônica, perfis novos, viewport1792×1120@2, Chrome154 em Windows, MacIntel emulado e CPU4, tema claro. Harness oficial inalterado via wrapper existente; somente Início/scroll, sem trace/observer diagnóstico. Ordem V26→V27 e inversa, completo e leve. Todas percorreram os mesmos1015px no elemento html. `--reps=5` foi fornecido, mas a fase scroll usa seu gesto canônico próprio; não afirmar cinco gestos independentes por braço.

| Modo/ordem | Maior tarefa longa V26→V27 | Quantidade V26→V27 | Maior intervalo de frame V26→V27 | Checks V27 |
|---|---|---|---|---|
| Completo, controle primeiro |56→0ms|2→0|84→55ms|2/2 PASS|
| Completo, candidato primeiro |59→0ms|3→0|81→34ms|2/2 PASS|
| Leve, controle primeiro |0→0ms|0→0|21→21ms|2/2 PASS|
| Leve, candidato primeiro |0→0ms|0→0|14→28ms|2/2 PASS|

Zero significa nenhum evento Long Task acima do limiar nativo de50ms, não ausência de custo. P50 de frames142.9/s em todos; isso caracteriza o host e não certifica FPS no Mac/Radeon. As duas rodadas completas retornaram exit1 porque o controle falhou no teto50ms; os candidatos passaram. Rodadas leves exit0. Não esconder a variação do pior frame leve nem chamar todo o painel de certificado: o resultado é localizado à rolagem de Início e aos budgets existentes.

A evidência causal anterior identificou a publicação global da altura recalculando742elementos. O A/B normal confirma que mover essa publicação para seus consumidores elimina os eventos longos medidos neste gesto, nas duas ordens. A prova de geometria/lifecycle dos consumidores, tema520, demais rotas, abertura fria, gate53 e hardware real permanecem separadas.

Recibos preservados:

- `topbar-scroll-v27-full-forward-run1.json`: `d832d61c04a4e7c5a57c2cdedbc930f98d34d619ac20f7f077a48b5ea9e7c04a`.
- `topbar-scroll-v27-full-reverse-run1.json`: `27f05aa0516dd69dd22680feb82d0b72c64bc147834a401d558418845917b4b3`.
- `topbar-scroll-v27-lite-forward-run1.json`: `9de70ab352a9e08ec0251691fd1b9df639a124d8e162cd69666d1c5301690229`.
- `topbar-scroll-v27-lite-reverse-run1.json`: `99b043b9df66cfb2ffcafa510b27163a8273d64581360f45ab7ef5e43f5cb58b`.

Fonte e HEAD rastreados permaneceram limpos antes/depois. Logs e script `run-topbar-scroll-ab-v27.ps1` permitem reproduzir sem alterar oráculos.
