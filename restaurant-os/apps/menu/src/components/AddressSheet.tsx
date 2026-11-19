import { Icon } from './Icon';

/*
 * A FOLHA DE ENDERECO DA LOJA 2.0 (prototipo v6, 17/11/2026).
 *
 * A folha em si continua sendo a `Sheet` que o App monta na rota `/endereco`
 * em volta do `AddressStep` (a rota guarda o "voltar" do aparelho, o foco e os
 * contratos de teste). O que mudou foi a FORMA do que vai dentro dela e de
 * como o endereco aparece fora dela — e esta e a parte pequena e comum: o
 * texto da folha nova e o cartao "Para onde levamos?" / "Rua tal ✓ Trocar"
 * que a sacola e o fechamento mostram. Nada aqui cota, valida ou guarda: o
 * motor continua inteiro no `AddressStep`.
 */
export const ADDRESS_COPY = {
  askTitle: 'Para onde levamos?',
  askHint: 'Só o CEP e o número',
  change: 'Trocar',
  confirmedLabel: (street: string) => `Entregar em ${street}`,
  cepTitle: 'Onde entregamos?',
  cepLeft: (left: number) => `${left} a digitar`,
  numberMissing: 'Falta só o número',
  noNumber: 'Minha casa não tem número',
  noCep: 'Não sei o CEP',
  noCepTitle: 'Sem o CEP a loja não acha a rua',
  noCepHint: 'Procure pelo nome da rua no site dos Correios e volte com o número do CEP.',
  noCepLink: 'Buscar o CEP nos Correios',
  noCepBack: 'Voltar para o CEP',
  saved: 'Seus endereços',
  etaTile: 'Chega em',
  etaValue: (minutes: number) => `${minutes} min`,
  outTitle: 'Ainda não entregamos aí',
  outPickup: 'Retirar na loja',
  free: 'Grátis',
  retryCep: 'Tentar outro CEP',
  referenceAdd: 'Ponto de referência (opcional)',
  mapFrom: ' do restaurante',
  mapNear: (km: string, minutes: number | null) => minutes ? `${km} km · chega em ${minutes} min` : `${km} km do restaurante`,
} as const;

/** O endereco do Correios para quem nao sabe o CEP (busca por logradouro). */
export const CORREIOS_CEP_URL = 'https://buscacepinter.correios.com.br/app/endereco/index.php';

/**
 * O endereco de entrega FORA da folha: o convite tracejado quando ainda nao ha
 * endereco, e o cartao verde confirmado (com "Trocar") quando ha. A sacola e o
 * fechamento usam o mesmo cartao — antes eram uma frase solta e um botao.
 */
export function AddressSummary({ street, detail, near = null, disabled = false, onChange, changeClassName }: {
  /** Rua confirmada pela cotacao; `null` = ainda nao ha endereco cotado. */
  street: string | null;
  detail?: string | null;
  disabled?: boolean;
  onChange: () => void;
  /** "2,4 km · chega em 35 min": com ele, o cartao ganha o mapinha com o pino (prototipo v6). */
  near?: string | null;
  /** Classe extra do "Trocar" (o fechamento mantem `shop-co__alter`, que os contratos procuram). */
  changeClassName?: string;
}) {
  if (!street) {
    return <button type="button" className="shop-adask" disabled={disabled} onClick={onChange}>
      <Icon name="pin" /><span><strong>{ADDRESS_COPY.askTitle}</strong><small>{ADDRESS_COPY.askHint}</small></span><Icon name="chevron-right" />
    </button>;
  }
  const found = <div className="shop-adfound">
    <span className="shop-adfound__ck" aria-hidden="true"><Icon name="check" /></span>
    <span className="shop-adfound__t"><strong>{street}</strong>{detail ? <small>{detail}</small> : null}</span>
    <button type="button" className={changeClassName ? `shop-adfound__go ${changeClassName}` : "shop-adfound__go"} disabled={disabled} onClick={onChange} aria-label={`${ADDRESS_COPY.change}: ${ADDRESS_COPY.confirmedLabel(street)}`}>{ADDRESS_COPY.change}</button>
  </div>;
  if (!near) return found;
  return <div className="shop-ckaddr">
    <MapCard label={near} />
    {found}
  </div>;
}

/**
 * O MAPINHA DO PROTOTIPO: ruas desenhadas em CSS e o pino caindo no centro. Nao e
 * mapa de verdade (o Mapbox fica na folha, onde a pessoa ajusta o pino); aqui ele
 * so diz "achamos voce" com a distancia e o prazo.
 */
export function MapCard({ label }: { label: string }) {
  return <div className="shop-mapc" aria-hidden="true">
    <span className="shop-mapc__pin"><Icon name="pin" /></span>
    <small>{label}</small>
  </div>;
}
