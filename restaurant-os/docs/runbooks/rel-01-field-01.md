# REL-01 e FIELD-01 — ensaio sem falso GO

Este runbook prepara integralmente o ensaio, mas não substitui Railway,
Cloudflare, dispositivos, pessoas ou uma janela autorizada. O site institucional
foi retirado desta entrega por decisão explícita do usuário e não aparece no
manifesto nem nos smokes.

## Pré-condições

1. Use a branch e o SHA candidato exatos, com worktree limpa e Node 22.23.3.
   `migrationPolicy.baseSha` é somente o início versionado da janela de análise
   de migrations. Ele não é um alvo global de rollback. Cada alvo de rollback
   de produção vem de `services.<nome>.rollback.targetRef` e do inventário
   Railway cujos bytes estão presos ao manifesto candidato. O ensaio REL-01
   usa um snapshot separado do ambiente staging e nunca reutiliza IDs de
   production.
2. Execute `pnpm release:verify --candidate-sha=<sha> --candidate-branch=<branch>`.
3. Confirme um backup R2 `VERIFIED` com menos de 25 horas e um restore drill.
   Preserve, sem reserializar, o relatório canônico de schema 2 e seu binding
   canônico. Schema 1 não é compatível com REL/FIELD.
4. Preserve o inventário versionado de production como fato do candidato e
   capture, por leitura autenticada, um segundo inventário de staging antes da
   promoção. Staging precisa estar `AUTHENTICATED_COMPLETE`, conter IDs de
   projeto, ambiente e serviço e ter sido capturado entre uma hora antes e o
   instante `startedAt` do ensaio. Estado parcial, captura futura/velha,
   `BUILD_ONLY` ou serviço ausente continua `NO_GO`.
5. Mantenha integrações de escrita, impersonação e onboarding self-service
   desligados; preserve `AI_MODE=confirm` e `DELIVERY_ENABLED=true`
   exatamente como no perfil beta. Os valores valem nos **cinco** serviços de
   backend (API e quatro workers): `/health/fleet` reprova com
   `capability-drift` quando dois processos pedem capacidades diferentes.

   **`AI_MODE` mudou em 12/10/2026 e este passo dizia `read-only`.** Por
   decisão do dono naquele dia ("tudo ativado";
   `docs/releases/escopo-go-w1-decisao-do-dono-2026-10-11.md`), o perfil beta
   declara `"confirm"`: a IA prepara ações e uma pessoa com a permissão
   confirma cada uma. `shadow` e `autonomous` continuam na parede de código.
   `read-only` não é aceito como freio no ensaio (`AI_MODE` não está em
   `BETA_PROFILE_CANARY_REVERSIBLE`): com ele o ensaio reprova com
   `RELEASE_FEATURE_FLAG_MISMATCH:AI_MODE`.

   **`PUBLIC_PIX_ONLINE` mudou de lado em 25/08/2026 e este passo dizia o
   contrário.** Ele saiu da parede como canário (o motivo e o critério de
   reversão estão em `services/api/src/config/release-capabilities.ts`), e o
   perfil beta agora declara `"true"`. Seguir a instrução antiga — deixar em
   `false` porque o runbook mandava — produziria um `NO_GO` por
   `RELEASE_FEATURE_FLAG_MISMATCH`, sem nada de errado no sistema.

   O que vale hoje: enquanto o canário corre, **os dois valores são aceitos no
   ambiente** e nenhum deles reprova o ensaio. `false` é o kill-switch, e ele
   foi desenhado para não custar evidência justamente para poder ser puxado sem
   consultar ninguém (`BETA_PROFILE_CANARY_REVERSIBLE` em
   `scripts/lib/release-candidate.mjs`). Se você o puxou, anote por quê e avise
   — a reversão definitiva é um PR de oito arquivos, e ela vem depois, sem
   pressa.

   Quando o canário resolver, esta folga some e o passo volta a ter um valor só.

   **`PUBLIC_COUPON` e `PUBLIC_VOUCHER_ON_DELIVERY` entraram na mesma folga em
   24/09/2026** (tarefa 22), com o dono decidindo "preparar tudo; eu ligo
   depois". O perfil declara `"true"`; no ambiente, `false` (publicado e ainda
   não virado, ou freio puxado) e `true` (virado) são aceitos, e qualquer outro
   valor reprova. Isso NÃO é certificado: a prova de navegador no SHA final e a
   publicação de `BLK-PUBLIC-LINK-001` continuam pendentes — ver
   `docs/releases/cupom-vale-decisao-do-dono-PENDENTE-2026-09-24.md`.

   **`IFOOD_ORDERS_ENABLED` entrou na mesma folga em 25/09/2026**, depois que o
   iFood aprovou Order e Events e o dono decidiu operar só esse escopo. O
   perfil declara `"true"`. No ambiente, `false` (sem loja autorizada, ou freio
   puxado) e `true` (ligado) são aceitos, e qualquer outro valor reprova.
   `IFOOD_ENABLED` e `INTEGRATION_WRITES_ENABLED` continuam `false`: ligar
   qualquer uma das duas reprova. Isso NÃO fecha `BLK-IFOOD-001`. Ver
   `docs/releases/ifood-pedidos-decisao-do-dono-2026-09-25.md`.

   **`PUBLIC_DELIVERY` e `PUBLIC_ADDRESS_MAP` entraram na mesma folga em
   09/10/2026.** Este passo dizia "mantenha `PUBLIC_DELIVERY=false`", e isso
   descrevia a parede `DL_01_NOT_CERTIFIED`, que o dono derrubou em 27/08/2026
   mandando ligar as duas em produção
   (`docs/releases/delivery-publico-decisao-do-dono-2026-08-27.md`). O perfil
   declara `"true"`; no ambiente, `false` (freio) e `true` são aceitos. O
   piloto do dono continua pendente e o critério de reversão está naquele
   arquivo.

   **`COURIER_LINK` entrou na mesma folga em 09/10/2026**, quando o dono
   decidiu manter ligado o portal do entregador que já estava `true` nos cinco
   serviços (`docs/releases/courier-link-decisao-do-dono-2026-10-09.md`). O
   perfil declara `"true"`; no ambiente, `false` (freio) e `true` são aceitos.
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
   exatamente ao `currentDeployment` do snapshot de staging anterior à
   promoção e registre `ROLLED_BACK`; o `targetRef` do candidato continua
   exclusivo do plano de production e não seleciona history de staging. Para
   o Redpanda `UNCHANGED`, registre `RETAINED` sem inventar deployment Git.
   Prove compatibilidade N-1 com o schema expandido e smoke pós-rollback. O
   verificador rejeita alvo não observado, SHA não ancestral, serviço parcial e
   qualquer divergência entre manifesto, inventário e evidência.
