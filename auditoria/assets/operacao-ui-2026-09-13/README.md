# Evidência de UI operacional — 13/09/2026

Este pacote registra **100 casos estáticos comparáveis, seis casos dinâmicos separados, seis provas de carregamento/filtros, seis casos do gate oficial e provas funcionais isoladas**. `CAPTURED` significa que o instrumento concluiu; os resultados avaliados estão em `static/verdicts.json`. Nenhum destes testes comprova produção, backend concorrente, impressão física ou realtime real.

## Identidade e reprodução

| Item | Identidade |
| --- | --- |
| Referência CI | `5144af0daf76fefea7a4de7d8714a718c4421e5f` |
| Merge equivalente | `319d7fb99e14bceab5b59171e8ee4a0e0c66272f` |
| Árvore idêntica de ambos | `ea2cfec35b0f5e5b46f19e842812308f3588231a` |
| Referência, SHA256 do runtime | `ee348e9ce0bdaa01682d6ec04c05daf24ec57e4c8d12e1d0bcdaca655531b9f8` |
| Candidato atual de todas as provas | `ba20f9f1a63b063b7f313b8db9787d07bb05ffd6` |
| Candidato, SHA256 do runtime | `14a9766ac9a1992862f694747d04c0e6089cb633a023658936d3ededde7f6337` |
| Browser | Chrome `153.0.8010.36`, Windows, headless via CDP |
| Fixture congelada | SHA256 `89430b731fc1be2cf7d89fc990af53701178b19ba672dadbac774c6f14372f2b` |

A referência veio do run GitHub `34758858065`, artifact `web-browser-dist-34758858065-1`. O manifesto e cada byte foram verificados. A cópia de runtime exclui apenas `go-artifact-manifest.json`; o download original permaneceu intacto. As identidades completas, matrizes de cada execução e prova da referência estão em `static/`.

Na raiz do repositório, usando Node 22.23.1 e uma cópia imutável do build:

```powershell
node auditoria/assets/operacao-ui-2026-09-13/reproduction/reproduce.mjs --dist=.tmp/operacao-ui/candidate-ba20f9f1 --label=reproduction-static
node auditoria/assets/operacao-ui-2026-09-13/reproduction/reproduce.mjs --dist=.tmp/operacao-ui/candidate-ba20f9f1 --dynamic --label=reproduction-dynamic
node auditoria/assets/operacao-ui-2026-09-13/reproduction/reproduce.mjs --dist=.tmp/operacao-ui/candidate-ba20f9f1 --harness=orders --only=43 --select=7310
```

O wrapper materializa o harness em `.tmp/operacao-ui` para preservar seus imports. Ele não altera fontes, dist, autenticação real ou backend. As rotas reais do build recebem respostas HTTP de fixtures; acesso aos endpoints operacionais é interceptado. Os scripts usam a infraestrutura browser já versionada em `restaurant-os/scripts`.

O `.gitattributes` deste diretório usa `* -text` para conservar os bytes originais, incluindo arquivos LF e CRLF, sem alterar a política global do repositório. Isso impede que `core.autocrlf` invalide os hashes ao adicionar ou fazer checkout no Windows/Linux. `node auditoria/assets/operacao-ui-2026-09-13/verify-git-bytes.mjs` compara os hashes brutos com os blobs que o Git normalizaria sob `autocrlf=true/false/input` e `eol=crlf/lf`; não escreve objetos nem usa o índice. `verify.mjs` verifica o manifesto e os resultados do pacote.

## Resultado estático avaliado

- 100/100 capturas concluídas, pareadas à referência com a mesma fixture e browser.
- Zero erro de runtime/console, erro do harness, geometria instável em repouso ou overflow horizontal.
- Zero controle inalcançável após rolagem nativa dos contêineres. Controles abaixo da janela não foram confundidos com controles inacessíveis.
- Nos 76 casos que renderizam KDS, zero botão/link ultrapassando seu cartão e zero colisão entre os filhos do cabeçalho e o timer.
- As 19 amostras de seleção de Pedidos preservaram o pedido selecionado e seu leitor. As capturas ocorrem antes da prova separada de Tab.
- Diálogos KDS exercitados mantiveram Tab dentro do diálogo e fecharam com Escape. Pedidos possui leitor não modal e não aprisiona Tab.

