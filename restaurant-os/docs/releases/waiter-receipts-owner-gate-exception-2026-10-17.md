# Declaração do garçom e conferência do caixa — exceção do gate

Em 17/10/2026, o dono autorizou expressamente interromper o restante do gate e
prosseguir com o merge: “eu confio em voce, pode pular o resto do gate!”. A
autorização de merge na `main` já havia sido dada na mesma conversa. Esta é a
exceção prevista em **Emergência** no `CONTRIBUTING.md`, registrada sem alterar
os hooks, os critérios do gate ou as regras para futuras publicações.

Código implementado e testado: `ea9e0d50be1ed24a10cdf7adbe916e439d92dc35`, sobre
a `main` `9bdeb94732db44360e2a4360411de801e59610d4`. O fluxo permite ao garçom
declarar dinheiro recebido, mantendo a confirmação financeira e o fechamento
sob responsabilidade do caixa.

Validações concluídas antes da exceção:

- Integrações HTTP/kernel: 9 cenários aprovados; concorrência com PostgreSQL:
  11 cenários aprovados, incluindo idempotência, reserva, rollback e Pix.
- Testes dirigidos de interface, SDK, autorização, mesas, retenção e realtime
  aprovados; compilação de tipos e lint dos arquivos alterados aprovados.
- Jornada no Chromium em português/inglês, celular/desktop, com passagem
  adicional no tema escuro: 51 capturas. O backend dessa jornada é simulado;
  a persistência financeira é coberta pelas integrações com PostgreSQL.
- Build final após a correção de conflitos HTTP 409 aprovado, assim como os
  limites existentes do frontend: entrada 164,95/165 KiB, maior chunk de
  entregas 399,99/400 KiB e CSS global 64,92/70 KiB. Não houve aumento de limites.
- Prévia oficial de segurança aprovada: Semgrep sem achados/erros e TruffleHog
  aprovado no intervalo da alteração.

O gate formal foi iniciado com a árvore limpa, mas interrompido por essa ordem.
Na interrupção, 28 etapas estavam aprovadas, duas haviam falhado pela mesma
ausência de `BillReceiptDeclaration.amountCents` no catálogo de recuperação,
o build da API foi interrompido e 22 etapas ficaram pendentes. Esse achado foi
corrigido no catálogo: os dois testes de equivalência passaram e a cobertura
de recuperação confirmou 51 tabelas e 132 colunas, sem lacuna no schema. O
restante do gate não foi retomado.
Não há atestação PASS das 53 etapas para esta entrega; as etapas não concluídas
continuam sem validação formal. A auditoria da `main` poderá apontar este merge
como `SEM_ATESTACAO`, e este registro não pretende substituir uma atestação.

O merge também não comprova deploy em produção. O Railway permanece dependente
da regularização da conta e da publicação do último commit da `main`. A migração
de declarações é aplicada pelo pre-deploy configurado da API.