7. Preencha apenas fatos medidos e valide:

```powershell
node scripts/release-manifest.mjs verify `
  artifacts/releases/<id>/manifest.json `
  artifacts/release/<candidate-sha>/evidence.json `
  docs/releases/rel-00-beta-candidate.json `
  docs/releases/rel-00-railway-inventory-2026-08-20.json `
  artifacts/releases/<id>/staging-railway-before.json `
  docs/releases/full-capability-sandbox.json `
  artifacts/backup/<backup-id>/restore-report.json `
  artifacts/backup/<backup-id>/restore-binding.json
```

Os oito caminhos são obrigatórios. O verificador abre todos os arquivos e lê
relatório e binding de restore por descritores estáveis. Symlink/junction em
qualquer componente desses dois caminhos de restore, mutação desses arquivos
durante a leitura, schema 1, BOM, CRLF, UTF-8 inválido, chave duplicada ou
serialização não canônica reprovam. Não existe argumento de receipt: um nono
caminho é recusado, porque receipt opaco sem verificador externo não pode elevar
confiança.

O verificador calcula o SHA-256 dos bytes exatos do evidence REL-00 e exige que
ele coincida
com `evidence.localEvidenceSha256`. O SHA-256 dos bytes exatos de
`rel-00-beta-candidate.json` também precisa coincidir com
`evidence.candidateManifestSha256`. O inventário production é validado pelos
bytes exatos contra `railwayInventoryBinding.sha256`; o snapshot staging e o
perfil FULL também têm digests próprios e não podem ser trocados entre si.
Exige `schemaVersion: 2`, gate
`REL-00-candidate-verification`, `result: PASS` e `failedPhase: null`, e cruza
`releaseId`, SHA, branch, `migrationPolicy.baseSha`, identidade real do schema,
perfil beta, promoção, inventário e pré-requisitos de runtime. O digest de
Program Truth cobre exatamente
`docs/program/current-state.md`, `docs/program/README.md` e
`docs/program/blockers.md`. Copiar valores visualmente ou alterar um nibble não
produz um manifesto válido.

Preencha `backup.restoreReportSha256` e `backup.restoreBindingSha256` com
`sha256:<64 hex>` dos mesmos bytes reabertos pelo verificador. O binding de
schema 2 precisa cruzar exatamente candidato, migration head, ambiente
`production`, backup ID, hash do manifest, hash do ciphertext, autoridade de
storage e todos os horários de backup/restore. REL calcula a idade a partir de
`backupFinishedAt` no instante exato `startedAt` do REL; uma avaliação anterior
ou posterior, mesmo estruturalmente válida, não vale para aquela execução.

