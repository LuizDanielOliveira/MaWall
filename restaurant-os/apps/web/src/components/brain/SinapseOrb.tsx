import { forwardRef, useId } from "react";

/*
 * A SINAPSE TEM CARA. A personagem e uma bolinha de pelucia laranja,
 * macia, com olhos pretos brilhantes, bochechas coradas, um sorriso aberto e
 * um brotinho de QUATRO petalas na cabeca. As quatro petalas sao a marca: as
 * quatro estacoes em volta da mesa (RestaurantOsMark), com o botao no meio no
 * lugar do ponto do logo.
 *
 * Volume sem degrade: cada luz e cada sombra e uma forma chapada desfocada
 * (`feGaussianBlur`), recortada pelo corpo, como o halo da tela.
 *
 * MOVIMENTO (principios de animacao, nao enfeite):
 *
 *   - compressao e esticada com o volume preservado (largura x altura ~ 1);
 *   - antecipacao: antes de pular ela agacha;
 *   - continuidade: o brotinho chega atrasado e balanca depois que o corpo
 *     para; as petalas tremem por ultimo;
 *   - paralaxe: com o cursor, os olhos andam mais que a boca e a boca mais
 *     que as bochechas, e o rosto parece ter profundidade;
 *   - ciclos com periodos diferentes (respiro, balanco, piscada, olhada) para
 *     a repeticao nunca ficar evidente.
 *
 *   idle       respira, o brotinho balanca, pisca (as vezes duas vezes),
 *              olha para os lados; de vez em quando da um pulinho de alegria
 *   listening  a pessoa digita: inclina a cabeca e concorda no ritmo, olhos
 *              maiores e brilhando para o campo, petalas abertas
 *   thinking   olha para cima, boquinha de "hum", as petalas giram de quarto
 *              em quarto e acendem uma a uma (ela consulta as estacoes), e
 *              bolinhas de pensamento sobem
 *   searching  as petalas viram helice, o botao fica azul e solta ondas de
 *              radar; ela procura com o corpo e os olhos de um lado a outro
 *   speaking   a boca fala em silabas de tamanhos diferentes e o corpo pula
 *              junto; ondas de voz do lado
 *   done       agacha, pula esticada, cai amassada e balanca como gelatina;
 *              olhos felizes, petalas estouram, brilhos e o selo de feito (so
 *              depois que o servidor confirmou)
 *   still      parada, olhos abertos: resposta antiga ou ninguem olhando
 *
 * Os movimentos do corpo inteiro moram em tres caixas HTML (pose, ritmo e
 * respiro), que o navegador anima no compositor; dentro do desenho so mexem
 * rosto e brotinho. As cores sao identidade (iguais nos dois temas) e moram
 * em brain-chat.css (nenhuma cor literal aqui). O movimento continuo obedece
 * `--bchat-play` e some com movimento reduzido.
 *
 * Pelinhos vetoriais seguem o volume, com tufos no contorno e fios curtos
 * iluminados. A textura e deterministica, sem ruido animado nem bitmap.
 * Tres tamanhos: `hero` (o inicio) tem tudo; `row` (ao lado da resposta) tem
 * corpo, brotinho e rosto; `mini` (botao da aba, marca) e parada: corpo,
 * brotinho, olhos, bochechas e o sorriso. O menu do sistema usa o MESMO
 * desenho em imagem (`.ros-sinapse-mark`, operations-shell-v2.css), porque
 * ele carrega antes desta tela: mudou o desenho aqui, refaca a marca de la.
 *
 * Decorativa: aria-hidden. O estado em palavras mora no texto ao lado.
 *
 * Comentario sem acento de proposito (catraca de i18n).
 */

export type OrbState =
  | "idle"
  | "listening"
  | "thinking"
  | "searching"
  | "speaking"
  | "done"
  | "still";

export type OrbSize = "hero" | "row" | "mini";

/*
 * O grande e o da linha usam o mesmo enquadramento: na viagem do inicio para
 * a conversa a linha parte do retangulo do grande, e a personagem nao pode
 * mudar de tamanho no meio do caminho. O mini (que nunca viaja) corta rente
 * ao corpo para o rosto ficar legivel em 22px.
 */
const VIEW_BOX: Record<OrbSize, string> = {
  hero: "3 3 134 134",
  row: "3 3 134 134",
  mini: "11 11 118 118",
};

const round = (value: number) => Math.round(value * 100) / 100;

/*
 * Corpo redondo, com as bochechas cheias e o queixo macio. O brotinho de
 * quatro petalas continua sendo a assinatura, sem afunilar a cabeca.
 */
function puff(): string {
  return [
    "M70 39",
    "C96 38 117 54 119 78",
    "C122 101 107 123 85 127",
    "C76 130 64 130 55 127",
    "C33 123 18 101 21 78",
    "C23 54 44 38 70 39",
    "Z",
  ].join(" ");
}

