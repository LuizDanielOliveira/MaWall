# Onda 4 — A2: campanhas, Clube e avaliações

Checkpoint **local**, em `C:\Users\Luiz\Documents\GitHub\MaWall`, branch `feat/loja-app-v5`, base `39df43a3fcc943d21e063bcd6f6c18756f02ca49`. Implementação web no checkout autoritativo; sem clone/worktree novo, commit, push, deploy, ativação de capacidade ou operação externa por esta frente. A integração de A2/A3 e a proteção da troca de cookies receberam ownership explícito do root. Fontes backend usadas: DTOs reais e handoffs B1/B2/B3, readiness e transporte atuais; nenhum arquivo da API foi editado.

Este documento complementa `wave4-A1-handoff.md` e `wave4-A3-handoff.md`. A base acima identifica o início da implementação. O integrador salvou checkpoints locais da entrega em `4f11f284`, dos CTAs em `68730962` e de tags/QR em `8b3a7306`. Esses commits foram feitos pelo root; esta frente não publicou nem operou produção. Não declara Onda 4 publicada nem Onda 5 concluída. O resultado depende da revisão independente e dos gates globais do integrador após estabilizar todos os writers.

## Implementação

| Superfície | Comportamento entregue |
| --- | --- |
| Banners | Listar/criar/editar/remover, até 6, arte por imagem confirmada ou um dos 9 presets e emoji, eyebrow/título/subtítulo, ativo, início/fim, focal X/Y quando há imagem, destino produto/categoria/cupom/builder/tela/nenhum, busca no seletor e preservação de referência já salva. Reordenação por arrastar e por botões de teclado envia **a lista inteira**, incluindo inativos, ao PUT de order. |
| Stories | Mesma orquestração com contrato próprio: até 8, label de 14 caracteres, imagem quadrada ou preset/emoji, janela, ativo e destino produto/categoria. Reordenação também persiste todas as IDs. Chaves desconhecidas de banner não são enviadas ao DTO de story. |
| Clube | Programa da rede com `tenant.manage`, nome, taxa de pontos, bônus de avaliação, teto diário, validade por inatividade, até 5 níveis em ordem crescente. Sem consultas do programa para operador restrito à filial. Ativação nova exige `customerLoginResolved`; um programa já ligado pode ser desligado mesmo quando a capacidade deixou de resolver. |
| Recompensas | CRUD com produto real, nome, emoji/imagem, custo em pontos, ativo e `sortOrder`. Ordem é editada no formulário; não se inventou endpoint atômico de reordenação que a API não oferece. Prévia do cartão, remoção inline, preservação de produto salvo ausente da lista sem expor UUID como rótulo. |
| Avaliações | Lista e resumo reais: nota, código público do pedido, data, tags, distribuição, média/quantidade, janela e paginação de 20. Sem campo para editar avaliação nem PII do cliente. As configurações de habilitação/janela ficam nos controles reais de config existentes. |
| Prévia/checklist | Painel com 12 abas. Miniaturas das campanhas e recompensas acompanham o rascunho. Banner/story em edição também alimenta a prévia global do telefone; a projeção é marcada Rascunho, não modifica GET/cache publicado e desaparece em cancelamento, save ou mudança de identidade. Checklist usa programa/cupom/QR observados, separando configuração da capacidade resolvida. Página parcial de cupons não vira prova falsa de ausência de boas-vindas. |

`StorefrontCampaignsBlock.tsx` substitui os dois nomes previstos pelo workflow por um componente com prop `story`. A decisão compartilha fila, uploader, erro, reordenação e descarte de rascunho; o corpo do comando continua construído separadamente para cada DTO. Não há placeholder de tela futura ou promessa de operação já pronta em produção.

O telefone é um renderer estático de HOME. Sua variante/tema são ferramentas de prévia e não mudam config. Ao editar uma campanha, a prévia pode colocar a campanha selecionada em destaque para inspecioná-la; isso não representa publicação, janela temporal efetiva ou reordenação salva. As miniaturas também mostram arte preparada antes da confirmação final do editor.

## Contratos e identidade

Novos helpers ficam em `apps/web/src/lib/storefront-admin-api.ts`, importado pelos módulos lazy. Usam o mesmo `apiFetch`, cookies/CSRF/MFA e opções explícitas `{ signal, idempotencyKey }`; nenhum novo CRUD foi posto no objeto api eager. Tipos no `api.ts` são DTO-facing. Saves enviam somente chaves graváveis, nunca ID, datas de auditoria, projeção de capacidades, `customerLoginResolved` ou `rewards` lidos do GET.

