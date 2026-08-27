-- O PIX FICA LIGADO ONDE HA CONTA PARA RECEBER — E DESLIGADO ONDE NAO HA.
--
-- ESTA MIGRACAO CONSERTA A ANTERIOR, E O DEFEITO E DE DEPLOY, NAO DE LOGICA.
--
-- Em 26/08 a `20260826180000_pix_e_cartao_ja_vem_ligados` fez duas coisas na
-- mesma release: mudou o default do Pix para `OFFERED` e ligou a coluna em toda
-- filial ja existente. O comentario dela termina dizendo, com todas as letras,
-- que aquilo so era defensavel porque "a trava foi escrita junto" — a trava
-- sendo `online-pix-policy.ts`, que pergunta ao registry se a filial tem CONTA
-- VINCULADA capaz de emitir Pix e devolve `disabled` quando nao tem.
--
-- A frase estava certa sobre o codigo e errada sobre o mundo. Migracao e codigo
-- nao sobem juntos: no Railway o `preDeployCommand` roda as migracoes ANTES do
-- healthcheck. O deploy daquela release reprovou no healthcheck, e o resultado
-- foi o pior arranjo possivel dos dois — o BANCO com a coluna ligada em todo
-- mundo, e o CODIGO ainda na versao anterior, que decidia o Pix com duas
-- entradas (capability + coluna) e nao conhecia a trava.
--
-- O efeito ao vivo: TODA filial com linha de settings passou a anunciar "pague
-- por Pix" na vitrine publica, inclusive as que nunca autorizaram o Mercado
-- Pago. O cliente escolhe Pix, `createTicketPixCharge` recusa por
-- `PIX_ONLINE_NOT_CONFIGURED`, e o pedido nasce SEM QR. E exatamente o defeito
-- que o comentario da migracao anterior descreve como hipotese — ele deixou de
-- ser hipotese porque metade da release ficou no chao.
--
-- QUEM DESCOBRIU FOI O MONITOR SINTETICO, e vale registrar: a loja dele e uma
-- vitrine publicada, a assercao dele exige que ela nao tenha como cobrar
-- ninguem, e ele reprovou a cada ciclo desde o backfill. Foi a unica coisa da
-- frota que percebeu o estado partido.
--
-- ---------------------------------------------------------------------------
-- O QUE ESTA LINHA FAZ, E O QUE ELA DELIBERADAMENTE NAO FAZ.
-- ---------------------------------------------------------------------------
--
-- Ela move para o BANCO a mesma pergunta que o codigo ja faz em memoria: existe
-- `PaymentProviderAccount` ACTIVE do `mercadopago` nesta filial, com
-- `credentialRef` e `externalAccountRef` gravados? A condicao e copia literal
-- de `MercadoPagoProviderRegistry.availableFor` — de proposito, porque duas
-- redacoes da mesma regra divergem no primeiro campo novo.
--
-- As duas condicoes `IS NOT NULL` sao HOJE redundantes, e ficam escritas assim
-- mesmo: a constraint `PaymentProviderAccount_active_requires_credential_check`
-- ja exige `credentialRef` e `externalAccountRef` juntos em toda linha ACTIVE.
-- Copiar `availableFor` inteiro custa duas linhas e paga sozinho se um dia
-- aquela constraint afrouxar — a regra do Pix nao afrouxa junto.
--
-- Com isso o estado partido deixa de existir: com o codigo NOVO no ar nada
-- muda (ele ja devolvia `disabled` nessas filiais), e com o codigo VELHO no ar
-- a vitrine para de prometer Pix que nao existe. A correcao passa a valer
-- independentemente de qual metade da release esta rodando, que e a propriedade
-- que faltava.
--
-- O DEFAULT CONTINUA `OFFERED`, e isso nao e descuido. Filial nova nasce pronta
-- para o Pix, e como filial nova tambem nasce sem conta vinculada, a vitrine
-- dela mostra `disabled` ate o vinculo acontecer — e no minuto do vinculo o
-- Pix aparece sozinho, sem ninguem abrir tela nenhuma. Era esse o pedido.
--
-- O QUE SE PERDE, DITO SEM MAQUIAGEM: uma filial que tenha escolhido `OFFERED`
-- a mao e depois perdido o vinculo (revogado no painel do provedor, conta
-- expirada) volta para `DISABLED` e vai precisar religar quando revincular. Nao
-- da para distinguir essa linha das que o backfill tocou — o `UPDATE` cru nao
-- mexe em `updatedAt`, entao nao existe marca. Aceitavel porque, nesse estado,
-- a vitrine dela ja nao oferecia Pix de qualquer forma: a coluna dizia `OFFERED`
-- e o cliente nao via botao nenhum. Estamos alinhando o registro com o que a
-- loja de fato faz, nao tirando uma capacidade em uso.
--
-- `REQUIRED` NAO E TOCADO. Quem exige pagamento antecipado fez uma escolha forte
-- e explicita; se essa filial estiver sem conta, o lugar de gritar e o painel e
-- o alerta, nao um `UPDATE` silencioso que afrouxa a regra dela.
UPDATE "BranchSettings" AS s
   SET "publicOrderOnlinePixMode" = 'DISABLED'
 WHERE s."publicOrderOnlinePixMode" = 'OFFERED'
   AND NOT EXISTS (
     SELECT 1
       FROM "PaymentProviderAccount" AS a
      WHERE a."tenantId" = s."tenantId"
        AND a."branchId" = s."branchId"
        AND a."provider" = 'mercadopago'
        AND a."status" = 'ACTIVE'
        AND a."credentialRef" IS NOT NULL
        AND a."externalAccountRef" IS NOT NULL
   );
