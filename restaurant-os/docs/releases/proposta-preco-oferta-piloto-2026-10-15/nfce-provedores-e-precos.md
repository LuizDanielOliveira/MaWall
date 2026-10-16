# NFC-e: provedores, preços e o que é inevitável (leitura de 16/10/2026)

Pergunta do dono: "a nota fiscal da Focus é paga! não tem como emitir nota fiscal gratuitamente?"

Resposta curta, com números:

1. **A SEFAZ não cobra nada** para autorizar NFC-e. O que custa é (a) o certificado digital A1 do restaurante, **R$ 165-280/ano** (inevitável em qualquer rota, até na "gratuita"), e (b) o software que monta, assina e transmite o XML.
2. **Não existe emissor gratuito oficial de NFC-e** (modelo 65) em 2026. O emissor gratuito que o governo passou ao Sebrae é só de **NF-e (modelo 55)**, programa de digitação, sem API. As SEFAZ (BA, RO, SP) dizem por escrito que o contribuinte deve desenvolver ou comprar o software.
3. **Único plano gratuito permanente com API achado: Notaas, 50 notas/mês, 1 CNPJ** (R$ 0,50 por nota extra). 50 notas/mês não cobre um restaurante (300+ notas/mês). Todo o resto é trial de 30 dias.
4. **Na Focus, o custo cai muito com escala**: 1 restaurante = R$ 62,90/mês (Retail); 100 restaurantes no Retail+ = **R$ 20 a 59/restaurante/mês** em 300-900 notas. É mais barato que um certificado A1 em alguns cenários.
5. **MaWall emitir sozinho** (ACBr/NFeWizard + SEFAZ direto) troca uma mensalidade de ~R$ 60-660 por **R$ 40-100 mil de engenharia inicial + R$ 45-150 mil/ano de manutenção** (INFERÊNCIA, detalhada no fim). Só compensa acima de ~100-150 restaurantes, e mesmo assim com risco regulatório alto (Reforma Tributária 2026 muda o layout).

Legenda: **NÃO ACHADO** = procurei e não existe fonte pública; **INFERÊNCIA** = cálculo meu a partir de números publicados; preços lidos em 16/10/2026 salvo indicação.

---

## 1. O que é inevitável, com ou sem provedor

| Item | Custo | Fonte | Observação |
|---|---|---|---|
| Autorização SEFAZ (webservice, credenciamento, CSC) | **R$ 0** | FAQ NFC-e Bahia (coad.com.br/app/webroot/imagensMat/_perguntas_respostas_NFCe.pdf) e Rondônia (sefin.ro.gov.br/.../PERGUNTAS-FREQUENTES-NFCE-FINAL.pdf), credenciamento SP via Posto Fiscal Eletrônico (nfe.io/docs/nota-fiscal-consumidor/credenciamento-nfc-e), lidos 16/10/2026 | Nenhuma fonte oficial diz "gratuito" com essa palavra; o que existe é ausência de qualquer taxa no credenciamento e a afirmação de que o Fisco "não disponibiliza emissor, apenas orienta". |
| Certificado digital e-CNPJ A1 (1 ano) | **R$ 165 a R$ 280/ano** (≈ R$ 14-23/mês) | Omie "Qual é o valor do certificado digital A1 e A3 em 2026" (omie.com.br/blog/qual-e-o-valor-do-certificado-digital-a1-e-a3-em-2026/): R$ 180-280; tabela Rolmyjun abr/2026 (rolmyjuncontabilidade.com.br/certificado-digital/certificado-digital-preco/): R$ 165-280; edital CRCPR 2026 preço médio R$ 247,71; contrato CGU 2026 R$ 96/unidade (institucional, 3 anos). Lidos 16/10/2026 | Por restaurante, renovado todo ano. Obrigatório para assinar o XML em qualquer rota. A3 (token, 3 anos) sai mais barato por ano mas não serve para servidor na Railway. |
| CSC (Código de Segurança do Contribuinte) para o QR Code | R$ 0 | gerado no portal da SEFAZ da UF | 1 por CNPJ. |
| Software que monta/assina/transmite XML + DANFE NFC-e + contingência offline | é aqui que o dinheiro vai | seção 2 (provedor) ou seção 5 (fazer sozinho) | |

### MEI e Simples: tem isenção?

