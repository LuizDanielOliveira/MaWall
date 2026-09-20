/**
 * O VEICULO DO ENTREGADOR, DESENHADO UMA VEZ SO.
 *
 * Ele nasceu dentro de `CourierOperationsModal` e ficou la enquanto so o
 * cadastro precisava dele. Quando a escolha de entregador virou uma LISTA
 * (20/09/2026) o desenho passou a ser pedido em dois lugares — e dois
 * desenhos do mesmo veiculo divergem no primeiro retoque que so um dos dois
 * recebe.
 *
 * O TIPO E `string` DE PROPOSITO. `DeliveryCourier.vehicle` chega do servidor
 * como texto livre; o cadastro e que restringe a três opcoes. Quem recebe um
 * valor que nao conhece desenha a MOTO — o veiculo mais comum da operacao —
 * em vez de um buraco: um `null` aqui viraria um quadrado vazio ao lado do
 * rosto da pessoa.
 *
 * `currentColor` em tudo: quem chama decide a tinta pelo contexto (o cadastro
 * usa a cor do estado; a lista usa a cor da pessoa no mapa).
 */
export function CourierVehicleGlyph({ vehicle }: { vehicle: string }) {
  if (vehicle === "CAR") {
    return (
      <svg viewBox="0 0 32 32" aria-hidden="true">
        <path d="m7 18 2.4-7.2A2.7 2.7 0 0 1 12 9h8a2.7 2.7 0 0 1 2.6 1.8L25 18" />
        <path d="M5.5 18.5h21v6h-21z" />
        <circle cx="9" cy="25" r="2" />
        <circle cx="23" cy="25" r="2" />
      </svg>
    );
  }
  if (vehicle === "BIKE") {
    return (
      <svg viewBox="0 0 32 32" aria-hidden="true">
        <circle cx="8" cy="23" r="5" />
        <circle cx="24" cy="23" r="5" />
        <path d="m8 23 5-10 5 10H8Zm5-10h6l5 10m-8-14h4" />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 32 32" aria-hidden="true">
      <circle cx="7" cy="23" r="4" />
      <circle cx="25" cy="23" r="4" />
      <path d="m7 23 6-9h6l6 9M13 14l3 9m1-12h5m-3 3 3 4" />
    </svg>
  );
}
