# /app/reservations — Reservas e lista de espera

Auditada por mim, no laço principal, em 03/09/2026.

## Arquivos lidos
- `apps/web/src/components/reservations/ReservationsCenter.tsx` (:1524-1530, :2108-2114, :2140-2147, :2246-2247, :2282-2307)

## Veredito
Fuso está certo onde importa: a criação passa por
`branchLocalDateTimeToInstant(date, time)` (`:2307`), ou seja, a hora digitada
é a da FILIAL e vira instante UTC — não a do aparelho. Comparações usam
instantes (`getTime()`), não strings. O que ficou aquém é texto que escapou do
`t()` — e escapou justamente por não ter acento.

## Achados

### Três textos de interface fora do `t()`, escritos sem acento para passar no portão
- tipo: texto
- gravidade: menor
- onde: `ReservationsCenter.tsx:1528` ("Mesas livres e sem conflito para
  {partySize} pessoa(s)."), `:2111` ("Operacao sob controle"), `:2112` ("Sem
  atrasos, fila critica ou conflito aparente agora.")
- o que acontece: quem usa em `en-US` lê português nesses três pontos; e em
  `pt-BR` lê "Operacao" e "critica" sem acento — que é erro de digitação na
  tela. O portão de i18n conta acentos em TSX como proxy de texto cru, então
  texto cru **sem acento** passa por ele. É o mesmo tipo de sinal falso que a
  auditoria vem achando: o portão diz "0 strings cruas" e há três.
- sugestão: mover para `reservations.*` nas duas locales, com acento. E o
  portão de i18n ganharia uma segunda heurística (texto entre `>` e `<` com
  letra e espaço, fora de `t(`), porque contar acento premia quem tira o
  acento.

## O que conferi, e por que passou
- **Fuso da filial** (`:2307`); ordenação por instante (`:2140-2147`); atraso e
  antecedência em minutos a partir de `Date.now()` (`:2282-2287`).
- **Conflito de mesa é do servidor**: a tela lista "mesas livres e sem
  conflito" vindas da consulta de sugestões (`suggestionsQuery`), não decide
  sozinha.

## Não consegui
- Não exercitei virada de dia com reserva 23:30→00:30 contra o servidor.