Em Pedidos 1280×640, a lista passou de `y=443,81 / h=132` para `y=291,59 / h=311`; o workspace começa em `y=208,59` e mede 394 px, o leitor selecionado mede 382 px e a página ociosa não precisa de rolagem externa. A fila de um pedido do link já pago ocupa espaço real: os dois casos 97/98 exigem 123 px adicionais de rolagem externa, com todas as ações alcançáveis. Esta é uma condição aceita do layout, não zero overflow vertical universal. `static/representative-geometry.json` preserva as medidas da referência, cb9 e ba20. A amostra cb9 tinha 5 px adicionais de altura; os valores acima são os medidos no candidato atual, sem atribuir uma causa não demonstrada à diferença.

A matriz inclui seis tamanhos de janela (1024×768 a 2560×1440), duas aparências, três rotas, cinco modos KDS, integrado/kiosk, navegação expandida, vazio/loading/503 com dados anteriores e movimento reduzido. Os casos 125%/150% simulam **viewport CSS equivalente com DPR correspondente**; não acionam o zoom nativo da interface do Chrome.

## Provas funcionais adicionais

`functional/ba20f9f1.json` contém resultados separados da fixture original dos 100 casos, repetidos no build final:

- Código interno `#B-C4DA68` mostra exatamente um `#`, mantendo a seleção de id `2100`.
- Com permissões de impressão e gestão de filial presentes na resposta de autenticação simulada, Ferramentas revela checkbox acessível; o aviso “Nenhum aparelho imprimindo” está fora do disclosure e aparece com ele fechado. O popover aberto pode cobrir temporariamente a linha abaixo.
- Pausa vinda do servidor exibe “Voltar a receber”; o clique envia `PUT /v1/storefront/config/pause` com `minutes: 0` e a resposta remove o estado de pausa.
- O chip “Prontos p/ sair” aparece no resumo; “Limpar filtros” remove resumo e seleção do chip.
- Ordenação e filtro de atraso respondem a clique/teclado reais. O dropdown deixou de ficar atrás do leitor fixo.
- Detalhe do Passe #128 abre nove itens; oito Tabs ficam dentro, Escape devolve foco ao link da praça conectado e mantém kiosk/tela cheia nos temas claro e escuro. A lista completa de nove itens em Grade integrado/kiosk também permite alcançar o último item.

## Carregamento inicial, contraste e filtros

O CI diagnóstico `34768743924`, sobre ae16, reprovou 14 dos 356 casos: 12 pelo contraste do aviso offline e dois pelo CLS de Pedidos em 1024×768. O pacote cb9 anterior aprovava apenas os critérios de geometria após estabilização e os seis contratos de movimento: **não certificava CLS inicial nem contraste da fixture vazia oficial**. Esse limite está preservado em `discovery/cb9-scope-boundary.json`. Os diretórios antigos que contêm “final” no nome são históricos; o candidato atual é ba20.

As quatro contagens de origem chegavam depois do primeiro layout e faziam os comandos mudar de linha. A grade explícita de duas linhas entre 761 e 1100 px estabilizou a barra; o aviso offline passou a usar o token de perigo forte. Depois, uma prova de clique no build 65df mostrou Filtros abrindo à esquerda do viewport (x=-157,91 em1024), ocultando Status e Atrasados. A ancoragem ao início foi corrigida somente nesse breakpoint; Ferramentas conserva a ancoragem à direita. A captura anterior está guardada como diagnóstico.

No ba20 imutável, o gate oficial filtrado passou nas três rotas Pedidos/Cozinha/Bar, em 1024×768, nos temas claro e escuro (6/6). Os relatórios íntegros `initial-load/official-light.json` e `official-dark.json` incluem os testes reais de contraste WCAG AA e performance. Por ser filtrado, esse gate ignora comparação estrutural; não equivale aos 356 casos canônicos do CI.

As seis provas adicionais em 768/1024/1100 × claro/escuro usam a fixture vazia e o recorder de LayoutShift oficiais, antes de qualquer interação. Não há CSS override nem limpeza das entradas de CLS. O máximo foi **0,006879**, abaixo do orçamento 0,1. Depois da leitura de CLS, cliques reais abriram Filtros, mudaram Ordenar, ativaram Atrasados e abriram Ferramentas; ambos os popovers ficaram inteiramente dentro do viewport, os controles foram alcançáveis e Escape devolveu o foco ao acionador. Resultados avaliados: `initial-load/cls-filters.json`.

