# NFC-e: dá para emitir de graça? E quanto custa o MaWall emitir sozinho?

Pesquisa feita em 16/10/2026. Toda cifra traz URL e data de leitura. Marcações: **NÃO ACHADO** = procurei e não encontrei fonte; **INFERÊNCIA** = conta ou julgamento meu, não copiado de fonte.

---

## 0. Resposta curta para o dono

**Não existe "nota fiscal grátis" integrada ao MaWall.** O que é de graça e o que não é:

| Item | Custa? | Quem paga | Fonte |
|---|---|---|---|
| Autorização da NFC-e na SEFAZ (webservice) | **R$ 0** | ninguém | nenhuma SEFAZ ou material de credenciamento menciona cobrança (ver §1.3); **INFERÊNCIA** a partir da ausência de taxa em todos os roteiros lidos |
| Credenciamento do restaurante como emissor + geração do CSC | **R$ 0** | — | processo online nos portais estaduais, sem taxa citada (§1.3) |
| Certificado digital A1 (e-CNPJ) do restaurante | **R$ 165–350 / ano** | **cada restaurante** | §1.2 |
| Provedor de API (Focus NFe) | **R$ 62,90/mês por CNPJ** (Retail) ou **R$ 657,90/mês** para CNPJs ilimitados (Retail+) | MaWall (repassa ou absorve) | §2 |
| Emissor próprio (bibliotecas abertas) | **R$ 0 de licença**, mas **8–14 semanas** de construção e **15–30 h/mês** de manutenção perpétua | MaWall | §5 (INFERÊNCIA) |

Os únicos caminhos "gratuitos" de verdade são (a) o app **Nota Fiscal Fácil** da SEFAZ, que é manual, sem API, e só para MEI/Simples em estados aderentes (não integra com o MaWall), e (b) **bibliotecas open source** que trocam mensalidade por engenharia sua. O certificado A1 é inevitável em qualquer cenário, inclusive com a Focus.

**Conclusão numérica (INFERÊNCIA, detalhada no §5):** o emissor próprio só empata com a Focus Retail+ a partir de ~**60–90 restaurantes ativos**, e com a NFe.io a partir de ~**90–130**. Antes disso, cada hora de engenharia gasta em XML da SEFAZ é hora tirada do produto.

---

## 1. O que a emissão direta exige (tecnicamente e legalmente)

### 1.1 Peças obrigatórias de um emissor NFC-e

Lista consolidada de documentação oficial (Portal NF-e, Manual de Orientação ao Contribuinte) conforme refletida nas bibliotecas e provedores lidos:

