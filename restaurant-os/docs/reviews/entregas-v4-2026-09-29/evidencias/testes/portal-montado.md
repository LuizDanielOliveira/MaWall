# Portal V4 — checkpoint de comportamento local

Em 29/09/2026, 06:28 BRT, no checkout `C:/Users/Luiz/Documents/GitHub/MaWall`,
branch `codex/portal-v4-20260929`, base documental `524931e1`, com alterações
de implementação ainda sem commit, executou-se no diretório `apps/menu`:

```powershell
& 'C:\Users\Luiz\.mawall-toolchain\node-v22.23.2-win-x64\node.exe' --test ./src/courier/*.test.ts
& 'C:\Users\Luiz\.mawall-toolchain\node-v22.23.2-win-x64\node.exe' node_modules/typescript/bin/tsc --noEmit
```

Resultado: **382 testes passaram; zero falhas, ignorados ou cancelados**, em
8.72 s. O TypeScript terminou com código 0, sem diagnósticos. O TAP integral
está em [courier-382.tap](courier-382.tap). Antes disso, o grupo focado de
renderização, navegação, storage, CSS, refinamento, recebimento, ocorrências e
composição V4 passou 120/120.

Este checkpoint contém testes puros e o portal montado em JSDOM com a API
sintética. Cobre DOM real, eventos, envelopes exatos, leitura concorrente,
campos, foco e recursos simulados. Não prova teclado virtual, autofill do
sistema, leitor de tela, toque em aparelho, GPS real, aplicativo externo
instalado, contraste medido no navegador, servidor concorrente ou produção.

O teste adicional que preserva a âncora durante a ativação nativa de Navegar e
revisões posteriores do ciclo de descarte foram acrescentados depois deste
checkpoint. Seus resultados devem ser registrados separadamente; o número
382 não certifica alterações posteriores. As capturas antes/depois e as
medições de desempenho também têm registros próprios.

Após o congelamento das fontes do coordenador e da interface, a mesma suíte
foi executada novamente: **384/384 passaram em 10.43 s**, sem falha, cancelado
ou ignorado. O resultado integral em [courier-final.tap](courier-final.tap)
inclui a preservação da âncora de navegação e a recusa de repovoamento por
callback após descarte. O responsável pelo coordenador também executou
TypeScript sem diagnósticos e 133 testes focados antes deste passe completo.
Essa rodada final é a evidência vinculada aos critérios locais UX/NAV.

A primeira amostra visual encontrou uma regra antiga mais específica que
mantinha o endereço em 18 px, além de espaços que afastavam o código. Após
corrigir essa cascata e compactar navegação, progresso e recebimento, o grupo
de renderização/CSS/refinamento/recebimento/ocorrências/composição passou
**108/108**, e o TypeScript passou novamente. O TAP está em
[portal-visual-fix.tap](portal-visual-fix.tap). O teste financeiro agora também
confere o texto visível da nota e do troco quando o campo de edição está no
detalhe progressivo; o envelope continua igual. Essas mudanças posteriores
são cobertas por esse passe, não atribuídas retroativamente ao TAP384.

Em `criterios.json`, os caminhos de código e TAP são relativos a
`restaurant-os`. `passed` nos cenários aqui cobertos significa aprovação do
contrato local explicitado na nota, sem promover evidência sintética a prova
de campo. Critérios que exigem percepção visual permanecem pendentes até a
revisão das capturas; os que combinam cobertura local com prova física
indisponível permanecem bloqueados com a parte já coberta descrita.

A matriz do navegador a 200% revelou mínimos intrínsecos e colunas rígidas
que não apareciam nos testes DOM. Após corrigir flex/grid, submit e navegação
ampliada, o passe final de CSS/refinamento/composição executou **28/28** em
4.67 s, registrado em [portal-reflow-final.tap](portal-reflow-final.tap).
`reflow-approved/resultados.json`, na pasta de evidências acima, registra as
72 combinações finais sem overflow/cortes/erros/controles sem nome. O relato
visual preserva as falhas originais e explica cada correção; esse passe não
é atribuído retroativamente ao TAP384.
