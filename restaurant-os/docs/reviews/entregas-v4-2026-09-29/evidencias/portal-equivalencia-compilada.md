# Equivalência do portal após compactação, recibo e identidade do retorno

O artefato atual **não é o mesmo JavaScript** do soak de 60 minutos. As evidências abaixo ligam as alterações de build ao comportamento; não transferem a duração do soak para um hash novo.

| Evidência | Soak da animação | Artefato atual fixado |
| --- | --- | --- |
| Revisão | `8f5335342b9578e2d0218f7cbf91374f0859622a` | `73bcc5fbc5c4bf17813f5e6aa5969366b7aab8ce` |
| Build UTC | 11:24:42.113 | 14:36:19.038 |
| HTML SHA-256 | `6f7fc0bbea1f900e0d8445db58dd44dfa306e108991198103ffa3b26b54e871f` | `0a0f8b17159379b5deb1e0902e9667da20fb2d1e8de08f95217fa736d2948a3f` |
| JavaScript SHA-256 | `ea3bed4a7d4db55b0f9e145ef1d33011faf36f62f4c1bafc87221bddd0ad16f7` | `c8bc0e54a9e2b0e0e7a4d15589786736167950978873eeddc76aef058c467e82` |
| CSS SHA-256 | `ae5db19836d0026d29ebf0ec7f538c64f242f7d8fcde5c859ae184027e4ba551` | `ae5db19836d0026d29ebf0ec7f538c64f242f7d8fcde5c859ae184027e4ba551` |

Fontes de identidade: [startup do soak](portal-soak-animation-60/startup.json) e [manifesto da cópia final](portal-final-artifact-return-fixed/artifact.json). A segunda cópia conferiu todos os 21 arquivos antes/depois e no destino. Os metadados novos no HTML e a referência ao chunk novo também fazem seu hash mudar. Os checkpoints intermediários `033b90db` e `25f41527` conservam seus [manifestos](portal-final-artifact-3ds-fixed/artifact.json) [próprios](portal-final-artifact-receipt-fixed/artifact.json) e suas provas; não foram relabelados.

## O que mudou

`git diff 8f533534 033b90db -- apps/menu/src/courier apps/menu/vite.courier.config.ts` está vazio. Até esse checkpoint intermediário, as fontes do portal permaneceram iguais às do soak. Em seguida, `25f41527` adicionou feedback visível de leitura do recibo e invalidação de resposta antiga depois de fechar/reabrir a mesma corrida, com teste montado. Esse delta é descrito e comprovado em [portal-recibo-loading.md](portal-recibo-loading.md); não se afirma igualdade integral das fontes do artefato final com as do soak.

O checkpoint `73bcc5fb` corrige ainda a observação de retorno incerto: o fato de retorno da corrida B não confirma a intenção capturada para A. A identidade é conferida antes do fato; o fallback legado sem ID continua coberto. O [controle contra a main e os testes](revisao-comandos-final.md) distinguem esse defeito herdado de uma mudança no domínio financeiro.

A correção em `dictionary-keys.mjs` compara a identidade do `SourceFile` no mesmo programa TypeScript. Antes, a diferença entre barras de caminhos Windows fazia a própria declaração ser confundida com uso dinâmico, impedindo o encurtamento de chaves de texto. O build agora aplica o renomeio já previsto e atualiza conjuntamente definições e referências estáticas. Chaves realmente dinâmicas, códigos do servidor e contratos públicos permanecem preservados.

A configuração Terser→Oxc adicionada posteriormente é exclusiva de `document === 'store'`. O portal permanece com Oxc; não recebe esse novo estágio nem alterações de opções do Terser. A correção de caminho 3DS também pertence apenas à loja.

## Provas e limites

O [gate do artefato atual](testes/gate-menu-return-final/manifest.json) passou as etapas 46–51 e **1.042/1.042 testes**, sem skips, com fingerprint de fontes estável. Ele executa os testes reais de `dictionary-keys.test.mjs`: compilação do programa renomeado, recusa de referência esquecida, preservação de usos dinâmicos, 15 combinações de cenário/aba com HTML idêntico antes/depois, mensagens de conflito e preservação dos valores de texto. O teste do artefato exige efetivamente que as chaves longas de frases tenham saído e que códigos de dados permaneçam inteiros.

