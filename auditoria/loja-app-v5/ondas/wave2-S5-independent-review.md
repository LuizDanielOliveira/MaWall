# S5 — revisão independente da entrada local e Conta

Checkout autoritativo `C:\Users\Luiz\Documents\GitHub\MaWall`, branch `feat/loja-app-v5`. HEAD de referência `6ed5a6f84db184ff1bff6c9c0775bbbb0b89a7cd`; sourceHash `1bd05a8de0a8c987196daa01fd7e7460e392268afaa06e44148807ad94eb720f`; artifactHash `a5f2c11100ed5e49f62b911d9c30f54b78f4097ef506eaf79ea353f68cd2e98a`; HTML SHA256 `cd4decbc604dd86593906e1aa35736a759501ff380ecfa77b047c5b20e0d9267`.

## Resultado atual

`wave2-S5-probe.json`: **4/4 cenários, 47 verificações PASS**, Edge154/Node22.23.3, cleanup sem erro. App construído + servidor SPA real, controles trusted e perfis isolados. API/PSP/ACS são fixtures locais declaradas, sem operação financeira externa, homologação de emissor, autenticação SMS ou publicação inferida.

Telefone inválido/válido/equivalente formatado, mudança com cancelar/confirmar, opt-in/out/F5/storage bloqueado; três endereços/edit/cancel/save, foco na Sheet e quote nova ao usar; apagar perfil preserva journal ativo byte a byte e pedido alcançável; preferências/notificações locais, lazy e Back/Forward passaram.

Conta1t/entrada1u claras/escuras foram inspecionadas e são perfil deste aparelho: shell.account=null, sem recuperar conta privada/Clube remoto pelo telefone. Não há SMS/WhatsApp/OTP fictício. As menções ao corte inicial abaixo são histórico; as provas browser pendentes naquele corte já foram executadas.

## Achados reproduzidos e corrigidos

| Gravidade | Trigger e resultado anterior | Correção e prova |
|---|---|---|
| P2 | Conta → Meus endereços → Editar → Cancelar/Salvar removia o input focado enquanto o Sheet permanecia aberto; activeElement passava a BODY, fora da camada | AccountScreen devolve foco ao H2 do mesmo diálogo quando a lista reaparece. Sourceprobe before→after: BODY/inSheetfalse → H2/inSheettrue. Regressão cobre cancelar **e** salvar, mantendo id/posição da entrada |
| P2 | Perfil em memória com telefone formatado `(11) 98765-4321`; enviar o mesmo número na entrada comparava string bruta com nacional e pedia substituição indevida | LoginScreen compara `deviceMobile(shell.customer.phone)` com novo número validado. Sourceprobe antes mostrou confirmationtrue/navigation0; depois false/1 e perfil preservado. Regressão cobre número formatado, troca diferente com confirmação e inválido |

Evidências: `wave2-S5-focus-source-before.json`, `wave2-S5-focus-source-probe.json`, script fonte correspondente, `restaurant-os/apps/menu/src/account-local.behavior.test.ts`, `wave2-S5-review-tests.log`.

## Contratos conferidos por leitura e testes

- `deviceMobile` aceita celular nacional/+55 e recusa estrangeiro/incompleto sem truncar. Entrada temporária atual faz somente patch de `CustomerMemory`; não chama API de auth nem cria bearer. Mesmo número preserva nome/agenda; número diferente exige confirmação e limpa nome/endereços locais antes de navegar.
- Só remembered=true permite persistir PII no envelope customer v3/30dias; false remove v2/v3 e mantém a aba por estado React. Read/write defensivos toleram storage indisponível. F5 e storage bloqueado foram provados em App construído nos quatro cenários atuais.
- Agenda admite até3, usa id opaco e saneamento existente; edição substitui no mesmo índice. CEP/número sem cotação ainda são dados locais. “Usar neste pedido” passa por `shell.useSavedAddress`: zera quote, muda DELIVERY e abre AddressStep para confirmação/cotação nova. Não fabrica quoteToken, rua, distância ou coordenada.
- `forgetDeviceProfile` no App esquece customer/history e limpa memória/addressForm/quote/coupon/notificação; não chama limpeza do journal de pedido. Botão de apagar é bloqueado durante paymentOpen, e mutação root guarda submissionLockedRef. O probe integrado confirmou byte a byte o journal ativo preservado e seu pedido ainda alcançável.
- Preferência de filial só grava slug+label em escopo tenant/slug; não altera URL nem transfere sacola/token/conta. BranchSwitcher no modo preferred grava escolha e fecha. Opt-in de privacidade controla sua persistência. Notificações são avisos locais enquanto navegador/loja estão abertos, sem push/SMS prometido.
- Account/Login registrados como chunks lazy; shell.account permanece null na entrada por telefone. Nenhum benefício Clube/conta privada é desbloqueado por esse telefone local. Back/Forward, aba ativa, foco e ausência do chunkAccount na Home passaram no pacote final indicado no topo.

## Histórico de verificações durante implementação

- `pnpm exec tsx --test src/account-local.behavior.test.ts src/state/device-profile.test.ts src/state/preferred-branch.test.ts`: **9/9 PASS**, nenhum skip/fail. Quatro regressões de UI source+component, três device profile e duas preferência.
- Typecheck strict/noUnused isolado inclui AccountScreen/LoginScreen além de Checkout/Card/PaymentSelector: **exit0** (`wave2-S3a-typecheck.log`). Nenhum build completo disparado durante writers.
- Sourceprobe reproduziu ambos os defeitos antes de editar e mediu correção depois. É componente em ambiente DOM de teste, **não prova Chromium ou release artifact**.
- `wave2-S5-probe.mjs` criado e syntaxcheck exit0; foi executado no pacote final indicado no topo. Quatro cenários: telefone inválido/válido/formato equivalente/troca+cancel/confirm/opt-in-out/F5; agenda3/edit/cancel/save/freshquote/erase preserving active journal; filial preferida/notifications/back-forward/lazy; storage bloqueado. Interações usam controles reais CDP. Fixtures sem auth/OTP e sem writes externos; hash do HTML copiado é gravado no relatório.

Nenhum achado conhecido acima ficou sem correção; os quatro cenários integrados47 checks passaram. O roteiro pendente no histórico já foi executado. Conta1t e entrada limpa por telefone1u possuem pares verdadeiros claros/escuras; o manifesto usa o artefato final indicado no topo. A prova local não certifica SMS/conta remota, push, autenticação privada nem publicação. São escolhas/desativações explícitas do contrato vigente, sem simulação de benefício privado.

## Proveniência do replay6ed

A atualização exclusiva de uma baseline de EOL mudou a identidade do build e os nomes de chunks. A frente repetiu diretamente seus controles, recuperação e capturas no artefato6ed identificado acima. Os dois perfis Linux foram medidos novamente em janela quiet com o mesmo snapshot. Não houve normalização de arquivos, equivalência binária inferida ou rebatismo de prova6cf. O pacote6cf completo foi preservado antes da repetição, com recibo, relatórios, fotografias e hashes próprios.
