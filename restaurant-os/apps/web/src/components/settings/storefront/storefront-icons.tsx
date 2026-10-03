import {
  Activity,
  Award,
  BadgeCheck,
  Banknote,
  Bike,
  CalendarClock,
  Clock,
  CreditCard,
  FingerprintPattern,
  Hourglass,
  House,
  Images,
  Info,
  Landmark,
  Link2,
  Megaphone,
  MessageSquareText,
  Package,
  PanelsTopLeft,
  PartyPopper,
  Pizza,
  Route,
  ScanQrCode,
  ShieldUser,
  SlidersHorizontal,
  Smartphone,
  Sparkles,
  Star,
  Store,
  SwatchBook,
  Ticket,
  UserRound,
  Wallet,
  Zap,
  type LucideIcon,
} from "lucide-react";
import type { StorefrontIconName } from "./areas";

/*
 * O registro diz o NOME do icone; este mapa e o unico lugar que liga o nome
 * ao desenho (lucide-react, a unica biblioteca de icones do painel — ver
 * `design-singularity-contract`). O Pix nao tem icone proprio na lucide; o raio
 * e o simbolo de "na hora" que a loja usa no selo do Pix.
 *
 * Icone que outra tela tambem importa vira um chunk proprio no build (o
 * Rolldown separa o modulo compartilhado) e uma resposta a mais na rota
 * daquela tela. Por isso, onde havia escolha, a aba usa desenhos que so ela
 * usa (`ScanQrCode`, `PartyPopper`, `ShieldUser`, `Images`, `PanelsTopLeft`,
 * `SwatchBook`, `Cog` no trilho): trocar por um icone ja usado no salao, nas
 * integracoes, em Configuracoes ou na casca do app muda o orcamento de bytes
 * DAQUELAS rotas.
 */
const ICONS: Record<StorefrontIconName, LucideIcon> = {
  home: House,
  palette: SwatchBook,
  sparkles: Sparkles,
  bike: Bike,
  wallet: Wallet,
  ticket: Ticket,
  sliders: SlidersHorizontal,
  store: Store,
  badge: BadgeCheck,
  image: Images,
  info: Info,
  layout: PanelsTopLeft,
  megaphone: Megaphone,
  star: Star,
  smartphone: Smartphone,
  pizza: Pizza,
  package: Package,
  clock: Clock,
  hourglass: Hourglass,
  qr: ScanQrCode,
  route: Route,
  pix: Zap,
  card: CreditCard,
  banknote: Banknote,
  landmark: Landmark,
  gift: PartyPopper,
  award: Award,
  user: UserRound,
  fingerprint: FingerprintPattern,
  link: Link2,
  shield: ShieldUser,
  activity: Activity,
  calendar: CalendarClock,
  sms: MessageSquareText,
};

export function StorefrontIcon({
  name,
  size = 18,
}: {
  name: StorefrontIconName;
  size?: number;
}) {
  const Icon = ICONS[name];
  return <Icon size={size} aria-hidden="true" />;
}
