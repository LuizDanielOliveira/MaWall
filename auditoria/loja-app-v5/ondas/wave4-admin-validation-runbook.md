# Onda 4 — reprodução local das provas do painel

Estado em 30/09/2026: fontes A2/A3 e correções do gate37 integradas pelo root até `78ff36447de2ef8cf7a662f1e754c963799ad156`. A nova rodada de 53 etapas está em curso. Não há PASS final nesta data de criação do runbook. As provas anteriores permanecem datadas; A2/A3 não representam deploy nem operação externa.

## Arquivos de entrega

- `wave4-A1-handoff.md`: shell/config/horários/preview e proteção do cache por filial.
- `wave4-A2-handoff.md`: campanhas, Clube, avaliações, identidade e uploader.
- `wave4-A3-handoff.md`: cupons, QR, contas/LGPD e catálogo, incluindo browser/print.
- `evidence/wave4-admin/browser.json`: resultados por percurso e hashes das fontes observadas. Conferir `head`, `indexSha256`, `sourceSha256` e, na última execução estrita, `artifact`.
- `evidence/wave4-admin/build-receipt.json`, `build-version.json` e `artifact-proof.json`: identidade completa do dist original/cópia e do candidato. Serão escritos somente depois do novo build integrado passar.
- `evidence/wave4-admin/captures.json`: nomes e SHA-256 das capturas referidas pelo resultado do browser, sem incorporar PNG antigo por glob.
- `evidence/wave4-admin/financial-AST-proof.json` e seu probe: comparação dos dois subtrees financeiros do painel contra a base `39df43a3`. Props, handlers e ordem permanecem iguais; whitespace de JSXText é normalizado. Não certifica o engine público nem produção.
- `gate37-fixes-tests.log`: 62/62 em seis suítes, sem skips. `gate37-fixes-typecheck.log` e `gate37-fixes-lint.log`: typecheck e lint dirigidos verdes. O produto web em `78ff3644` é idêntico ao checkpoint dessas oito correções, `ed7b59fa`; a diferença posterior pertence ao menu público.

## Reproduzir o browser após o build integrado

Usar o checkout autoritativo `C:\Users\Luiz\Documents\GitHub\MaWall`, branch `feat/loja-app-v5`. Os probes ficam no workspace da sessão `C:\Users\Luiz\Documents\Codex\2026-09-30\use-the-claude-design-mcp-https\work`. Eles usam o harness de preview/compressão e Edge/CDP existentes, com fixtures explícitas. Não acessam a API real.

O build obrigatório é a etapa36 do gate integrado. Antes de copiar, confirmar que o integrador encerrou o write em `apps/web/dist` e que ninguém mudará HEAD/apps/web/packages/scripts durante a prova. Nunca iniciar outro Vite simultâneo contra esse diretório. O recibo fica em `restaurant-os/.tmp/frontend-contracts/web.json`; o manifesto em `apps/web/dist/version.json`.

No diretório do workspace da sessão, executar:

```powershell
$taskNode = 'C:\Users\Luiz\.mawall-toolchain\node-v22.23.3-win-x64\node.exe'
& $taskNode work\wave4-admin-copy-artifact.mjs <SHA-final-completo>
```

O script valida commit/sourceHash/manifest/digest, cria **um diretório novo e vazio** `work/wave4-admin-dist-final-<16chars-do-SHA>-<timestamp>`, copia cada entrada do dist para essa pasta exclusiva e compara os digests integrais antes e depois. Recusa diretório já existente, recibo ausente/stale ou identidade divergente. Não reaproveitar cópia de outro build: chunks órfãos invalidam o digest mesmo se o índice novo aponta para assets frescos.

Com o caminho retornado pelo script:

```powershell
$env:ADMIN_QA_DIST = '<caminho retornado>'
$env:ADMIN_QA_STRICT_ARTIFACT = '1'
Remove-Item Env:ADMIN_QA_FAST,Env:ADMIN_QA_ONLY_QR,Env:ADMIN_QA_PRINT_CANDIDATE,Env:ADMIN_QA_EVIDENCE -ErrorAction SilentlyContinue
& $taskNode work\wave4-admin-browser.mjs
```

O modo estrito exige os oito percursos, impede CSS experimental e confere novamente o candidato e o dist ao terminar. Resposta PASS exige zero falhas; um caso parcial não certifica a matriz. O comando não altera baseline, produto, flags, env externa, cookies de usuários reais, contas ou QR reais. A origem é um servidor local próprio do probe e o perfil de navegador é isolado.

## Matriz e critérios

| Caso | Evidência exigida |
| --- | --- |
|1280 claro,1280 escuro,390 claro,390 escuro|12 abas em cada caso, hit-test físico, sem overflow/labels inválidos/runtime/CSP; prévia do nome branca, rascunho de campanha representado sem POST de publicação.|
|Transição de identidade|AuthProvider e banner reais; comando sintético pendente abortado antes do HTTP de cookies, editores desmontados até confirmar `/me`, ator B sem draft de A e sem replay.|
|Catálogo permitido|Enter abre um formulário; tags/HALF mantêm preço/custo/preparo; 400 controlado conserva draft e retry explícito envia corpo idêntico; categoria nota/destaque; MAX inválido antes de HTTP; adicional só ganha URL/save após confirmação de upload.|
|Catálogo negado|Desktop admitido1280 com `product.manage` ausente: Novo produto ausente, zero mutações de catálogo, runtime/CSP medidos.|
|QR/print|Uma emissão sintética explícita; QR dentro do viewport print e módulos realmente pintados no PNG; sem header; afterprint controlado descarta cópia visual; segredo ausente de storage/calls e sem autorrotação.|

