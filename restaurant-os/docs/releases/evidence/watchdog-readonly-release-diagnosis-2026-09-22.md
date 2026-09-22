# Watchdog Cloudflare: expectativa de release e recibo do canal

Em 22/09/2026, a leitura autenticada pelo Wrangler 4.131.1 confirmou que o
Worker continuava etiquetado com o release de 18/09. O problema observado era
uma expectativa antiga, não uma indisponibilidade demonstrada da aplicação.
Esta inspeção não publicou Worker, alterou KV, disparou cron ou enviou alerta.
O detalhe sanitizado está no JSON de mesmo nome.

| Evidência | Resultado observado |
| --- | --- |
| Versão ativa do Worker, 100% | `9d5a90f9-ef66-488e-a41a-2aa7a02f82d6` |
| Deploy | 18/09/2026 07:10:49 UTC |
| Tag ativa | `a27edc0ffcf59b91b2b2f38872ef00b7d883950b` |
| Expectativa API / web / menu | `0b9ce6c2` / `a27edc0f` / `a5355b24` |
| Expectativa calculada para `origin/main` em `41105334` | API `7be9f5b2`, web `41105334`, menu `7be9f5b2` |
| API fleet, último KV | `7be9f5b2`, `RELEASE_IDENTITY_DIVERGED` |
| `version.json` público de web / menu | HTTP 200, `41105334` / `7be9f5b2` |
| Raiz pública do Worker | HTTP 404 `NOT_FOUND`: configuração aceita |
| Última entrega de canal em KV | `DELIVERED`, Discord, 22/09 17:50:26.769 UTC |

O último erro de cron persistido é de 17/09 09:10:43 UTC. Esse registro não
desaparece automaticamente após uma execução saudável; isoladamente não prova
falha atual. Os checks e o recibo de entrega mais recentes são posteriores.

## Origem da expectativa

`services/external-watchdog/wrangler.jsonc` declara a metadata
`CF_VERSION_METADATA` e preserva as variáveis existentes com `keep_vars: true`.
`src/config.mjs` usa a tag imutável do deploy como `expectedReleaseSha`. A
variável `WATCHDOG_RELEASE_ROSTER` só é aceita se o seu campo `release` for a
mesma tag; sem roster válido, o comportamento é a comparação global estrita.

`scripts/release-roster.mjs` calcula cada serviço pelo último commit que mudou
suas entradas, usando `git log --first-parent` e as `watchPatterns` individuais
de `deploy/railway/{api,web,menu}/railway.json`. Os SHAs observados na nuvem não
são usados para inventar essa expectativa. No estado inspecionado, não havia
diferença no código do pacote watchdog entre a tag antiga e `origin/main`.

O caminho automático já existe em `.github/workflows/watchdog-release-tag.yml`;
o caminho manual sem GitHub Actions está documentado no README do pacote.
Isso não exige contratar ou disparar Actions.

## Execução preparada, ainda não realizada

Depois do merge final do mapa e da publicação dos serviços afetados:

1. Fixar o SHA completo publicado, verificar que corresponde ao `origin/main`
   esperado e que os manifests/código usados no cálculo são os desse commit.
2. Calcular o roster com `buildReleaseRoster(finalSha)` e
   `releaseRosterLine(finalSha, services)`, ou usar
   `scripts/emit-release-roster.mjs` com `RELEASE_SHA` e um `GITHUB_OUTPUT`
   temporário. O campo `roster=` desse arquivo contém a linha exata; stdout
   contém uma tabela para revisão.
3. Conferir que API/fleet autenticadas e os `version.json` de web/menu já
   correspondem ao roster. Nenhum SHA deve ser escolhido só para silenciar o
   alerta.
4. No diretório `services/external-watchdog`, usando o Wrangler fixado no
   projeto e autenticação existente, executar uma única publicação:

   ```text
   wrangler deploy --tag <SHA_COMPLETO_FINAL> --var WATCHDOG_RELEASE_ROSTER:<LINHA_CALCULADA>
   ```

   Passar a expressão inteira de `--var` como um único argumento. Manter
   `keep_vars: true`, os segredos existentes e o namespace KV; não usar
   `secret put`, não apagar o estado e não alterar destinos de alertas.
5. Ler `deployments list --json` e `versions view <id> --json`, registrando
   somente versão, tag e o binding não secreto do roster. Confirmar a tag e a
   correspondência `roster.release === tag`. Confirmar novamente raiz HTTP 404.
6. Aguardar o cron natural. Ler as chaves `release:production:first-seen` e
   `check:production:{api-fleet,api-version,admin-health,admin-version,menu-health,menu-version}`.
   A API é sondada a cada 5 minutos e as superfícies frontend a cada 15 minutos.
   Registrar fase/código/timestamps após a publicação, sem declarar sucesso
   com estado antigo. O primeiro tick sob a nova tag abre uma janela de
   transição de 20 minutos que também aceita a versão anterior; para prova
   estrita pós-convergência, observar novamente depois dessa janela.
7. Ler `delivery:production:latest` como evidência técnica de recuperação
   emitida pelo fluxo existente, se houver. Nenhum POST manual de alerta é
   necessário para essa validação.

Os comandos de leitura de KV usados foram `wrangler kv key get <chave>
--binding WATCHDOG_STATE --remote --text`, conforme a
[referência oficial do Wrangler KV](https://developers.cloudflare.com/kv/reference/kv-commands/).
As opções foram conferidas também no `--help` da versão 4.131.1 instalada.

## Limite da prova de alerta

`src/alerts.mjs` registra `DELIVERED` quando o destino responde com status HTTP
bem-sucedido. O recibo de 22/09 confirma aceitação técnica pelo Discord. Ele não
contém ID de mensagem, confirmação de leitura ou reconhecimento humano e não
identifica qual alerta produziu a última entrega. Portanto não fecha, sozinho,
o requisito de um alerta recebido e reconhecido por uma pessoa. Nenhuma
mensagem foi enviada por esta inspeção e nenhum reconhecimento foi fabricado.
