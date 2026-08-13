# REL-01 e FIELD-01 — ensaio sem falso GO

Este runbook prepara integralmente o ensaio, mas não substitui Railway,
Cloudflare, dispositivos, pessoas ou uma janela autorizada. O site institucional
foi retirado desta entrega por decisão explícita do usuário e não aparece no
manifesto nem nos smokes.

## Pré-condições

1. Use a branch e o SHA candidato exatos, com worktree limpa e Node 22.23.1.
   O `baseSha` e o `rollback.targetSha` versionados para este candidato são
   `1dcb53badf370fe3274e380974d97daae2b584f4`; não os substitua por um SHA
   escolhido durante o ensaio.
2. Execute `pnpm release:verify --candidate-sha=<sha> --candidate-branch=<branch>`.
3. Confirme um backup R2 `VERIFIED` com menos de 25 horas e um restore drill.
4. Registre os deployment IDs anteriores de todos os serviços antes do deploy.
5. Mantenha Pix, delivery, IA, integrações de escrita, impersonação e onboarding
   self-service no perfil beta default-off.
6. Confirme o pré-requisito N-1 `PUBLIC_STORE_ENABLED=true`; ele é separado
   das flags públicas e precisa coincidir no snapshot, no evidence REL-00 e no
   manifesto REL-01.
7. Nomeie aprovador, operador, observador do rollback e contato do turno.

Nunca coloque URL autenticada, token, e-mail, telefone, tenant, pedido ou payload
nos arquivos de evidência. Use referências opacas para logs e screenshots
sanitizados guardados no repositório operacional autorizado.

## REL-01

Copie `docs/releases/rel-01-rehearsal.template.json` para uma área de artefatos
local. O template começa `NO_GO` e com campos nulos de propósito.

1. Promova o SHA para staging sem autodeploy.
2. Aplique as migrations por um único migrator.
3. Confira SHA, migration head, identidade publicada por tipo de serviço e
   flags efetivas.
4. Execute health/fleet, admin, menu, browser e pedido sintético completo.
5. Observe o candidato e registre evidências sanitizadas.
6. Inicie o cronômetro antes do rollback. Para cada serviço `DEPLOYED`, volte
   exatamente ao `beforeDeploymentId` e registre `ROLLED_BACK`; para o Redpanda
   `UNCHANGED`, preserve o mesmo deployment ID e registre `RETAINED`. Prove o
   SHA N-1 versionado, compatibilidade com o schema expandido e smoke
   pós-rollback. O verificador exige `rollback.targetSha == baseSha` e rejeita
   tanto o SHA candidato quanto qualquer SHA aleatório.
7. Preencha apenas fatos medidos e valide:

```powershell
node scripts/release-manifest.mjs verify `
  artifacts/releases/<id>/manifest.json `
  artifacts/release/<candidate-sha>/evidence.json `
  docs/releases/rel-00-beta-candidate.json
