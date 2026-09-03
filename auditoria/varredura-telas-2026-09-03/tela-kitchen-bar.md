# /app/kitchen e /app/bar — a fila de produção (KDS)

Auditadas juntas por mim, no laço principal, em 03/09/2026: as duas seções
carregam o MESMO `apps/web/src/kds/KdsSection` com `kind="kitchen"` ou
`kind="bar"`. Não há fila duplicada para divergir em silêncio.

## Arquivos lidos

- `apps/web/src/kds/KdsSection.tsx` (:117), `KdsBoard.tsx` (:208-217, :282-304,
  :521-526, :559-586, :615-667, :715-738, :1115, :1196, :1338, :1763),
  `KdsTicketCard.tsx` (:155-165, :344-352, :473), `KdsEmpty.tsx` (:56)
- `apps/web/src/kds/kds.css` (:16, :43, :85, :132, :148, :194, :216, :240,
  :829-849, :1070-1099, :1192-1193, :2004)
- `apps/web/src/lib/section-access.js` (:161, :172)

## Veredito

O desenho é sólido onde o KDS costuma quebrar: bar e cozinha são um código só
com `kind` decidindo rótulo, fila e tipo de entidade; "pronto" e "entregar"
têm **janela de desfazer** que só chama o servidor depois e sobrevive ao F5
("reabre o que FALTAVA, não cinco segundos novos"); o passe tem fila offline
com escopo por usuário. O que ficou aquém é tamanho de alvo — e num KDS isso
não é detalhe: é a tela operada com a mão suja, em pé, com pressa.

## Achados

### O "bump" de item tem 28px de altura
- tipo: acessibilidade
- gravidade: serio
- onde: `kds.css:1070` (`.kds-item-bump { height: 28px; padding: 0 }`), usado
  em `KdsTicketCard.tsx` (`className={\`kds-item-bump${done ? " is-done" : ""}\`}`)
- o que acontece: marcar UM ITEM como feito dentro do ticket — a ação mais
  frequente da praça, repetida dezenas de vezes por turno — tem um alvo de 28px
  de altura, abaixo dos 44px que a própria régua desta varredura (e a WCAG
  2.5.8 / a orientação de toque) pedem. Com a mão molhada, erra-se o item ao
  lado, e o erro é silencioso: não há confirmação por item.
- sugestão: `min-height: var(--kds-action-h)` também no bump, e alvo de toque
  de largura inteira na linha do item, mantendo o visual compacto por padding
  interno em vez de altura reduzida.

### A ação principal do ticket fica 2px abaixo do piso no modo padrão
- tipo: acessibilidade · gravidade: menor
- onde: `kds.css:16` (`--kds-action-h: 42px`); kiosk usa 56px (`:43`) e um
  breakpoint usa 48px (`:2004`)
- o que acontece: "Começar / Pronto / Entregar" (`.kds-ticket-action`,
  `:1192`) mede 42px fora do kiosk. Está quase certo — o kiosk acertou em 56.
- sugestão: piso de 44px no token padrão.

### Controles secundários entre 28 e 36px
- tipo: acessibilidade · gravidade: menor
- onde: `.kds-view-switch button` 28px (`:194`), `.kds-chip` 34px (`:85`),
  `.kds-station-select` 34px (`:132`), `.kds-tool` 34px (`:148`),
  `.kds-kiosk-cta` 36px (`:216`), `.kds-pressure-chip` 34px (`:240`)
- o que acontece: troca de visão, filtro de praça e chips ficam abaixo do piso.
  Menos frequentes que o bump, mas na mesma tela e para as mesmas mãos.

## O que conferi, e por que passou

- **Uma fila, dois `kind`** (`KdsSection.tsx:117`, `KdsBoard.tsx:521-526`,
  `KdsTicketCard.tsx:155-165, :344-352`): a divergência é só rótulo, parâmetro
  de fila e tipo da entidade (`bar-ticket`/`kitchen-ticket`). Não há caminho
  que exista para um e não para o outro.
- **Desfazer de verdade** (`KdsBoard.tsx:615-667, :715-738`): conclusões
  abrem janela; o servidor só é chamado depois; o pendente é espelhado e
  restaurado no F5; trocar de seção ou entrar no kiosk COMMITA em vez de
  perder.
- **Offline no passe** (`:208-217, :282-283, :559-576`): fila por escopo de
  usuário; "só grava depois de restaurar", para o primeiro render vazio não
  apagar o que sobreviveu.
- **Vazio com sentido** (`KdsEmpty.tsx:56`): "bar limpo" / "cozinha limpa",
  não um vazio genérico.

## Não consegui

- Não medi em navegador (regra da varredura); os tamanhos são os do CSS, não
  os renderizados com fonte do sistema ampliada.