Para reproduzir uma prova adicional com o mesmo build:

```powershell
node auditoria/assets/operacao-ui-2026-09-13/reproduction/reproduce.mjs --harness=initial --dist=.tmp/operacao-ui/candidate-ba20f9f1 --width=1024 --without-override --filters --filter-actions
node restaurant-os/scripts/check-web-browser-quality.mjs --theme=light --route=/app/orders --route=/app/kitchen --route=/app/bar --viewport=tablet-landscape
```

O segundo comando lê `restaurant-os/apps/web/dist`; confira sua versão e identidade antes de executar. Não usa `--update-baseline`.

## Achados e limites de aprovação

As colisões do selo PRIORIDADE com timer e dos botões Liberar com a borda do Passe apareceram no primeiro candidato de redesign e foram corrigidas antes de ae16. O portal kiosk escuro sem tokens já existia na referência: agora possui o escopo de tema, fundo `rgb(23, 23, 25)` e superfície `#252529`. A nova sonda de bordas/filhos do cabeçalho foi aditiva; as amostras antigas 17/24 foram reexecutadas para separar regressão de defeito herdado. Não foi necessário trocar a fixture ou invalidar as medidas de geometria dos 100 casos da referência.

Os **seis dinâmicos atuais ba20 passaram**: Grade, Estações e Passe, cada um com movimento normal e reduzido. Refetch idêntico e filtro não repetem animação; IDs permanecem únicos; o repouso termina sem efeitos nos cartões. Nos três modos normais, animações ativas foram observadas e canceladas após ocultação nativa da aba. No reduzido, nenhum movimento superior a 1 ms foi observado. A execução anterior ae16 havia falhado no Passe normal por spinner CSS infinito e pulso declarativo de conclusão; a praça ativa agora possui ícone estático e os eventos operacionais seguem a engine. `discovery/ae16-verdicts.json` conserva o diagnóstico anterior, sem apresentá-lo como aprovação. Os seis resultados dinâmicos estão separados dos 100 estáticos.

A amostra de Foco kiosk 1024×768 revelou um sintoma também visto na referência: o item único do ticket principal aparecia atrás de “+1 item neste pedido”, apesar do espaço livre abaixo. No ae16 o layout voltava a duas colunas, mas conservava duas linhas herdadas do breakpoint. A correção foi confirmada na execução histórica cb9 dos 100 casos, e revalidada nos 100 atuais ba20: linhas de 236,078 + 214,641 px viraram uma linha de 464,719 px; o card cresceu de 204,03 para 432,67 px; itens visíveis passaram de zero para um; o espaço até Passe caiu de 242,64 para 14 px. #125, A seguir e Passe foram preservados. O antes/depois está em `discovery/focus-layout-before-after.json` e a imagem antiga foi mantida apenas como diagnóstico.

A revisão visual humana foi feita nas amostras selecionadas, não em cada pixel dos 100 PNGs. As sondas verificam geometria, oclusão e navegação, não substituem teste com leitor de tela ou operação física. Realtime foi desativado na fixture (por isso aparece “Sem conexão”); não há certificação de socket, concorrência, carga, FPS, Firefox, Safari ou dispositivos físicos. CSS de reduced motion com duração ≤1 ms é considerado estático; o bruto preserva essas transições. O limite oito pertence ao planner WAAPI, não ao total global de efeitos CSS e WAAPI.

`copied-files.json` identifica os arquivos copiados e seus hashes; `manifest.json` cobre o pacote completo. O pacote compacto inclui treze imagens representativas atuais/referência e duas de diagnóstico, comparação dos 100 casos, vereditos, matrizes, identidades e harness/fixture; as capturas brutas completas permanecem na área local ignorada `.tmp/operacao-ui`. A execução estática preliminar `after-cb9e6e94` foi invalidada porque começou a calcular o hash durante a cópia do build. Ela foi interrompida e inteiramente substituída por `after-cb9e6e94-final`, cujo hash corresponde à cópia completa; nenhuma métrica da execução inválida foi usada.
