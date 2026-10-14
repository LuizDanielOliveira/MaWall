# Monitor sintético e limites de recuperação

## Observar o artefato ativo sem executar uma sonda

O observer consulta a única implantação ativa do serviço `synthetic-monitor`,
confere projeto/ambiente e registra SHA e digest OCI. Uma implantação antiga com
status `SUCCESS` na lista histórica não substitui a identidade ativa.

Quando a identidade já foi inspecionada, fixe ambos os valores:

```sh
node scripts/observe-recovery-synthetic.mjs \
  --deployment-id=<UUID ativo> \
  --image-digest=sha256:<digest OCI completo>
```

O comando faz somente leituras de configuração e logs. Não cria pedidos,
não dispara o cron, não envia alertas e não altera autodeploy. A identidade
é consultada antes e depois da leitura; qualquer troca invalida a prova.
O CLI Railway pode ser indicado por `RAILWAY_CLI_JS`.

Para confirmar duas jornadas recentes, os dois últimos registros distintos
precisam ser `HEALTHY`, cada um com idade entre zero e menos de 30 minutos.
Repetições do mesmo registro contam uma vez. Falhas posteriores, timestamps
inválidos/futuros ou uma segunda execução antiga impedem o aceite. Uma
conclusão saudável exige o horário emitido pelo próprio monitor.

O recibo conserva o status legado `VERIFIED_TWO_RECENT_NATURAL_JOURNEYS`,
consumido pelo gate existente. Essa prova descreve o contrato de tracking,
cancelamento verificado e heartbeat aceito observado nos logs do cron; não
identifica o autor de um redeploy nem prova, de forma independente, quem
disparou a execução, recebimento humano do alerta ou uma jornada em aparelho.

A observação de 14/10/2026 às 18:57 UTC está em
[`synthetic-recovery-natural-2026-10-14T18-57-10-933Z.json`](../releases/evidence/synthetic-recovery-natural-2026-10-14T18-57-10-933Z.json).
Ela registra a implantação `0be75be5-3e44-4023-9743-c96c695a2d57` e a imagem
`sha256:d3aa265140f1fc98e6ecbabb6465a1cfe3d96fd7cf45ab456c4729ebd395b8fb`.
A saúde observada desse artefato não torna seu digest equivalente ao anterior
nem transforma em PASS o agregado de release que detectou a mudança.

## Backups antigos e chave disponível

O manifesto do backup antigo selecionado exige o fingerprint público
`sha256:ca47081342d7b39b875be926`. A única identidade encontrada no diretório
explicitamente autorizado corresponde a `sha256:a2265f19d7e66c7f072d9051`.
O resultado é incompatibilidade, não prova de perda global da chave.
Material privado não deve ser colocado em logs, commits ou recibos.

Para fechar a recuperação daquele objeto, o responsável precisa disponibilizar
a identidade correspondente ao recipient do manifesto. Depois, verificar
checksum criptografado, descriptografia, checksum do dump e realizar restore
em banco descartável, conferindo schema, sentinelas e fingerprint financeira.
Usar os guards já existentes do CLI `services/db-backup/src/cli.mjs` para o
alvo descartável. Nunca apontar o ensaio à produção.

Trocar o recipient de backups futuros não recupera objetos antigos e não
autoriza apagar nem recriptografar o histórico. O backup local novo teve
criptografia/descriptografia conferidas; o restore completo foi ensaiado em
cópia consistente anterior do mesmo dia. Isso não comprova restore dos antigos
objetos na nuvem nem RPO/RTO de produção.

## Projeções históricas

As seis assinaturas usam o ledger novo, mas preservam `repairRequired=true`.
Na captura de manutenção, não havia backlog e os dados canônicos/read models
foram preservados. Há agregados históricos sem evento criador; um replay que
limpe as visões perderia esses registros e fatos históricos de prazo/alerta.

O próximo passo é diagnóstico por filial em snapshot, seguido de comparação
em restore isolado. Cada diferença exige fonte canônica verificável e plano
por projeção, incluindo preservação de IDs, valores, timestamps de resolução
e atraso. Informação não reconstruível deve continuar explicitamente ausente.
Não fabricar eventos, zerar checkpoints ou limpar `repairRequired` para obter
um estado verde. Uma reparação de produção exige procedimento separado e
revisado; não faz parte desta publicação de UI/motion.