`useStorefrontCommand` captura fingerprint de autorização completo, versão de sessão, identidade e AbortSignal antes de entrar no HTTP. Uma tentativa incerta conserva sua UUID **na memória do editor** para o mesmo comando/corpo; sucesso libera a chave. Não há corpo de cliente, segredo QR ou conta exportada persistido por essa fila. Respostas/catches/finally antigos não declaram Salvo, apagam rascunho ou alteram cache de outro ator.

O pai remonta toda a árvore de editores por essa identidade real. Assim, trocar conta, filial, sessão de suporte ou permissões na mesma filial remove drafts/IDs de edição. A barreira síncrona começa antes dos HTTPs de login, MFA-login e encerramento de suporte que substituem cookies. Consultas anteriores de `/me` são invalidadas; falha na substituição exige leitura nova, iniciada após a falha. Enquanto a identidade confirmada não coincide com o React, comandos ficam bloqueados e os editores desmontados. Config, horários/pausa, uploads e os novos CRUDs recebem cancelamento.

**Limite real:** abort não desfaz um write que o servidor já recebeu. Não foi criado header de identidade sem enforcement servidor. O servidor continua derivando tenant/filial da sessão validada; esta costura prova prevenção de envio/retry local durante a troca e descarte de resposta/draft. Não é uma barreira universal de todas as telas administrativas antigas.

## Upload e prontidão

O uploader prepara arquivo/crop de fato, envia por PUT sem credenciais da aplicação, aguarda confirm e só então entrega URL HTTPS aceita. `StoreMediaField` recebe `draftOnly` e `onBusyChange`: salvar campanha/recompensa fica indisponível enquanto mídia está preparando/enviando/confirmando, mas cancelar continua disponível. Remover envia `null` e funciona sem storage. Callback de imagem usa atualização funcional para não sobrescrever título digitado enquanto o upload terminava. Mudança de identidade aborta o upload antes da troca dos cookies.

Presets, labels e hints vêm dos catálogos pt-BR/en-US. CSS novo usa tokens `--ros-*`. Não foi adicionada fonte externa: as duas fontes da prévia permanecem dependências locais. Sticky nav agora respeita a altura real do header/banner de suporte; a altura medida da nav também limita a posição da prévia e o scroll de seção. O defeito foi observado por hit-testing físico no navegador e corrigido sem trocar baseline.

R2 configurado não significa CORS/upload externo medido. Login por número nesta etapa é perfil local no aparelho; não libera leitura privada de conta nem saldo de Clube. Login verificado sincronizado depende da maturidade do SMS. A UI trata `configured`, capacidade resolvida e readiness como fatos distintos, com texto simples. Não há configuração externa, SMS real ou acesso Cloudflare por A2.

## Arquivos e integração

Novos: `StorefrontCampaignsBlock.tsx`, `StorefrontLoyaltyBlock.tsx`, `StorefrontReviewsBlock.tsx`, `storefront-admin-command.ts`, `storefront-admin-editor.tsx`, `lib/authentication-transition.ts`, `lib/async-auth-error-message.ts`, `storefront-admin.behavior.test.mjs`, `storefront-auth-transition.behavior.test.mjs`.

Compartilhados com A3: `StorefrontPanel.tsx`, `StorefrontPreview.tsx`, `StorefrontChecklist.tsx`, `StorefrontHoursBlock.tsx`, `StorefrontScheduleBlock.tsx`, `storefront-v5-blocks.css`, `StoreMediaField.tsx`, `storefront-admin-api.ts`, `api.ts` (tipos), `storefront-v5-state.ts`, os dois `storefrontV5` catálogos, `authorization-session.ts`, `auth-context.tsx` e `MfaStepUpProvider.tsx`. O script de bundle e `vite.config.ts` terminaram sem diff desta frente; não há aumento de teto, repin ou grupo artificial para esconder bytes.

A tradução detalhada de erros de auth agora carrega apenas no catch. Falha do chunk usa o fallback local do chamador, nunca `Error.message` remoto. Epoch, fase, fingerprint e geração da tentativa impedem um formatter tardio de A de pintar erro ou limpar loading de B. Esse import não dispara retry do comando. As regras/SDK/step-up monetários não foram modificados.

## Provas locais

Evidências finais em `evidence/wave4-admin/`; os dois handoffs compartilham os mesmos gates, portanto seus números não devem ser somados duas vezes.

