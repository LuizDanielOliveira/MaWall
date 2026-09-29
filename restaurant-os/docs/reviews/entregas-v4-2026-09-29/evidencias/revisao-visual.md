# Revisão visual do portal V4

Revisão feita sobre JPGs do Chromium, abertos e inspecionados. São dados
sintéticos: não certificam aparelho, leitor de tela, GPS ou aplicativo externo.

## Comparação pareada da tarefa comum em 360×800

Foram inspecionadas as capturas `antes/81-primeira-dobra-v3-claro-360.jpg` e
`antes/82-primeira-dobra-v3-escuro-360.jpg`, pareadas com
`depois-amostra-final/07-primeira-dobra-v3-claro-360.jpg` e
`depois-amostra-final/08-primeira-dobra-v3-escuro-360.jpg`.

| Dado medido no mesmo cenário | Antes | Depois |
| --- | ---: | ---: |
| Fonte do endereço | 18 px | 24 px |
| Borda inferior do endereço | y=440 px | y=268 px |
| Borda inferior de Navegar | y=529 px | y=384 px |
| Borda inferior de Concluir entrega | y=786 px | y=607 px |
| Início da navegação inferior nova | — | y=728 px |
| Overflow horizontal medido | 0 px | 0 px |

O endereço agora é o título e quebra em duas linhas completas, incluindo o
apartamento. Nome e bairro têm escala de apoio. Navegar, Ligar e Copiar estão
na mesma fileira; recebimento, declaração e botão de conclusão continuam
visíveis antes da navegação inferior. O CTA termina 121 px acima dela. Os
temas preservam a mesma composição, com texto e estado distinguíveis nesta
inspeção; isso não substitui a medição completa de contraste/reflow.

## Amostras de atendimento, retorno e ajustes

Também foram inspecionadas `depois-amostra-final/04-codigo-v4-escuro-360.jpg`,
`05-retorno-v4-localizado-claro-360.jpg` e `02-ajustes-v4-escuro-360.jpg`, além
das versões claras da primeira amostra em `depois-amostra/`.

O atendimento DUE real mostra saldo de R$70, nota de R$100, troco de R$30 e
código no mesmo cartão, com edição progressiva de recebimento. O submit desse
formulário extenso requer rolagem em 360×800; não se afirma que tudo cabe na
primeira dobra. O retorno localizado mostra endereço completo da filial,
Navegar/Copiar e Cheguei à loja. Resumo financeiro ausente continua descrito
como indisponível. Ajustes separa o aplicativo preferido do consentimento de
posição e descreve o limite de permanência da página aberta.

## Defeitos encontrados e corrigidos

1. A primeira amostra mantinha 18 px no endereço: um seletor antigo mais
   específico vencia a regra V4. Corrigido para o papel de destino de 24–28 px.
2. Navegação, pagamento e progresso tinham espaços redundantes. A composição
   foi compactada, mantendo alvos de 56 px e informações completas. O passe
   posterior está em `testes/portal-visual-fix.tap` (108/108 + TypeScript).
3. Na segunda amostra, Cheguei ainda aparecia como pílula grande: o seletor
   pressupunha parentesco DOM incorreto. Corrigido para filho direto do
   cartão. O passe CSS/refinamento está em `testes/portal-stamp-css.tap`
   (23/23). A imagem dessa correção específica ainda deve ser revisada na
   matriz seguinte; não foi atribuída retroativamente à amostra anterior.

Textos extensos, 320/430 px, paisagem, texto ampliado, alto contraste e
movimento ainda aguardavam a matriz no checkpoint acima; os resultados
posteriores estão abaixo. Teclado virtual, autofill e roundtrip
real em aplicativos permanecem fora da prova disponível aqui.

## Reflow e alto contraste: revisão posterior

O conjunto `depois/resultados.json` contém 112 capturas em 360/390 px, dois
temas, sem overflow horizontal, corte detectado, erro de runtime ou controle
sem nome. A primeira matriz ampliada, `reflow/resultados.json`, encontrou
oito falhas a 200%: Ajustes excedia 320/430 px em 114/5 px, código excedia
320 px em 17 px e texto longo excedia 320 px em 1 px, nos dois temas.

O diagnóstico por limites DOM identificou o switch de posição em flex sem
quebra, mínimos intrínsecos na grade de fatos, o piso de 8.5rem herdado pelo
submit do código e colunas de navegação dimensionadas em rem sem quebra.
Esses pontos passaram a ceder e quebrar linha. Nenhuma fonte foi reduzida e
nenhum overflow global foi ocultado. O passe focal em `reflow-fix/` zerou os
overflows, mas a inspeção abaixo da dobra em `reflow-details-final/` revelou
que os rótulos do rodapé ainda ficavam excessivamente fragmentados a 200%.
Por isso, em largura efetiva inferior a 15rem, o rodapé passa a uma lista no
fluxo do documento, com os três nomes completos e alvos preservados.

