# Integração e limites de implantação

Esta implementação foi preparada na branch `codex/agency-evolution-20261013`, em
worktree separado, baseada em `d257526894e2c066858a0f19badd354ea94e02d3`.
O checkout original e sua branch foram preservados. O usuário autorizou o
fast-forward do commit final validado para a referência **local** `main`, após
os gates sobre o commit exato e a árvore limpa. Neste worktree, o procedimento
é alternar para `main`, executar `git merge --ff-only codex/agency-evolution-20261013`
e retornar à branch `codex/agency-evolution-20261013`. O checkout
`C:/Users/Luiz/Documents/GitHub/MaWall` permanece em `go/w1-provas`.

A movimentação local de `main` não executa push, GitHub Actions ou implantação.
O envio de `main` ao GitHub pode acionar o Railway e permanece separado deste
merge. O resultado efetivo deve constar em recibo local com os SHAs de `main`
antes/depois, o candidato validado e os estados dos dois worktrees. Este
procedimento documentado não declara que o merge já foi concluído.

## Publicação autorizada em 14/10/2026

Após a integração local em `64aa30af`, o dono autorizou enviar à `main` remota
e implantar tanto esta entrega quanto a integração do mascote Rive da Sinapse.
A branch `feat/sinapse-mascote-rive` reúne as duas entregas a partir da base
remota acima. A instrução atual substitui a limitação anterior de merge local
e a instrução inicial do mascote de parar na PR. O checkout `go/w1-provas`
continua preservado; seus arquivos de auditoria não entram nesta entrega.

A publicação exige nova atestação sobre o candidato combinado, PR e merge
conforme `CONTRIBUTING.md`, sem GitHub Actions. Coordenar os deploys para
evitar convivência de consumidores antigos e novos durante as migrações.
O mascote permanece desativado globalmente; o `.riv` com marca d'água fica
somente no projeto-fonte, fora dos assets públicos. Nenhum plano do Rive é
contratado por este procedimento.

As lacunas históricas de eventos encontradas na preparação não autorizam
rebuild destrutivo. Usar o caminho aditivo documentado no
[runbook do ledger](../runbooks/projection-application-ledger.md), após ensaio
em restauração isolada. Preservar visões, IDs, fatos de atraso e
`repairRequired=true`; publicar o código não certifica reparo histórico.
Recibos de backup, migração, convergência de versões e smoke devem registrar
o que efetivamente ocorreu. Este texto é o procedimento, não prova de deploy.

## Provas e inventário

`execution.json` preserva os 19 achados e os 50 aceites originais. Cada item
indica sua prova local e o que depende de ambiente externo. O inventário de
hashes registra deriva, sem transformar logs antigos em execução atual.
Artefatos e auditoria original permanecem locais. O gate de liberação precisa
ser executado pelo `gate:attest` no commit exato e árvore limpa.

As contagens de testes nos recibos se sobrepõem. Não somar todos os números
para anunciar um total de casos únicos. Builds, unidades, PostgreSQL/Redis,
Docker, motores de navegador e aparelho físico são classes de evidência
distintas. As medições com trabalho concorrente no host não são benchmarks
isolados nem melhoria causal em produção.

## Migrações e compatibilidade

Antes da implantação, seguir os runbooks específicos e ensaiar a
sequência com backup/restauração no ambiente autorizado:

- [Geração de sessão](../../services/api/src/auth/SESSION-GENERATION.md): drenar
  autenticação antiga. Refresh legado exige nova autenticação; não promover a
  geração de tokens existentes. Rollback do binário antigo reabre a falha.
- [Ledger de projeções](../runbooks/projection-application-ledger.md): parar
  consumidores antigos, registrar as assinaturas e consumir o backlog pelo
  caminho aditivo ensaiado. Reconstrução histórica exige manutenção própria.
  Misturar runner por cursor antigo com ledger novo pode reaplicar efeitos.
  Corrigir adiante; não fazer downgrade cego.
- [Uploads](../../services/api/src/media/UPLOAD-SECURITY.md): bucket deve ser
  privado e Worker deve negar quarentena. Emissores antigos precisam sair; URLs
  antigas devem expirar. Lifecycle de `pending/`, assinatura S3 e limpeza
  exigem prova no R2 real. Objetos confirmados não são apagados por suposição.
- [Busca e escala](../runbooks/backend-scale-diagnostics.md): colunas STORED
  reescrevem quatro tabelas, com limites de lock/statement. Medir cardinalidade
  antes do rollout e tratar timeout como migração não concluída.
- [Sinapse](../runbooks/sinapse-evidence-and-budgets.md): aplicar reparo de
  permissões de conversas com anexos e validade/proveniência de memória. Reparo
  de autorização não apaga mensagens derivadas nem arquivos do provedor.
- Feedback conserva votos legados; novas chaves permitem correção idempotente
  por pessoa/afirmação. Passagem de turno é um recibo interno com retenção e
  isolamento próprios; recebimento não quita, conclui ou muda a fila de origem.

No fechamento local de `64aa30af`, nenhuma dessas migrações havia sido aplicada
à produção. A prova de conta nova e os testes de concorrência usam bancos
descartáveis com as migrações atuais. O resultado da publicação autorizada
posteriormente deve ser consultado nos recibos da implantação.

## Distribuição e aprovações reais

O desktop valida manifesto, assinatura, hash, canal, arquitetura, expiração e
antirreplay offline. Atualização automática não está ativada; certificados e
instaladores de produção não foram inventados. O bloqueio de impressão em
submissão/incerta e o rollback com compatibilidade de schema devem permanecer
antes da troca de versão. O recibo de Windows não certifica Mac ou iOS.

O catálogo de ajuda possui ferramenta de revisão, mas zero páginas aprovadas
por responsável de domínio nesta execução. Feedback não autoriza treinamento.
Reconciliação de custo não busca fatura nem inventa uma alocação organizacional.
Ensaios de voz usam doubles: nenhum microfone ou provedor pago foi acionado.
O briefing fotográfico não gera ou publica imagens de pratos sem referência.

Windows, Mac Intel e iOS são os alvos informados; o dono pediu otimização sem
depender dos modelos. A implementação respeita capacidades/redução de movimento
e inclui retomada móvel, mas bateria, GPU, impressora/gaveta e suspensão real
dos aparelhos continuam sem recibo físico. Nenhuma pergunta adicional sobre
modelos é necessária para concluir as alterações locais.
