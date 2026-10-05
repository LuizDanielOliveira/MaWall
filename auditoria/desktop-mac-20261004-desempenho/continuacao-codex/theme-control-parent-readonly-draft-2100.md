# Tema: assinatura do shell e rascunho minimo de isolamento

2026-10-04 21:00 BRT. Fonte lida no perf3, HEAD
`6cd5888b7ea41b6e5bf2a69159e4ea759c365997`, branch `perf/painel-rodada3`.
AppShell.tsx SHA256
`56912413fb72037eb0b34894991d9e0587a1fcc2d82d15b95f62762232f6c833`.
Nenhuma fonte de produto foi alterada. Nao executei Node, teste, compilacao,
perfil, navegador, pnpm ou comando de release. Rascunho para experimento futuro;
nao e prova de passe e nao foi aplicado nem compilado.

## Conclusao que a fonte permite

**Nao existe setThemePreferenceState urgente no AppShell antes da captura
antiga.** `components/layout/AppShell.tsx:1186-1192` chama
cancelPendingPaletteLoad(), setThemePreferenceAnimated() e setThemeMenuOpen(false).
Cancelamento da paleta escreve apenas paletteLoadState='idle' (`:463-468`).
Esses estados podem exigir render quando paleta/menu estavam abertos; no clique
comum de toggle, ja estao idle/false. Nao ha novo estado de preferencia nesse
trecho. Bailout por valor igual nao prova numero exato de renders sem teste.

`design-system/v2/theme.ts:351` memoriza o desejo/localStorage antes da captura,
sem emitir o evento. A assinatura `useTheme` atualiza preference/resolved em
`:438-441`, em resposta a ros-theme-change. Esse evento e emitido em `:349`
DEPOIS de stamp, dentro do callback nativo (`:339-349`), depois da captura
antiga. Logo, isolar a assinatura do AppShell pode reduzir React junto da
estampa/captura nova; nao explica diretamente o LoAF anterior a requested
nem atribui todo o custo da captura antiga a React.

OperationalDashboard e PAI do shell: `pages/OperationalDashboard.tsx:2303`
renderiza RealtimeAppShell; `:329-331` passa props ao AppShell. AppShell recebe
`children` e os insere em `:2181`. Suspense/SectionSwap sao criados pelo pai
(`:2355-2377`), portanto seu React element permanece identico quando so um
estado interno do AppShell muda. Nao ha prop financeira dependente de
resolvedTheme/themePreference nem callback de tema que escreva estado do
OperationalDashboard. O shell pode renderizar seu proprio chrome amplo; nao
ha base para afirmar que toda a rota operacional rerenderiza por esse hook.
Consumidores independentes de tema em Entregas/Salao continuam sendo legitimos.

## Mapa de dependencias concreto

| Dependencia | Fonte AppShell.tsx / comportamento | Decisao no rascunho |
|---|---|---|
| Hook preference/resolved | :350; so aria/class dos tres botoes do usuario e controle/menu de tema | mover assinatura apenas para esses dois blocos |
| Grupo Claro/Escuro/Sistema do usuario | :1841-1882; origem userButtonRef | manter markup, handlers e origem iguais |
| Anchor, glyph e menu de tema | :2103-2177; origem themeButtonRef | manter markup, handlers e refs iguais |
| Menu aberto e fechamento | :378, :513, :777, :988-1041, :1192 | manter estado/efeito no shell |
| Focus opener da paleta | :498-499 | manter refs e recuperacao no shell |
| Long press 550 ms | :1212-1228; cleanup :1078 | manter timers e supressao de click no shell |
| Context menu / ArrowUp/Down | :2112-2125 | manter handlers sem alteracao |
| Toggle rapido | :1207 usa resolveTheme() na hora, nao closure resolvedTheme | manter leitura desejada atual |
| Origem geometrica | :1195-1198, antes da VT | manter getBoundingClientRect e refs |
| Aplicacao/armazenamento | theme.ts:114-145, :339-351 | nenhuma alteracao |
| System/MQL | initTheme :413-423, useTheme :436-446; main.tsx:31 | manter a assinatura global e o hook existente |
| Desktop | apps/desktop/src/main.cjs:677-681 observa meta theme-color do painel oficial | stamp/meta e bridge intactos |
| Circulo/fallback/epoch/motion | theme.ts e theme-transition.css existentes | nenhuma alteracao, 520 ms preservados |

