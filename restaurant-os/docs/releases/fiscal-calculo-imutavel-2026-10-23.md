# NFC-e: cálculo preservado e recuperação por identidade original

## Problema e resultado

Uma repetição de emissão não pode consultar outro emitente nem recalcular a mesma
referência com o catálogo atual sem uma decisão explícita. A entrega registra o
cálculo e a configuração utilizados, separa a data de cada envio e mantém a
consulta de conciliação antes de repetir um resultado incerto.

- `FiscalConfigurationRevision` preserva o conteúdo de perfil, categoria ou
  produto. `FiscalConfigurationActivation` registra vigência e ordem por filial,
  UF, CRT e operação. Edição manual, CSV e importação iFood publicam junto com a
  alteração, na mesma transação. O primeiro baseline registra a observação real,
  sem reconstruir retroativamente o cadastro.
- Revisões são deduplicadas por entidade e conteúdo; alterações comuns trabalham
  com os alvos modificados. Baseline e mudança de contexto podem ler o catálogo
  completo. Não se copia o catálogo inteiro para cada edição ou nota.
- `FiscalCalculationRevision` preserva o payload sem `data_emissao`, identidade
  do emitente, referências de configuração, período, regras e hash dos fatos da
  venda. A passagem de PAID para SETTLED e uma permutação equivalente de itens não
  são alterações comerciais; valores, estornos e destinatário são.
- `FiscalEmissionDispatch` guarda os bytes exatos e seu hash para cada claim.
  Tentativa, dispatch e evento SUBMITTED são atômicos. HTTP ocorre após commit.
  A data pode ser renovada no mesmo período; envio envelhecido, relógio inválido
  ou mudança de período/regra impedem o POST.
- O banco protege as quatro tabelas contra alteração/exclusão e verifica os
  vínculos entre filial, documento, tentativa, configuração e conteúdo enviado.
  A migração é expansiva, sem backfill de notas ou alíquotas.

## Operação e revisão

Consultas, XML e cancelamento usam a identidade original. Legado sem snapshot
não obtém permissão para reemitir a partir de um 404 da conta atual. Para XML ou
cancelamento de documento autorizado, a recuperação limitada exige uma consulta
nova com a chave original exata e registra a prova sob trava. Isso não cria um
cálculo histórico nem libera REISSUE. Cancelamento conserva as regras e o prazo
do documento original.

Pendências retornam `REVIEW_REQUIRED` e HTTP 409 na ação manual, sem substituir o
estado fiscal real por uma rejeição fictícia. A interface mantém o aviso e só
oferece **Tentar após revisão** para `SALE_CHANGED` ou
`CONFIGURATION_UNAVAILABLE`, em estado elegível e para usuário autorizado.
Cancelar não chama a API; confirmar faz uma solicitação. O servidor revalida tudo
sob trava e volta a consultar o provedor quando necessário. O worker não executa
essa recuperação automaticamente.

Identidade divergente, snapshot inválido, período alterado ou legado sem prova
continuam bloqueados. Não existe nesta entrega um endpoint para inventar ou
inserir prova histórica. A recuperação desses casos exige investigação conforme
o [runbook de emissão](../runbooks/fiscal-immutable-dispatch.md).

## Privacidade, armazenamento e rollback

Snapshots e corpos enviados ficam privados e não são expostos nas listagens ou
eventos públicos. Retenção, inventário de dados e isolamento incluem os novos
modelos, seguindo a política fiscal existente. Deduplicação reduz cópias de
cadastro; notas e tentativas ainda acrescentam evidências. Isso não é garantia de
capacidade do plano Hobby.

Antes de uso, um rollback pode deixar tabelas aditivas vazias. Após o primeiro
snapshot, não voltar a um binário que reconstrua reenvios a partir do catálogo
atual. Preservar o histórico; não remover triggers ou evidências para desfazer
um bloqueio.

## Verificações locais

- PostgreSQL descartável, três suítes: **100/100 casos aprovados**. Inclui
  concorrência, CPF/estorno, duas revisões na mesma referência, identidade
  original, chave diferente/404, XML, cancelamento após mudança de UF, imutabilidade
  do dispatch, vigência do catálogo e rollback real de cadastro/histórico.
- Interface fiscal, três suítes: **62/62 casos aprovados**, incluindo os dois
  bloqueios recuperáveis, confirmação, foco, chamada única, 409 e autorização
  efetiva. Typecheck web aprovado.
- Catálogo e seus escritores: **157 testes unitários aprovados**. Os cenários
  PostgreSQL do catálogo fazem parte dos 100 acima; não são somados outra vez.
- Prisma validate/generate e verificação de isolamento aprovados. Revisão
  independente não encontrou bloqueador remanescente nos caminhos examinados.

O recibo de atestação integral e a verificação do SHA publicado são evidências
separadas. A prova da PR469, anterior a este pacote, não cobre estas mudanças.
Nenhum teste local aqui descrito emite nota real, homologa provedor ou certifica
cenários físicos.

## Limites de 2027 e ativação

O pacote não ativa NFC-e, iFood nem gravações de integração. Cadastro empresarial,
credenciais, confirmação contábil e homologação continuam necessários. Também
não libera o cálculo de 2027, não presume CBS futura e não implementa uma
tela/API de agendamento de configuração futura. A infraestrutura temporal e os
snapshots resolvem parte do código pendente; matriz tributária, decomposição de
preço e contrato de totais permanecem explicitados no
[relatório RTC 2027](fiscal-rtc-2027-preparacao-2026-10-23.md).