- **MEI**: dispensado de documento fiscal na venda a consumidor final PF, salvo se o cliente pedir (Res. CGSN 140/2018 art. 106 §1º, citada em nuvemshop.com.br/blog/quem-deve-emitir-nota-fiscal-eletronica/ e triviumcontabil.com.br, lidos 16/10/2026). Para venda a CNPJ é obrigado. **Minas Gerais: Resolução SEF 5.981/2025 obriga NFC-e inclusive para MEI a partir de 01/08/2026** (legisweb.com.br/noticia/?id=32133). Restaurante com funcionários e faturamento acima de R$ 81 mil/ano não é MEI de qualquer forma.
- **ME/EPP do Simples**: sem isenção. A obrigatoriedade de NFC-e é por UF e, para alimentação, é "geralmente obrigatório" (saipos.com/fiscal/nf/nfce, lido 16/10/2026; sem norma nacional única). SP vedou o CF-e-SAT desde 01/01/2026 (Portaria SRE 79/2024) e CE o MF-e desde 01/01/2026 (Decreto 36.417/2025): nos dois casos a NFC-e é o substituto, ou seja, o cliente-alvo do MaWall precisa emitir.
- **NFC-e para CNPJ**: o Ajuste SINIEF 11/2025 vedaria NFC-e com destinatário CNPJ (5/jan, adiado para 4/mai/2026 pelo Ajuste 43/2025). Fonte Econet (blog.econeteditora.com.br/nfc-e-para-cnpj-volta-a-ser-permitida-o-que-muda-agora/) diz que foi **revogado pelo Ajuste SINIEF 12/2026 / Despacho 18/2026**; fontes de abril ainda tratavam como vigente. **Conflito entre fontes; não achei o texto do Confaz.** Para restaurante (cliente PF) não muda nada.

### Emissores gratuitos de SEFAZ/UF em 2026

| UF / origem | Situação | Fonte (lida 16/10/2026) |
|---|---|---|
| Qualquer UF, emissor oficial de **NFC-e** | **Não existe.** FAQ BA: "a SEFAZ não disponibiliza emissor gratuito"; FAQ RO: "o contribuinte deverá desenvolver sua solução ou adquirir software"; fórum SP 2017: "projeto concebido para que o contribuinte contrate software privado". | coad.com.br (FAQ BA), sefin.ro.gov.br (FAQ RO), contabeis.com.br/forum/tributos-estaduais-municipais/267826/ |
| Sebrae (ex-SEFAZ-SP, desde 2017) | Emissor gratuito de **NF-e modelo 55 e CT-e**, programa desktop de digitação, válido Brasil inteiro. **Não emite NFC-e**, sem API. | sebrae.com.br (EMISSOR_4.0-SebraeSP.PDF), contabeis.com.br/noticias/31306/, qive.com.br/blog/guia-do-emissor-gratuito-de-notas-fiscais-eletronicas |
| Santa Catarina (Sescon GF + Myrp, 2021) | Emissor web gratuito de NFC-e para varejistas catarinenses (myrp.com.br/sescongf). **Não confirmado se segue ativo em 2026**; desde 31/01/2025 o credenciamento NFC-e em SC exige PAF autorizado (SEF-SC). Sem API. | fenacon.org.br/rede-de-noticias/sescon-grande-florianopolis-disponibiliza-emissor-gratuito-de-nfc-e-para-varejistas-catarinenses/, sef.sc.gov.br/api-portal/Documento/Ver/6663 |
| Maranhão (SEFAZ-MA + CDL/ACM/CACB, 2017) | Programa gratuito de NFC-e anunciado em 2017. **Situação em 2026 NÃO ACHADA.** Sem API. | legisweb.com.br/noticia/?id=18773 |
| MEI via Portal do Empreendedor | NF-e gratuita (modelo 55), não NFC-e. | ecarts.com.br/financas/mei-como-emitir-nota-fiscal-2026-nfe-portal-sebrae/ |

Conclusão: nenhum emissor gratuito de UF serve ao MaWall. São programas de digitação manual, não API; e os dois que existiram para NFC-e são de entidades de classe, regionais e sem prova de vida em 2026.

---

## 2. Provedores com API (gateway) e o que cobram

### 2.1 Focus NFe (focusnfe.com.br/precos/, lido 16/10/2026)

| Plano | R$/mês | CNPJs | Incluso | Excedente | Observação |
|---|---|---|---|---|---|
| **Retail (NFC-e)** | **62,90** | **1** | 500 NFC-e + 100 NF-e | **R$ 0,055/NFC-e**; R$ 0,16/NF-e | Sem NFS-e. Suporte por e-mail. 30 dias de teste. |
| **Retail+ (NFC-e)** | **657,90** | **Ilimitados** | 9.000 NFC-e + 1.000 NF-e | **R$ 0,065/NFC-e**; R$ 0,16/NF-e | Sem NFS-e. |
| Solo | 94,90 | 1 | 100 docs (qualquer tipo) | R$ 0,11/doc | Todos os modelos. |
| Start | 119,90 | 3 (+R$ 39,90 por CNPJ extra) | 100 docs por CNPJ | R$ 0,11/doc | Ruim para NFC-e (volume alto). |
| Growth | 572,00 | Ilimitados | 4.000 docs | R$ 0,125 (4.001-10k), 0,115 (10-20k), 0,104 (20-30k), 0,094 (30-40k), 0,084 (40k+) | Simulador: focusnfe.com.br/precos/simulador-growth/. Sem setup, sem fidelidade. |
| Enterprise | consulte | Ilimitados | >50 mil notas/mês | — | |

