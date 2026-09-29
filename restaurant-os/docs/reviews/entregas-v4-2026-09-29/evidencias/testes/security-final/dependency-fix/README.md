# Correção delimitada das dependências

Os dois advisories moderados presentes no lockfile foram corrigidos sem atualização geral: `multer` passou de 2.3.0 para 2.4.0 e apenas a linha 7 de `undici` foi fixada em 7.29.1. As versões corrigidas seguem os advisories oficiais [GHSA-3pph-fpjx-jg34](https://github.com/advisories/GHSA-3pph-fpjx-jg34) e [GHSA-3wwx-pv8p-q78v](https://github.com/advisories/GHSA-3wwx-pv8p-q78v), consultados em 29/09/2026. A cópia npm `undici@6.28.1`, já corrigida, permaneceu intacta.

Esta frente alterou somente `pnpm-workspace.yaml` e `pnpm-lock.yaml` como configuração de produto. O [patch delimitado](dependency-changes.patch) tem 22 linhas acrescentadas e 34 removidas. Além das duas versões e suas referências nos consumidores, o lock remove `concat-stream@2.0.0` e `typedarray@0.0.6`, que ficaram sem consumidor após a atualização do Multer. `minimumReleaseAge: 1440`, `minimumReleaseAgeStrict: true` e a lista de exceções existentes foram preservados; nenhum advisory foi ignorado. [Escopo e hashes](dependency-scope.json).

O primeiro inventário de runtime encontrou uma vulnerabilidade adicional que o audit npm não cobre: Node 22.23.2 incluía Undici 6.28.0. O override do workspace não substitui essa biblioteca interna. A frente de runtime atualizou os pins ativos e disponibilizou Node 22.23.3; o [inventário final](runtime-final.json) confirma Undici 6.28.1 embutido. O build e os testes finais desta frente usaram esse executável corrigido, colocado no PATH apenas dos processos de validação.

As [resoluções efetivamente instaladas](installed-resolutions.json) confirmam Nest 11.1.24 → Multer 2.4.0, OpenAI 7.15.0 → Undici 7.29.1 e Wrangler 4.131.1 → Miniflare 5.20260911.0-alpha → Undici 7.29.1. Os frameworks consumidores não foram atualizados nesta correção.

| Verificação final | Resultado | Evidência |
| --- | --- | --- |
| Instalação com lockfile congelado, Node 22.23.3/pnpm 11.26.0 | PASS; 2,2 s; nenhuma alteração de resolução ou aviso de engine | [log](frozen-install-final.log), [comando/exit](frozen-install-final.json) |
| Audit integral de dependências npm | PASS; zero advisories, 1.715 dependências; todos os níveis de severidade em zero | [JSON bruto](dependency-audit-final.log), [comando/exit](dependency-audit-final.json) |
| Build API e quatro pacotes workspace exigidos pelo script | PASS; saída 0 | [log](api-build.log), [comando/exit](api-build.json) |
| Consumidores Nest, OpenAI e mídia | PASS; seis suítes, 66 testes, 9,792 s | [log](api-consumers-tests.log), [comando/exit](api-consumers-tests.json) |
| Preflight de homologação após atualizar o pin de Node | PASS; uma suíte, 25 testes, 1,940 s | [log](api-runtime-preflight-test.log), [comando/exit](api-runtime-preflight-test.json) |
| Watchdog: sintaxe/configuração, Wrangler dry-run e testes | PASS; 183 unitários e quatro testes de runtime em dois arquivos Miniflare | [log](watchdog-check.log), [comando/exit](watchdog-check.json) |

O [resultado agregado](result.json) preserva os horários, comandos e códigos de saída. A [verificação de limpeza](validation-cleanup.json) não encontrou processos correspondentes às validações API/Jest/Watchdog restantes. Nenhum processo externo foi encerrado por essa checagem.

As chamadas anteriores continuam registradas: resolução inicial do lock e instalação sob Node 22.23.2; audit npm sem advisories, ainda com o limite explícito da cópia interna vulnerável; e primeira instalação sob 22.23.3, que passou com um aviso temporário de engine enquanto os pins eram atualizados pela outra frente. A instalação final acima ocorreu depois dessa atualização e sem o aviso. Uma consulta inicial de metadados encontrou o bloqueio de exportação de `openai/package.json`; a leitura posterior do arquivo instalado, sem carregar o SDK, confirmou a versão. Isso foi um ajuste do instrumento de inventário, não uma falha do consumidor ou de seu teste.

Os testes de mídia existentes validam permissões, conteúdo e contratos de armazenamento. O fluxo produtivo utiliza URLs R2; não há uso direto de `FileInterceptor`/Multer encontrado nessa frente. Portanto, não se apresenta essa suíte como reprodução do DoS de upload abortado. Os testes OpenAI usam respostas controladas, sem chamadas a um provedor real. O Watchdog executou o runtime local e um dry-run de empacotamento; nenhum Worker foi publicado.

Não houve nova medição de desempenho, reconstrução dos bundles de frontend, repetição da integração completa com banco, deploy ou merge nesta frente. O resultado de segurança se limita ao grafo de dependências auditado, ao runtime corrigido observado e às verificações proporcionais registradas; SAST, pins Docker/CI e decisão de merge possuem suas próprias evidências.