`reflow-approved/resultados.json` é a rodada final íntegra: **72/72**
combinações de Ajustes, código, primeira dobra e textos longos, 320/430 px e
844×390, claro/escuro, texto 100/130/200%. Todos os cenários terminaram com
zero overflow, cortes detectados, erros e controles sem nome. O mínimo
tipográfico medido acompanha a preferência: 14/18.375/28 px. O build
registrado na abertura (`2026-09-29T10:06:47.951Z`) continuava com o mesmo
mtime ao final; o SHA-256 de `courier.html` ao terminar era
`17f118f7fcfe9aac2273394f404266084baaf57da9c3c851bb0c291ccd10d642`.
`reflow-final/` é uma rodada intermediária que coincidiu com a última troca
de CSS; não é usada como aceite. Os resultados anteriores com falhas foram
preservados.

Imagens efetivamente abertas nesta revisão: `reflow-approved/55-textos-longos-claro-320.jpg`,
`reflow-approved/72-textos-longos-escuro-844-texto200.jpg`,
`reflow-details-approved/02-ajustes-v4-escuro-320-texto200.jpg` e
`reflow-navigation/01-ajustes-v4-escuro-320-texto200.jpg`. O endereço extenso
preserva número e apartamento em linhas completas; o switch fica dentro do
cartão; a navegação ampliada mantém Agora/Corridas/Ajustes inteiros. As
capturas de detalhe usam os mesmos dados e preferências, com
`scrollIntoView({block: 'center'})` no título de posição, campo de código ou
`.crun-nav` antes do screenshot. Elas complementam as medições do documento
inteiro e não prometem que uma tarefa longa caiba na primeira dobra.

`forced-colors-final/resultados.json` tem **8/8** cenários a 360 px, nos dois
temas, sem corte/overflow, cartões sem contorno ou escolha indistinta. A
imagem `04-codigo-v4-escuro-360-alto-contraste.jpg` foi inspecionada: endereço,
valor, chegada, campo e aba selecionada mantêm bordas/texto distinguíveis.
Ela também confirma a correção da chegada compacta mencionada acima.

Comandos reproduzíveis a partir de `restaurant-os`:

```powershell
node scripts/capture-courier-portal.mjs --only=ajustes-v4,codigo-v4,primeira-dobra-v3,textos-longos --widths=320,430,landscape --themes=light,dark --text=1,1.3,2 --api-prefix=/api/public/v1 --out=docs/reviews/entregas-v4-2026-09-29/evidencias/reflow-approved
node scripts/capture-courier-portal.mjs --only=ajustes-v4,codigo-v4,primeira-dobra-v3,textos-longos --widths=360 --themes=light,dark --forced-colors --api-prefix=/api/public/v1 --out=docs/reviews/entregas-v4-2026-09-29/evidencias/forced-colors-final
```

Após essas rodadas, o capturador passou a fixar automaticamente uma cópia do
dist e aceita `--dist=...`; `snapshot-smoke/` verificou os dois temas nessa
implementação. Isso evita que builds concorrentes troquem CSS/JS no meio da
matriz. Não se atribui esse mecanismo às rodadas anteriores. A ampliação de
texto foi feita com `Page.setFontSizes`; não equivale a afirmar que houve
zoom real do navegador ou teste em aparelho.

## Movimento e continuidade

`motion-final/resultados.json` compara a mesma conclusão de A com movimento
normal/reduzido, claro/escuro, a 360×800. Os quatro cenários receberam a mesma
resposta, mostraram B e o mesmo anúncio curto de entrega registrada, com
iguais ações e geometria, sem erros. A imagem reduzida clara
`03-concluir-a-movimento-reduzido-claro-360.jpg` foi aberta: o próximo destino
fica operável e A permanece consultável, sem tela de Continuar.

```powershell
node scripts/capture-courier-portal.mjs --only=concluir-a-com-movimento,concluir-a-movimento-reduzido --widths=360 --themes=light,dark --api-prefix=/api/public/v1 --out=docs/reviews/entregas-v4-2026-09-29/evidencias/motion-final
```

O teste montado `V4-CMD12` de `completion.test.ts` suspende frames e cancela
animação sem impedir o comando autorizado. `refinamento.test.ts` verifica
duração limitada, redução de movimento e ausência de espera por eventos de
animação nas transições de negócio. Os TAPs 384 e o passe focal final de
28/28 em `testes/portal-reflow-final.tap` delimitam essa prova.