- **Vários Retail numa conta (um por restaurante): NÃO ACHADO.** A página diz "para empresas com 1 CNPJ/CPF"; nenhuma doc pública diz se a conta do MaWall pode ter N assinaturas Retail. O produto para N CNPJs da própria tabela é Retail+ (NFC-e) ou Growth/Enterprise (geral). Precisa perguntar ao comercial.
- **Preço software house / revenda: NÃO ACHADO como tabela.** Os Termos de Uso (focusnfe.com.br/termos-de-uso/) preveem "plano de parceiros" (revenda): os CNPJs são clientes do revendedor, que paga tudo e a Focus não fala com o cliente final. Programa de afiliados (focusnfe.com.br/programa-afiliados/): até 20% de comissão para quem indica, cupom de 5-15% para o indicado. Ou seja, existe condição de parceiro, mas o valor é negociado.
- Observação: resultados de busca em cache mostravam R$ 59,90 (Retail) / R$ 89,90 (Solo) / R$ 548 (Growth); a página ao vivo em 16/10 mostra 62,90 / 94,90 / 572 (reajuste recente, ~5%).

### 2.2 NFE.io (nfe.io/precos/emissao-nfce, lido 16/10/2026)

| Plano | R$/mês | Incluso | CNPJs | Observação |
|---|---|---|---|---|
| Inicial (só anual) | R$ 1.056/ano (≈ 88/mês, de 1.320) | 700 notas/mês | até 2 | |
| **Base** | **220** (ou R$ 1.188/semestre, R$ 2.112/ano) | **2.000 notas/mês** | ilimitado (nos cards anuais; "independente do plano" no rodapé) | |
| **Crescimento** | **410** (R$ 2.214/semestre, R$ 3.936/ano) | **5.000 notas/mês** | ilimitado | |
| Enterprise | consulte | — | — | |

- **Plano gratuito: não tem.** Trial: **NÃO ACHADO** (a página não menciona).
- **Excedente por nota: NÃO ACHADO** (a página não diz o que acontece acima do limite).
- Nota: a página nfe.io/precos/ geral (R$ 190/265/375) é de **NFS-e**, não confundir.

### 2.3 TecnoSpeed PlugNotas (tecnospeed.com.br/plugdfe/plugnotas/, lido 16/10/2026)

- **Preço: NÃO ACHADO.** Nenhuma tabela pública; página só tem formulário com faixas de volume ("até 500" a "mais de 20.000") e telefone 0800 006 9500. plugnotas.com.br/precos/ dá 404.
- Modelo relatado por cliente: "contratação por licença" (blog.tecnospeed.com.br/ivia-plugnotas). O comparativo da Notaas (concorrente) diz que TecnoSpeed trabalha com "contratos corporativos anuais ou compromissos mínimos de faturamento".
- Sandbox público gratuito com token fixo (teste, não produção).

### 2.4 eNotas (enotas.com.br/precos, lido 16/10/2026)

- **Preço: NÃO ACHADO.** A página mostra os cards sem valores (carregados via script); anual tem 25% de desconto; "a assinatura atende apenas um CNPJ" (um plano por restaurante); excedente "enviaremos uma fatura no valor das notas excedentes" sem valor.
- Faixas dos planos (help.hotmart.com/pt-br/article/33429000887949/): Básico até 60 notas/mês, Plus 500, Profissional 1.500, Business 5.000, Enterprise 10.000. Sem preços.
- A página fala de NFS-e e NF-e; NFC-e aparece só em descrições de terceiros. Sem plano gratuito; garantia de 30 dias.

### 2.5 Webmania (webmaniabr.com, lido 16/10/2026)

- **Preço atual: NÃO ACHADO** (site devolve 403 ao fetch). Único número público: readme antigo do plugin WooCommerce "planos de Nota Fiscal a partir de R$ 29,90/mês" (github.com/WPPlugins/nota-fiscal-eletronica-woocommerce, versão testada até WP 4.8, logo desatualizado). Trial de 30 dias (wordpress.org/plugins/nota-fiscal-eletronica-woocommerce/). Suporta NFC-e e tem SDK PHP; tem plano "anual MEI" (ajuda.webmania.com.br).