O catálogo também prova os CTAs de grupo/estação pelo teclado, ausência de editor/intenção duplicada na troca de aba, CSS zoom de200% em viewport2560×1800, cancelamento por teclado e descarte de draft após substituir identidade. O catálogo tem um guard existente para largura abaixo de768: a prova de permissão usa desktop para não confundir a restrição de dispositivo com permissão.

O uploader usa PNG sintético convertido pelo navegador para WEBP; verifica prepare→PUT→confirm, PUT sem credenciais de app e somente Content-Type. Isso prova a orquestração e o browser, não o bucket/CORS externo. A emissão QR usa token sintético, sem acesso a mesas reais. A alteração de cookies usa respostas controladas; suporte real continua read-only. Abort não desfaz write já recebido pelo servidor.

## Limites de interpretação

`browser.json` anterior a este rebuild, em `8b3a7306`, passou8/8 e contém19 capturas, incluindo QR com46,8% de pixels pretos. Ele mede o candidato anterior às correções de regionalização/REM. Sua cópia reaproveitada tinha a possibilidade de chunks antigos não referidos; por isso a nova execução exige cópia vazia e digest completo. Não promover o arquivo antigo a certificado final.

Impressão usa mídia CSS print e evento afterprint controlado; não certifica impressora física/PDF A4 nativo. O teste200% usa CSS zoom em desktop, não Ctrl+ nativo. Capturas sem baseline não certificam fidelidade pixel completa. Configuração R2/Mapbox/Twilio presente não prova operação externa, sessão de cliente verificada, CORS real ou deploy. As provas de API/monetária/publicação pertencem ao gate e aos runbooks do integrador. Não aumentar budgets, pin de pagamento ou baseline para acomodar falha.

Após a prova fresca, atualizar os handoffs A2/A3 e o índice de capturas com SHA final, sourceHash, artifactHash, resultado8/8 e medições de bundle do gate. Preservar os logs históricos com sua data/contexto. Entregar ownership integral das fontes ao root; manter somente documentos/evidências em edição durante o gate final.

## Prova administrativa fresca de 30/09/2026, 16:06 UTC

No candidato `1e8a4c22bae82f8616b80107026613c53717c3fc`, o build hermético web terminou EXIT0 e a matriz própria passou **8/8**, com19 PNGs,48 visitas às12 seções, zero runtime/CSP e cleanup do navegador sem erros. A cópia foi criada em pasta nova e o digest inteiro foi verificado contra receipt/manifest/sourceHash/HEAD no início e no fim. SourceHash `6d9baedb6615a2ddf56ec02d730fa065936eacf47e1fbcaee0f0df7d4bfba79b`; artifact visual `e4a6a82cbe5efb5f776b59b08ececb917b307556c012d9f3c781520482952484`.

Os casos extras provaram abort antes de substituir cookies e ausência de draft/replay no ator seguinte; catálogo com tags/HALF e mesmos valores2290/810/20, HTTP400 com retry explícito do corpo integral, nota/destaque de categoria, MAX inválido antes de HTTP, upload prepare→PUT sem credenciais de app→confirm antes do save, teclado/zoom CSS200%, e `product.manage` negado sem mutação. Os três controles de tags mediram pelo menos44×44px. QR teve30669 pixels pretos em65536 (46,8%), dentro do viewport print, uma emissão sintética, afterprint descartando o segredo visual e zero persistência/autorrotação. Os dois subtrees financeiros mantêm os hashes da base39df43a3, conforme a prova AST datada no mesmo1e8.

Resultado, índice e probes estão em `evidence/wave4-admin/browser.json`, `captures.json`, `artifact-proof.json`, `build-receipt.json`, `build-version.json`, `browser-final.log`, `build-final.log` e `financial-AST-proof.json`. O índice incorpora somente os19 arquivos referidos por esse browser, com dimensões/SHA-256; não incorpora PNG antigo por glob. Capturas de Vitrine escura390, produto/tags e QR foram inspecionadas. Os logs antigos da pasta continuam históricos; `quality.log`, `build.log` e `browser-run.log` não são medição final deste1e8.

Esse receipt identifica a prova visual local. O gate integral poderá reconstruir os mesmos fonte/HEAD com outro builtAt/artifactHash; conservar ambos os recibos, sem chamar uma diferença de timestamp de nova edição do produto. O fechamento global/gates de orçamento, baselines canônicos, operação R2/Mapbox/SMS/PSP e publicação permanece com o integrador. Não houve alteração de produção ou baseline por esta frente. Ajustes visuais posteriores no menu não alteram as fontes web desta prova; registrar a relação entre o candidato visual e o candidato de release sem rebatizar o SHA do JSON.