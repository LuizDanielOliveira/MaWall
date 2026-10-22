# Correções da auditoria do MaWall — 21/10/2026

Base: `0e8b6ce93b72642f2e9da7bc45c74e630c12af99`. Esta entrega não faz deploy,
não habilita emissão fiscal e não modifica pedidos, pagamentos ou certificados
de produção.

## Comportamentos corrigidos

1. **DANFE histórico:** lê o XML autorizado e sua identidade fiscal, sem remontar
   a nota a partir do cadastro atual do emitente, produto ou regras tributárias.
   Alterar ou remover o cadastro não altera o conteúdo da nota autorizada.
2. **XML imutável:** valida estrutura, namespace, chave, emitente, ambiente,
   protocolo e total antes de armazenar. HTML com HTTP 200 e documentos de outra
   identidade são recusados. O parser tem limites e recusa DTD. Esta validação
   não é verificação criptográfica de assinatura nem homologação SEFAZ.
   A prontidão para produção também confere bytes, hash e identidade da prova
   de homologação; uma referência legada a HTML não libera a filial. A leitura
   verifica até cinco autorizações recentes da mesma filial/CNPJ em paralelo,
   aceita a primeira válida e permanece bloqueada se nenhuma for comprovada.
   Não grava, reemite, descarta objetos nem consulta o emissor nesse processo.
3. **Recuperação de XML legado:** conteúdo comprovadamente inválido é registrado
   em evento imutável; a referência é retirada com comparação do estado anterior
   e a versão correta recebe uma chave vinculada ao hash. O objeto antigo não é
   sobrescrito. Falha de rede ou de integridade do download não autoriza descartar
   o ponteiro. A migração `20261021150000_fiscal_xml_recovery_identity` apenas
   amplia o CHECK para essas revisões. A contingência usa o DANFE original do
   provedor e só registra impressão após confirmação do operador.
4. **iFood agendado:** varredura paginada com limite por execução e retomada entre
   execuções impede que lojas sem autorização monopolizem as primeiras vagas.
   Uma autorização renovada permite tentar novamente; locks e revalidação antes
   de criar a comanda preservam concorrência, pausa e revogação.
   Um índice parcial por data de preparo e ID sustenta a paginação dos vínculos
   pendentes. Sua criação concorrente fica em migração separada; não foi
   atribuído a essa alteração um ganho de latência sem benchmark.
5. **CSV e exportação:** texto perigoso para planilhas é neutralizado sem alterar
   números monetários. CSV exige `report.view` e `report.export`; links do parceiro
   são filtrados no servidor após o cache e a interface acompanha a permissão.
   Isso não revoga uma URL do parceiro já entregue anteriormente.

Os itens 1 e 2/3 correspondem às duas falhas fiscais; os itens 4 e 5 cobrem as
três falhas de iFood (fila, fórmula CSV e permissão de exportação).

## Outras pendências verificadas

- O ensaio real revelou uma falha adicional no motor de backup: o catálogo
  financeiro atual ultrapassa o limite de argumentos de `json_build_object`
  do PostgreSQL. O gerador SQL foi corrigido para compor objetos maiores sem perder
  tabelas, métricas ou recortes. O primeiro ensaio falhou antes do dump, com
  `SNAPSHOT_PROCESS_EXITED`; seu relatório foi preservado. Para ensaiar o backup
  anterior à migração com o motor corrigido, o runner exige a escolha explícita
  `--previous-backup-engine current` e registra que isso não comprova o motor
  histórico. O cenário representa atualizar o serviço de backup antes da
  migração; não modifica nem declara funcionais os binários anteriores.
- [iFood Merchant, Review e Catalog](ifood-merchant-review-catalog-audit-2026-10-21.md):
  a conferência adicional identificou lacunas, cuja conclusão foi autorizada
  em seguida. A [entrega dos três módulos](ifood-modulos-entrega-2026-10-21.md)
  registra as correções, os gates por módulo e as evidências externas restantes.
  Testes locais não constituem homologação pelo parceiro.
- [Vigência RTC](fiscal-rtc-vigencia-2026-10-21.md): emissão do novo período de
  2027 ainda exige evolução do MaWall e definições oficiais pendentes. A tela
  antecipa esse limite, sem atribuí-lo ao cadastro do contador.
- Recuperação: o auditor reconhece separadamente o ensaio local versionado,
  exige identidade exata do schema, restore financeiro, verificação dos bytes
  e API restaurada. Prova local não preenche RPO/RTO nem recuperação dos dados
  de produção. O relatório JSON passa a incluir os problemas que motivam falha.
  O [ensaio com 335 migrações](evidence/recovery-schema335-local-2026-10-21T13-22-35-653Z-summary.json)
  passou no commit `57bca47a68cc09e4f06d4cad46efe21a20859bdb`:
  backups anterior/atual, verificação profunda, restore, 268 métricas financeiras,
  API atual e anterior sobre o restaurado e nova migração do backup anterior.
  A passagem inteira levou 218 segundos, em dados sintéticos locais; esse tempo
  não é uma estimativa de recuperação de produção. O cluster privado foi removido.
  Antes da publicação futura, atualizar o motor de backup e verificar um backup
  íntegro anterior às novas migrações: o motor histórico não foi comprovado pelo
  ensaio que explicitamente usa o motor corrigido.
- Desktop: instalador Windows beta.9 gerado localmente com `--publish never`.
  Os 34 arquivos de `src/` no ASAR correspondem byte a byte às fontes. Tamanho
  `120378895` bytes; SHA-256
  `38c11cdeddb425497d2af3bfc35b14ae0b3718b0b7d2fd493b5251537df3d52d`.
  ASAR: `9527be44e194e4dd6ba7e05fd1a1eb097848bf8972db6d30dfd22ad85e84d41a`.
  O pacote permanece sem assinatura, publicação, instalação ou impressão física
  comprovadas. O código desktop não foi alterado nesta entrega.

## Evidência de integração

Os testes focados de cada alteração antecedem a atestação completa do commit.
O recibo do gate em `docs/releases/evidence/gate/` é a fonte para o resultado
integral; esta descrição, por si só, não constitui atestação.

Os logs locais ficam em `artifacts/fiscal-completion-20261021/`. Nenhuma chave,
XML de cliente ou dado de produção foi necessário para esses ensaios.
