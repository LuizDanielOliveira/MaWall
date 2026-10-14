# Feedback, regressão e decisão de treinamento

O voto corrigível continua ligado a decisão/claim e autor, sem duplicar retries.
A nova leitura interna `GET /v1/assistant/feedback/review-queue?sinceDays=7`
exige `report.view` **e** `settings.manage`, tenant e filial atuais. Ela agrega
até 1.000 votos atualmente rejeitados criados na janela de 1–30 dias, informa
truncamento, quantidade de autores conhecidos distintos e sinais sem autoria.
Cada tema mostra até dez referências. Notas, respostas, texto de claim e
identificadores de autores não saem na fila; consultar conteúdo original exige
seu próprio caminho autorizado. Permissão de triagem não concede acesso a uma
conversa privada nem acesso às fontes dela.

A janela usa a criação do voto; uma revisão recente de voto antigo não o
transporta artificialmente para esta amostra. Categorias são as seis da UI e
`UNSPECIFIED` para legados. Quem responde não representa todos os usuários;
volume e aceitação não demonstram precisão ou efeito causal.

## Da ocorrência ao caso reproduzível

1. Responsável de domínio abre a origem pelo fluxo autorizado e reproduz a
   falha. Registra a referência do sinal, sem copiar dados pessoais para Git.
2. Cria fixture sintética ou consentida/sanitizada com `id`, entrada e objeto
   `expected` não vazio. Registra origem, autorização, data e grupo de origem
   por digest; paráfrases da mesma ocorrência ficam no mesmo grupo.
3. Liga a correção a um recibo de regressão que contenha
   `results: [{id, passed, fixtureSha256}]`. O hash é do arquivo exato executado;
   não adicionar `passed: true` manualmente para preencher uma lacuna.
4. Uma pessoa revisa pertinência, sanitização e resultado esperado. O manifesto
   guarda a referência do revisor e a data; não autentica essa declaração.
5. Execute `pnpm --filter api ai:curation:check --manifest=caminho/manifesto.json`.
   Caminhos são relativos a `services/api`, inclusive referências. O schema
   estrito fica em `src/core-ai/evals/curation-manifest.ts`. O comando lê arquivos
   locais, verifica hashes, vínculos, resultado esperado e splits; não altera
   catálogo de testes, banco ou provider.

O verificador rejeita casos pendentes, hash alterado, regressão sem vínculo ao
fixture, falta de expected outcome, mistura do mesmo grupo/conteúdo em splits
e holdout anterior ao corte temporal. A comparação de conteúdo é exata: revisão
humana ainda precisa detectar duplicatas semânticas e dados pessoais.

## Proposta condicional 6

Ferramentas, recuperação e prompts são a primeira linha de melhoria. Não há
evidência nesta tarefa de que treinamento pago resolveria uma classe residual
melhor. Portanto, nenhum treinamento ou exportação para provider foi iniciado.

Se uma avaliação futura demonstrar esse caso, `purpose: training-readiness`
exige referências com hash das alternativas avaliadas, grupos separados de
treino/validação/holdout temporal e referências de proposta de orçamento e
rollback. Mesmo sem bloqueios, a saída é `READY_FOR_INDEPENDENT_REVIEW`, com
`trainingAuthorized: false` e `deploymentAuthorized: false`. A decisão ainda
depende da prova de ganho/custo no holdout e de autorização externa ao manifesto.
Ausência de fine-tuning não é defeito. Votos nunca viram treino automaticamente.

Testes desta implementação usam fixtures sintéticas; não houve triagem humana
de ocorrências reais, validação de ganho de modelo ou designação de um responsável
operacional para a fila.
