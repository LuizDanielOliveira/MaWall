/**
 * O CONJUNTO UNIFICADO DE ÍCONES DA LOJA (Rodada 2, B-08).
 *
 * Antes eram catorze conjuntos de SVG inline espalhados por dez arquivos, com
 * oito espessuras diferentes e o peso óptico INVERTIDO (o check de 12px usava
 * o traço mais grosso da loja; a marca de 28px, o mais fino em proporção).
 * Este componente fixa a gramática: viewBox 24, traço 1.75, pontas e juntas
 * redondas, `currentColor` — a cor vem SEMPRE do texto ao lado, nunca de um
 * atributo. O tamanho vem do CSS (`.shop-icon` e os contextos), porque é o
 * contexto que sabe quanto espaço o desenho tem.
 *
 * Desenho novo entra AQUI, não inline: um `d` solto num componente é como a
 * família de espessuras voltou a divergir da última vez.
 */

const DRAWINGS = {
  "chevron-left": ["m15 6-6 6 6 6"],
  "chevron-right": ["m9 6 6 6-6 6"],
  photo: ["M4 4h16v16H4z", "m4 16 5-5 4 4 3-3 4 4", "M15 8h.01"],
  heart: [
    "M20.8 4.6a5.3 5.3 0 0 0-7.5 0L12 5.9l-1.3-1.3a5.3 5.3 0 0 0-7.5 7.5L12 21l8.8-8.9a5.3 5.3 0 0 0 0-7.5Z",
  ],
  play: ["m9 5 11 7-11 7V5Z"],
  /** Confirmação — toast ok, chip de cupom, chip de etapa concluída. */
  check: ["M5 12.5l5 5L19.5 7"],
  /** Relógio — loja fechada, contagem do Pix. */
  clock: ["M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z", "M12 7.5v5l3 2"],
  /** Informação — notas operacionais (motivo da recusa). */
  info: ["M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z", "M12 11v5", "M12 8v.01"],
  /** Alerta — toast de falha. */
  alert: ["M12 4.5l9.2 15.5H2.8z", "M12 10.5v4", "M12 17.5v.01"],
  /** Sem conexão — a faixa offline global. */
  "wifi-off": [
    "M4 4l16 16",
    "M5 10.5a11 11 0 0 1 6.2-3.1M14.7 8a11 11 0 0 1 4.3 2.5",
    "M8.2 14a6.5 6.5 0 0 1 3-1.5M13.9 13.1a6.5 6.5 0 0 1 1.9 1",
    "M12 18.5v.01",
  ],
  /** Mapa indisponível — o quadro 16/9 que segura o lugar do mapa. */
  "map-off": [
    "M4 4l16 16",
    "M9 5.5L4 7.5v12l5-2 6 2 5-2v-6",
    "M9 5.5l6 2 5-2v6",
    "M9 5.5v6M15 13.5v6",
  ],
  /** Sacola — modalidade e cardápio vazio. */
  bag: ["M6.5 8.5h11l-1.1 12h-8.8z", "M9 8.5V7a3 3 0 0 1 6 0v1.5"],
  /** Pino — bloco de endereço. */
  pin: [
    "M12 21.5s-7-6.4-7-11.3A7 7 0 0 1 19 10.2c0 4.9-7 11.3-7 11.3z",
    "M12 12.7a2.4 2.4 0 1 0 0-4.8 2.4 2.4 0 0 0 0 4.8z",
  ],
  /** Cupom — bloco de desconto. */
  ticket: ["M4 7.5h16v9H4z", "M15 9.5v.01M15 12v.01M15 14.5v.01"],
  /** Pessoa — bloco "quem vai receber". */
  user: [
    "M12 11.5a3.8 3.8 0 1 0 0-7.6 3.8 3.8 0 0 0 0 7.6z",
    "M5 20.5a7 7 0 0 1 14 0",
  ],
  /** Cartão — bloco de pagamento. */
  card: ["M3.5 6.5h17v11h-17z", "M3.5 10.5h17"],
  /** Copiar — o link do pedido e o código Pix. */
  copy: ["M9 9.5h11v11H9z", "M6 15.5H4.5v-11h11V6"],
  /** Compartilhar — o comprovante em grupo de família. */
  share: ["M12 3.5v11", "M8 7l4-3.5L16 7", "M6.5 11.5h-2v9h15v-9h-2"],
  /** Cancelar — desistir enquanto a loja não decidiu. */
  cancel: ["M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z", "M9 9l6 6M15 9l-6 6"],
  /** Novo pedido. */
  plus: ["M12 5.5v13M5.5 12h13"],
  /** Como chegar / ponto da entrega. */
  navigation: ["M12 3l7 18-7-4.4L5 21z"],
  /** Atualizar o acompanhamento. */
  refresh: ["M19.5 12a7.5 7.5 0 1 1-2.2-5.3", "M19.5 3.5v3.6h-3.6"],
  /** Cadeado — a linha de seguranca sob o CTA de pagar (Onda Paridade). */
  lock: ["M6.5 10.5h11v9h-11z", "M9 10.5V8a3 3 0 0 1 6 0v2.5"],
  /** Panela no fogo — o degrau ATIVO da trilha (Tela 03, tl-dot do preparo). */
  prep: [
    "M7 20h10",
    "M9 20c-.5-4 4-4.5 4-8",
    "M15 20c.5-4-4-4.5-4-8",
    "M6 4h12l-1.2 5a4.9 4.9 0 0 1-9.6 0z",
  ],
  /** Balao de conversa — o CTA "Falar com a loja" do rodape da Tela 03. */
  chat: [
    "M21 11.5a8.4 8.4 0 0 1-9.9 8.3L6 21l1.3-4.6A8.5 8.5 0 1 1 21 11.5z",
    "M9 10h6M9 13.5h4",
  ],
  /** Estrela — a secao "mais pedidos" (Tela 01, msec-head .star). */
  star: [
    "m12 3.5 2.6 5.6 6.1.6-4.6 4.1 1.3 6-5.4-3.1-5.4 3.1 1.3-6-4.6-4.1 6.1-.6z",
  ],
} as const;

export type IconName = keyof typeof DRAWINGS;

/**
 * Sempre decorativo (`aria-hidden`): o texto ao lado é quem fala. Ícone que
 * precisa falar sozinho é um botão sem rótulo — e esse é o defeito a corrigir,
 * não um caso para o ícone anunciar.
 */
export function Icon({
  name,
  className,
}: {
  name: IconName;
  className?: string;
}) {
  return (
    <svg
      className={className ? `shop-icon ${className}` : "shop-icon"}
      viewBox="0 0 24 24"
      aria-hidden="true"
      focusable="false"
    >
      {DRAWINGS[name].map((d) => (
        <path key={d} d={d} />
      ))}
    </svg>
  );
}
