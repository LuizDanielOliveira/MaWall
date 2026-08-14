import { domAnimation } from "motion/react";

/**
 * Pacote de features do motion isolado em módulo próprio: o RosMotionProvider
 * o traz por import() dinâmico (LazyMotion), então este código sai do entry e
 * vira o chunk assets/motion-features-*.js — que também é semeado no precache
 * offline do garçom (ver criticalOfflineManifest em vite.config.ts).
 *
 * Manter SOMENTE o default export aqui: qualquer export nomeado que outro
 * módulo importasse estaticamente puxaria o pacote de volta para o entry.
 */
export default domAnimation;
