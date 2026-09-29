# Reprodução dos instrumentos locais

Os arquivos desta pasta são cópias dos instrumentos usados na execução.
Os helpers `.mjs` foram executados a partir de `restaurant-os/.tmp`, com
`restaurant-os` como diretório de trabalho. Para reproduzir em outro checkout,
restaure os arquivos necessários nessa pasta, conservando seus nomes: os
imports relativos e a descoberta da raiz dependem dessa localização. As
cópias em `docs` documentam o método e não devem ser executadas diretamente.

Use Node 22.23.2 e pnpm 11.26.0, as dependências do lockfile e os perfis
herméticos já definidos nos scripts do projeto. Os artefatos compilados são
identificados por manifesto e hash; restaurar apenas o código não recupera
automaticamente os mesmos bytes do build histórico. Não substitua o diretório
de um ensaio anterior: use uma saída nova e mantenha os resultados reprovados.

`run-gate-web-final.mjs` reproduz os comandos das etapas 34–45 e
`run-gate-menu.mjs`, os comandos das etapas 46–51. Eles extraem as declarações
do gate versionado, validam a numeração e conservam o limite original por
etapa. Seus supervisores registram início, processo, heartbeat e término.
O gate obrigatório completo continua sendo o script versionado do projeto;
aprovar essas execuções parciais não equivale a uma invocação integral aprovada.

`run-gate-web-tests-final.mjs` tentou recompor as etapas 37–45 depois da
correção exclusiva do teste de catálogo em `3d8f30f6`. O guard original
recusou o artefato `29120eac` com `FRONTEND_ARTIFACT_WRONG_COMMIT`, antes de
executar testes. Essa tentativa permanece reprovada, com fonte estável.
O único arquivo alterado entre esses commits é
`dinheiro-do-entregador-nao-vira-zero.contract.test.mjs`.

`run-gate-web-artifact-final.mjs` e seu supervisor repetem as etapas 36–45,
incluindo o rebuild exigido pelo mesmo guard, sem mudá-lo. Tipos e lint do
produto `29120eac` já haviam passado; o código de produto não mudou. Cada
build conserva sua identidade, inclusive o pin histórico de `29120eac`.

Para a comparação final do portal, consulte `portal-final-return-plan.json`,
`run-portal-final-comparison.mjs`, `bench-portal-first-surfaces.mjs` e
`summarize-portal-final.mjs`. Os manifests do ensaio registram os hashes dos
helpers, dos scripts versionados e dos artefatos efetivamente usados. Os
percentis preservam todas as cinco amostras após o aquecimento predefinido.

A matriz de oito jornadas, o complemento de trace dos sete grupos de gestos
e a prova específica do retorno visível têm um pacote próprio em
`../portal-jornadas-metodo`, com manifestos e instruções equivalentes.
Os traces e heaps brutos mantidos em `.tmp` são dados locais de diagnóstico;
os relatórios registram seus hashes, limites e extrações verificáveis. Eles
não são substituídos por resultados resumidos nem chamados de prova externa.

`scan-v4-evidence.mjs --final`, restaurado em `.tmp`, verifica padrões
específicos de credenciais nos arquivos de texto deste relatório e de seus
instrumentos. Ele não imprime valores encontrados: registra caminho, linha,
categoria e SHA256. A opção final retira as exclusões temporárias de arquivos
que ainda estavam sendo escritos. É uma revisão limitada por padrões, não
uma certificação completa de ausência de segredos; imagens e outros binários
são contabilizados separadamente. A execução final deve ocorrer somente
depois das medições temporais e do encerramento de seus escritores.
