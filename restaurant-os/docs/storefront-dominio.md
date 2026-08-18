# Runbook — Domínio próprio da loja pública (`pedir.mawall.com.br`)

Estado: **o código está pronto e provado; falta o DNS, que só o dono controla.**

Hoje a loja atende em `https://storefront-production-aa20.up.railway.app/pedir/<slug>`.
O objetivo é `https://pedir.mawall.com.br/pedir/<slug>` — mesmo prefixo `/pedir/`,
porque ele está impresso em QR code e trocá-lo invalidaria todo material já
distribuído.

Este runbook é a sequência exata. São quatro passos: um no painel da Railway,
um no DNS, e **duas** variáveis de ambiente (uma na loja, uma na API — esquecer a
segunda deixa a loja abrindo em branco no domínio novo).

---

## 1. O que muda de verdade

A variável `STOREFRONT_PUBLIC_ORIGIN` decide se a loja declara qual é a URL
oficial dela. Ela **nunca** é deduzida do cabeçalho `Host`: se fosse, qualquer
um que apontasse um domínio para este serviço escolheria a URL canônica que
aparece na prévia do link.

| Tag no `<head>` | Hoje (variável ausente) | Depois (`https://pedir.mawall.com.br`) |
| --- | --- | --- |
| `og:url` | `/pedir/cantina-do-ze` | `https://pedir.mawall.com.br/pedir/cantina-do-ze` |
| `<link rel="canonical">` | `/pedir/cantina-do-ze` | `https://pedir.mawall.com.br/pedir/cantina-do-ze` |
| `url` da ficha JSON-LD | `/pedir/cantina-do-ze` | `https://pedir.mawall.com.br/pedir/cantina-do-ze` |
| `Link: <…>; rel="canonical"` (comprovante) | `</pedir/cantina-do-ze>` | `<https://pedir.mawall.com.br/pedir/cantina-do-ze>` |

O resto do `<head>` (título, `og:title`, `og:description`, `og:image`,
`theme-color`, favicon, ficha JSON-LD do restaurante) **já funciona hoje** e não
depende do domínio.

> **A variável é validada no arranque.** Um valor torto — `pedir.mawall.com.br`
> sem esquema, `https://pedir.mawall.com.br/pedir` com caminho, `http://` — não
> "degrada" nada: derruba o processo com `STOREFRONT_PUBLIC_ORIGIN_INVALID:<motivo>`
> no log. O healthcheck da Railway então barra a troca e **o deploy anterior
> continua no ar**. Isso é de propósito: uma origem torta publica como oficial
> uma URL que não existe, e o buscador obedece em silêncio.

---

## 2. Passo 1 — adicionar o domínio no serviço da loja (Railway)

Serviço: o que responde por `storefront-production-aa20.up.railway.app`
(no painel aparece como **storefront**; o manifesto dele é
`deploy/railway/menu/railway.json` e o `/version.json` dele diz
`"service": "restaurant-os-menu"`).

1. Railway → projeto → serviço **storefront** → **Settings** → **Networking**.
2. **Custom Domain** → digitar exatamente `pedir.mawall.com.br` → **Add**.
3. A Railway mostra na hora o **valor CNAME** que ela quer no DNS. É um host
   terminado em `.up.railway.app`. **Copie esse valor da tela** — ele é gerado
   por domínio; não adivinhe, não reaproveite o
   `storefront-production-aa20.up.railway.app`.
4. Deixe a aba aberta: é ela que muda para *Domain is active* / cadeado verde
   quando o certificado TLS sai.

O domínio `*.up.railway.app` **continua funcionando** depois disso. Os dois
endereços servem a mesma loja — é o que torna a virada reversível.

---

## 3. Passo 2 — criar o registro DNS

No painel onde o DNS de `mawall.com.br` é servido (Registro.br, Cloudflare,
ou onde estiverem os nameservers do domínio).

**São DOIS registros, não um.** A Railway pede também um `TXT` de verificação de
posse do domínio — ela abre a janela "Configure DNS Records" com os dois. Criar
só o `CNAME` deixa o domínio parado em *Waiting for DNS update* para sempre, sem
mensagem de erro que explique o que falta.

### Registro 1 — o apontamento

| Campo | Valor |
| --- | --- |
| Tipo | `CNAME` |
| Nome / Host | `pedir` (alguns painéis exigem `pedir.mawall.com.br.` com ponto no fim) |
| Valor / Aponta para | **o host `.up.railway.app` que a Railway mostrou** (gerado por domínio — não reuse o de outro serviço) |
| TTL | `300` (5 min). Mantenha baixo até a virada terminar |
| Proxy (só Cloudflare) | **DESLIGADO** — nuvem cinza, "DNS only" |

### Registro 2 — a verificação de posse

