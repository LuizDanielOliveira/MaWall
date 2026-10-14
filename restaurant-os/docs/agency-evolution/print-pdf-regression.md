# Documentos paginados (EVO46)

O gate renderiza os componentes reais `DocumentPreviewModal`/`PrintableDocument`, os oito tipos de documento e a folha real de QR de mesa. A origem dos dados é um corpus sintético; não emite documento fiscal, cria pagamento ou envia impressão.

A execução local usa Chromium 155 no Windows, Node 22.23.3, `document.fonts.ready`, fontes de fallback do sistema e bloqueio de rede. São 18 PDFs: nove casos em temas claro e escuro, em A4 ou papel de teste 80 x 297 mm. O contrato do produto suporta `thermal-80mm` e `a4`; não foi acrescentado suporte a 58 mm.

Os casos incluem comanda com 18 itens e entrega, comanda do bar, pré-conta com 48 linhas, conta final em USD, recibo com troco e 16 notas, caixa com ajuste/diferença negativos, relatório com 60 produtos, compra com 50 linhas e QR fictício. Nomes, referências sem espaços e acentos percorrem o mesmo template do produto.

## Correções encontradas durante a renderização

- O contêiner fixo/rolável da prévia limitava a impressão à primeira página. O relatório perdia 41 dos 60 produtos e a comanda perdia 11 dos 18 itens. Na impressão explícita de documento, a árvore ancestral passa a fluxo normal; os outros ramos são removidos do layout impresso.
- Códigos e nomes sem espaços alargavam colunas e cortavam texto. Metadados e nomes agora quebram dentro da largura disponível; valores da tabela conservam a coluna própria.
- Notas do recibo preservam quebras de linha e usam a largura do documento. Itens, linhas de totais e caixas de observação evitam divisão interna quando cabem em uma página. Cabeçalhos de tabela continuam nas páginas seguintes; o total da compra aparece uma única vez.
- A regra da folha de QR perdia para a especificidade do estilo de tela. A impressão agora aplica a margem interna e o fundo claro previstos, sem cantos de cartão.

## Verificação e limites

`scripts/check-agency-print-pdf.mjs` gera os PDFs e registra SHA, engine, CSS, geometria, fontes e erros. `scripts/check-agency-print-pdf.py` extrai texto por posição e fluxo, confere todos os nós textuais, sentinelas por item, limites físicos dos glifos e decodifica o QR do raster com zxing-cpp. Poppler renderiza todas as páginas a 130 dpi; folhas de contato e páginas críticas recebem revisão visual. Os recibos finais e a referência aprovada nesta revisão local ficam em `artifacts/agency-evolution/ux/pdf/`. `pdf-before` conserva a reprodução inicial; seus falsos negativos por uppercase/ordem das colunas não são contabilizados como defeitos.

Não há atualização de baseline anterior do produto. A referência nova por tipo registra a renderização revisada, sem aprovação tácita para substituí-la no futuro. Mudança de fontes/engine exige nova revisão; o texto e as linhas devem continuar íntegros.

O comprimento de 297 mm é um cenário de paginação, não uma alegação sobre comprimento do rolo. O corte, alimentação, densidade da térmica, porta, driver, leitura pela câmera física e confirmação de papel continuam a exigir aparelhos. ESC/POS, diálogo nativo, macOS Intel/Apple, iOS/Android, PDF/A e PDF/UA não são certificados por este gate. Os testes existentes de confirmação de papel permanecem separados.

## Reprodução

Com Node/pnpm fixados pelo repositório e as dependências instaladas:

```powershell
$env:PLAYWRIGHT_MODULE_PATH = '<caminho do pacote playwright>'
$env:AGENCY_CHROMIUM_BIN = '<executavel do Chromium>'
node scripts/check-agency-print-pdf.mjs
python scripts/check-agency-print-pdf.py artifacts/agency-evolution/ux/pdf --poppler '<pasta de pdftoppm.exe>' --qr-module-dir '<pasta de zxingcpp>'
```

O Python precisa de pdfplumber, Pillow e zxing-cpp. O decoder foi instalado apenas no runtime de teste, sem acrescentar dependência ao produto. O script falha se um componente, renderer obrigatório ou QR não puder ser conferido; não transforma ambiente indisponível em aprovação.