const BODY = puff();

/* A borda de cima do corpo, onde o veludo pega luz. */
const CROWN = "M24 80 C24 57 45 40 70 41 C94 40 113 56 116 76";

/* Cada camada e UM caminho, nao centenas de elementos no DOM. */
function furOutline(count: number, light: boolean): string {
  return Array.from({ length: count }, (_, index) => {
    const angle = (index / count) * Math.PI * 2;
    if (Math.sin(angle) < 0.2 !== light) return "";
    const x = 70 + Math.cos(angle) * 48;
    const y = 84 + Math.sin(angle) * 44;
    const length = 1.4 + ((index * 7) % 9) * 0.27;
    const dx = Math.cos(angle);
    const dy = Math.sin(angle);
    return `M${round(x - dx * 2)} ${round(y - dy * 2)} Q${round(x - dy * 0.8)} ${round(y + dx * 0.8)} ${round(x + dx * length - dy * 0.7)} ${round(y + dy * length + dx * 0.7)}`;
  }).join(" ");
}

function furTexture(light: boolean): string {
  return Array.from({ length: 420 }, (_, index) => {
    const angle = index * 2.399963;
    const radius = Math.sqrt((index + 0.5) / 420);
    const x = 70 + Math.cos(angle) * 47 * radius;
    const y = 84 + Math.sin(angle) * 43 * radius;
    // O rosto tem veludo curto: os olhos e a boca continuam legiveis.
    if (((x - 70) / 31) ** 2 + ((y - 85) / 22) ** 2 < 1) return "";
    if ((index % 3 !== 0) !== light) return "";
    const dx = (x - 70) / 48;
    const dy = (y - 67) / 56;
    const length = 1.1 + ((index * 11) % 8) * 0.22;
    return `M${round(x)} ${round(y)} q${round(dx * length * 0.25 - 0.4)} ${round(dy * length * 0.5)} ${round(dx * length)} ${round(dy * length + 0.5)}`;
  }).join(" ");
}

const FUR_LIGHT = furTexture(true);
const FUR_SHADE = furTexture(false);
const FUR_RIM_LIGHT = furOutline(176, true);
const FUR_RIM_SHADE = furOutline(176, false);
const FUR_MINI_LIGHT = furOutline(48, true);
const FUR_MINI_SHADE = furOutline(48, false);

/* O botao do brotinho: onde as quatro petalas se encontram. */
const BUD = { x: 71, y: 28.5 };

/*
 * Uma petala que nasce no botao e cresce na direcao `angle`: base fina e
 * cabeca redonda, como uma gota deitada.
 */
function petal(angle: number, length: number, width: number): string {
  const radians = (angle * Math.PI) / 180;
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  const at = (u: number, v: number) =>
    `${round(BUD.x + u * cos - v * sin)} ${round(BUD.y + u * sin + v * cos)}`;
  return [
    `M${at(0, 0)}`,
    `C${at(0.18 * length, -0.62 * width)} ${at(1.02 * length, -0.78 * width)} ${at(length, 0)}`,
    `C${at(1.02 * length, 0.78 * width)} ${at(0.18 * length, 0.62 * width)} ${at(0, 0)}`,
    "Z",
  ].join(" ");
}

/* O brilho de uma petala: uma elipse na cabeca dela, puxada para a luz. */
function petalShine(angle: number, length: number, width: number): string {
  const radians = (angle * Math.PI) / 180;
  const cx = BUD.x + 0.58 * length * Math.cos(radians) - 0.9;
  const cy = BUD.y + 0.58 * length * Math.sin(radians) - 1.3;
  const rx = round(0.3 * width);
  const ry = round(0.2 * width);
  const dx = rx * Math.cos(radians);
  const dy = rx * Math.sin(radians);
  const from = `${round(cx - dx)} ${round(cy - dy)}`;
  const to = `${round(cx + dx)} ${round(cy + dy)}`;
  return `M${from} A${rx} ${ry} ${angle} 1 0 ${to} A${rx} ${ry} ${angle} 1 0 ${from} Z`;
}

/* As quatro petalas, na ordem do logo (a de cima e a de baixo cheias, as
   outras duas mais claras). */
const PETALS = (
  [
    ["tl", -134, 19, 19.5],
    ["tr", -40, 21.5, 21.5],
    ["br", 38, 15, 15.5],
    ["bl", 142, 14.5, 15],
  ] as const
).map(([key, angle, length, width]) => ({
  key,
  d: petal(angle, length, width),
  shine: petalShine(angle, length, width),
}));