Um relatório cuja estrutura e cadeia local são íntegras imprime
`REHEARSAL_STRUCTURE_VALID`, nunca `PASS` nem `GO`. A saída inclui
`externalEvidenceAttestation: UNVERIFIED_OPAQUE_REFERENCES`, porque referências
Railway, smoke, restore e rollback ainda não são reabertas por uma raiz de
confiança externa nesta fatia. Ela inclui também a decisão
de promoção e os blockers ainda abertos; nesta fundação ela permanece
`promotionDecision: NO_GO` e `promotionEligible: false`. Somente um gate de
promoção externo, futuro e preso às evidências canônicas pode autorizar
produção.

A mesma saída explicita `restoreEvidenceStatus: STRUCTURE_VALID` e
`restoreEvidenceAttestation: ATTESTATION_UNVERIFIED`, além dos dois hashes
exatos. Esses campos não contradizem o `NO_GO`: provam apenas estrutura e
proveniência local dos bytes, não uma atestação externa.

`releaseId` não é um rótulo livre do ensaio: copie exatamente o identificador
imutável do snapshot REL-00. Use diretório/evidence refs opacas para distinguir
execuções repetidas do mesmo candidato.

O evidence REL-00 tem schema fechado. Ele deve conter todas as fases da lista
normativa `REL00_REQUIRED_PHASES`, uma única vez e na ordem, todas `PASS`, com
exit code zero, o mesmo SHA candidato, janelas UTC monotônicas, ferramenta e
versão, hash SHA-256 do artefato/log, resumo de testes sem falhas/skips e caminho
de log sanitizado sob `artifacts/release/<sha>/logs/`. REL e FIELD reabrem cada
um desses paths e recalculam o SHA-256 dos bytes; o JSON não pode atestar o
próprio log sem o artefato correspondente. Campo extra, e-mail, telefone,
segredo ou catálogo parcial invalida toda a cadeia.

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

Qualquer ID ausente, inventário parcial, backup velho, disposição divergente,
identidade no formato errado, smoke pendente, policy/rollback target divergente, rollback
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
  docs/releases/rel-00-beta-candidate.json `
  docs/releases/rel-00-railway-inventory-2026-08-20.json `
  artifacts/releases/<release-id>/staging-railway-before.json `
  docs/releases/full-capability-sandbox.json `
  artifacts/backup/<backup-id>/restore-report.json `
  artifacts/backup/<backup-id>/restore-binding.json
```

O FIELD calcula o SHA-256 dos bytes exatos do manifesto REL informado e o
compara com `releaseManifestSha256`, exige `releaseSha == candidateSha` e
reexecuta integralmente a validação REL contra o evidence REL-00 e o snapshot
candidato. Alterar a formatação do manifesto depois de registrar o hash exige
gerar nova evidência; isso impede que o FIELD aponte para um documento diferente
do que foi realmente aprovado.

FIELD não reutiliza a avaliação feita no REL. Ele reabre os mesmos bytes
canônicos de relatório e binding, recalcula os hashes e reavalia frescor no seu
próprio `startedAt`; a avaliação aninhada do REL precisa ter exatamente esse
horário. Os dois caminhos adicionais são obrigatórios também no FIELD e um
receipt opaco adicional é recusado.

FIELD-01 mantém `schemaVersion: 1` no seu namespace próprio; isso não é o v1 do
manifesto candidato. Um FIELD estruturalmente válido imprime
`FIELD_STRUCTURE_VALID`, carrega
`externalEvidenceAttestation: UNVERIFIED_OPAQUE_REFERENCES`, carrega a promoção
`NO_GO` do REL-01 e não a converte em autorização de produção.

O verificador só aceita zero vazamento cross-tenant, duplicidade, divergência de
total, estado financeiro desconhecido, falso vazio normal e P0 incondicional;
backup precisa ter menos de 25 horas e `criteria.backupAgeHours` é recalculado
a partir do `backupFinishedAt` preso ao binding no início do FIELD, não digitado
livremente. Alerta, restore e rollback precisam ser declarados, mas permanecem
`ATTESTATION_UNVERIFIED`; o CLI atual deliberadamente não aceita receipt. Uma
integração futura só poderá elevar isso com verificador externo autenticado e
claims exatos. A aprovação humana continua obrigatória mesmo com o JSON válido.

Arquivo ausente ou JSON inválido nos CLIs resulta apenas em JSON estruturado
`NO_GO` com o nome lógico da entrada. O verificador não imprime caminho local,
stack, `ENOENT` ou conteúdo do arquivo.

## Abortar e preservar

Pare o ensaio imediatamente em cross-tenant, duplicidade, total divergente,
pedido pago sem produção/refund rastreável, 5xx sustentado, worker-critical
ausente ou PII/segredo em log. Acione o kill switch correspondente, preserve
journal/audit/outbox, abra o diário em `docs/incidents/` e registre `NO_GO`.
