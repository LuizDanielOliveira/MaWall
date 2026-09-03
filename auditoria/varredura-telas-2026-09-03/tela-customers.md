# /app/customers — Clientes (LGPD)

Auditada por mim, no laço principal, em 03/09/2026.

## Arquivos lidos
- `apps/web/src/components/customers/CustomersCenter.tsx` (:45-74, :187-188, :260-261, :287, :409, :474-482)
- `apps/web/src/components/customers/CustomerPrivacyActions.tsx` (:9-79)
- `apps/web/src/lib/section-access.js` (:287-291)

## Veredito
Passou. A seção exige `customer.view`; criar/editar e as ações de privacidade
exigem `customer.manage` (`:287`, `:409`). Exportação e eliminação do titular
existem, e o desenho registra a decisão certa: **o resultado fica na tela
depois de apagar** ("um 'pronto' e fechar deixaria o operador sem saber o que
sai pelo prazo de guarda — ele vai precisar dizer isso ao titular",
`CustomerPrivacyActions.tsx:30-32`).

## Achados
Nenhum próprio. Telefone e e-mail aparecem sem máscara para quem tem
`customer.view` — é decisão coerente com o uso (quem atende precisa ligar), não
defeito; fica anotado para a matriz de tratamento (`BLK-PRIVACY-001`), que é
do dono.

## Não consegui
- Não exercitei a eliminação contra o serviço (`data-subject.service.ts`) — só
  a tela.
