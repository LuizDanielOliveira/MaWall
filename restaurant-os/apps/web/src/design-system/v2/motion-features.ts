import { domAnimation } from "motion/react";

/**
 * Pacote de features do motion isolado em modulo proprio: o RosMotionProvider
 * o traz por import() dinamico (LazyMotion), entao este codigo sai do entry e
 * vira o chunk assets/motion-features-*.js — que entra no precache junto com
 * todo o grafo de codigo do painel (ver apps/web/pwa-policy.mjs).
 *
 * Manter SOMENTE o default export aqui: qualquer export nomeado que outro
 * modulo importasse estaticamente puxaria o pacote de volta para o entry.
 */
export default domAnimation;