### 2.6 Nota Control

- **NÃO ACHADO.** notacontrol.com.br responde só com título; nenhuma busca retorna API ou preços. Provavelmente não é gateway de API relevante em 2026.

### 2.7 Migrate / Invoicy (migrate.info/en/invoicy/brasil, lido 16/10/2026)

- **Preço: NÃO ACHADO** (só "fale com um especialista"). Produto enterprise: API JSON com webhooks, "Connector" por diretório/XML, contingência offline, posicionado para migração SAT→NFC-e em SP. Perfil de grande varejo, não de SaaS pequeno.

### 2.8 Notaas (notaas.com.br, seção de preços, lida 16/10/2026)

| Plano | R$/mês | Notas inclusas | Extra | CNPJs |
|---|---|---|---|---|
| **Free** | **0** | **50** | R$ 0,50 | 1 |
| Dev | 99 | 500 | R$ 0,25 | 3 |
| SaaS Pro | 249 | 2.000 | R$ 0,15 | ilimitado |
| Enterprise | 749 | 10.000 | R$ 0,09 | ilimitado |

- Emite NFS-e, NF-e e NFC-e (FAQ); webhook grátis em todos. O blog deles (10/09/2026) diz que o Free é "permanente e renova todo mês em produção real"; o rodapé do mesmo post fala em "50 notas grátis/mês no sandbox" — **contradição interna, confirmar se o Free é produção**.
- Alerta: empresa nova, todo o conteúdo achado é marketing próprio (comparativos escritos pela Notaas). Antes de depender dela: checar CNPJ, tempo de vida, SLA, contingência. Preço por nota no Enterprise (R$ 0,09) é mais alto que o Retail+ da Focus (R$ 0,065).

### 2.9 Nuvem Fiscal

- **Morta** (memória 15/10). Confirmado: tópico no fórum ACBr de 22/04/2026 "Comunicado de desativação do serviço Nuvem Fiscal" (projetoacbr.com.br/forum/topic/91922-...), GlobalX diz que comprou só o direito da tecnologia e o serviço encerra no mês seguinte.

### 2.10 ACBr (projetoacbr.com.br, lido 16/10/2026)

- **ACBr (biblioteca Delphi/Lazarus) é gratuito** ("é gratuito e sempre será"). Para Node/TypeScript o caminho é **ACBrLib** (DLL/.so) com versões **DEMO e PRO**; a PRO exige assinatura **ACBr Pro**, "exclusiva para software houses", vigência 12 meses, renovação automática (projetoacbr.com.br/aceite-acbr-pro-anual). **Valor do ACBr Pro: NÃO ACHADO** (só atrás de login/pagamento).
- **ACBrMonitorPLUS** (executável que recebe comandos por TXT/TCP e emite): incluso no ACBr Pro, exclusivo software houses. Versão livre defasada ~3 meses, sem compilações semanais.
- **SAC ACBr** (suporte): mensal/trimestral/semestral/anual; post de 2018 cita R$ 120/mês no mensal (projetoacbr.com.br/forum/topic/47513-...), desatualizado.
- **ACBr API** (projetoacbr.com.br/api/): gateway em nuvem do projeto, cobra por **créditos que não expiram** ("chega de franquias mensais"), emite NFC-e, teste gratuito no cadastro. **Preço do crédito: NÃO ACHADO** (página carrega por script).
- Ressalva técnica para a Railway: ACBrLib é binário nativo (Linux x64 existe), roda no container mas acopla o deploy a uma DLL/.so e a Delphi/Lazarus para recompilar. Relato de dev (tabnews.com.br/Maurelima/...): "ACBr só funcionava com versões antigas do Node e exigia DLL", motivo para criar lib pura.

### 2.11 ERPs onde a NFC-e vem "de graça" (preço do ERP, por restaurante)

| ERP | Plano mais barato com NFC-e | R$/mês | API | Fonte (lida 16/10/2026) |
|---|---|---|---|---|
| **Bling** | Cobalto: "notas fiscais ilimitadas", exige A1/A3 | **60** (1 CNPJ) | padrão | bling.com.br/planos (Titânio 96 até 3 contas; Diamante 357,50 até 5) |
| **Tiny → Olist ERP** | Avance (sem API) / Construa (com API, multiempresa) | 66 / 159,30 (de 177) | só a partir do Construa | olist.com/planos/ (emissão limitada por armazenamento, sem contagem de notas) |
| **Omie** | Omie.Multivarejo (com PDV) | "a partir de 419" (blog Omie 21/09/2026); spotsaas (mai/2026) diz 209 | sim | omie.com.br/blog/planos-omie-como-contratar-o-nosso-sistema-de-gestao/; ERP Padrão a partir de 309. **NFC-e incluída: NÃO CONFIRMADO na página**, preço por faixa de faturamento. |
| Tray (emissor) | Gratuito: 5 NF/mês; Começar 50 NF R$ 19,90; Acelerar 500 R$ 49,90; Crescer 2.000 R$ 99,90; Escalar 5.000 R$ 119,90 | — | só lojista Tray | tray.com.br/emissor-de-notas; **só NF-e, só cliente da loja Tray**, não serve. |

