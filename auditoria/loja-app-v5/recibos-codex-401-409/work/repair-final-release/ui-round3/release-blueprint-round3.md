# Round3: inventário e plano de release somente leitura

Captura: 2026-10-01T06:37:38.533Z. Mutações: 0. Helper de leitura e projeção: 9/9 testes PASS. Fontes do repositório não foram alteradas nesta etapa.

O candidato local tem 292 migrações, head `20261001005000_customer_persistent_identity`, schema `sha256:17582674d935604f` e SQL checksum `60c2174c566abf359939b8bb3bdd620895fa4814296c83614e2e032f68e3ca80`. A frota em produção ainda está no head04000. O SHA definitivo deste round será registrado pelo responsável após o fechamento do snapshot e merge.

| Papel | Serviço Railway | Deployment ativo | SHA atual |
|---|---|---|---|
| api | intelligent-charm | 89eedbac-6999-400e-9346-e1580dc9aab4 | f394796f |
| critical | restaurant-os-worker | f42148c8-9ca7-4e2d-9a11-6a446db1da4d | f394796f |
| kafka-consumer | restaurant-os-kafka-consumer | 82652522-974b-4fd2-87c1-9ac933fd0402 | f394796f |
| analytics | restaurant-os-worker-analytics | ff6de6d4-0f72-4fc8-a384-94b29e887aba | f394796f |
| outbound | restaurant-os-worker-outbound | 10b5c2ba-db78-48b4-b42b-655ef17e4ef9 | f394796f |
| web | MaWall | ea6d7783-2e94-46b3-bb26-55c3dac405f2 | f394796f |
| menu | storefront | 87c7b697-44dc-431d-89d1-40089fb3e955 | 658d0955 |

A API e os quatro workers estão saudáveis no mesmo f394796f; web também está nesse SHA. Storefront está em 658d095. Todos os contratos de build/deploy e healthcheck correspondem aos papéis; o web usa o alias legado `/restaurant-os/railway.json`, equivalente ao manifesto web.

A configuração pendente para o novo proxy é `STOREFRONT_PUBLIC_ORIGIN=https://pedir.mawall.com.br` no serviço storefront. O upstream atual já aponta para a origem esperada da API com HTTPS e caminho /api, sem credenciais, query ou fragmento. A API já aceita ambas as origens públicas; CUSTOMER_ACCOUNT_PUBLIC_ORIGIN já é o domínio customizado. O proxy exige o Origin literal do domínio primário. O domínio Railway secundário https://storefront-production-aa20.up.railway.app serve a loja, mas seus POSTs de sessão serão recusados quando a origem configurada for o domínio customizado.

PASSWORD_LOGIN=true já está configurado nos cinco processos de backend. OTP=false e SMS não tem credenciais. CAPTCHA Turnstile tem os três componentes presentes e ambos os hostnames. Chaves HMAC e master estão presentes, válidas e distintas; a leitura não publica valores. Suas versões usam os defaults existentes e não há chave anterior configurada. Não alterar esse material na entrega da sessão persistente. Wallet não está declarado, logo permanece efetivamente desligado; o gate privado da filial não foi lido.

A vitrine pública Design oferece cartão Mercado Pago no ambiente production com chave pública presente, login por senha, Clube e checkout STEPS. O campo de obrigatoriedade de conta ainda não aparece na API antiga. Isso não prova transação real, 3DS ou cartão salvo. O endpoint version mostra passwordLogin=false porque sua projeção de fingerprint não inclui os pré-requisitos CAPTCHA exigidos pelo resolver; a flag configurada e a capability pública confirmam disponibilidade atual.

1. Finish final frozen local checks and source security snapshot; record the eventual merged release SHA. Every application service targets exactly that SHA.

2. Configure storefront STOREFRONT_PUBLIC_ORIGIN=https://pedir.mawall.com.br through the authorized release operation before replacing its runtime. Preserve upstream, CAPTCHA, current HMAC/master keys and their versions; do not rotate secrets in this rollout.

3. The frozen 106-file candidate intersects all seven watchPatterns; no RELEASE_TRIGGER marker is required or added. Pause only the two frontend auto-deploys before merge. Observe five automatic backend builds, using guarded exact-SHA deployment only for missing/SKIPPED targets. Do not redeploy exempt infrastructure/cron/homologation services.

4. API alone executes prisma migrate deploy. Verify the additive 05000 migration checksum and strict Onda3 ready=true; retain all 292 applied migrations. No manual production SQL is needed for this rollout.

5. Four workers use wait-strict Onda3 predeploy until API migration completes, then strict schema at start. Ensure all five backend processes converge on the release SHA, head05000 and schema sha256:17582674d935604f.

6. Web and storefront build from the same release SHA. Verify their static /healthz and /version.json manifests. Source inclusion of customer-session-proxy.mjs is covered by the menu Railpack workspace, not a separate Dockerfile copy.

7. After backend convergence, use authorized admin settings to verify Design customerLoginEnabled=true, requireCustomerAccountBeforePayment=true and checkout=STEPS. Enable customerSavedCardsEnabled for Design if its connected merchant is eligible; other branches retain false by migration default. This inventory did not read or write private branch settings or certify a real PSP charge.

8. Re-read the public Design vitrine: customerPasswordLogin=true, customerOtpLogin=false, requireCustomerAccountBeforePayment=true, checkout=STEPS, CAPTCHA present. Do not treat /health/version featureFlags passwordLogin alone as authoritative for effective login.

9. Browser proof on the primary custom domain must show first-party refresh/CSRF cookies marked Secure and HttpOnly, short access bearer refresh, persistent signed-in account on return, explicit logout revocation, mandatory phone/password account before payment and branch CRM linkage. This remains authenticated production acceptance work; this helper performed no signup/login.

10. Require the five backend fleet members and both frontend manifests to agree on the final SHA. Update the release watchdog roster for the whole release; the prior round2 partial roster must not certify this round.

11. Preserve SMS and table pilot unchanged. Wallet global activation is authorized and gated per branch; keep the real-card, 3DS, vault recovery and provider proof explicitly pending until performed with the user.

12. If frontend rollback is needed, keep the additive schema and privacy/session-safe backend compatible. Do not drop migration05000, erase credentials, revert to an old retention executor or rotate keys as a rollback shortcut.

Limites: nenhum cliente real foi autenticado/criado e nenhum banco/provedor foi modificado. A prova do checksum/strict292 foi feita no PostgreSQL descartável local; o inventário não consultou diretamente o banco de produção. O gate privado de wallet e as configurações privadas de obrigatoriedade da Design continuam para a verificação autorizada do responsável.
