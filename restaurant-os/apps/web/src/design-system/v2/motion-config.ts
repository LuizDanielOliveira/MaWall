export const rosMotion = {
  duration: {
    instant: 0.08,
    press: 0.09,
    fast: 0.14,
    base: 0.22,
    context: 0.36,
    spring: 0.48,
    drawer: 0.52,
    story: 0.72,
    /* Brasa v2 (docs/movimento-brasa.md): espelho de --ros-duration-hold,
       -breath, -fly e -arm em tokens.css. */
    /** Tempo de leitura de um veredito antes de a tela seguir. */
    hold: 1.4,
    /** Uma respiracao da espera humana (Folego). */
    breath: 2.4,
    /** O voo do Transito (ui/fly-to.ts). */
    fly: 0.52,
    /** Guarda do polegar: o botao recem trocado so aceita toque depois disto. */
    arm: 0.3,
  },
  /** Folego: a espera respira estas vezes e para acesa (--ros-breath-count). */
  breathCount: 3,
  /** Passo entre vizinhos na chegada em fila (ros-cascade), em segundos. */
  stagger: 0.036,
  ease: {
    enter: [0.16, 1, 0.3, 1] as const,
    standard: [0.2, 0, 0, 1] as const,
    exit: [0.4, 0, 1, 1] as const,
  },
  spring: {
    snappy: { type: "spring" as const, stiffness: 430, damping: 34, mass: 0.72 },
    gentle: { type: "spring" as const, stiffness: 250, damping: 30, mass: 0.9 },
    /* Movimento Brasa: os mesmos parametros amostrados em --ros-ease-spring e
       --ros-ease-drawer (tokens.css), para JS e CSS descreverem UMA mola. */
    brasa: { type: "spring" as const, stiffness: 380, damping: 22, mass: 0.8 },
    drawer: { type: "spring" as const, stiffness: 300, damping: 26, mass: 1 },
  },
  transition: {
    enter: { duration: 0.36, ease: [0.16, 1, 0.3, 1] as const },
    base: { duration: 0.22, ease: [0.2, 0, 0, 1] as const },
    exit: { duration: 0.14, ease: [0.4, 0, 1, 1] as const },
  },
} as const;

export const rosMotionVariants = {
  fade: {
    hidden: { opacity: 0 },
    visible: { opacity: 1 },
    exit: { opacity: 0 },
  },
  lift: {
    hidden: { opacity: 0, y: 12, scale: 0.985 },
    visible: { opacity: 1, y: 0, scale: 1 },
    exit: { opacity: 0, y: 6, scale: 0.992 },
  },
  list: {
    hidden: {},
    visible: {
      transition: {
        delayChildren: 0.04,
        staggerChildren: 0.045,
      },
    },
  },
  listItem: {
    hidden: { opacity: 0, y: 8 },
    visible: { opacity: 1, y: 0 },
  },
} as const;