Observação: "de graça dentro do ERP" significa R$ 60-419/restaurante/mês e cada restaurante abrindo conta no ERP, o contrário do modelo MaWall (uma conta, N CNPJs). Bling a R$ 60/mês com notas ilimitadas é o único que empata com o Retail da Focus, mas o restaurante passa a ter dois sistemas. INFERÊNCIA: integrar MaWall→Bling API para emitir NFC-e é possível tecnicamente, mas vira dependência de ERP terceiro no fluxo de caixa.

### 2.12 Plano GRATUITO de verdade (não trial)

- **Notaas Free: 50 notas/mês, 1 CNPJ, R$ 0,50/nota extra.** Única ocorrência. Em 300 notas/mês custaria 250 × 0,50 = R$ 125 (mais caro que o Dev a R$ 99 e que o Retail da Focus a R$ 62,90).
- Tray 5 NF/mês: só NF-e e só lojista Tray.
- Todo o resto (Focus, NFE.io, PlugNotas, eNotas, Webmania, ACBr API): trial de 30 dias ou sandbox, sem produção gratuita.

---

## 3. Custo por restaurante por mês (NFC-e), por provedor, volume e escala

Premissas: só NFC-e (sem NF-e); preços da seção 2; "por restaurante" = conta total do MaWall ÷ nº de restaurantes; **não inclui o certificado A1 (R$ 14-23/mês por restaurante, igual em todas as linhas)**. Cálculos são INFERÊNCIA sobre as tabelas publicadas; PlugNotas/eNotas/Webmania/ACBr Pro ficam fora por preço NÃO ACHADO.

### 3.1 Focus NFe

**Retail (1 CNPJ por plano, supondo que a conta do MaWall possa ter N Retail — NÃO ACHADO)**: custo não depende da escala, só do volume.

| notas/mês | conta por restaurante | cálculo |
|---|---|---|
| 300 | **R$ 62,90** | dentro das 500 |
| 900 | **R$ 84,90** | 62,90 + 400 × 0,055 |
| 3.000 | **R$ 200,40** | 62,90 + 2.500 × 0,055 |

**Retail+ (CNPJs ilimitados, R$ 657,90 com 9.000 NFC-e, excedente R$ 0,065)**:

| escala \ volume | 300/mês | 900/mês | 3.000/mês |
|---|---|---|---|
| 1 restaurante | R$ 657,90 | R$ 657,90 | R$ 657,90 |
| 10 restaurantes (3k / 9k / 30k notas) | **R$ 65,79** | **R$ 65,79** | R$ 202,29 (total 2.022,90) |
| 100 restaurantes (30k / 90k / 300k) | **R$ 20,23** (total 2.022,90) | **R$ 59,23** (total 5.922,90) | R$ 195,73 (total 19.572,90) |

**Growth (CNPJs ilimitados, R$ 572 com 4.000 docs, excedente escalonado)**:

| escala \ volume | 300/mês | 900/mês | 3.000/mês |
|---|---|---|---|
| 1 restaurante | R$ 572,00 | R$ 572,00 | R$ 572,00 |
| 10 restaurantes | R$ 57,20 | R$ 119,70 (total 1.197) | R$ 351,20 (total 3.512) |
| 100 restaurantes | R$ 35,12 (total 3.512) | R$ 86,52 (total 8.652) | R$ 262,92 (total 26.292) |

Leitura: para NFC-e o Retail+ vence o Growth em qualquer escala ≥ 10. Entre Retail×N e Retail+, o Retail×N vence a partir de ~900 notas (0,055 < 0,065 por nota) e o Retail+ vence em volume baixo com muitos CNPJs (20 vs 63). Ponto de virada Retail+ vs Retail×N: ~10-11 restaurantes em 300 notas/mês (657,90 ÷ 62,90).

### 3.2 NFE.io (Base R$ 220 / 2.000 notas; Crescimento R$ 410 / 5.000; excedente NÃO ACHADO)

| escala \ volume | 300/mês | 900/mês | 3.000/mês |
|---|---|---|---|
| 1 restaurante | R$ 220 (Base) | R$ 220 (Base) | R$ 410 (Crescimento) |
| 10 restaurantes | R$ 41,00 (Crescimento, 3k) | **acima de 5k → Enterprise, consulte** | Enterprise |
| 100 restaurantes | Enterprise | Enterprise | Enterprise |