/* Brilho de quatro pontas (as curvas passam pelo centro). */
function sparkle(x: number, y: number, size: number): string {
  return [
    `M${x} ${round(y - size)}`,
    `Q${x} ${y} ${round(x + size)} ${y}`,
    `Q${x} ${y} ${x} ${round(y + size)}`,
    `Q${x} ${y} ${round(x - size)} ${y}`,
    `Q${x} ${y} ${x} ${round(y - size)}`,
    "Z",
  ].join(" ");
}

const SPARKS = [
  sparkle(16, 58, 5.6),
  sparkle(125, 62, 4.8),
  sparkle(25, 30, 4),
  sparkle(118, 30, 3.8),
  sparkle(9, 96, 3.2),
  sparkle(132, 100, 3.4),
];

export const SinapseOrb = forwardRef<
  HTMLSpanElement,
  { state: OrbState; size: OrbSize; className?: string }
>(function SinapseOrb({ state, size, className }, ref) {
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const bodyClip = `bchat-char-body-${uid}`;
  const soft = `bchat-char-soft-${uid}`;
  const softer = `bchat-char-softer-${uid}`;
  const fuzz = `bchat-char-fuzz-${uid}`;
  const hero = size === "hero";
  const full = size !== "mini";
  return (
    <span
      ref={ref}
      className={`bchat-orb is-${size}${className ? ` ${className}` : ""}`}
      data-state={state}
      aria-hidden="true"
    >
      {hero && <span className="bchat-orb-halo" />}
      {hero && <span className="bchat-char-ground" />}
      <span className="bchat-char-pose">
        <span className="bchat-char-rig">
          <span className="bchat-char-breath">
            <svg
              className="bchat-char"
              viewBox={VIEW_BOX[size]}
              width="1em"
              height="1em"
              focusable="false"
              aria-hidden="true"
            >
              <defs>
                <clipPath id={bodyClip}>
                  <path d={BODY} />
                </clipPath>
                <filter id={soft} x="-50%" y="-50%" width="200%" height="200%">
                  <feGaussianBlur stdDeviation="9" />
                </filter>
                <filter
                  id={softer}
                  x="-50%"
                  y="-50%"
                  width="200%"
                  height="200%"
                >
                  <feGaussianBlur stdDeviation="3.2" />
                </filter>
                <filter id={fuzz} x="-50%" y="-50%" width="200%" height="200%">
                  <feGaussianBlur stdDeviation="1.3" />
                </filter>
              </defs>

              {/* o brotinho: fica atras do corpo, preso no alto da cabeca */}
              <g className="bchat-char-sprout">
                <g className="bchat-char-stalk">
                  <path
                    className="bchat-char-stem"
                    d="M70 50 C69.7 43 70.4 36 71 29.5"
                  />
                  {full && (
                    <circle
                      className="bchat-char-sonar"
                      cx={BUD.x}
                      cy={BUD.y}
                      r="7"
                    />
                  )}
                  <g className="bchat-char-petals">
                    {PETALS.map((item) => (
                      <g
                        key={item.key}
                        className={`bchat-char-petal is-${item.key}`}
                      >
                        <path className="bchat-char-petal-skin" d={item.d} />
                        {full && (
                          <path
                            className="bchat-char-petal-shine"
                            d={item.shine}
                            filter={`url(#${fuzz})`}
                          />
                        )}
                      </g>
                    ))}
                    <circle
                      className="bchat-char-bud"
                      cx={BUD.x}
                      cy={BUD.y}
                      r="2.3"
                    />
                  </g>
                </g>
              </g>

              <g className="bchat-char-fur-rim">
                <path
                  className="bchat-char-fur-shade"
                  d={hero ? FUR_RIM_SHADE : FUR_MINI_SHADE}
                />
                <path
                  className="bchat-char-fur-light"
                  d={hero ? FUR_RIM_LIGHT : FUR_MINI_LIGHT}
                />
              </g>

              {/* volume macio e pelinhos que acompanham a luz */}
              <g clipPath={`url(#${bodyClip})`}>
                <path className="bchat-char-edge" d={BODY} />
                <ellipse
                  className="bchat-char-core"
                  cx="70"
                  cy="82"
                  rx="43"
                  ry="39"
                  filter={`url(#${soft})`}
                />
                <ellipse
                  className="bchat-char-light"
                  cx="58"
                  cy="60"
                  rx="32"
                  ry="25"
                  filter={`url(#${soft})`}
                />
                {full && (
                  <>
                    <ellipse
                      className="bchat-char-contact"
                      cx="70"
                      cy="130"
                      rx="34"
                      ry="10"
                      filter={`url(#${softer})`}
                    />
                    <path
                      className="bchat-char-sheen"
                      d={CROWN}
                      filter={`url(#${fuzz})`}
                    />
                    <ellipse
                      className="bchat-char-spec"
                      cx="47"
                      cy="54"
                      rx="12"
                      ry="6"
                      transform="rotate(-32 52 55)"
                      filter={`url(#${softer})`}
                    />
                  </>
                )}
                {hero && (
                  <g className="bchat-char-fur">
                    <path className="bchat-char-fur-shade" d={FUR_SHADE} />
                    <path className="bchat-char-fur-light" d={FUR_LIGHT} />
                  </g>
                )}
              </g>

              {/* o rosto: cada parte anda um tanto com o olhar (profundidade) */}
              <g>
                <g className="bchat-char-blush" filter={`url(#${softer})`}>
                  <circle cx="39" cy="92" r="8" />
                  <circle cx="101" cy="92" r="8" />
                </g>
                <g className="bchat-char-gaze">
                  <g className="bchat-char-eyes">
                    <g className="bchat-char-lids">
                      <g>
                        <ellipse
                          className="bchat-char-ball"
                          cx="53"
                          cy="79"
                          rx="7.3"
                          ry="10.1"
                        />
                        {full && (
                          <path
                            className="bchat-char-ball-shine"
                            d="M49.3 83.6 Q53 87.3 56.7 83.6"
                          />
                        )}
                        <circle
                          className="bchat-char-glint"
                          cx="55.2"
                          cy="75.2"
                          r="2.7"
                        />
                        {hero && (
                          <circle
                            className="bchat-char-glint-small"
                            cx="50.4"
                            cy="82.2"
                            r="1.15"
                          />
                        )}
                      </g>
                      <g>
                        <ellipse
                          className="bchat-char-ball"
                          cx="87"
                          cy="79"
                          rx="7.3"
                          ry="10.1"
                        />
                        {full && (
                          <path
                            className="bchat-char-ball-shine"
                            d="M83.3 83.6 Q87 87.3 90.7 83.6"
                          />
                        )}
                        <circle
                          className="bchat-char-glint"
                          cx="89.2"
                          cy="75.2"
                          r="2.7"
                        />
                        {hero && (
                          <circle
                            className="bchat-char-glint-small"
                            cx="84.4"
                            cy="82.2"
                            r="1.15"
                          />
                        )}
                      </g>
                    </g>
                    {full && (
                      <path
                        className="bchat-char-happy"
                        d="M46.6 82 Q53 73 59.4 82 M80.6 82 Q87 73 93.4 82"
                      />
                    )}
                  </g>
                </g>
                <g className="bchat-char-mouth">
                  <g className="bchat-char-smile">
                    <path
                      className="bchat-char-mouth-in"
                      d="M64 87.6 Q70 89.3 76 87.6 C75.6 93.6 72.6 95.8 70 95.8 C67.4 95.8 64.4 93.6 64 87.6 Z"
                    />
                    {full && (
                      <path
                        className="bchat-char-tongue"
                        d="M66.2 93.4 Q70 90.4 73.8 93.4 Q72.1 95.7 70 95.8 Q67.9 95.7 66.2 93.4 Z"
                      />
                    )}
                  </g>
                  {full && (
                    <ellipse
                      className="bchat-char-oh"
                      cx="70"
                      cy="91"
                      rx="2.7"
                      ry="3.3"
                    />
                  )}
                </g>
              </g>
            </svg>
          </span>
        </span>
      </span>

      {/* o que nao amassa com o corpo: pensamentos, voz, brilhos e o selo */}
      {full && (
        <svg
          className="bchat-char-fx"
          viewBox={VIEW_BOX[size]}
          width="1em"
          height="1em"
          focusable="false"
          aria-hidden="true"
        >
          {hero && (
            <g className="bchat-char-think">
              <circle
                className="bchat-char-think-dot"
                cx="97"
                cy="27"
                r="2.3"
              />
              <circle
                className="bchat-char-think-dot is-2"
                cx="105"
                cy="19"
                r="2.9"
              />
              <circle
                className="bchat-char-think-dot is-3"
                cx="114.5"
                cy="11.5"
                r="3.5"
              />
            </g>
          )}
          {hero && (
            <g className="bchat-char-voice">
              <path className="bchat-char-wave" d="M123 84 Q127.5 91 123 98" />
              <path
                className="bchat-char-wave is-2"
                d="M129 78.5 Q136 91 129 103.5"
              />
            </g>
          )}
          <g className="bchat-char-done">
            {hero &&
              SPARKS.map((d, index) => (
                <path
                  key={d}
                  className={`bchat-char-spark is-${index + 1}`}
                  d={d}
                />
              ))}
            <g className="bchat-char-badge">
              <circle
                className="bchat-char-badge-disc"
                cx="108"
                cy="52"
                r="8.5"
              />
              <path
                className="bchat-char-badge-mark"
                d="M103.8 52.4 L106.9 55.3 L112.4 49.2"
              />
            </g>
          </g>
        </svg>
      )}
    </span>
  );
});
