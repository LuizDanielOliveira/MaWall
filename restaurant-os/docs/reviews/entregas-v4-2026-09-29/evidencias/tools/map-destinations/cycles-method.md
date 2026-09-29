# Diagnóstico curto dos destinos textuais do mapa

Estado desta preparação: **não executado**. Não houve navegador, build, teste nem verificação de sintaxe nesta tarefa. O coordenador executará o helper sobre o pin compilado final de `e938`; a identidade efetiva será o inventário SHA256 dos bytes servidos, gravado no início e conferido no fim. Este arquivo não declara resultado do ensaio.

O original `.tmp/audit-map-destinations.mjs`, usado na matriz de 10 casos do artefato `7419`, ficou intacto. O novo arquivo `.tmp/audit-map-destinations-cycles.mjs` foi arquivado ao lado deste método. `cycles-preparation.json` registra os hashes do original, do novo helper e de seus módulos diretamente importados. Para reproduzir a partir do arquivo arquivado, copie-o de volta para `.tmp`, preservando os imports relativos.

Execução, a partir de `restaurant-os`, após substituir os dois caminhos pelo diretório de saída novo e pelo pin final imutável:

```powershell
& 'C:/Users/Luiz/.mawall-toolchain/node-v22.23.2-win-x64/node.exe' '.tmp/audit-map-destinations-cycles.mjs' '<SAIDA_NOVA>' '<PIN_COMPILADO_E938>'
```

O roteiro usa um perfil Chromium temporário próprio, servidor local, fixture sintética `estresse/seed1/EVIDENCE_NOW`, Leaflet, tema claro e viewport 1280 × 640. Não autentica em produção nem envia comandos operacionais. Os tiles nativos dependem da rede do ambiente: o helper aguarda todas as imagens presentes concluírem ou falharem e contagens estáveis por pelo menos um segundo, com timeout explícito de 30 segundos. Falhas de tile ficam registradas; não equivalem a aprovação de rede ou mapa externo.

Após focar o `summary`, executa dois ciclos completos de aquecimento e 20 ciclos medidos. Cada abertura e cada fechamento usa eventos CDP de teclado `Enter`, preservando o foco nativo no mesmo resumo. Em todas as aberturas, os códigos dos marcadores ricos mais os destinos textuais devem ser exatamente o conjunto completo da fixture, sem duplicatas ou perdas. Em todos os fechamentos, devem existir zero `ul.rd-map-light-list`, zero `li` e zero botões dessa lista; o resumo precisa continuar visível e alcançável, com um único mapa, nenhum erro de página e nenhuma requisição não GET.

Os checkpoints fechados 0, 5, 10 e 20 ocorrem após duas chamadas explícitas a `HeapProfiler.collectGarbage`, cada uma seguida de 100 ms. São registrados horário da pausa, `Memory.getDOMCounters` (documentos, nós, listeners), `Runtime.getHeapUsage` e contagens de tiles. Métricas opcionais ausentes permanecem `null`. Os dois aquecimentos não entram na contagem dos 20 ciclos. Nenhum screenshot é capturado neste roteiro.

`startup.json` identifica o artefato antes do navegador e o hash do helper. `facts.json` preserva os ciclos, checkpoints, diferenças observadas entre 0 e 20 e falhas, inclusive antes da limpeza. `artifact.json` registra o inventário final, a comparação dos bytes e eventuais erros de limpeza. O perfil só pode ser removido dentro do diretório temporário do sistema e com o prefixo criado pelo helper; remoções usam até dez tentativas com intervalo de 250 ms. Falha persistente de browser, servidor, perfil ou identidade do artefato produz saída não zero, sem apagar as evidências anteriores.

O resultado funcional não aplica um limite artificial de heap e não descarta amostras oscilantes. Contagens estáveis ajudam a delimitar a observação, mas não demonstram ausência universal de retenção nem identificam retentores. Crescimento deve ser investigado com os dados preservados. Este diagnóstico curto não substitui uma permanência de uma hora, não transfere resultados de hashes antigos e não mede latência, pintura, uso em aparelho físico ou seleção do último destino. A matriz funcional e visual anterior mantém seu escopo próprio.
