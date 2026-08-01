-- Onda 3 iFood — REGISTRO DE PEDIDO EXTERNO do Sob Demanda.
--
-- Uma entrega que nasceu no NOSSO canal (link publico, balcao, telefone) nao
-- existe do lado do parceiro. Antes de pedir entregador e preciso criar o
-- pedido la (POST /shipping/v1.0/merchants/{m}/orders), e esse POST exige
-- dados que a "DeliveryOrder" nao guarda: ela tem "addressLine", uma linha de
-- texto livre, e o parceiro cobra endereco ESTRUTURADO.
--
-- Cada coluna abaixo existe porque o parceiro RECLAMOU dela num 400 da sonda,
-- nesta ordem: `Delivery`, `Customer`, `Items`, depois `MerchantFee`,
-- `DeliveryAddress`, `Country`, `CountryCode`, `AreaCode`, `ID`. Coluna sem
-- reclamacao nao entra — payload inventado passa em todo teste daqui e e
-- recusado em producao.
--
-- Todas NULLABLE e sem default: o vazio precisa ser distinguivel do
-- preenchido. Um DEFAULT '' passaria pela validacao e mandaria endereco sem
-- numero para o parceiro, que e exatamente o erro que estas colunas evitam.
--
-- "externalOrderAt" e o carimbo de que o pedido EXISTE do outro lado.
-- Registrar nao e ter entregador: o entregador continua sendo "status", e so o
-- evento REQUEST_DRIVER_SUCCESS move para ASSIGNED. Ele tambem e o que impede
-- um SEGUNDO pedido externo na tentativa seguinte — com "externalOrderId"
-- gravado, a proxima chamada usa o caminho requestDriver.

ALTER TABLE "ChannelDriverRequest"
  ADD COLUMN IF NOT EXISTS "addressStreet" TEXT,
  ADD COLUMN IF NOT EXISTS "addressNumber" TEXT,
  ADD COLUMN IF NOT EXISTS "addressComplement" TEXT,
  ADD COLUMN IF NOT EXISTS "addressDistrict" TEXT,
  ADD COLUMN IF NOT EXISTS "addressCity" TEXT,
  ADD COLUMN IF NOT EXISTS "addressState" TEXT,
  ADD COLUMN IF NOT EXISTS "addressPostalCode" TEXT,
  ADD COLUMN IF NOT EXISTS "customerPhone" TEXT,
  ADD COLUMN IF NOT EXISTS "externalOrderAt" TIMESTAMP(3);
