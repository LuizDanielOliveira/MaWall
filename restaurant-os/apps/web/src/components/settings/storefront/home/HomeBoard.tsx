import { useStorefrontEngine } from "../engine-context";
import { journeyMode } from "../signals";
import { FunnelTile } from "./FunnelTile";
import { HeroStatus } from "./HeroStatus";
import { JourneyBoard } from "./JourneyBoard";
import { NoticeStrip } from "./NoticeStrip";
import { PauseTile } from "./PauseTile";
import { PaymentsTile } from "./PaymentsTile";
import { ReadinessTile } from "./ReadinessTile";
import "../storefront-home.css";

/*
 * O INICIO (SPEC §3, "Sua loja esta vendendo agora?").
 *
 * Duas caras, decididas pelo que esta GRAVADO:
 *  - loja no ar: o painel do dia — o heroi (situacao, chave, link, QR,
 *    alertas), Pausar, Pronta para vender, Vendas do link (com o ticket
 *    medio), Como o cliente paga e a faixa do Aviso do dia + Modo defensivo;
 *  - loja fora do ar ou sem endereco: a jornada dos 8 essenciais.
 *
 * O quadro divide a altura que existe (SPEC §2): nada aqui faz a pagina
 * rolar no desktop. Sem o funil (API anterior), "Como o cliente paga" ocupa
 * a linha inteira em vez de deixar um buraco.
 */
export function HomeBoard() {
  const engine = useStorefrontEngine();
  if (journeyMode(engine.data)) return <JourneyBoard />;
  const funnel = Boolean(engine.data.funnel);
  return (
    <div className="sfx-home" data-funnel={funnel ? "true" : "false"}>
      <HeroStatus />
      <PauseTile />
      <ReadinessTile />
      <FunnelTile />
      <PaymentsTile wide={!funnel} />
      <NoticeStrip />
    </div>
  );
}
