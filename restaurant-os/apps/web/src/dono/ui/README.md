# Peças do app do dono (KIT)

Importe tudo de `src/dono/ui` e carregue os estilos `src/dono/styles/{base,motion,kit}.css` na entrada (depois de `design-system/v2/tokens.css`). A raiz do app é `<div className="dn-app">`; as folhas vão em portal no `<body>` (raiz `.dn-layer`, `data-ui-scope="portal"`).

```tsx
import { Banner, Button, ListGroup, Money, Row, Screen, Sheet, Sparkline, Stamp, TabBar } from "../ui";

<Screen active={aba === "agora"} label={t("agora")}>
  <Banner tone="warn" onPress={abrirLojas} action={{ label: t("reabrir"), onPress: reabrir }}>
    {fraseDaFaixa}
  </Banner>
  <Money cents={home.sales.revenueCents} size="hero" />
  <Sparkline values={home.sales.hours.map((h) => h.cents)} label={fraseDaCurva} />
  <Stamp at={home.asOf} updating={isFetching} />
</Screen>
<TabBar tabs={abas} value={aba} onChange={trocarAba} label={t("abas")} />

<Sheet open={folha === "lojas"} onClose={fechar} title={t("lojas")} tall
       back={pagina === "pausa" ? voltar : undefined} pageKey={pagina} depth={pagina === "pausa" ? 1 : 0}
       footer={pagina === "pausa" ? <Button full size="lg" onPress={pausar}>{frase}</Button> : undefined}>
  <ListGroup title={loja.name}>
    <Row title={t("lojaOnline")} detail={estado} onPress={abrir} chevron />
  </ListGroup>
</Sheet>
```

## Regras que as peças garantem (e quem usa não deve quebrar)

- Movimento só em `transform`/`opacity`; no máximo 6 elementos animando ao mesmo tempo (`motion.ts` conta; sem vaga, a peça vai direto ao estado final). `prefers-reduced-motion` zera tudo.
- `:active` imediato em todo alvo tocável (`.dn-press`); só a volta do toque tem transição.
- `Sheet`: abre no mesmo quadro (WAAPI), arrasto pelo cabeçalho e pelo conteúdo no topo, sem render do React durante o arrasto, fecha por 25% da altura ou 0,5 px/ms. O resto do app fica `inert`. Não anime nada dentro do rolador da folha.
- `Screen`: mantém a árvore montada; não use `key` para trocar de aba.
- `Skeleton`: só aparece depois de 300 ms; nunca monte com cópia do dado na tela.
- `Money`: sem odômetro; troca com esmaecer de 120 ms.
- Linha com `onPress` não pode ter controle no `trailing` (botão dentro de botão).
- Textos quebram em linha; frases de faixa e erro com no máximo 2 linhas a 360 px.

Vitrine (só desenvolvimento): `/dono?vitrine=1` (`&tema=claro|escuro`), em `Showcase.tsx`.
Testes: `node --test src/dono/ui/*.test.mjs` (em `apps/web`).
