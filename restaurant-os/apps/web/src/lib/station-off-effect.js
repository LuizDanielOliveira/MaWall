/**
 * O QUE DESLIGAR ESTA ESTACAO FAZ, para a tela perguntar antes.
 *
 * `LAST_ACTIVE`: era a ultima, e a loja inteira sai esgotada. `DEFAULT`: os
 * produtos sem estacao mudam de destino. `null`: so trava o que sai dela, e o
 * aviso de produtos travados ja conta isso.
 *
 * Modulo proprio, e nao ao lado de `stationBlocksSale`: aquele viaja no fecho da
 * rota `delivery`, que esta no teto, e isto so a aba Producao usa.
 */
export function stationOffEffect(station, stations) {
  if (!station?.isActive) return null;
  const others = (stations ?? []).filter(
    (other) => other.isActive && other.id !== station.id,
  );
  if (others.length === 0) return "LAST_ACTIVE";
  return station.isDefault ? "DEFAULT" : null;
}