| Campo | Valor |
| --- | --- |
| Tipo | `TXT` |
| Nome / Host | `_railway-verify.pedir` |
| Valor | a string `railway-verify=...` inteira, **como veio**, sem aspas adicionais |
| TTL | `300` |
| Proxy | não se aplica — `TXT` nunca é proxiado |

Duas armadilhas específicas do `TXT`:

- **Não corte o valor.** Ele é um hash longo; painéis que mostram o campo
  estreito levam a colar pela metade, e a verificação falha sem dizer por quê.
- **Alguns painéis já embrulham em aspas.** Se o painel adiciona aspas sozinho,
  não escreva outras — o valor viraria `""railway-verify=…""` e não casa.

Regras que não dá para pular:

- **Não pode existir outro registro para `pedir`.** Um `A`/`AAAA`/`CNAME`
  antigo no mesmo nome faz a resolução alternar e o certificado nunca sai.
- **`CNAME`, não `A`.** O IP da Railway não é estável; um `A` fixo funciona
  hoje e morre sem aviso.
- **Cloudflare com nuvem laranja quebra a emissão do certificado.** Ligue o
  proxy depois — e só com SSL em *Full (strict)*. Em *Flexible* a loja entra em
  laço de redirecionamento.

Propagação: normalmente minutos. Conferir sem esperar o cache local:

```powershell
nslookup -type=CNAME pedir.mawall.com.br 1.1.1.1
nslookup -type=TXT _railway-verify.pedir.mawall.com.br 1.1.1.1
```

O primeiro tem de devolver o host `.up.railway.app`; o segundo, a string
`railway-verify=...`. Enquanto um dos dois não responder, a Railway continua em
*Waiting for DNS update* — e é sempre o `TXT` o esquecido.

Só siga para o passo 3 quando a Railway marcar o domínio como ativo e
`https://pedir.mawall.com.br/healthz` responder `200` com o JSON de versão.

---

## 4. Passo 3 — a variável na loja

Railway → serviço **storefront** → **Variables** → **New Variable**:

```
STOREFRONT_PUBLIC_ORIGIN=https://pedir.mawall.com.br
```

Formato exigido (validado no boot):

- só esquema e host. **Sem** caminho, **sem** `?consulta`, **sem** `#fragmento`,
  **sem** barra no fim (a barra é tolerada e removida), **sem** `usuário:senha`;
- `https://` obrigatório. `http://` só é aceito em `localhost` / `127.0.0.1`,
  para desenvolvimento.

Salvar a variável dispara um redeploy. **Não precisa de rebuild**: esta variável
é lida pelo servidor Node a cada arranque, não é compilada dentro do bundle como
as `VITE_*`. Por isso ela também **não** entra no `configFingerprint` do
`/version.json` — o carimbo do artefato continua igual, e isso é correto.

---

## 5. Passo 4 — a variável na API (**não pule este**)

A loja é uma origem diferente da API, e a API só devolve CORS para as origens
que ela conhece. Se este passo não for feito, `pedir.mawall.com.br` abre, carrega
o HTML com o nome certo do restaurante… e **nenhum produto aparece**, porque
todas as chamadas são bloqueadas pelo navegador.

Railway → serviço da **API** (`intelligent-charm`) → **Variables** →
`PUBLIC_STORE_ORIGIN`. O campo aceita lista separada por vírgula. Durante a
virada, declare **as duas** origens:

```
PUBLIC_STORE_ORIGIN=https://storefront-production-aa20.up.railway.app,https://pedir.mawall.com.br
```

Semanas depois, quando ninguém mais usar o endereço antigo, dá para reduzir para
só `https://pedir.mawall.com.br`.

> `PUBLIC_STORE_ORIGIN` recebe CORS **sem credenciais** e **somente** em
> `/api/public/v1/*`. Ela nunca entra na allowlist administrativa (`CORS_ORIGIN`)
> — e o preflight de produção **recusa o boot** se as duas listas se cruzarem
> (`PUBLIC_STORE_ORIGIN_NOT_ISOLATED`). Não coloque o domínio do admin aqui.

---

## 6. Verificação

Substitua `<slug>` por uma loja publicada de verdade.

**a) O servidor é o nosso, e está vivo:**

```powershell
curl.exe -sS https://pedir.mawall.com.br/healthz
```
Esperado: JSON com `service`, `commit`, `builtAt`, `configFingerprint`.
Se vier HTML ou `503 version_manifest_unreadable`, pare — o problema é o deploy,
não o domínio.

**b) O canonical ficou absoluto:**

```powershell
curl.exe -sS https://pedir.mawall.com.br/pedir/<slug> | Select-String 'canonical|og:url|og:title'
```
Esperado, nas três linhas, `https://pedir.mawall.com.br/pedir/<slug>`.

- Se aparecer `/pedir/<slug>` **relativo**: a variável não chegou ao container
  (variável salva sem redeploy fica no container velho — force um redeploy).
