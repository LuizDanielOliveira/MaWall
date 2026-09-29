# Segurança no fechamento da V4

A revisão final usa o código da branch `codex/portal-v4-20260929` e identifica
separadamente os artefatos compilados: web `3935f6a9`, menu `73bcc5fb`.
Não é uma auditoria autenticada de produção nem aprovação de desempenho.

## Verificações locais

O [manifesto inicial](manifest.json) conserva os comandos e os logs de CSP,
exposição de segredos nos dois frontends, isolamento da vitrine, isolamento
estrutural de tenant, escopo das consultas e MFA. As seis verificações passaram.
O MFA exercita geração, verificação, replay e URI. O scanner de frontend não
encontrou os padrões de credenciais proibidas nos artefatos. Os índices,
manifestos e dependências permaneceram idênticos durante essa execução.

O primeiro preflight recusou a execução porque o helper comparava o índice
da vitrine ao hash de `courier.html`. A correção verificou os 21 arquivos pelo
manifesto congelado; nenhum build mudou. A tentativa está em
[preflight-first-attempt.json](preflight-first-attempt.json).

A [confirmação no Node 22.23.3](runtime-confirmation/manifest.json) passou
as mesmas seis verificações e o audit de dependências: **7/7 comandos**,
zero advisories na resposta recebida e identidades dos artefatos e arquivos
de dependências estáveis. O runtime usado informou Undici 6.28.1. O helper
dessa rodada conserva os comandos do anterior, alterando apenas a versão
exigida para 22.23.3 e o diretório de saída para `runtime-confirmation`.

## Dependências

O [audit inicial](dependency-audit.log) reprovou por duas vulnerabilidades
moderadas, sem altas ou críticas. O lockfile e os manifestos eram idênticos
aos da main `ccd7f6d1`; os avisos não foram introduzidos pelo redesign.

- `undici` 7.29.0: erro não tratado durante descompressão WebSocket pode
  derrubar o processo. A correção da mesma linha é 7.29.1.
  [Advisory GHSA-3wwx-pv8p-q78v](https://github.com/advisories/GHSA-3wwx-pv8p-q78v).
- `multer` 2.3.0: gravações órfãs em uploads abortados podem esgotar recursos.
  A versão corrigida é 2.4.0.
  [Advisory GHSA-3pph-fpjx-jg34](https://github.com/advisories/GHSA-3pph-fpjx-jg34).

As versões, instalação, audit posterior e testes dos consumidores ficam na
[pasta de correção](dependency-fix/README.md). O resultado inicial reprovado é preservado; a
correção não adiciona exceções nem eleva o nível mínimo de severidade.

Sob Node 22.23.3, passaram a instalação congelada, o build da API, seis suítes
dos consumidores Nest/OpenAI/mídia (66 testes), o preflight de homologação
(25 testes) e o Watchdog (183 unitários e quatro de runtime). São verificações
proporcionais à atualização; não uma repetição da integração completa com banco.

O diagnóstico também identificou `process.versions.undici = 6.28.0` dentro do
Node 22.23.2. O override npm não troca essa cópia. A atualização de runtime
adota Node 22.23.3, que inclui Undici 6.28.1 segundo as
[notas oficiais da versão](https://nodejs.org/en/blog/release/v22.23.3).
Pins ativos, checksums e validações têm evidência própria; as versões antigas
registradas nos ensaios de desempenho continuam históricas, sem reatribuição.
A [prova do runtime](../../seguranca/node-22.23.3/README.md) registra 129 contratos
aprovados, contrato de deploy aprovado, lint local dos quatro workflows e
execução da imagem Docker oficial confirmando as versões corrigidas.

O usuário informou que GitHub Actions não está disponível. A integração usa
as provas locais registradas; não exige uma execução remota nem aciona um
workflow manual. A configuração existente de CI não foi desabilitada.

## Análise estática

O [primeiro manifesto Semgrep](semgrep-manifest.json) registra a mesma imagem
pinada, as seis regras e as fixtures do workflow obrigatório. A execução foi
local, sem rede ou envio de código. A fixture positiva comprovou as seis
regras e a negativa teve zero achados.

A primeira varredura do repositório encontrou três ocorrências, sem erros de
parser: construção de fixture DOM por `innerHTML` e duas avaliações dinâmicas
em teste/helper de evidência. Essa rodada permanece reprovada. A correção e
a confirmação têm registros próprios; nenhum desses achados foi suprimido
por regra ou comentário de exceção.

A [varredura final](semgrep-final-retry/manifest.json) passou em 29/09/2026
às 18:38:41 UTC: **3.540 arquivos, zero achados, zero erros**, saída 0.
Os fingerprints de 4.011 arquivos de código/configuração ficaram idênticos
antes/depois, incluindo as alterações ainda não commitadas. As fixtures foram
reutilizadas somente após comprovar igualdade dos bytes, regras e imagem.
A tentativa intermediária em `semgrep-confirmation` permanece inconclusiva
por timeout em uma regra/arquivo. A confirmação integral repetiu o mesmo
comando, imagem, regras e limites, sem exclusão ou aumento de timeout.

O scanner local de seis regras não substitui CodeQL, análise de regras
remotas, pentest ou a comprovação do serviço publicado. A revisão de padrões
nos arquivos de evidência tem resultado separado em
`../evidence-pattern-review.json` e também conserva esse limite.
