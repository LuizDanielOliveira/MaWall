# Execucao Agency Agents

Escopo autorizado: 19 correcoes, todas as 50 propostas e motion/plataformas adicionados pelo usuario. O inventario vivo esta em [execution.json](execution.json); cada item conserva o aceite original. Este documento nao declara o trabalho concluido.

A [tabela das 50 evoluções](status.md) reúne o estado local e os limites de cada
proposta. Código e provas locais estão separados das dependências de produção,
conteúdo revisado, fatura, assinatura, provedor e aparelhos físicos.

Base: `d257526894e2c066858a0f19badd354ea94e02d3`; branch `codex/agency-evolution-20261013`. Checkout original preservado. Evidencia nova em `artifacts/agency-evolution/`; a auditoria original e baseline imutavel.

Nao usar “validado local” como homologacao de producao, provedor, pesquisa humana ou dispositivo real. Treinamento pago, certificados de assinatura, equipamentos fisicos e estudos consentidos exigem seus respectivos insumos. Nao criar numeros, estudos, fotos de pratos ou provas de hardware para preencher o inventario.

`pnpm evolution:evidence` valida a presença dos 19 achados e das 50 propostas,
exige arquivos para itens declarados validados e gera hashes dos recibos e dos
arquivos de código/documentação observados em `restaurant-os/`. Também compara
a coleta anterior para mostrar alterações, remoções e deriva. Arquivos `.env`,
dependências e saídas geradas não integram o hash de fonte; caminhos fora do
checkout são recusados, inclusive por links/junctions. O JSON fica em
`artifacts/agency-evolution/evidence-inventory.json`.

Esse comando **não reexecuta nem atesta testes**: um log antigo não passa a ter
sido produzido pelo código atual só porque foi inventariado. A atestação de
liberação continua sendo `gate:attest`, sobre commit exato, árvore limpa e os
gates obrigatórios. Recibos locais e screenshots continuam locais e preservados.

No Windows, `check:workflow-lint` também aceita o runner WSL explícito:
`WORKFLOW_LINT_WSL=Ubuntu` e `WSL_ACTIONLINT_BIN` apontando para o executável
Linux já instalado. Ele valida a versão fixada e ShellCheck, mantém prazo
finito e nunca instala ferramentas automaticamente. Docker é outra opção
existente. Nenhuma dessas rotas dispara GitHub Actions.

Hardware informado pelo dono em 13/10/2026: Windows, Mac Intel e iOS. O dono
pediu otimização para esses sistemas sem depender de modelos/versões; nenhuma
pergunta de hardware permanece necessária. Apple Silicon e Android permanecem
sem aparelho confirmado. Emulação WebKit no Windows não comprova Safari/iOS físico.

## Ordem de integracao

1. Auth e event store: geracao de sessao, lock ordering, ledger de aplicacao e estornos; provas PostgreSQL com interleavings reais.
2. Fronteiras de IA e midia, catalogo vendavel e funil; regressoes de permissao, lease, comparacoes e quotas.
3. UX/teclado, mapas, motion central e matrices de navegadores; sem mascarar divergencia alterando baseline.
4. Novas capacidades de produto/IA, observabilidade, operacao, suporte e distribuicao com gates proporcionais e dependencias explicitas.
5. Revisao cruzada, gates locais e recibos de evidencia ligados ao codigo final. Publicacao nao foi executada por esta implementacao.
