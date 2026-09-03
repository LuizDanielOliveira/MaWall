# /app/help e a gaveta de ajuda

Auditada por mim, no laço principal, em 03/09/2026.

## Arquivos lidos
- `apps/web/src/components/help/HelpArticle.tsx` (:34-62), `HelpCenter.tsx` (:67-73, :107, :163, :196-197), `HelpDrawer.tsx` (:131-133, :163)

## Veredito
Passou, e com uma decisão de produto bem argumentada: o aviso "conteúdo
estrutural, revisão pendente" **saiu** porque aparecia em todas as páginas —
"um aviso que nunca muda de estado não informa; só ensina a ignorar avisos"
(`HelpArticle.tsx:37-47`). O que importava virou a linha discreta "esta página
ainda não tem passo a passo", só onde é verdade. O passo a passo vem antes da
referência estrutural, para quem abre a ajuda no meio do serviço. Busca sem
resultado tem estado próprio (`HelpDrawer.tsx:131-133`), e a central respeita
`HELP_CENTER_ENABLED` por flag efetiva (`HelpCenter.tsx:67-73`).

## Achados
Nenhum. O conteúdo revisado continua 0/30 — `BLK-HELP-CONTENT-001`, do dono.

## Não consegui
- Não medi a busca com o catálogo inteiro em aparelho lento.