- 54/54 testes focados em quatro suítes: React real/TanStack, CRUD, DTO, permissão, UUID incerta, media busy, QR/conta, isolamento por fingerprint, StrictMode, AuthProvider real, falha do chunk e erro tardio, projeção de campanha sem modificar cache publicado.
- 4/4 regressões adicionais de CTAs com `MenuCenter` e filhos React reais: editor único, rascunho mantido no segundo clique, formulário existente de estação focado, troca de aba/identidade sem reexecutar intenção e clique já enfileirado recusado pela barreira síncrona.
- 53/53 contratos selecionados de DTO/horários/remote-authority/media/settings/autorização/mobile-auth/shell visual. 25/25 contratos de catálogo descritos em A3.
- Build final inclui `tsc -b`. Os sete gates bundle/security/secrets/a11y/design/tokens/i18n são medidos depois do build final; valores finais e browser constam no fechamento abaixo.
- ESLint focado: zero erros. Um aviso antigo de `groups`/`useMemo` em `ModifierGroupsCenter.tsx`, linha não modificada por esta frente; não foi elevado orçamento de lint para aceitá-lo.
- Dois blocos `data-sfp-section="pagamento"` conservam hashes AST, incluindo props, handlers e ordem dos controles: `cdf0636703360b78b1670022ac814ce1cd67042066465eaa3cf7000fe386a260` e `16088e3b3b2d7e2fce2f0d553f70ddd5e5a4050b8b822f919d3d3d4c76feca36`. Apenas whitespace de JSXText é normalizado na prova.

O navegador usa o build real servido com compressão e fixtures explícitas. A matriz é 390/1280 × claro/escuro, 900 px de altura, 12 abas por caso, clique físico/hit-test, rascunho/telefone, labels, overflow, runtime e CSP. Caso extra usa `AuthProvider`/banner de suporte reais com PUT/POST e `/me` controlados: confirma abort antes do HTTP de cookies, desmontagem até confirmar ator e ausência de draft/replay no ator B. Isso não autoriza write real em sessão de suporte (read-only); o POST pendente é uma contraprova local de cancelamento. A primeira fixture não atualizava a regionalização da filial B e foi corretamente recusada pelo guard real; o fixture foi corrigido. Nenhum baseline foi alterado.

A matriz própria foi ampliada para oito percursos, incluindo catálogo real no navegador, teclado, zoom CSS de 200% no viewport desktop admitido, troca de identidade e QR com prova dos pixels efetivamente pintados na mídia de impressão. A3 detalha esses percursos. A passagem registrada em `browser.json` de `8b3a7306` passou 8/8, com 19 PNGs. Ela é uma prova datada anterior às correções do gate37; o candidato final será reconstruído e medido novamente. Ainda cabem ao integrador/Onda 5: full suite/gates web e API no SHA final, comparador do harness completo, fidelity/engineering review independentes, R2/CORS e readiness externos, cenários autenticados de staging/produção e prova de pagamento/recuperação. Captura própria sem baseline não equivale a fidelidade pixel completa. Nenhuma dessas provas externas é marcada verde neste checkpoint.

### Fechamento final

As fontes web da entrega foram devolvidas ao root. A frente conserva somente ownership dos probes, documentos e evidências, além das oito correções estreitas autorizadas do gate37 até seu checkpoint.

O primeiro gate integrado passou pelo build web (etapa36) e encontrou cinco falhas na etapa37. Três eram contratos desatualizados: chamadores de cupom agora usam cliente lazy, a régua de imagem passou a usar aspas duplas e o registry lazy de settings ganhou LojaV5. Os testes agora examinam os chamadores/registry por AST, exigindo as cinco rotas de cupom e a proteção dos chunks Sinapse/LojaV5. Nenhum prefixo obrigatório foi removido e nenhum teto foi aumentado.

Duas falhas revelaram bugs reais: Accounts, Reviews e QR formatavam datas pelo navegador; agora usam `formatDate` canônico da filial. Três regressões React atravessam a meia-noite UTC e verificam mudança de data/locale entre Los Angeles/en-GB e Tokyo/en-US. A prévia tinha 15 fontes em px; agora deriva seus tamanhos de tokens REM, preservando a escala-base do desenho e permitindo ampliação. Não se acrescentou exceção de tipografia.

As seis suítes dirigidas dessas correções passaram **62/62**, sem skips; typecheck web, lint dos três blocos e `git diff --check` passaram. Esse número cobre parte das provas anteriores e não deve ser somado a elas. O gate completo precisa reconstruir e repetir as etapas restantes no candidato novo. O novo probe copiará o dist em diretório vazio e conferirá digest completo, sourceHash e commit contra o receipt, evitando chunks órfãos de cópias anteriores. Nenhuma publicação foi realizada por esta frente.

## Prova administrativa fresca de 30/09/2026, 16:06 UTC