## Rascunho pequeno por blocos, sem aplicar

A fronteira abaixo fica definida fora de AppShell no MESMO arquivo. Seu render
prop usa os handlers/refs atuais do shell. Nao acrescenta elemento DOM, nao
move overlay/foco, nao cria contexto/provider e nao altera rotas. Quando o hook
recebe tema, apenas essa fronteira executa o markup de controle; o pai nao e
assinante. Quando o shell muda por motivos reais, a closure recebe seu estado
atual normalmente. Nao precisa memo/comparador que congele props operacionais.

```tsx
// Inserir depois de ThemeGlyph, antes de readStoredSections.
function ThemeControlsScope({
  children,
}: {
  children: (theme: ReturnType<typeof useTheme>) => ReactNode;
}) {
  const theme = useTheme();
  return <>{children(theme)}</>;
}

// Retirar SOMENTE esta linha do corpo de AppShell:
// const { resolved: resolvedTheme, preference: themePreference } = useTheme();

// Envolver SOMENTE o bloco existente :1841-1882, sem mudar seu conteudo:
<ThemeControlsScope>
  {({ preference: themePreference }) => (
    /* div.ros-usermenu-theme existente inteiro, incluindo todos os botoes */
  )}
</ThemeControlsScope>

// Envolver SOMENTE o bloco existente :2103-2177, sem mudar seu conteudo:
<ThemeControlsScope>
  {({ resolved: resolvedTheme, preference: themePreference }) => (
    /* div.ros-theme-anchor existente inteiro, incluindo botao e dialog */
  )}
</ThemeControlsScope>
```

Os comentarios de markup no codigo acima sao pontos de insercao explicitos,
nao JSX pronto para compilar. Este rascunho nao permite envolver app-content,
SectionSwap, o user menu inteiro ou o dashboard. Com menu do usuario fechado,
permanece um assinante (anchor); com ele aberto, dois assinantes pequenos.
Antes havia um assinante no shell. Essa duplicacao temporaria pode ter custo;
medir sem assumir beneficio. O desenho preserva a separacao desejo/aplicado:
o glyph/aria continuam no tema aplicado ate o callback emitir o evento.

O arquivo novo `theme-control-scope-6cd-draft.patch` expressa essas mesmas
insercoes como diff pequeno sobre a fonte 6cd. Nao foi aplicado e nao executei
git apply --check ou compilacao. Preserva literalmente os blocos de markup;
a reindentacao pode ser feita na implementacao futura apos revisao. Nao aplicar
automaticamente sobre outra versao do shell sem comparar o blob de origem.

## Provas necessarias antes de candidato real

- Fixture React real com callback VT atrasado: antes de update os controles
  continuam no tema aplicado; depois de update glyph/aria/class mudam. Contar
  render do AppShell com probe de fixture e comparar ao controle, sem exigir
  numero identico entre versoes de React; nao usar commit total de Profiler
  como sinonimo de render do pai, pois commits dos filhos tambem sao contados.
- Validar identidade DOM do botao/dialog e `document.activeElement`, Escape,
  pointer fora, hold, context menu, ArrowUp/Down, Tab trap e Ctrl/Cmd K durante
  menu/paleta. Manter abertura/fechamento e restauracao para o mesmo opener.
- User menu aberto: os dois blocos refletem light/dark/system sincronizados;
  mudanca MQL em system, storage bloqueado e rapid toggle usam estado correto.
  Leitura resolveTheme() permanece no handler original, sem stale closure.
- Suspense/SectionSwap e o filho financeiro devem conservar identidade/estado;
  refetch/autoridade e consumidores proprios de tema continuam funcionando.
  Nenhum memo amplo, congelamento de queries ou suppress de eventos.
- Preservar toda prova existente de fallback parcial, epoch/cancelamento,
  reduced-motion dinamico, meta theme-color/desktop e origem/520 ms/residuo zero.
- Depois, A/B nativo com mesmos fixtures, receitas, dists imutaveis e limites:
  stamp <=100 ms e <=1 LoAF continuam obrigatorios. Este isolamento atua no
  callback/React e nao promete resolver o custo anterior ou o teardown de estilo.

Fonte de custo atual: nota `theme-v8-readonly-next-experiment-2039.md` e recibos
V8 native/schema4 ali identificados. Nenhuma nova medicao feita nesta nota.
