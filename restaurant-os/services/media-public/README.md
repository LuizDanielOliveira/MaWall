# Mídia pública do cardápio

Worker independente para leitura do bucket dedicado `mawall-media-production`. O bucket de backups nunca é um binding deste serviço. O upload continua sendo um PUT assinado pela API diretamente no endpoint S3 do R2; este Worker só atende GET, HEAD e preflight de leitura.

## Onde usar no sistema

No painel, abra **Cardápio → editar um produto** (ou crie um produto). Abaixo do tempo de preparo há **Enviar foto do aparelho**, para a capa; em **Fotos adicionais**, use **Enviar fotos do aparelho** para selecionar várias imagens; abaixo da galeria há **Enviar vídeo do aparelho**. Ao terminar os envios, clique em **Salvar produto**. Uma URL só é anexada depois da confirmação da API.

Cada produto aceita uma capa, até sete fotos adicionais e um vídeo. As fotos adicionais podem ser reordenadas, removidas ou promovidas a capa. Remover a referência do produto não apaga imediatamente o objeto do R2. Os campos de links continuam disponíveis.

O seletor aceita fotos JPEG, PNG, WebP e AVIF de até 20 MiB. O navegador reduz para no máximo 1600 px no maior lado e o arquivo enviado deve caber em 4 MiB. Vídeos aceitam MP4 ou WebM de até 50 MiB; para carregar rápido, prefira MP4 H.264 curto, até 15 segundos e 8 MiB. A capa também funciona como poster do vídeo, e o cliente escolhe quando reproduzir. Não há transcodificação automática de MOV/HEVC nem garantia de todos os codecs dentro de um MP4.

Durante o envio, os controles de mídia e o botão de salvar aguardam a confirmação; **Cancelar envio** continua disponível. Fotos já confirmadas permanecem na galeria se um arquivo seguinte falhar. Se aparecer a mensagem de armazenamento não configurado, conclua a ativação abaixo antes de usar upload em produção.

As chaves precisam seguir o contrato de mídia da API. Tipo, extensão e tamanho são conferidos nos metadados. Imagens JPEG/PNG/WebP/AVIF e vídeos MP4/WebM são transmitidos como stream; não há conversão ou carregamento do arquivo inteiro na memória. O vídeo suporta um intervalo de bytes por requisição, ETag, If-Range e respostas 206/416. Uma leitura usa a mesma versão observada no HEAD. Respostas incorretas e erros não entram no cache.

O upload direto entra em `pending/`, que este Worker recusa com 404 e `no-store`. A API valida tamanho, tipo e cabeçalho do objeto e copia a versão inspecionada para a chave pública `tenants/...`. O Worker não consulta o banco: a cópia pode existir antes do commit de `MediaAsset`, e o coletor reconciliará uma cópia sem registro. O cliente só vincula a URL após a confirmação. Essa inspeção não valida todos os codecs nem executa antivírus ou transcodificação.

A API registra intenções e limita os envios pendentes por tenant (100 MiB/20 arquivos). Um coletor independente da confirmação remove uploads abandonados e mantém recibos de falhas para tentar novamente. Consulte o [protocolo, implantação e prova externa de segurança do upload](../api/src/media/UPLOAD-SECURITY.md).

## Verificação

Na raiz `restaurant-os`, com Node e pnpm fixados no projeto:

```powershell
node --test services/media-public/test/*.test.mjs
node services/external-watchdog/node_modules/wrangler/bin/wrangler.js deploy --config services/media-public/wrangler.jsonc --dry-run
```

Depois de construir o painel com `node scripts/check-frontend-contracts.mjs --app=web`,
execute `node scripts/check-web-product-media.mjs`. Essa prova usa inputs de arquivo,
decodificação de PNG, conversão WebP, vídeo WebM e XMLHttpRequest reais no Chromium.
API, respostas R2 e persistência do produto são simuladas; nenhum arquivo é enviado
à produção. O relatório identifica o artefato usado e não certifica ativação do R2.

Os testes usam o Miniflare/workerd fixado pelo Wrangler já instalado para o watchdog. O adaptador de opções V4 é exportado oficialmente por essa versão do Miniflare 5; o runtime e o R2 local são reais. O armazenamento é temporário, sem autenticação Cloudflare, com porta loopback aleatória, e `dispose()` encerra o runtime. A única origem local de teste é `http://127.0.0.1:52440`; ela não integra o CORS de produção.

## Ativação

1. Criar apenas `mawall-media-production` em R2 Standard/default jurisdiction. O adapter usa o endpoint global da conta.
   Manter o acesso público direto por `r2.dev` e domínios R2 desligado: a leitura pública deve passar por este Worker. Configurar expiração por lifecycle somente para o prefixo `pending/` após 1 dia; não expirar `tenants/`.
2. Aplicar `cors.production.json`: as duas origens Railway, PUT/GET/HEAD e os headers necessários à assinatura. Não incluir wildcard de origem nem localhost.
3. Revisar e publicar este Worker. A conta atual usa o subdomínio `tisoudrop.workers.dev`; a URL prevista é `https://mawall-media-public.tisoudrop.workers.dev`. Confirmar a URL devolvida pelo deploy.
4. Criar credencial R2 **Object Read & Write**, restrita somente a `mawall-media-production`. A credencial do backup e o OAuth do Wrangler não são credenciais S3 deste serviço.
5. Instalar na API Railway: `MEDIA_STORAGE_DRIVER=r2`, `MEDIA_R2_ACCOUNT_ID`, `MEDIA_R2_BUCKET=mawall-media-production`, `MEDIA_R2_ACCESS_KEY_ID`, `MEDIA_R2_SECRET_ACCESS_KEY`, `MEDIA_PUBLIC_BASE_URL`. Os dois valores de chave são secretos. Nenhum valor secreto entra em VITE, Git, logs ou Worker. Workers de filas que continuem com driver disabled não precisam receber credenciais; se o driver for compartilhado como r2, o schema exige o conjunto completo em cada processo.
6. Aplicar a migration de intenções e substituir os emissores antigos conforme o protocolo de implantação. Provar upload de tamanho exato e rejeição de tamanho alterado no R2, confirmação, privacidade de `pending/`, renderização, vídeo e Range no navegador. Não afirmar ativação apenas pela presença das variáveis ou pelos testes locais.

`cache.enabled` usa o Workers Cache atual, distinto de `caches.default`. GET completo sem Origin pode usar cache compartilhado por uma hora; respostas CORS refletidas e Range produzidas pelo handler ficam privadas. O cache da plataforma também pode responder 206 diretamente a partir do objeto completo previamente armazenado, preservando seu header público. `Vary: Origin` também aparece nas respostas sem Origin. HIT e custo real dependem da publicação e do tráfego e exigem medição, não são provados por Miniflare. Cada cache miss GET realiza HEAD + GET no R2; HEAD/304 faz uma leitura de metadados. Cache HIT ainda conta como requisição Workers, mas não executa CPU nem leitura deste handler. Não se contrata um plano novo na configuração. O plano Free aplica seu teto nativo de CPU; configurar `limits.cpu_ms` é recusado nesse plano.

Fontes: [Workers Cache](https://developers.cloudflare.com/workers/cache/), [chaves e Vary](https://developers.cloudflare.com/workers/cache/cache-keys/), [R2 CORS](https://developers.cloudflare.com/r2/buckets/cors/), [credenciais R2](https://developers.cloudflare.com/r2/api/tokens/), [preços R2](https://developers.cloudflare.com/r2/pricing/), [preços Workers](https://developers.cloudflare.com/workers/platform/pricing/).