### 3.3 Notaas (Dev 99/500, SaaS Pro 249/2.000, Enterprise 749/10.000; extras 0,25 / 0,15 / 0,09)

| escala \ volume | 300/mês | 900/mês | 3.000/mês |
|---|---|---|---|
| 1 restaurante | R$ 99 (Dev) — Free sairia 125 | R$ 199 (Dev + 400 × 0,25) | R$ 399 (SaaS Pro + 1.000 × 0,15) |
| 10 restaurantes | R$ 39,90 (SaaS Pro 399) | R$ 74,90 (Enterprise 749) | R$ 254,90 (749 + 20k × 0,09 = 2.549) |
| 100 restaurantes | R$ 25,49 (2.549) | R$ 79,49 (7.949) | R$ 268,49 (26.849) |

### 3.4 Resumo: melhor opção publicada por célula (sem certificado)

| escala \ volume | 300/mês | 900/mês | 3.000/mês |
|---|---|---|---|
| 1 restaurante | **Focus Retail R$ 62,90** | **Focus Retail R$ 84,90** | **Focus Retail R$ 200,40** |
| 10 restaurantes | Notaas R$ 39,90 (com ressalva de maturidade) / **Focus Retail+ R$ 65,79** | **Focus Retail+ R$ 65,79** | **Focus Retail×10 R$ 200,40** (Retail+ 202,29) |
| 100 restaurantes | **Focus Retail+ R$ 20,23** | **Focus Retail+ R$ 59,23** | **Focus Retail×100 R$ 200,40** (Retail+ 195,73 se o excedente for negociado) |

Some o certificado: **+ R$ 14-23/restaurante/mês** em todas as células. Em 300 notas/mês com 100 restaurantes, o certificado custa tanto quanto o provedor.

Para contexto de margem: 300 NFC-e/mês num tíquete de R$ 40 = R$ 12 mil/mês de faturamento; R$ 63-85 de provedor + ~R$ 20 de certificado = **0,7% do faturamento em 1 restaurante, 0,3-0,7% em escala**. Multa por não emitir, citada por fornecedores: R$ 500 a R$ 5.000 por ocorrência (yo-facturo.com.br, não verificado em norma).

---

## 4. O que o MaWall ganha pagando a Focus (o que teria de fazer sozinho)