```

Os três caminhos são obrigatórios. O verificador abre os três arquivos,
calcula o SHA-256 dos bytes exatos do evidence REL-00 e exige que ele coincida
com `evidence.localEvidenceSha256`. O SHA-256 dos bytes exatos de
`rel-00-beta-candidate.json` também precisa coincidir com
`evidence.candidateManifestSha256`. Também exige `schemaVersion: 1`, gate
`REL-00-candidate-verification`, `result: PASS` e `failedPhase: null`, e cruza
`releaseId`, SHA, branch, base SHA, migration head, quantidade de migrations, fingerprint
combinado de schema, fingerprint integral do `schema.prisma`, perfil beta e
pré-requisitos de runtime. O digest de Program Truth cobre exatamente
`docs/program/current-state.md`, `docs/program/README.md` e
`docs/program/blockers.md`. Copiar valores visualmente ou alterar um nibble não
produz um manifesto válido.

`releaseId` não é um rótulo livre do ensaio: copie exatamente o identificador
imutável do snapshot REL-00. Use diretório/evidence refs opacas para distinguir
execuções repetidas do mesmo candidato.

O evidence REL-00 tem schema fechado. Ele deve conter todas as fases da lista
normativa `REL00_REQUIRED_PHASES`, uma única vez e na ordem, todas `PASS`, com
exit code zero, o mesmo SHA candidato, janelas UTC monotônicas, ferramenta e
versão, hash SHA-256 do artefato/log, resumo de testes sem falhas/skips e caminho
de log sanitizado sob `artifacts/release/<sha>/logs/`. Campo extra, e-mail,
telefone, segredo ou catálogo parcial invalida toda a cadeia.

Todo smoke REL-01 precisa ter `observedAt` dentro de `startedAt..finishedAt`.
O digest de Program Truth vem do evidence REL-00; ele não deve ser digitado ou
recalculado manualmente durante o ensaio.

O plano versionado deste candidato exige `DEPLOYED` para API, Kafka consumer,
web, menu, todos os workers, db-backup, db-backup-watchdog e synthetic-monitor;
somente Redpanda fica `UNCHANGED`. Um serviço `DEPLOYED` deve ter IDs anterior e
posterior diferentes e publicar o SHA candidato. API, Kafka consumer e workers
publicam fingerprint de 16 hex sem prefixo; web e menu publicam
`sha256:<16 hex>`; os três jobs sem endpoint de versão usam fingerprint nulo e
uma `evidenceRef` Railway/source sanitizada. Redpanda preserva o mesmo ID, com
SHA e fingerprint nulos, e também exige evidência opaca de saúde.

Para API, Kafka consumer, workers, web e menu, registre separadamente
`expectedConfigFingerprint` (calculado antes da promoção) e `configFingerprint`
(observado no serviço publicado). Formato correto não basta: os dois valores
precisam ser idênticos. Jobs baseados apenas em source e Redpanda usam ambos
nulos, conforme o plano de disposição versionado.

Qualquer ID ausente, backup velho, disposição divergente, identidade no formato
errado, smoke pendente, base/rollback target divergente, rollback
desalinhado/não cronometrado ou flag divergente produz `NO_GO`. Se o candidato
for rebaseado, a constante de policy, o template e a revisão humana precisam
ser atualizados juntos antes de um novo ensaio.

## FIELD-01

Use dados não reais/tenant de teste em staging e duas pessoas: uma opera e outra
observa. Copie `docs/field/field-01-rehearsal.template.json` para os artefatos.
Execute os 12 fluxos na ordem do arquivo, incluindo falha de API/worker, retorno
de rede, alerta, restore já comprovado e rollback de aplicação. Em cada fluxo,
registre horário UTC e uma referência opaca à evidência.

O treinamento deve incluir procedimento manual, kill switches, canal de
emergência e confirmação de compreensão. Registre a prova agregada/sanitizada
em `training.evidenceRef`; um booleano sem referência não é prova. O estudo moderado registra apenas
contagens agregadas e referências opacas, nunca nomes ou contatos. Recrute de 8
a 12 participantes, com ao menos 2 pessoas 60+, 2 com baixa familiaridade
digital, 1 com baixa visão, 1 usando tecnologia assistiva ou somente teclado, 1
com limitação motora e 1 usando Android básico em rede móvel. As coortes podem
se sobrepor. A conclusão de tarefas deve ser pelo menos 90%; compreensão do
total e distinção entre falha operacional e estado vazio devem ser 100%; erros
financeiros/privacidade e tarefas impossíveis por acessibilidade devem ser zero.
Registre também uma referência opaca para abandonos, inclusive quando forem
zero. A janela do estudo deve ficar dentro da janela FIELD-01. Depois valide:

```powershell
node scripts/field-rehearsal.mjs verify `
  artifacts/field/<id>/evidence.json `
  artifacts/releases/<release-id>/manifest.json `
  artifacts/release/<candidate-sha>/evidence.json `
  docs/releases/rel-00-beta-candidate.json
```

O FIELD calcula o SHA-256 dos bytes exatos do manifesto REL informado e o
compara com `releaseManifestSha256`, exige `releaseSha == candidateSha` e
reexecuta integralmente a validação REL contra o evidence REL-00 e o snapshot
candidato. Alterar a formatação do manifesto depois de registrar o hash exige
gerar nova evidência; isso impede que o FIELD aponte para um documento diferente
do que foi realmente aprovado.

O verificador só aceita zero vazamento cross-tenant, duplicidade, divergência de
total, estado financeiro desconhecido, falso vazio normal e P0 incondicional;
backup precisa ter menos de 25 horas e `criteria.backupAgeHours` é recalculado
a partir de `release.backup.verifiedAt` no início do FIELD, não digitado
livremente. Alerta, restore e rollback devem estar
comprovados. A aprovação humana continua obrigatória mesmo com o JSON válido.

Arquivo ausente ou JSON inválido nos CLIs resulta apenas em JSON estruturado
`NO_GO` com o nome lógico da entrada. O verificador não imprime caminho local,
stack, `ENOENT` ou conteúdo do arquivo.

## Abortar e preservar

Pare o ensaio imediatamente em cross-tenant, duplicidade, total divergente,
pedido pago sem produção/refund rastreável, 5xx sustentado, worker-critical
ausente ou PII/segredo em log. Acione o kill switch correspondente, preserve
journal/audit/outbox, abra o diário em `docs/incidents/` e registre `NO_GO`.