No candidato `1e8a4c22bae82f8616b80107026613c53717c3fc`, o build hermético web terminou EXIT0 e a matriz própria passou **8/8**, com19 PNGs,48 visitas às12 seções, zero runtime/CSP e cleanup do navegador sem erros. A cópia foi criada em pasta nova e o digest inteiro foi verificado contra receipt/manifest/sourceHash/HEAD no início e no fim. SourceHash `6d9baedb6615a2ddf56ec02d730fa065936eacf47e1fbcaee0f0df7d4bfba79b`; artifact visual `e4a6a82cbe5efb5f776b59b08ececb917b307556c012d9f3c781520482952484`.

Os casos extras provaram abort antes de substituir cookies e ausência de draft/replay no ator seguinte; catálogo com tags/HALF e mesmos valores2290/810/20, HTTP400 com retry explícito do corpo integral, nota/destaque de categoria, MAX inválido antes de HTTP, upload prepare→PUT sem credenciais de app→confirm antes do save, teclado/zoom CSS200%, e `product.manage` negado sem mutação. Os três controles de tags mediram pelo menos44×44px. QR teve30669 pixels pretos em65536 (46,8%), dentro do viewport print, uma emissão sintética, afterprint descartando o segredo visual e zero persistência/autorrotação. Os dois subtrees financeiros mantêm os hashes da base39df43a3, conforme a prova AST datada no mesmo1e8.

Resultado, índice e probes estão em `evidence/wave4-admin/browser.json`, `captures.json`, `artifact-proof.json`, `build-receipt.json`, `build-version.json`, `browser-final.log`, `build-final.log` e `financial-AST-proof.json`. O índice incorpora somente os19 arquivos referidos por esse browser, com dimensões/SHA-256; não incorpora PNG antigo por glob. Capturas de Vitrine escura390, produto/tags e QR foram inspecionadas. Os logs antigos da pasta continuam históricos; `quality.log`, `build.log` e `browser-run.log` não são medição final deste1e8.

Esse receipt identifica a prova visual local. O gate integral poderá reconstruir os mesmos fonte/HEAD com outro builtAt/artifactHash; conservar ambos os recibos, sem chamar uma diferença de timestamp de nova edição do produto. O fechamento global/gates de orçamento, baselines canônicos, operação R2/Mapbox/SMS/PSP e publicação permanece com o integrador. Não houve alteração de produção ou baseline por esta frente. Ajustes visuais posteriores no menu não alteram as fontes web desta prova; registrar a relação entre o candidato visual e o candidato de release sem rebatizar o SHA do JSON.

## Consolidação final — prova visual 6cf3c0c4

Em30/09/2026, a matriz administrativa repetida concluiu8/8,19 PNGs,zero runtime/CSP e cleanup vazio, sobre commit 6cf3c0c43d0252134ea2d0e7255a5df6ea271711, fonte 755d7c9545258a688036d3c62dd09d05ec365cba5913b1b838ce59ddb7e17bf6, artefato 297616ac7309b0a6386dc00e3c311a6296a2e359e00ded88cf5a830e5496e807. As19imagens foram inspecionadas diretamente; o aviso de upload confirmado foi corrigido e está ausente. Dados e mídia usam fixtures declaradas. Evidência atual em evidence/wave4-admin/browser.json e captures.json; limites e seleção exata em wave5-admin-evidence-checklist.md. As seções datadas anteriores permanecem históricas; seus números/SHAs não foram convertidos ao candidato final. Gate53/publicação/SMS/R2/Mapbox/PSP não são inferidos dessa prova. Ownership web de produto devolvido ao root; nenhum processo de browser/preview permanece ativo.


## Repetição final direta no gate5 — 6ed5a6f8

A rodada6cf anterior foi preservada em work/history/wave4-admin-6cf3c0c4-final. Como o novo build incorpora o SHA no JavaScript e muda chunks, não se alegou equivalência binária. A frente repetiu os oito casos diretamente na cópia do dist/receipt da etapa36: **8/8 PASS e19PNGs revisadas**, runtime0/CSP0/cleanup0, MEDIA_WAIT limpo após confirm. Commit 6ed5a6f84db184ff1bff6c9c0775bbbb0b89a7cd, fonte 657cfc383beee82e840aeb2b2edbfefacd1c3acc7a274529a7460251000a9d9e, artefato f9bcab85113e02e47d2d3d6c570d761804e75c3b51058b1403740f247f43ad0c; tempos/fingerprints no browser.json e manifesto captures.json. O gate completo e publicação ficam com o root; limites R2/SMS/PSP/QR sintético e guard de catálogo768 permanecem. Cart/nav foram repetidos diretamente pelo root no6ed:34checks e320/390×10checks PASS, com receipt próprio atual; as provas6cf permanecem históricas.
