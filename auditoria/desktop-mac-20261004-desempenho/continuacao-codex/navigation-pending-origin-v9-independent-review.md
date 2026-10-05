# Revisao independente do delta de pending V9

Base lida: `19bfaec3e41b69221626169d3e1c0ad167d3b002`, branch primary `codex/otimizacao-20261004`. Delta ainda nao commitado, exatamente seis arquivos, +245/-12. Handoff lido: `navigation-pending-origin-v9-handoff.md`. Esta revisao e da alteracao de pending/indicador/pseudos, separada da revisao funcional do candidato-base em `final-functional-safety-19bfaec3.md`.

## Conclusao funcional

Nao encontrei novo bloqueio funcional concreto nos caminhos de produto relidos. O delta pode seguir para testes e ensaio nativo. Essa conclusao estatica nao aprova fluidez, CPU, budgets, merge ou publicacao. Nao executei Node, testes, build, browser, fetch, install ou mutacao externa; escrevi apenas este novo recibo.

O autor deste delta e outro agente. Minha autoria anterior em guardas/tema/cache nao foi reutilizada como aprovacao independente dessas partes: aqui a comparacao e exclusivamente o delta sobre 19bfaec3.

## Escopo e hashes verificados

`git status --short --untracked-files=no` mostrou apenas os seis arquivos abaixo; `git rev-parse HEAD` confirmou a base. Li o diff completo e os trechos de integracao do Dashboard. Os hashes SHA-256 dos bytes do working tree foram calculados novamente e todos coincidem com o handoff.

| Arquivo relativo a primary | Bytes | SHA-256 |
| --- | ---: | --- |
| restaurant-os/apps/web/src/components/layout/SectionSwap.tsx | 8519 | c03038f30d7de6e7dbc47f7b6c96eb65bc3e9a815e1f67e2062d1305a283e8d4 |
| restaurant-os/apps/web/src/styles.css | 346811 | 8bafd28cf472732537dd89a0b775e206bcc13b2561c9deb93d6e903ed1d61c45 |
| restaurant-os/apps/web/src/features/shell/operations-shell-v2.css | 73541 | 38ee4a60133fec8e04d92b7eab764d409d47149da679d1dc2005786a8a5beb49 |
| restaurant-os/apps/web/src/lib/section-swap-pending.behavior.test.mjs | 16678 | f721ee72a77d17e03bdbd3c5e45bbe18b34ad518e9c6d0c3e1227ee9e321ebc7 |
| restaurant-os/apps/web/src/lib/section-swap-hidden-guard.behavior.test.mjs | 14624 | 8189c805364428a29f27c0df990ae3d7467b223031be18de5cd0f2fd536eb62a |
| restaurant-os/apps/web/src/lib/section-swap-stacking-contract.test.mjs | 6043 | 1f60e4664c9d182cf0107e72c993dc319a320be2ff6f8383d5b57eb1a61847bd |

Nao houve delta em API/auth/providers, permissoes, chaves de identidade, selecao de mesa, pagamentos, contratos financeiros, portal, desktop ou theme. A unica alteracao em styles.css e a iteracao do progresso, de infinite para 3. A folha operations-shell-v2 acrescenta a exclusao dos dois pseudos ocultos e corrige o comentario que negava a observacao nativa. Nenhum budget ou harness foi modificado neste delta.

## Leitura funcional do mecanismo