1. **XML no leiaute 4.00** + todas as Notas Técnicas vigentes (hoje: NT 2025.001 QR Code v3, NT 2025.002-RTC v1.51 com grupos IBS/CBS/IS, NT 2026.002 DANFE Simplificado Tipo 2 / contingência, NT 2026.004 CNPJ alfanumérico). Fontes: https://www.projetoacbr.com.br/forum/topic/93915-... (lido 16/10/2026), https://blog.tecnospeed.com.br/nota-tecnica-2026-002/ (lido 16/10/2026), https://makrosystem.com.br/blog/adaptacoes-de-notas-fiscais (lido 16/10/2026).
2. **Assinatura XMLDSig** (RSA-SHA1/SHA256, C14N) com certificado **A1** ICP-Brasil do emitente; o A3 em token não serve para servidor.
3. **SOAP 1.2 sobre HTTPS com mTLS** (certificado do cliente no handshake) nos webservices **por UF**: NfeAutorizacao4, NfeRetAutorizacao4, NfeConsultaProtocolo4, NfeStatusServico4, NfeInutilizacao4, RecepcaoEvento4 (cancelamento). A NFC-e tem **endpoints separados dos da NF-e** (ex.: SVRS produção `https://nfce.svrs.rs.gov.br/ws/NfeAutorizacao/NFeAutorizacao4.asmx`). Fonte: https://inventti.com.br/?p=22363 (lido 16/10/2026).
4. **Mapa de autorizadores**: parte das UFs autoriza NFC-e em SEFAZ própria (AM, BA, GO, MT, MS, PE, PR, SP, MG, RS...) e o resto via **SVRS**. A NFC-e **não usa SVC-AN/SVC-RS**; a contingência é **off-line**. Fonte: https://www.sef.sc.gov.br/... e aviso SVRS 2024 via https://www.projetoacbr.com.br/forum/tags/svrs/ (lidos 16/10/2026). Lista oficial completa por UF: **NÃO ACHADO** em página única; precisa ser montada UF a UF.
5. **Contingência off-line (tpEmis=9)**: gerar o XML localmente com QR Code de contingência, imprimir DANFE com aviso, e **transmitir em até 24 h** (maioria das UFs; algumas aceitam 1º dia útil). Multas por atraso são definidas por UF. Fontes: https://www.sefaz.pe.gov.br/Servicos/Nota-Fiscal-de-Consumidor-Eletronica/Paginas/contingencia.aspx (lido 16/10/2026); https://tdn.totvs.com.br/download/attachments/207356053/Tutorial%20Auditoria%20NFC-e.pdf (lido 16/10/2026). A ACBr avisa que a **biblioteca não controla contingência automaticamente**; é responsabilidade da aplicação. Fonte: https://projetoacbr.com.br/?p=9834 (lido 16/10/2026).
6. **CSC (Código de Segurança do Contribuinte)** + **QR Code versão 3** (NT 2025.001) com hash SHA-256; só os 2 CSC mais recentes valem. Fonte: https://www.sefin.ro.gov.br/portalsefin/downloads/PERGUNTAS-FREQUENTES-NFCE-FINAL.pdf (lido 16/10/2026).
7. **DANFE NFC-e** (bobina 58/80 mm, QR Code, chave, tributos aproximados IBPT) e, a partir de 03/08/2026, **DANFE Simplificado Tipo 2** (NT 2026.003). Fonte: https://portalspedbrasil.com.br/?p=20953 (lido 16/10/2026).
8. **Validação por schema XSD** antes de enviar (os pacotes PL_010 mudam a cada NT).
9. **Guarda do XML autorizado**: emitente guarda **5 anos** (CTN); o fisco agora guarda 132 meses (Ajuste SINIEF 2/2025), e a SEFAZ-SP esclareceu que os 132 meses **não** vinculam o contribuinte. Fontes: https://legislacao.fazenda.sp.gov.br/Paginas/RC31869_2025.aspx (lido 16/10/2026); https://www.contabeis.com.br/artigos/70492/... (lido 16/10/2026).
10. **Credenciamento por UF** (online na maioria; AC e AL exigem protocolo/presencial). Fonte: https://ajuda.alterdata.com.br/shopbase/como-gerar-codigo-csc-token-por-estado-86698373.html (lido 16/10/2026).
11. **Credenciamento da software house (PAF-NFC-e) em Santa Catarina**: Ato DIAT 54/2026 (11/09/2026) exige que **a empresa desenvolvedora** seja credenciada na SEF/SC, siga a Especificação de Requisitos v03.00.00 e registre cada contribuinte usuário no SAT. Diz expressamente que **"o uso de serviços de mensageria não afasta as obrigações da empresa desenvolvedora"**, ou seja, **vale mesmo usando a Focus**. Fonte: https://legislacao.sef.sc.gov.br/html/atos_diat/2026/AtoDiat_26_054.htm (lido 16/10/2026). Outras UFs com exigência semelhante: **NÃO ACHADO** (precisa checar UF a UF antes de vender para restaurantes fora de SP).

### 1.2 Certificado digital A1 (inevitável em qualquer cenário)