Essas provas cobrem o renomeio e a integração do bundle ao build. A [qualidade compilada do novo artefato](menu-courier-return-final-quality.json) passou no Chromium em dois temas, com dez gestos e dois campos digitados por tema: código errado com recusa exata, código correto e conclusão pela mesma intenção, próxima entrega, retorno e Corridas/Ajustes. As verificações geométricas e de contraste não registraram controles mortos, cobertos, alvos destrutivos pequenos, CTA fora da dobra, contraste reprovado ou erro de runtime. A animação de navegação ficou ausente quando fechada, ativa por 180 ms ao abrir e desativada com movimento reduzido. Cleanup de navegador, servidor e perfil passou. O digest agregado dos 21 arquivos do artefato medido é `3efb61851a1e16fc22c593ca4d73d18d1285ee637a5c26ec74cce17d7f2d3e93`; os hashes individuais estão no manifesto final ligado acima.

A [prova compilada adicional de recibo/retorno](testes/portal-receipt-return-503-final.json) passou vinte ciclos de abrir/fechar e uma disputa de duas respostas. O feedback apareceu sem valores financeiros prévios em cada abertura; a resposta nova permaneceu depois da antiga, com 22 GETs de recibo, uma leitura da lista e nenhuma mutação nessa jornada. Em outra página, um único POST de retorno A recebeu 503, mantendo resultado incerto; a leitura seguinte mostrou B retornada. A intenção A foi descartada por obsolescência, sem novo POST nem sucesso atribuído a A. O foco de retomada foi um evento local explícito, não troca física de apps. Cleanup passou. A tentativa anterior com socket destruído permanece registrada separadamente. O diagnóstico posterior observou uma chamada fetch na página e três recebimentos com chave/corpo idênticos no servidor, delimitando a repetição abaixo da aplicação sem atribuí-la a uma camada específica; veja a revisão de comandos. Isso testa o delta funcional final, sem atribuir a ele a duração da permanência antiga.

Essa execução é uma prova funcional do bundle novo. Não é uma medição temporal de aceite nem uma permanência de 60 minutos; a permanência central simultânea é explicitamente excluída de qualquer conclusão de latência desta rodada.

A [bateria temporal posterior](portal-final-comparison/leitura.md), executada separadamente às 14:43–14:48 UTC, carregou esse mesmo artefato `73bcc5fb`. Depois dos aquecimentos pré-declarados, mediu cinco amostras por atraso de 0/800/3.000 ms: conclusão, Problema e Ajuda tiveram 15/15 entradas de Event Timing por ação, todas em 24 ms. Navegar teve somente 5/15 entradas; o restante permanece ausente, sem aprovação de apresentação por ausência. DOM/rAF são observações intermediárias. Essa medição separada não transforma os ciclos funcionais acima em benchmark, não certifica INP de campo e não acrescenta uma hora de permanência ao hash atual.

A [permanência de 60 minutos](portal-retencao.md) continua válida para o JavaScript antigo identificado na tabela, com CSS idêntico, polling de revisão estável e ciclos entre abas. Ela não executou comandos/refetch por mudança de revisão durante a hora, não mede o novo hash e não substitui uma nova permanência se essa equivalência deixar de ser suficiente para o requisito em avaliação. Aparelhos físicos, leitor de tela, teclado/IME/autofill do sistema e roundtrip Maps/Waze permanecem fora desta prova local.

## Confirmação dos escopos finais

O portal continua identificado pelo artefato `73bcc5fb` e pelo gate de **1.042/1.042** testes. A confirmação posterior da central pertence a outro escopo: produto web `29120eac`, seguido de `3d8f30f6dbf6788fe1e0ac3aa01471fc6e207453`, que alterou somente `apps/web/src/lib/dinheiro-do-entregador-nao-vira-zero.contract.test.mjs`. A comparação de `73bcc5fb` até `3d8f30f6` não altera `apps/menu`; portanto, os manifests e hashes do portal acima permanecem os da prova realmente executada.

O [gate web 36–45](testes/gate-web-courier-catalog-confirmation/manifest.json) terminou em **2026-09-29 às 15:31:14 UTC**, com **3.771/3.771 contratos, zero skips** e fingerprint estável dos **4.197 arquivos**: `338a35b0c026f944ab4a49b455cacb7d7fe3f2d772930eba3a5b41ec1e68bb3a`. A [checagem do artefato web 3d8](testes/web-final-3d8-checks.json) registrou **399,79/400 KiB, 111 respostas** e scanner de exposição de segredos aprovado. Esses resultados confirmam build, contratos, orçamento e scanner da central; não são prova de latência nem novas capturas do portal.

O [índice dos gates](testes/verificacao-gates.md) recompõe as etapas aprovadas por escopo e revisão. Essa rastreabilidade não afirma uma única invocação integral das 53 etapas, não transfere os soaks a outro hash e não promove requisitos temporais ou externos.