- Se **não aparecer `og:title` nenhum**: a injeção inteira está desligada, e a
  causa é outra — o serviço da loja não enxerga a API. Confira `STOREFRONT_API_URL`
  (ou `VITE_API_URL`) nas variáveis do serviço **storefront**.

**c) A ficha do buscador está lá e é válida:**

```powershell
curl.exe -sS https://pedir.mawall.com.br/pedir/<slug> | Select-String 'ld\+json'
```
Depois cole a URL em <https://search.google.com/test/rich-results> e confirme
que ele reconhece um **Restaurant** com nome, telefone e endereço.

**d) A prévia do WhatsApp:**

Mande o link para você mesmo em qualquer conversa. Esperado: nome do
restaurante, descrição e foto de capa.

> O WhatsApp **cacheia a prévia por URL**. Se você já mandou esse link antes da
> mudança, ele mostra o card velho e isso não é defeito. Para forçar uma leitura
> nova, mande com um parâmetro qualquer no fim (`?v=2`) — o card novo aparece, e
> o `canonical` continua apontando para a URL limpa.
> Para ver o que o robô leu, sem depender do cache:
> <https://developers.facebook.com/tools/debug/>.

**e) O pedido funciona ponta a ponta:** abrir a loja no domínio novo, montar uma
sacola e chegar até a tela de confirmação. É o que prova o passo 4 (CORS).

---

## 7. Rollback

Em ordem de custo. O endereço `*.up.railway.app` nunca deixa de funcionar, então
nenhum passo abaixo tira a loja do ar.

1. **A prévia ficou errada, o resto está bom** — apagar (ou esvaziar)
   `STOREFRONT_PUBLIC_ORIGIN` no serviço **storefront**. As tags voltam a ser
   relativas, exatamente como hoje. Redeploy automático, ~1 min.
2. **O domínio novo está quebrado** — divulgar de novo o link
   `https://storefront-production-aa20.up.railway.app/pedir/<slug>`, que segue
   servindo a mesma loja, e voltar a variável do item 1.
3. **Desfazer tudo** — remover o Custom Domain no painel da Railway e apagar o
   `CNAME` de `pedir` no DNS. Deixar `PUBLIC_STORE_ORIGIN` na API com **apenas**
   `https://storefront-production-aa20.up.railway.app`.

Sintoma × causa mais provável:

| Sintoma | Causa |
| --- | --- |
| Serviço em *crash loop* logo após salvar a variável | Valor inválido. Procure `STOREFRONT_PUBLIC_ORIGIN_INVALID:<motivo>` no log do deploy. O deploy anterior continua no ar. |
| `ERR_TOO_MANY_REDIRECTS` | Cloudflare com SSL *Flexible*. Trocar para *Full (strict)*. |
| Certificado não emite / domínio fica *pending* | Proxy da Cloudflare ligado, ou registro duplicado no nome `pedir`. |
| Loja abre mas fica sem produtos | Passo 4 esquecido: `PUBLIC_STORE_ORIGIN` na API não inclui a origem nova. |
| Card do WhatsApp continua o antigo | Cache do WhatsApp por URL. Ver item (d). |

---

## 8. O que **não** muda

- **`deploy/railway/menu/railway.json` não é tocado.** Variável de ambiente na
  Railway mora no painel do serviço, não no manifesto — e o manifesto é
  congelado por `scripts/check-deploy-contract.mjs` (`validateMenuManifest`).
  Nenhuma linha dele precisa mudar para este runbook.
- **O prefixo `/pedir/` continua.** O regex de slug, o fallback de SPA e o
  endurecimento da rota de comprovante dependem dele — e ele está impresso em QR
  code.
- **O `configFingerprint` do artefato não muda**, porque `STOREFRONT_PUBLIC_ORIGIN`
  é lida em tempo de execução, não compilada no bundle.
- **A sonda `scripts/check-published-sha.mjs` continua mirando o
  `*.up.railway.app`.** Para apontá-la ao domínio novo, exporte
  `PUBLISHED_STOREFRONT_ORIGIN=https://pedir.mawall.com.br`. É opcional: os dois
  endereços servem o mesmo artefato.
- **A CSP da loja não muda.** O `connect-src` é resolvido no build a partir da
  URL da API, que continua a mesma.

---

## 9. Onde isso vive no código

| Peça | Arquivo |
| --- | --- |
| Validação da origem no boot | `apps/menu/serve.mjs` → `resolvePublicOrigin` |
| URL canônica (um lugar só, três usos) | `apps/menu/serve.mjs` → `storeCanonicalUrl` |
| Ficha JSON-LD do restaurante | `apps/menu/serve.mjs` → `storefrontJsonLd` |
| Contrato provado | `apps/menu/storefront-meta.test.mjs` (`pnpm --filter @restaurant-os/menu test`) |
| CORS da loja na API | `services/api/src/security/browser-origin-policy.ts` |