- Manutenção dos schemas XSD e das Notas Técnicas (só em 2026: NT 2026.002 e 2026.003 do DANFE Simplificado, Informe Técnico 2026.001 de meios de pagamento, layout RTC da Reforma Tributária com IBS/CBS, Ajuste SINIEF 9/2026 de endereço em entrega domiciliar a partir de 03/08/2026).
- Webservices por autorizador: SVRS (RS, e os estados que usam SVRS: CE, SC, etc.), SEFAZ-SP, MG, PR, BA, GO, MT, MS, AM, PE, SVC (contingência), cada um com URLs de homologação/produção, versões e quedas.
- Assinatura XML com certificado A1 (PKCS#12), QR Code com CSC, numeração/série por CNPJ, inutilização, cancelamento em 30 min, contingência offline, DANFE NFC-e, guarda de XML por 5 anos, consulta de status, eventos.
- Suporte quando a SEFAZ rejeita (códigos 2xx-9xx) e o restaurante liga às 21h de sábado.

---

## 5. Custo de o MaWall emitir sozinho (INFERÊNCIA)

Rotas possíveis:

| Rota | Licença | Custo direto | Risco |
|---|---|---|---|
| **NFeWizard-io + @nfewizard/nfce** (TypeScript puro, Node) | **GPL-3.0** (copyleft forte; usar em SaaS proprietário é zona cinzenta: GPL não obriga abrir código de serviço web, mas obriga se distribuir o app desktop do MaWall com a lib) | R$ 0 | depscope 69/100, popularidade baixa, atualizado 17/12/2025 (depscope.dev/pkg/npm/nfewizard-io); um mantenedor. |
| **ACBrLib (DEMO/PRO) ou ACBrMonitorPLUS** | ACBr Pro, anual, "exclusivo software houses", valor NÃO ACHADO | ACBr Pro + SAC (~R$ 120/mês em 2018) | binário nativo no container; projeto maduro (20 anos), comunidade grande. |
| **ACBr API** (nuvem do projeto, por créditos) | — | NÃO ACHADO | é outro provedor, não "sozinho". |
| **Do zero** (xml-crypto, SOAP, XSD) | — | só engenharia | tudo acima, sem rede de segurança. |

Engenharia (INFERÊNCIA com salário de dev sênior Node R$ 15-25 mil/mês CLT+encargos ou PJ):

| Fase | Esforço | Custo |
|---|---|---|
| Construção inicial (XML, assinatura, QR Code, SVRS + SP + MG + mais 2 UFs, contingência, DANFE, cancelamento, homologação por UF, testes) | 2 a 4 meses de 1 sênior | **R$ 40-100 mil** |
| Manutenção (NTs, Reforma Tributária, UFs novas, quedas de SEFAZ, suporte fiscal) | 0,25 a 0,5 FTE contínuo | **R$ 45-150 mil/ano** (R$ 3,8-12,5 mil/mês) |
| Infra (Railway, armazenamento de XML 5 anos, filas) | desprezível ao lado do acima | ~R$ 100-300/mês |
| Certificado A1 por restaurante | igual em todas as rotas | R$ 165-280/ano cada |

Comparação com a Focus (Retail+/Retail) em 900 notas/mês:

| escala | Focus/ano | Sozinho/ano (manutenção, sem a construção) |
|---|---|---|
| 1 restaurante | R$ 1.019 | R$ 45-150 mil |
| 10 restaurantes | R$ 7.895 | R$ 45-150 mil |
| 100 restaurantes | R$ 71.075 | R$ 45-150 mil |
| 300 restaurantes (INFERÊNCIA, Retail+ 270k notas: 657,90 + 261k × 0,065 = R$ 17.623/mês) | R$ 211 mil | R$ 45-150 mil |

**Ponto de equilíbrio: entre ~100 e ~250 restaurantes**, e só se o excedente do Retail+ não for negociado (com Enterprise/parceiro a Focus fica mais barata e o ponto vai mais longe). Abaixo de 100 restaurantes, emitir sozinho custa de 6 a 100 vezes mais que a Focus. E o custo de construção (R$ 40-100 mil) é o equivalente a 4-10 anos de Focus com 10 restaurantes.

---

## 6. Resposta ao dono (versão para colar)

Não tem como emitir NFC-e sem gastar nada: o certificado A1 (R$ 165-280/ano por restaurante) é obrigatório para assinar a nota em qualquer rota, e a SEFAZ não dá emissor de NFC-e, só de NF-e (Sebrae, digitação manual, sem API). O único plano gratuito de API que existe em 2026 é o da Notaas, 50 notas/mês, que não cobre nem um dia de restaurante. A SEFAZ em si cobra zero: o que a Focus vende é o software que monta, assina, transmite e mantém o XML em dia com 27 UFs e as Notas Técnicas (4 só em 2026). Esse trabalho feito em casa custa R$ 40-100 mil para construir e R$ 45-150 mil/ano para manter; na Focus custa R$ 62,90/mês com 1 restaurante e R$ 20-60/restaurante/mês com 100 (Retail+ a R$ 657,90 com 9.000 notas e CNPJs ilimitados). Ou seja, "de graça" não existe, mas a Focus em escala custa menos que o certificado.

Pendências para fechar com o comercial da Focus (nada disso está publicado): (1) a conta do MaWall pode ter N assinaturas Retail, uma por restaurante, ou o caminho é Retail+? (2) condições do "plano de parceiros" dos Termos de Uso (desconto, cobrança unificada); (3) excedente do Retail+ negociável acima de 100 CNPJs.

---

## Fontes (todas lidas em 16/10/2026)

- Focus NFe preços: https://focusnfe.com.br/precos/ ; simulador Growth: https://focusnfe.com.br/precos/simulador-growth/ ; termos (plano de parceiros): https://focusnfe.com.br/termos-de-uso/ ; afiliados: https://focusnfe.com.br/programa-afiliados/ ; NFC-e CNPJ: https://focusnfe.com.br/blog/nfce-nao-podera-mais-ser-emitida-para-cnpj/
- NFE.io NFC-e: https://nfe.io/precos/emissao-nfce ; NFS-e (não confundir): https://nfe.io/precos/
- PlugNotas: https://tecnospeed.com.br/plugdfe/plugnotas/ ; https://blog.tecnospeed.com.br/ivia-plugnotas
- eNotas: https://enotas.com.br/precos ; faixas: https://help.hotmart.com/pt-br/article/33429000887949/
- Webmania: https://wordpress.org/plugins/nota-fiscal-eletronica-woocommerce/ ; https://github.com/WPPlugins/nota-fiscal-eletronica-woocommerce ; https://ajuda.webmania.com.br/
- Migrate Invoicy: https://migrate.info/en/invoicy/brasil ; https://migrate.info/en/invoicy/brasil/api-e-integracoes
- Notaas: https://www.notaas.com.br/ ; https://www.notaas.com.br/blog/post/notaas-api-nfs-e-nf-e-documentacao-precos-2026 ; https://www.notaas.com.br/blog/post/api-emissao-nota-fiscal-comparativo-plataformas-2026/
- Nuvem Fiscal desativação: https://www.projetoacbr.com.br/forum/topic/91922-comunicado-de-desativa%C3%A7%C3%A3o-do-servi%C3%A7o-nuvem-fiscal-22042026/
- ACBr: https://projetoacbr.com.br/api/ ; https://www.projetoacbr.com.br/aceite-acbr-pro-anual ; https://www.projetoacbr.com.br/acbr-monitor-plus/ ; https://www.projetoacbr.com.br/forum/topic/55556-acbrmonitorplus-free/ ; https://www.projetoacbr.com.br/forum/topic/47513-o-sac-agora-tem-planos-que-se-ajustam-as-suas-necessidades/
- Bling: https://www.bling.com.br/planos ; Olist/Tiny: https://olist.com/planos/ ; Omie: https://www.omie.com.br/blog/planos-omie-como-contratar-o-nosso-sistema-de-gestao/ ; https://www.spotsaas.com/product/omie/pricing ; Tray: https://tray.com.br/emissor-de-notas
- Certificado A1: https://www.omie.com.br/blog/qual-e-o-valor-do-certificado-digital-a1-e-a3-em-2026/ ; https://rolmyjuncontabilidade.com.br/certificado-digital/certificado-digital-preco/ ; https://www3.crcpr.org.br/crcpr/conteudo/licitacoes/sei_1185486_aviso_de_contratacao_direta_12_2026.pdf ; https://www.gov.br/cgu/pt-br/acesso-a-informacao/licitacoes-e-contratos/licitacoes/cotacoes-eletronicas/2026/dispensa-eletronica-no-39-2026/tr370003_000028_2026.pdf
- SEFAZ sem emissor de NFC-e: https://coad.com.br/app/webroot/imagensMat/_perguntas_respostas_NFCe.pdf ; https://www.sefin.ro.gov.br/portalsefin/downloads/PERGUNTAS-FREQUENTES-NFCE-FINAL.pdf ; https://www.contabeis.com.br/forum/tributos-estaduais-municipais/267826/nfc-e-emissor-gratuito-para-sp/ ; credenciamento SP: https://nfe.io/docs/nota-fiscal-consumidor/credenciamento-nfc-e
- Emissor Sebrae (NF-e): https://sebrae.com.br/Sebrae/Portal%20Sebrae/UFs/SP/nfe/EMISSOR_4.0-SebraeSP.PDF ; https://www.contabeis.com.br/noticias/31306/emissor-de-nfe-gratuito/ ; https://qive.com.br/blog/guia-do-emissor-gratuito-de-notas-fiscais-eletronicas
- SC Sescon/Myrp: https://fenacon.org.br/rede-de-noticias/sescon-grande-florianopolis-disponibiliza-emissor-gratuito-de-nfc-e-para-varejistas-catarinenses/ ; PAF SC: https://sef.sc.gov.br/api-portal/Documento/Ver/6663 ; MA: https://www.legisweb.com.br/noticia/?id=18773
- SAT SP / MFE CE fim em 2026: https://ajuda.alterdata.com.br/interfacenetbase/netpaf/descontinuidade-do-cf-e-sat ; https://ajuda.alterdata.com.br/x/7owmE
- MEI: https://www.nuvemshop.com.br/blog/quem-deve-emitir-nota-fiscal-eletronica/ ; https://triviumcontabil.com.br/?p=16887 ; MG 01/08/2026: https://www.legisweb.com.br/noticia/?id=32133 ; Simples por UF: https://saipos.com/fiscal/nf/nfce
- NFC-e para CNPJ (Ajuste 11/2025, 43/2025, revogação 12/2026): https://netcpa.com.br/colunas/nfc-e-vedacao-de-emissao-para-cnpj-e-prorrogada-para-maio/27045 ; https://blog.econeteditora.com.br/nfc-e-para-cnpj-volta-a-ser-permitida-o-que-muda-agora/ ; https://legislacao.fazenda.sp.gov.br/Paginas/RC32761_2025.aspx
- Libs open source: https://depscope.dev/pkg/npm/nfewizard-io ; https://www.tabnews.com.br/Maurelima/criei-uma-lib-node-js-open-source-para-facilitar-comunicacao-com-webservices-da-sefaz
- NTs 2026: https://blog.tecnospeed.com.br/nota-tecnica-2026-002/ ; https://blog.tecnospeed.com.br/?p=35340 ; https://blog.tecnospeed.com.br/informe-tecnico-2026-001-meios-de-pagamento/
