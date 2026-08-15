import { domAnimation } from "motion/react";

/**
 * Pacote de features do motion isolado em modulo proprio: o RosMotionProvider
 * o traz por import() dinamico (LazyMotion), entao este codigo sai do entry e
 * vira o chunk assets/motion-features-*.js — que tambem e semeado no precache
 * offline do garcom (ver criticalOfflineManifest em vite.config.ts).
 *
 * Manter SOMENTE o default export aqui: qualquer export nomeado que outro
 * modulo importasse estaticamente puxaria o pacote de volta para o entry.
 */
export default domAnimation;