| Fonte | Preço e-CNPJ A1, 12 meses | Lido em |
|---|---|---|
| https://www.omie.com.br/blog/qual-e-o-valor-do-certificado-digital-a1-e-a3-em-2026/ | ~R$ 235 tabela; R$ 219,90 em campanha | 16/10/2026 |
| https://razonet.com.br/contabilidade-digital/como-tirar-o-certificado-digital-e-cnpj-em-2026 | R$ 200–350 | 16/10/2026 |
| https://rolmyjuncontabilidade.com.br/certificado-digital/certificado-digital-preco/ | R$ 165–280 | 16/10/2026 |
| CRCPR, aviso de contratação direta 12/2026 (https://www3.crcpr.org.br/crcpr/conteudo/licitacoes/sei_1185486_aviso_de_contratacao_direta_12_2026.pdf) | R$ 247,71/unidade (referência de licitação) | 16/10/2026 |

Faixa adotada: **R$ 165–350/ano por restaurante**. O MaWall não paga isso; o restaurante compra na AC e sobe o .pfx no sistema (Focus ou emissor próprio, tanto faz).

### 1.3 SEFAZ não cobra

Nenhum portal estadual, FAQ de credenciamento ou provedor lido menciona taxa de credenciamento, de CSC ou por nota autorizada (SP: https://nfe.io/docs/nota-fiscal-consumidor/credenciamento-nfc-e, lido 16/10/2026; RO: FAQ SEFIN acima; AM/BA/CE/DF/ES/GO/AC/AL: tabela Alterdata acima). Afirmação literal "é gratuito" para todas as 27 UFs: **NÃO ACHADO**; tratar como **INFERÊNCIA forte**.

### 1.4 "Emissor gratuito" público

- O antigo **Emissor Gratuito de NF-e** (Sebrae/SEFAZ-SP) foi descontinuado e **nunca emitiu NFC-e** ("o emissor gratuito da NF-e não está preparado para emitir a NFC-e"). Fonte: https://simplifique.contmatic.com.br/blogs/como-emitir-nota-fiscal (lido 16/10/2026).
- **Nota Fiscal Fácil (NFF)**: regime especial nacional (Ajuste SINIEF 37/19, ENCAT + Procergs), app Android/iOS **gratuito**, sem certificado digital, módulos para MEI (NF-e e NFC-e, desde abr/2024) e varejo do Simples (NFC-e, desde abr/2023), **em estados aderentes** (ES, RS, SC...). Fontes: https://sefaz.es.gov.br/Noticia/mais-de-63-mil-contribuintes-do-simples-nacional-podem-utilizar-aplicativo-gratuito-nota-fiscal-facil-nff (lido 16/10/2026); https://sefaz.es.gov.br/Media/Sefaz/NFF/Manual_NFF_MEI.pdf (lido 16/10/2026). **É operação manual no celular, sem API** — não integra com PDV nenhum. Serve como "plano B" para um restaurante que não quer pagar nada, mas o MaWall não conseguiria gerar a nota a partir do pedido. API de integração NFF: **NÃO ACHADO**.

---

## 2. O que custa o provedor (preços lidos em 16/10/2026)

### 2.1 Focus NFe — https://focusnfe.com.br/precos/ (lido 16/10/2026)

| Plano | Mensal | Franquia | Adicional | CNPJs |
|---|---|---|---|---|
| Solo | R$ 94,90 | 100 documentos | R$ 0,11 | 1 |
| Start | R$ 119,90 | 100 docs **por CNPJ** | R$ 0,11; **+R$ 39,90 por CNPJ adicional** | 3 |
| Growth | R$ 572,00 | 4.000 docs | R$ 0,125 | ilimitados |
| **Retail (NFCe)** | **R$ 62,90** | 500 NFC-e + 100 NF-e | R$ 0,055/NFC-e; R$ 0,16/NF-e | **1 CNPJ/CPF** |
| **Retail+ (NFCe)** | **R$ 657,90** | 9.000 NFC-e + 1.000 NF-e | R$ 0,065/NFC-e; R$ 0,16/NF-e | **ilimitados** |
| Enterprise | consulte | — | — | ilimitados |

Nota: os preços subiram desde a leitura de 15/10 registrada em outras fontes (Retail R$ 59,90 → 62,90; Retail+ 629,90 → 657,90; adicionais 0,05 → 0,055). A FAQ diz que "todos os nossos planos permitem a utilização da nossa API REST por um ou mais CNPJs", mas o cartão do Retail diz "1 CNPJ/CPF". Os Termos de Uso preveem **plano de parceiros/revenda** em que o revendedor "se responsabiliza integralmente pelos pagamentos referentes às empresas usuárias finais" (https://focusnfe.com.br/termos-de-uso/, lido 16/10/2026). Preço do plano de parceiros: **NÃO ACHADO** (só comercial). Caso real multi-CNPJ via API: SistemaPET, +90 CNPJs (https://focusnfe.com.br/casos-de-sucesso/sistemapet/, lido 16/10/2026).

**Custo efetivo por restaurante na Focus (INFERÊNCIA, assumindo 600 NFC-e/mês = 20/dia por restaurante):**
- Retail individual: **R$ 62,90 + 100×0,055 = R$ 68,40/restaurante/mês**.
- Retail+ compartilhado: 10 restaurantes = 6.000 notas → R$ 657,90 → **R$ 65,79/rest.**; 20 rest. = 12.000 → 657,90 + 3.000×0,065 = R$ 852,90 → **R$ 42,65/rest.**; 50 rest. = 30.000 → R$ 2.022,90 → **R$ 40,46/rest.**; limite assintótico 600×0,065 = **R$ 39/rest.**

### 2.2 NFE.io — https://nfe.io/precos/emissao-nfce (lido 16/10/2026)

| Plano | Preço | NFC-e/mês | CNPJs |
|---|---|---|---|
| Inicial (anual) | R$ 1.056/ano (= R$ 88/mês) | até 700 | até 2 |
| Base (mensal) | R$ 220/mês | até 2.000 | "CNPJ ilimitado" (bloco geral) |
| Base (anual) | R$ 2.112/ano (= R$ 176/mês) | até 2.000 | ilimitado |
| Crescimento (mensal) | R$ 410/mês | até 5.000 | ilimitado |
| Crescimento (anual) | R$ 3.936/ano (= R$ 328/mês) | até 5.000 | ilimitado |

Preço do excedente: **NÃO ACHADO** na página. Efetivo (INFERÊNCIA, 600 notas/rest.): Base anual com 3 restaurantes → R$ 58,7/rest.; Crescimento anual com 8 restaurantes → **R$ 41/rest.**; por nota R$ 0,066–0,088.

### 2.3 Outros

- **WebmaniaBR**: "a partir de R$ 29,90/mês" em README antigo do plugin WooCommerce (https://wordpress.org/plugins/nota-fiscal-eletronica-woocommerce/, lido 16/10/2026); tabela atual com franquia de NFC-e: **NÃO ACHADO**.
- **TecnoSpeed PlugNotas**: preço público **NÃO ACHADO** (só comercial; cobrança por volumetria inferida de https://blog.tecnospeed.com.br/?p=26457, lido 16/10/2026).
- **eNotas**: **NÃO ACHADO**.
- **Nuvem Fiscal**: morta (memória do projeto, 15/10).

---

## 3. Quanto a regra muda por ano (carga de manutenção)

Lista oficial do Portal NF-e: a página `nfe.fazenda.gov.br/portal/listaConteudo.aspx` deu "too many redirects" no fetch (16/10/2026) — **NÃO ACHADO** em fonte primária; contagem abaixo montada de fontes secundárias (Inventti, TecnoSpeed, Senior, NotaGateway, fórum ACBr, Portal SPED Brasil), todas lidas em 16/10/2026.

| Ano | NTs / versões que afetam NF-e/NFC-e (modelo 55/65) | Comentário |
|---|---|---|
| 2024 | NT 2024.001/2024.002 e revisões de 2023.001/2023.004 — contagem precisa **NÃO ACHADO**; **INFERÊNCIA**: 3–5 publicações | ano "normal" |
| 2025 | **NT 2025.001** v1.00→v1.03 (QR Code v3, resposta síncrona), v1.02 (set/25), v1.05; **NT 2025.002-RTC** v1.00 (mar), 1.01 (15/04), 1.10 (09/06), 1.20 (30/07), 1.30 (03/10), 1.31 (11/11), 1.32 (25/11), 1.33, 1.34 (dez); **NT 2014.001 EPEC** revisada; Informe Técnico 2025.003 (URL QR Code GO); **Ajustes SINIEF 11, 12, 30, 43/2025** (NFC-e para CNPJ, DANFE simplificado) | **≥ 14 publicações com impacto em código** |
| 2026 (até 16/10) | **NT 2025.002** 1.35, 1.36 (30/04), 1.40 (20/05), 1.50 (03/06), 1.51 (jul); **NT 2026.002** v1.00 e v1.10 (DANFE Tipo 2, contingência off-line NF-e, alerta CNPJ irregular); **NT 2026.003** (leiaute DANFE Tipo 2, produção 03/08/2026); **NT 2026.004** (CNPJ alfanumérico); **NT 2014.001 v1.40** (15/07, EPEC); **NT 2026.006**; **Ajustes SINIEF 9, 11, 12, 13/2026** (revogação do fim da NFC-e para CNPJ; endereço obrigatório em delivery com NFC-e; prorrogação da vedação de NF-e que referencia NFC-e para 05/10/2026) | **≥ 12 publicações em 9,5 meses** |

Fontes principais: https://inventti.com.br/?p=24547 ; https://notagateway.com.br/?p=12830 ; https://www.projetoacbr.com.br/forum/topic/93915-... ; https://documentacao.senior.com.br/exigenciaslegais/destaques/reforma-tributaria/reforma-notas-informes ; https://portalspedbrasil.com.br/forum/nfc-e-revogacao-do-ajuste-sinief-11-25-nada-muda-ajuste-sinief-no-12-de-6-de-abril-de-2026/ ; https://inventti.com.br/?p=24366 (todas lidas 16/10/2026).

**Tamanho da reforma tributária (IBS/CBS/IS):**
- A NT 2025.002 cria o grupo **UB** (IBS/CBS/IS por item), novos totais, novos eventos, regras de validação (UB12-10 etc.), referenciamento de devoluções (VC02-14), rastreabilidade — a v1.40 "endurece significativamente as validações" (https://inventti.com.br/?p=24547, lido 16/10/2026).
- **12 versões em 16 meses** (1.00 → 1.51). Prazo de obrigatoriedade mudou **5 vezes** (prod. 06/10/2025 → 10/11/2025 → 05/01/2026 → 03/08/2026 regime normal / 04/01/2027 Simples → **suspenso sem data** pela v1.51, Ato Conjunto CGIBS/RFB nº 1 de 31/07/2026). Fonte: https://notagateway.com.br/?p=13897 (lido 16/10/2026).
- Para o Simples Nacional (CRT 1/2/4 — a maioria dos restaurantes) a tributação IBS/CBS só começa em **2027**; o grupo é dispensado até lá (NT 2025.002 v1.20, https://inventti.com.br/?p=22702, lido 16/10/2026). Isso **não** dispensa o emissor de aceitar e validar o schema novo.
- Depois de 2027 vêm as **tabelas de classificação cClassTrib (IT 2025.002)**, alíquotas por UF/município, split payment — ou seja, a carga de manutenção **cresce** em 2027-2028, não diminui.

**Leitura prática (INFERÊNCIA):** quem emite sozinho precisa absorver **uma mudança com impacto em código a cada 3–5 semanas** em 2025-2026, com prazos de homologação de 30–60 dias e datas que mudam depois de publicadas.

---

## 4. Bibliotecas abertas: estado em 16/10/2026

| Biblioteca | Linguagem | Licença | Estrelas | Último commit | NFC-e | Contingência off-line | NT 2025.002 | Observação |
|---|---|---|---|---|---|---|---|---|
| **nfephp-org/sped-nfe** | PHP | LGPLv3 **ou MIT** | 1.6k | **02/10/2026** | sim, todas as UFs | lib monta XML com tpEmis=9; controle é da aplicação | **v1.20 + schemas PL_010 v1.30** declarados no README | referência do ecossistema; 2.444 commits; sem releases formais no GitHub (tags via Packagist). https://github.com/nfephp-org/sped-nfe |
| **akretion/nfelib** | Python | MIT | 214 | **14/10/2026** (bump 3.1.0) | parse/build/sign/validate; `NfceClient` SOAP **BETA** | não menciona | **não menciona** (bindings do pacote 9k / NT 2022.003) | gera classes a partir dos XSD; transmissão ainda beta. https://github.com/akretion/nfelib |
| **erpbrasil/erpbrasil.edoc** | Python | MIT | 28 | **05/10/2026** (3.2.0) | autorização síncrona + QR Code | não menciona | não menciona | camada de transmissão da localização Odoo (OCA/l10n-brazil); testes com VCR; Python 3.8–3.10. https://github.com/erpbrasil/erpbrasil.edoc |
| **ZeusAutomacao/DFe.NET** | .NET | LGPL-2.1 | 892 | **24/09/2026** | NF-e/NFC-e 3.10 e 4.00 | exemplo DANFE em contingência | **"parcialmente"** (PR #1649, issue #1615) | "não lhe dá quaisquer garantias de suporte". https://github.com/ZeusAutomacao/DFe.NET |
| **Unimake/DFe** | .NET | **MIT** | 80 | **15/10/2026** | sim | não menciona | sim (commits de 2026 tratam NT) | mantido pela Unimake (empresa); NuGet Unimake.DFe. https://github.com/Unimake/DFe |
| **wmixvideo/nfe** (nfe-java) | Java | Apache-2.0 | 763 | **14/10/2026** (release Maven) | menciona "nota do consumidor" sem detalhar | não menciona | não menciona | foco em NF-e 55. https://github.com/wmixvideo/nfe |
| **ACBr (ACBrNFe)** | Free Pascal/Delphi | LGPL (fontes) | — | compilações semanais | sim, completo | lib **não** controla contingência automaticamente | sim (fórum acompanha cada versão) | fonte LGPL; **binários da ACBrLib só para assinantes**: **ACBr Pro R$ 1.500/ano** (12× R$ 155,13), "assinatura exclusiva para software houses", renovação automática. Fontes: https://projetoacbr.com.br/?p=9955 e https://www.projetoacbr.com.br/aceite-acbr-pro-anual (lidas 16/10/2026). Compilar do SVN com Lazarus é possível e grátis. Documentação "não é nada dev-friendly" (relato em https://www.tabnews.com.br/Crazynds/minha-saga-com-a-emissao-de-nfs-e, lido 16/10/2026). |

### 4.1 Node/TypeScript (o stack do MaWall)

| Pacote | Licença | Estrelas | Último push | Cobre | Buracos |
|---|---|---|---|---|---|
| **nfewizard-org/nfewizard-io** (+ `@nfewizard/nfce`, `@nfewizard/danfe`) | **GPL-3.0** | 317 | **09/10/2026** | autorização NF-e/NFC-e, consulta, inutilização, cancelamento, CC-e, EPEC, DFe, DANFE, validação XSD (Java **ou** JS) | **GPL-3 contamina o backend** (SaaS proprietário: cuidado); "testado apenas em SP"; só A1; QR Code **não documentado**; contingência off-line NFC-e **não** citada (só EPEC); 4 contribuidores; README cita v1.30 e v1.35 da NT 2025.002 (inconsistente). https://github.com/nfewizard-org/nfewizard-io ; ~60 mil downloads (https://www.tabnews.com.br/Maurelima/2-anos-da-minha-primeira-lib-open-source-como-a-nfewizard-evoluiu-60-mil-downloads, lido 16/10/2026) |
| **lealhugui/node-dfe** | MIT | 259 | **20/03/2023 — ARQUIVADO** | NF-e/NFC-e | morto |
| **JoaoHenriqueBarbosa/FinOpenPOS** (`@finopenpos/fiscal`) | MIT | 104 | 09/10/2026 | port TS da sped-nfe (DDD), xml-crypto + fast-xml-parser, SOAP 1.2 via **curl com mTLS** (Bun não aceita PFX), EPEC/offline para NFC-e | projeto de PDV de 1 pessoa; não é lib publicada; prova que o port é factível e mostra a armadilha do mTLS em Node |
| **node-sped-pdf** | — | — | — | só **DANFE** NF-e/NFC-e a partir do XML | não emite |
| **felipesauer/monitor-sefaz** | MIT | 15 | 16/10/2026 | monitor de disponibilidade das 27 SEFAZ | útil como auxiliar |
| **zensoft-br/sefaz-hub** | — | 0 | 09/2025 | catálogo de endpoints/schemas | útil como auxiliar |

**Veredito do ecossistema Node (INFERÊNCIA):** não existe biblioteca TypeScript madura, com licença permissiva, cobrindo contingência off-line + QR Code v3 + reforma tributária. A única viva (nfewizard) é GPL-3 e só testada em SP. Portanto um emissor próprio no MaWall seria **sidecar em PHP (sped-nfe)** ou **Python (nfelib + erpbrasil.edoc)** falando HTTP com o NestJS — exatamente o que a tarefa pediu para estimar.

---

## 5. Casos reais e estimativa honesta

### 5.1 O que quem emite direto relata

- Dev Delphi com 24 anos, começando NFC-e com ACBr: "usar ACBr é grátis, mas a manutenção de toda a lógica fica por conta do desenvolvedor"; dúvida se as regras do CE seguem o resto do país. Fonte: https://www.projetoacbr.com.br/forum/profile/83299-claytonocn07/content/ (lido 16/10/2026).
- Autor da nfewizard: NTs "extensas", regras que "mudam com frequência", rejeições "difíceis de entender", diferenças entre estados/ambientes/modelos; "muitas equipes gastam tempo demais recriando essa base fiscal". Fonte: TabNews acima.
- Thread NFS-e (Crazynds): APIs pagas que só liberam homologação depois de pagar; ACBr com doc fraca e curso de ~R$ 1.500/ano; provedor pago cobrou R$ 1.500 de implantação + R$ 500/mês e atualiza integração "em 1 ou 2 semanas" quando a regra muda. Fonte: https://www.tabnews.com.br/Crazynds/minha-saga-com-a-emissao-de-nfs-e (lido 16/10/2026).
- Bug relatado no fórum ACBr: PDV reaproveita NFC-e pendente após timeout, incrementa nNF e gera duplicata sem chave — o tipo de defeito que aparece **só em produção** com contingência. Fonte: https://www.projetoacbr.com.br/forum/tags/contingencia%20offline/ (lido 16/10/2026).
- Relato com números de horas/mês de uma software house pequena mantendo emissor próprio: **NÃO ACHADO**.

### 5.2 Esforço para construir (INFERÊNCIA, 1 dev sênior em tempo integral)

Arquitetura assumida: NestJS continua dono do pedido/caixa; um **serviço auxiliar em PHP 8 + sped-nfe** (container próprio na Railway) recebe JSON, monta/assina/valida/transmite, devolve XML + protocolo; NestJS guarda XML no Postgres/R2, gera DANFE (node-sped-pdf ou o próprio sped-da), e controla fila/contingência.

| Fase | Semanas | O que inclui |
|---|---|---|
| Sidecar PHP + sped-nfe: autorização síncrona NFC-e, consulta, cancelamento, inutilização, status; mTLS com PFX por tenant; homologação em SP | 2–3 | o "feliz" |
| Modelagem fiscal do cardápio: NCM, CFOP, CSOSN/CST, cClassTrib (2027), tributos aproximados IBPT, regras de arredondamento, desconto/acréscimo/pagamentos (grupo pag com cartão/Pix e `tpIntegra`) | 2–3 | é aqui que a maioria erra; cada rejeição 7xx custa horas |
| Contingência off-line: numeração, QR Code de contingência, fila de retransmissão 24 h, reconciliação, duplicatas, DANFE com aviso | 1,5–2 | FinOpenPOS e ACBr mostram que é o ponto mais frágil |
| DANFE NFC-e bobina + DANFE Simplificado Tipo 2 (NT 2026.003) na impressora térmica | 1 | |
| Multi-UF: mapa de autorizadores, credenciamento, CSC por tenant, testes em SVRS + 2 SEFAZ próprias | 1–2 | só se vender fora de SP |
| Guarda 5 anos, auditoria, exportação ao contador (XML em lote), tela de erros | 1 | |
| **Total** | **8,5–12 semanas** (≈ 340–480 h) | sem PAF-NFC-e/SC, sem NF-e 55 |

Com salário/hora sênior de **R$ 120–200** (INFERÊNCIA de mercado BR 2026), construção = **R$ 41 mil – 96 mil** em custo direto, ou o equivalente em produto não entregue.

### 5.3 Esforço para manter (INFERÊNCIA)

Do §3: 12–14 publicações/ano com impacto em código. Por publicação: ler NT (2–4 h), atualizar sped-nfe/schemas e testar em homologação (4–8 h), regressão da contingência/DANFE (2–4 h), deploy e acompanhamento (1–2 h) → **9–18 h cada** → **110–250 h/ano** → **~10–20 h/mês** só de acompanhamento, mais **~5–10 h/mês** de incidentes (SEFAZ fora, rejeição nova, certificado vencido, timeout de autorização) → **15–30 h/mês ≈ R$ 1.800 – 6.000/mês**. Com ACBrLib no lugar do sped-nfe, somar **R$ 1.500/ano** do ACBr Pro.

### 5.4 Ponto de equilíbrio (INFERÊNCIA; 600 NFC-e/restaurante/mês)

Custo do provedor por restaurante (R$ X/mês): Focus Retail individual **R$ 68**; Focus Retail+ compartilhado **R$ 40–66** conforme escala; NFe.io **R$ 41–59**.

| Provedor | X (R$/rest./mês) | Nº de restaurantes para a manutenção empatar (R$ 1.800–6.000/mês) | Para amortizar a construção (R$ 41–96 mil) em 24 meses, somar |
|---|---|---|---|
| Focus Retail individual | 68 | 26–88 | +25–59 restaurantes |
| Focus Retail+ (≥20 rest.) | ~42 | 43–143 | +41–95 |
| NFe.io Crescimento anual | ~41 | 44–146 | +42–98 |

Resumo: **o emissor próprio só se paga com algo entre 60 e 150 restaurantes ativos emitindo todo mês**, e isso assumindo que a Focus/NFe.io não negociem desconto de parceiro (os Termos da Focus preveem plano de revenda — preço **NÃO ACHADO**). O MaWall hoje está pré-receita (memória 17/09: ~R$ 2,4 mi pré-receita), com GO de 1 restaurante.

### 5.5 Riscos que o dinheiro não mostra

1. **Licença**: nfewizard é GPL-3 → ou sidecar isolado por rede ou não usar. sped-nfe (MIT/LGPL) e nfelib (MIT) são seguros.
2. **mTLS em Node**: o `https.Agent` com PFX funciona no Node 22, mas o FinOpenPOS precisou de curl por causa do Bun — não é o caso do MaWall, mas o PHP já resolve isso nativamente.
3. **PAF-NFC-e em SC (Ato DIAT 54/2026)**: credenciamento da *software house* é obrigatório **com ou sem provedor**. Antes de vender em SC, cumprir a Especificação v03.00.00 e os anexos I–IV. Outras UFs: checar.
4. **Prazo de 24 h da contingência** com multa por UF: um bug de retransmissão vira passivo fiscal do restaurante, não do MaWall — mas a reputação é do MaWall.
5. **2027**: cClassTrib, alíquotas IBS/CBS por município, split payment — a conta de manutenção sobe.

---

## 6. Recomendação (INFERÊNCIA)

1. **Agora (0–20 restaurantes)**: provedor. Pedir **à Focus o preço do plano de parceiros/revenda** (os Termos preveem) e **à NFe.io o excedente do plano Base/Crescimento** (CNPJ ilimitado a R$ 176–328/mês anual). Comparar com Retail+ (R$ 657,90, ilimitado) quando passar de ~10 restaurantes.
2. **Repassar o certificado A1 (R$ 165–350/ano) ao restaurante** como pré-requisito, igual a todo PDV do mercado; nunca comprar em nome do MaWall.
3. **Manter o código do MaWall agnóstico ao provedor** (interface `FiscalProvider` com Focus como 1ª implementação) para que, se um dia houver 100+ restaurantes, o sidecar PHP + sped-nfe entre atrás da mesma interface sem reescrever o PDV.
4. **Não construir emissor próprio em 2026-2027**: 12 versões de NT em 16 meses e prazos que mudam depois de publicados fazem da reforma tributária o pior momento possível para assumir essa manutenção.
5. **Checar PAF-NFC-e por UF antes de vender fora de SP** (SC já exige credenciamento da software house mesmo com provedor).
