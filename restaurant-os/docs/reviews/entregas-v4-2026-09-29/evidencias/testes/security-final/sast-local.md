# SAST local obrigatório — execução e reparos

A primeira execução no HEAD `3935f6a969f3df0a00d224a4bc8095d83e8a6c24` **reprovou**: três achados em 3.539 arquivos analisados, sem erros de parser. O manifesto, os relatórios JSON e os logs `semgrep-*` preservam essa tentativa; não serão substituídos pela repetição.

Foi usada a imagem já disponível `semgrep/semgrep:1.162.0@sha256:9349edbadf90c3f3c0c3f55867625354e89680e6fa10d9034042af52fdb0e0d0`, com as seis regras do workflow raiz `.github/workflows/security.yml`, rede desabilitada, métricas desligadas, montagem somente para leitura e UID 65534. `--pull never` impediu downloads. A amostra positiva confirmou as seis regras com dez ocorrências; a negativa não gerou ocorrências. A checagem de escopo confirmou a ausência de `node_modules`, `.tmp`, `dist` e caminhos fora de `restaurant-os`. O container e os processos próprios foram encerrados.

Os três reparos eliminam os padrões apontados, sem supressões ou enfraquecimento das regras:

- `render-builder.test.ts`: usa `JSDOM.fragment` para comparar a árvore produzida, sem atribuição a `innerHTML`.
- `delivery-session-boundary.contract.test.mjs`: interpreta a expressão real da chave React pelo AST do TypeScript. Aceita somente as formas estáticas necessárias e recusa chamadas, acesso herdado e instruções adicionais; não executa fonte.
- `verify-courier-catalog-move.mjs`: interpreta objetos e strings estáticos pelo AST. Recusa chamadas, spread, getters, nomes calculados, duplicações e instruções adicionais.

Os seis testes focados passaram. A nova verificação do catálogo preservou as 499 folhas e todos os valores em cada idioma, sem duplicações. Esse recheck usa um método novo; não é o instrumento que produziu a evidência histórica.

O helper original tinha SHA-256 `76ceb1b65fef736d3fa2b89b526b92018b3b9f715c3ab4d710902b0f3cac0d79`. Seus bytes estão preservados como texto em `verify-courier-catalog-move.pre-sast.mjs.txt`. O helper reparado e seus hashes estão em `sast-repair-manifest.json`; o diff está em `sast-repair.diff`. O resultado histórico `../courier-catalog-move.json` permanece intacto, e o novo está em `courier-catalog-move-static-recheck.json`.

**Confirmação após os reparos:** `semgrep-confirmation/manifest.json` registra a execução com Node 22.23.3, regras e imagem inalteradas, fixtures reutilizadas após conferir bytes e relatórios, e identidade de 4.011 arquivos de código/configuração antes e depois. Foram analisados 3.540 arquivos, com zero achados, mas houve um timeout na regra `no-dynamic-code-evaluation` em `apps/web/src/lib/api.ts`. O scanner saiu com código 2; essa tentativa **não aprova o SAST**. Os hashes permaneceram iguais, nenhum caminho fora do escopo foi encontrado e o container próprio foi removido. A primeira execução analisou esse arquivo sem erro; isso, isoladamente, não demonstra a causa do timeout posterior.

**Repetição integral aprovada:** `semgrep-final-retry/manifest.json` registra a única repetição autorizada, concluída em 29/09/2026 às 18:38:41 UTC. Foram usadas as mesmas seis regras, imagem, parâmetros e limites, sem exclusões adicionais: **exit 0, 3.540 arquivos, zero achados e zero erros**, em 271,717 segundos. Os hashes dos 4.011 arquivos de código/configuração permaneceram idênticos antes e depois (`2a73ca06e8d1481225902baf00394a4ba5883d7b88da7e40e51763e1e7a08cc6`). O conjunto inclui os reparos, pins de Node/workflows e overrides/lockfile ainda sem commit sobre o HEAD 3935f6a9. Não houve build ou teste concorrente desta tarefa nessa repetição; não se atribui a isso, isoladamente, a causa do timeout anterior.

Os relatórios das duas tentativas anteriores permanecem preservados. `semgrep-final-retry/cleanup.json` registra a ausência do container e dos processos próprios. O runner reproduzível está arquivado em `runner.mjs.txt`; para executar, restaurá-lo em `.tmp/run-local-semgrep-final-retry.mjs`, usar o diretório `restaurant-os` como cwd e Node 22.23.3. O runner depende das fixtures locais e dos relatórios da primeira tentativa; ele verifica a identidade desses bytes e recusa reutilização incoerente.

**Situação atual:** SAST local obrigatório aprovado. Esta evidência não substitui CodeQL, regras do registry, auditoria de dependências, CI remoto ou validação de produção.