## Contraste e percurso no navegador

`menu-courier-only-quality.json` registra os dois percursos originais do gate
do menu, adaptados à conclusão única: claro e escuro, 390×844, Chromium. Ambos
passaram com 10 gestos (baseline: 11) e dois campos digitados. O código errado
é recusado; preencher seis dígitos não envia; um submit correto verifica e
conclui. Chegada à loja, Corridas e Ajustes são exercitados em seguida.

A sonda original de CSS e geometria não encontrou texto abaixo do contraste
exigido, contraste não mensurável, controles mortos ou cobertos, alvos
destrutivos pequenos nem CTA obrigatório inacessível na dobra avaliada. Os
limites e a baseline não foram reduzidos ou regravados. Esse resultado,
junto à inspeção pareada acima, cobre a hierarquia e os estados nos dois
temas; não certifica leitor de tela, todos os estados de pagamento ou reflow
em todas as dimensões.

Comando reproduzível, a partir de `restaurant-os`, com Node 22.23.2 e um
`apps/menu/dist/courier.html` compilado:

```powershell
node scripts/check-courier-browser-quality.mjs --report=docs/reviews/entregas-v4-2026-09-29/evidencias/menu-courier-only-quality.json
```

O helper importa `auditJourney`, `surfaceProbe` por seu percurso original e
`auditRatchet` do gate existente; fixa uma cópia do artefato, registra seu
SHA-256, não compila e não escreve baseline. O relatório completo inicial do
menu, `menu-courier-quality.json`, ficou bloqueado por
`MENU_BROWSER_BUILD_MISSING` porque a cópia disponível continha só o portal.
O passe isolado não transforma esse bloqueio em aprovação de storefront ou
PUB03. A execução bem-sucedida usou o helper versionado, após sua promoção
do protótipo temporário.

Depois de todas as correções de reflow, o helper foi executado novamente com
saída em `menu-courier-final-quality.json`: ambos os temas passaram outra vez
com 10 gestos, dois campos e zero falhas de contraste, mensuração, alvo,
cobertura ou acesso ao CTA. Esse segundo passe fecha a geometria do CSS
final; o primeiro relatório permanece como checkpoint anterior.

## Zoom visual, deslocamento e edição

`zoom-visual-final/resultados.json` acrescenta **16 cenários** de zoom visual
200% em 320 px e paisagem, quatro estados e dois temas. O capturador fixa o
artefato e usa `Emulation.setPageScaleFactor=2`; todos confirmam
`visualViewport.scale=2`, largura visual de 160/422 px e zero erro de runtime
ou overflow no layout. Isso amplia e permite deslocar a janela visível; não
é reflow de texto e não foi descrito como zoom desktop Ctrl+.

```powershell
node scripts/capture-courier-portal.mjs --only=ajustes-v4,codigo-v4,primeira-dobra-v3,textos-longos --widths=320,landscape --themes=light,dark --zoom=2 --api-prefix=/api/public/v1 --out=docs/reviews/entregas-v4-2026-09-29/evidencias/zoom-visual-final
```

`zoom-scroll-keyboard/resultados.json` verifica quatro interações adicionais
em 320 px, claro/escuro: o gesto CDP de scroll com origem mouse deslocou a
janela visual para x75/y250. Nos casos de código, foco no input real e
`Input.insertText('123456')` preservaram os seis dígitos, sem envio automático;
a barra passou a `position: static`, e a janela acompanhou o campo em x80/y320.
A imagem `04-codigo-v4-escuro-320.jpg` foi inspecionada: campo com caret e
submit continuam alcançáveis no documento ampliado. O recorte lateral é a
janela de magnificação com deslocamento, não truncamento do conteúdo.

O helper temporário usou a mesma matriz, adicionando estes comandos antes
das medições (sem modificar o produto):

```js
await page.send('Input.synthesizeScrollGesture', {
  x: 130, y: 180, xDistance: -75, yDistance: -250,
  gestureSourceType: 'mouse', speed: 400,
});
// Nos casos de código, foco DOM + scrollIntoView no input real, depois:
await page.send('Input.insertText', { text: '123456' });
```

O ensaio anterior `zoom-interactions/`, com origem touch, não deslocou a
janela: permanece diagnóstico e não é usado para alegar gesto touch físico.
A prova local cobre reflow por tamanho/texto e zoom visual com scroll/edição.
Zoom desktop Ctrl+, teclado virtual e toque real não foram certificados.
