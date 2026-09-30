# Ferramentas auditadas do rollout Loja App v5

Cópias byte a byte dos helpers preparados e revisados na estação Windows desta
campanha. O diretório original de execução fica em
`C:/Users/Luiz/Documents/Codex/2026-09-30/use-the-claude-design-mcp-https/work`.
Os caminhos do checkout e da CLI, os IDs do projeto e do ambiente são deliberadamente
fixos. Não executar em outro projeto presumindo portabilidade. Usam Node 22.23.3.

- `wave5-frontend-rollout.cjs`: default somente leitura; pausa dos dois frontends
  salva baseline imutável antes da escrita; promoção exige API pronta no SHA
  exato de origin/main; restauração confere o estado original por nova leitura.
- `wave5-frontend-deploy-with-metrics.cjs`: default dry plan sem rede; delega a
  promoção autenticada guardando o token de métricas apenas em RAM.
- `wave5-deployments-readonly.cjs`: leitura limitada dos sete deployments,
  distinguindo pedido de deploy, progresso e SUCCESS efetivo no SHA alvo.
- `wave5-schema-postdeploy-readonly.cjs`: default dry plan sem rede; confere a
  árvore Prisma, cinco processos, identidade da frota e logs de preflight estrito.
  Reconhece o envelope Railway confirmado nesta campanha: campos JSON promovidos
  à raiz, `message` vazio e timestamp RFC3339 com nanossegundos. O filtro combina
  atributos `@code`/`@event` com os textos antigos e Prisma. Mantém a validação
  exata do payload, UUID do deployment, perfil e timestamps; falha estrita posterior
  prevalece. A fase pre-migration é separada e nunca substitui a prova strict.
  A contagem 286 é de diretórios versionados, não uma contagem SQL de produção.
- `wave5-watchdog-state-readonly.cjs`: default dry plan sem rede; lê cinco chaves
  de estado com projeção fechada, exigindo observações posteriores ao retag.
  Não usa o endpoint de métricas que executa self-test com escrita em KV.

Os quatro arquivos de testes verificam guardas e resultados com dependências
injetadas (12 + 7 + 29 + 8 casos, 56 no total). Os 29 casos do helper de schema
incluem os envelopes promovidos, filtro por atributos, rejeição de campos privados
adicionais e falhas posteriores. Isso não prova uma publicação. Resultados
efetivos, SHAs e horários pertencem aos recibos separados da campanha.

Somente a coordenação realiza writes de rollout. Timeout após uma mutation
significa resultado desconhecido: inspecionar o serviço/deployment antes de
qualquer repetição. Não apagar nem sobrescrever a baseline de autodeploy.
Nunca publicar o stdout bruto da listagem de variáveis ou dos logs Railway.
