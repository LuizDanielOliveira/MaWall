# Revisão pré-merge das correções de segurança — 25/10/2026

Base revisada: `86339bafdb813ed5f08fae931a0186216dd61031`, igual à `origin/main` consultada antes dos commits. Branch de trabalho: `codex/security-hardening-20261025`.

O proprietário solicitou revisão, commit do trabalho validado, PR para `main` e merge condicionado à segurança. A revisão usou três frentes (backend, frontend e operação) e revisão cruzada da correção de autenticação. Este documento registra o estado antes da atestação formal; não declara publicação nem uma garantia de ausência de vulnerabilidades.

## Achados corrigidos durante a revisão

### Identidade reaplicada por transição visual atrasada

O login e o MFA conferiam geração e intenção de logout antes de agendar `document.startViewTransition`, mas o callback posterior aplicava usuário e token sem repetir a guarda. Um logout entre esses dois momentos podia ser seguido pela reaplicação da identidade antiga. Um login mais novo também podia ser sobrescrito.

Os dois callbacks agora revalidam geração e epoch e consultam o marcador de logout sincronamente, antes de aplicar a identidade. O caso não depende de o navegador já ter entregue o evento de armazenamento da outra aba. A correção mantém o comportamento de um callback legítimo.

Prova local com o Provider real e callback visual adiado: seis casos falharam antes e passaram depois (login/MFA × logout local, logout de outra aba com evento atrasado e login mais novo). As três suítes focadas totalizaram 61 testes aprovados; typecheck web e lint do arquivo alterado também passaram. Uma segunda frente revisou a correção sem encontrar bloqueador concreto. A prova trata o estado local, não promete revogação remota quando HTTP falha ou sincronização entre abas sem armazenamento compartilhado.

### Runtime antigo no builder Mac

O builder separado ainda fixava uma imagem `node:22-bookworm` cujo digest continha Node 22.23.3. Manifestos e configurações do registry oficial foram consultados sem baixar camadas nem executar o build Mac. O padrão passou para a mesma variante completa, `node:22.23.4-bookworm@sha256:63538dfe497cc29dfafdda25ada09b46db68a3f4cc205abf1f5d6bf0913f3384`; Node 22.23.4 foi confirmado nas quatro plataformas da imagem.

O contrato existente vincula a imagem ao runtime do workspace e ao digest verificado. A regressão falhou antes; as suítes de package e release-policy passaram depois com 47 testes, sem skips. README e comentário do script foram atualizados. Isso não equivale a build, assinatura, notarização ou homologação macOS.

## Escopo dos commits

- **Portabilidade Windows:** inventário desktop preservando LF/CRLF, suas regressões, normalização de leitura em sete contratos textuais e pin LF da rastreabilidade gerada. As assertions e regras de produto permanecem iguais; essas correções permitem executar o gate neste clone.
- **Segurança e runtime:** controles de HTTPS/DNS/TLS, corpo e prazo limitados, expiração de sessão provisória, logout, retenção no navegador, cache de observabilidade, guardas locais, versões e locks, imagens e contratos correspondentes. Os workflows só mudam os pins Node; os hashes confiáveis acompanham os bytes revisados.
- **Documentação:** instruções de runtime e os relatórios desta sessão, explicitamente históricos. Logs, snapshots, configurações `.env` e backups locais não pertencem aos commits.

Os arquivos gerados de `help-catalog/dist` e a matriz de rastreabilidade foram comparados com os blobs do HEAD; não existe alteração de conteúdo a incluir como funcionalidade.

O aumento de `storeJs` é a exceção expressamente autorizada pelo proprietário: **209.744 → 209.838 bytes (+94, sem margem)**. Os demais limites e o método de medição permanecem iguais. O novo build oficial da vitrine e seus 1.584 testes passaram antes desta revisão; a atestação integral recompila e retesta o candidato final.

## Critério para merge

GitHub Actions está desativado no repositório, conforme a decisão vigente do proprietário e a configuração consultada. O protocolo é o de `CONTRIBUTING.md`: commit atualizado com `origin/main`, árvore limpa, instalação congelada, 53 etapas obrigatórias e faixas formais de segurança através de `gate:attest --commit`, seguidos de `gate:verify-attestation HEAD`.

A atestação PASS versionada em `docs/releases/evidence/gate/` é a prova do sujeito final. Os gates antigos com falhas e seus retestes permanecem como histórico; não são apresentados como uma nova execução integral. O merge deve manter a prova na árvore, usar merge commit ou squash, conferir novamente a base e o head esperado e ser auditado depois. Não se autoriza bypass de hooks, de revisão, de checks ou de falhas da atestação.

As faixas formais de segredo e dependências são independentes dos scanners e da triagem offline anteriores. O intervalo de commits é conferido antes da varredura formal para evitar tratar candidatos reais desconhecidos como fixtures. Não se alteram critérios da lane para obter aprovação.

A primeira execução formal aprovou Semgrep e dependências, mas recusou uma fixture de URL com userinfo em `push.example`: o verificador de segredos recebeu erro de DNS para esse domínio reservado e classificou o resultado como desconhecido. A fixture passou a usar `example.com`, como o outro teste de rejeição de userinfo, mantendo usuário/senha fictícios explícitos e a mesma assertion antes da persistência. Os commits ainda não publicados foram recompostos para corrigir também o intervalo Git; o candidato anterior e seus recibos de falha foram preservados localmente. Nenhuma regra, detector ou critério de aprovação foi excluído. A atestação final precisa executar novamente as faixas formais sobre o candidato corrigido.

## Limites preservados

O transporte usa o primeiro IP público validado, sem tentar outro endereço caso a conexão falhe. HTTPS direto na porta 443, sem redirecionamento nem compressão de transporte, pode exigir adequação de URLs de provedores. Não houve certificação externa de TLS ou de entrega push nesta revisão.

O cache de conclusões é limitado e por processo; um sucesso que nunca seja observado entre polls não pode ser recuperado por ele. Processamento financeiro, recuperação manual, leases e watermarks de execução não foram alterados.

As duas configurações antigas de MFA e duas credenciais cifradas de integração locais continuam dependendo das chaves antigas ou de recadastro controlado. A mudança não remove esses registros. Merge e atestação de código não comprovam o SHA em execução na Railway, restauração de backup, homologação fiscal ou redistribuição do binário desktop.