- `SectionSwap.tsx:124-132`: o estado local guarda a chave de origem, com objeto novo por pedido. A escrita fica fora da Action e o callback original vai diretamente a `start(action)`; nao ha Promise descartada, callback duplicado, timer ou scheduler global. Uma nova chamada consegue atualizar o feedback mesmo quando o hook ja estava pending. `navigationPending` exige simultaneamente pending real e origem igual a chave ativa.
- `:133-137`: limpar a origem em layout effect ocorre somente no commit da chave ativa; render suspenso/abandonado nao limpa por si. No commit do destino, a comparacao de chaves ja retira classe/aria no primeiro render; a limpeza impede que um retorno urgente a chave anterior ressuscite feedback de uma lane antiga. Para self-navigation sem trocar chave, o pending real continua sendo o criterio de fim.
- `:186-194`: classe e aria-busy usam o mesmo booleano. Apenas a moldura ativa pode recebe-los; molduras ocultas continuam inert/aria-hidden no mesmo commit e mantem o marker usado pelo harness. Activity, memo, refs de moldura, retirada controlada de display:none!important e ordem DOM nao mudaram.
- Integracao real em `OperationalDashboard.tsx:648-651`: o callback estavel consulta `sectionSwapRef.current` a cada chamada. A nova identidade de startNavigation quando activeKey muda nao deixa o Dashboard com uma funcao capturada da secao anterior. Navegacao de trilho, history/popstate e abrir atendimento continuam usando o mesmo caminho e as mesmas Actions existentes.
- `styles.css:917`: duracao, delay, easing, fill e geometria do progresso permanecem; so ha tres iteracoes. O reduced-motion existente continua removendo animation. O fim dos ciclos nao limpa aria-busy nem libera o toque: em navegacao realmente longa, esses sinais seguem o pending real. Nao se declara que a barra oferece movimento continuo por todo o tempo de espera.
- `operations-shell-v2.css:2890-2895`: a regra de pseudos ocultos vem depois da regra do veu. Tem especificidade suficiente para superar o progresso legado e a mesma especificidade do veu; content:none retira a geracao e animation:none retira a animacao. Os seletores nao atingem molduras ativas nem elementos internos de pedidos/mesa/mapa.

Nao identifiquei um caminho de produto que chame a funcao entregue pelo ref dentro de layout effects de filhos ou que conserve uma copia antiga dela. Esses usos hipoteticos nao foram classificados como regressao concreta. O contrato em uso e a consulta corrente pelo Dashboard.

## Testes relidos e limites

Os tres novos casos de pending executam React/useTransition/Activity/Suspense reais pelo harness; o observador apenas chama o hook real e le seu booleano em layout effect. Nao fabrica pending. Cobrem: Action async ainda aberta apesar de commit urgente; retorno a origem sem ressuscitar barra; novo pedido enquanto o mesmo hook ainda esta pending; duas navegacoes Suspense com a resolucao antiga tardia; self-navigation; e descarte urgente do destino que suspendeu. Os gates sao liberados no finally. A Action async observada conserva o resultado e e chamada uma vez.

O caso antigo que conta renders da tela de saida, e o caso que verifica preservacao de estado/efeitos/ordem, permanecem. A verificacao CSSOM nova exige content:none e animation:none para ::before e ::after ocultos na folha real. O contrato do progresso exige finitude e conserva altura/posicao/pointer-events. A leitura confirmou que o helper deferred existe no harness e que os componentes sao transpilados da fonte real.

Nao executei esses testes. Os cenarios async reproduzem a fronteira React pendente/commit, mas nao modelam a lane especifica de Activity residente encontrada pelo navegador. CSSOM/contrato textual nao provam que o Chromium destruiu os pseudos ou parou trabalho de compositor. Teste de build/typecheck tambem continua necessario.

## Prova pendente e risco mensuravel

A limpeza de pendingOrigin pode adicionar um render local sincrono depois do commit de troca. O memo protege os filhos de renders causados apenas pela moldura; ainda assim o custo do render/effect e da mutacao de classe precisa ser medido. Nao foi inferido ganho a partir do diff.

Depois de tres ciclos, uma Action longa conserva busy/veu com um indicador finito. Esse e o comportamento explicitamente descrito no handoff; verificar no browser que ha feedback compreensivel e que o fim da Action libera toque/aria, incluindo erro e interrupcao. O teste de JS nao observa frames, overflow, preenchimento final, foco ou AX.

Exigir no recibo nativo do novo snapshot: origem visivel enquanto destino suspende; pending/aria/veu ausentes assim que o destino faz commit apesar de pending interno residual; retorno e novos pedidos funcionais; nenhum pseudo ativo em moldura escondida; zero animacoes infinitas apos ciclo do cache; guardas Tab/foco/AX e reveal preservadas; e latencia, CPU/RAF/compositor, heap e demais tetos originais. A finitude declarada do CSS nao substitui esses resultados.

Os numeros vermelhos de V8 pertencem ao build-base 19bfaec3, nao a este delta nao construido. Nao reutilizo resultado anterior como prova de V9. As limitacoes e o comportamento anterior de remount/camera Mapbox do recibo-base permanecem; este patch nao altera o renderer nem prova estado de camera/contexto/GPU no retorno. Mac/Brave/Radeon reais continuam sem certificacao por esta revisao.
