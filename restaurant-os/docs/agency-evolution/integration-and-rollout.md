# Integração e limites de implantação

A [PR #443](https://github.com/LuizDanielOliveira/MaWall/pull/443) foi integrada à
`main` remota em 14/10/2026, às 14:43:50 de Brasília, no commit
`46fb56f71c52afd8fd184da235a8046898cd780c`. A autorização do usuário incluiu
merge remoto e deploy; a antiga limitação de integração somente local foi
substituída. O checkout original `C:/Users/Luiz/Documents/GitHub/MaWall`
permaneceu em `go/w1-provas`, com seus 142 arquivos locais preservados por hash.

## Entrega #443 verificada

O [recibo de fechamento](../../artifacts/agency-evolution/sinapse-release/release-closure-20261014.json)
registra **sete serviços de aplicação publicados**, versão correspondente ao
commit, disponibilidade pública, cabeçalhos, smoke e auditoria da atestação.
Isso não prova jornadas autenticadas de operador ou aparelhos físicos.

O gate local **53/53 PASS** pertence ao sujeito `ad3ac377ea81c0958120aa741b3323442f33657b`,
com [atestação versionada](../releases/evidence/gate/20261014T150902Z-ad3ac377ea81c0958120aa741b3323442f33657b.json).
O candidato `b29e11cddcdc44039b09c332585c0cc7203d506a` acrescentou a atestação;
sua árvore foi vinculada ao merge. A validação canônica de navegador **370/370 PASS**
usou Linux/Chrome e fixtures. Nenhuma execução de GitHub Actions foi disparada;
CodeQL não tem equivalente certificado nesse gate local. Essas provas não
atestam automaticamente o candidato seguinte.

Os Workers Cloudflare foram publicados com 100% de tráfego:

- Mídia: versão `301a4602-b7f9-4fdc-ab8d-62b294353f9e`,
  [recibo](../../artifacts/agency-evolution/sinapse-release/cloudflare-media-published-20261014.json).
  O [probe real do R2](../../artifacts/agency-evolution/sinapse-release/r2-upload-probe-2026-10-14T16-41-15-582Z.json)
  passou 10/10 e removeu seus objetos sintéticos. A regra `pending/` de um dia
  foi configurada, mas a expiração após 24 horas não foi observada nessa prova.
- Watchdog: versão `f879319e-932d-4a8a-b85f-eb039a1f0213`,
  [recibo](../../artifacts/agency-evolution/sinapse-release/cloudflare-watchdog-published-20261014.json).
  Publicação e roster foram verificados; não equivalem a alerta recebido por pessoa.

O agregado estrito do fechamento anterior permaneceu **FAILED** por deriva
da imagem do monitor independente. O
[recibo posterior somente de leitura](../releases/evidence/synthetic-recovery-natural-2026-10-14T18-57-10-933Z.json)
comprovou duas jornadas naturais recentes consecutivas `HEALTHY`, sem execução
manual, escrita pelo observador ou envio de alerta. O sucesso observado não
apaga aquele agregado, não prova equivalência entre imagens e não identifica
quem acionou o deploy independente. Recebimento humano continua sem prova.

## Banco e recuperação: o que já ocorreu

A [manutenção de produção](../../artifacts/agency-evolution/sinapse-release/production-maintenance-auto-20261014T164736Z.json)
aplicou oito migrações, **301 → 309**, sem migração irresolvida. Os 12 catch-ups
terminaram com zero aplicado e zero pendente; seis assinaturas ficaram ativas.
Os seis `repairRequired=true` históricos e a geração zero foram preservados,
assim como dados canônicos, visões, IDs, fingerprints financeiros e eventos.
Não houve reconstrução, reset ou prune para encobrir lacunas históricas.

Um dump consistente real, obtido em transação somente de leitura, foi
[restaurado em PostgreSQL isolado](../../artifacts/agency-evolution/sinapse-release/local-restore-rehearsal-20261014.json)
antes da manutenção. O backup final posterior passou na descriptografia com o
mesmo hash do plaintext e na leitura das **1758 entradas** de `pg_restore --list`.
O restore completo foi ensaiado no dump anterior do mesmo dia, não repetido
nesse último arquivo. Os backups cloud antigos continuam incompatíveis com a
identidade age disponível; sua recuperação não está certificada. Não houve
rotação silenciosa de chave, e não se infere RPO/RTO de produção desses testes.

Refresh legado exige nova autenticação; não se promovem tokens existentes.
Downgrade para binário antigo após geração de sessão/ledger não é seguro.
Reparo histórico exige trabalho próprio pelo
[runbook do ledger](../runbooks/projection-application-ledger.md), preservando
evidências; publicação de código não conclui esse reparo. A migração de busca,
uploads, permissões de anexos, memória, feedback e recibos de turno também
integrou as oito migrações já aplicadas.

## Candidato seguinte: mascote e motions

A continuação trabalha em `codex/finalize-mascot-motion-20261014`, sobre o merge
`46fb56f7`. **Não há nova migração de banco nesta rodada.** O autodeploy permanece
normal e os serviços permanecem ligados; não repetir a drenagem ou as migrações
da entrega anterior para publicar estes ajustes.

O usuário confirmou **“Ativar com a abertura oficial do Rive”**. O mascote está
ligado no candidato com o `.riv` público intacto, SHA-256
`d5acf7a1700831fcc417681be09ba6c1dd14810422c5e2695d39e2f15c478260`.
O runtime oficial e o enquadramento mostram a abertura inteira no hero e no menu;
não houve remoção, ocultação, recorte, compra de plano ou publicação no Rive.
Outro arquivo marcado exige nova aprovação por hash. Movimento reduzido/modo
leve mantém a imagem parada, e runtime/WASM/arquivo continuam sob demanda.
O runtime completo `@rive-app/canvas` 2.44.2 substitui o lite: a comparação visual
mostrou a marca RIVE correta no completo e apenas preto no lite durante a abertura.
JS, WASMs locais e `.riv` permanecem fora do precache do PWA.
Ver [projeto do mascote](../../../art/sinapse-mascot/README.md) e
[contrato de motion](ui-motion.md).

Os 32 testes focados do mascote e PWA passaram com o runtime completo. O fechamento
dos motions tem testes e revisão próprios. **O gate agregado, navegador e deploy
do novo candidato ainda dependem dos respectivos recibos.** Após validá-lo,
seguir `CONTRIBUTING.md`, abrir PR, integrar à `main` e observar o autodeploy;
confirmar o SHA efetivamente servido sem reutilizar a prova de `46fb56f7`.

## Provas e dependências externas

`execution.json` preserva os 19 achados e 50 aceites originais: **36 propostas
validadas localmente e 14 com dependências externas** (3, 5, 6, 7, 8, 11, 22, 25,
26, 34, 43, 44, 48, 49). Deploy não transforma esses aceites em concluídos.
Inventários detectam deriva; logs antigos não certificam código novo. As
contagens de testes podem se sobrepor e não devem ser somadas como casos únicos.

Continuam separados: KMS/ACL/rede e homologação independente da infraestrutura;
expiração real do lifecycle; confirmação humana de alertas; conteúdo de ajuda
revisado; dados autorizados de treinamento; providers, faturas, voz e medições
de campo; instaladores/certificados assinados; hardware e periféricos reais.
O catálogo tem zero páginas aprovadas por responsável de domínio. Feedback
não autoriza treino, e provider simulado não mede qualidade/custo de produção.

Desktop valida manifesto, assinatura, hash, canal, arquitetura, expiração e
antirreplay offline. Auto-update não está ativado; não há certificação de
instaladores/atualização em aparelhos. Windows, Mac Intel e iOS são os alvos
informados; otimizações não dependem de novos modelos fornecidos pelo usuário.
Chromium/Firefox/WebKit e emulação não certificam bateria, GPU, suspensão real,
Apple Silicon, Android físico, leitor de tela, impressora ou gaveta.
