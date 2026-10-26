import { readAuthenticationTransition } from "./authorization-session";

export type ChatDraftHandoff = { take: () => string | null };

/** In-memory, single-use draft; never an instruction to send a chat request. */
export function createChatDraftHandoff(
  text: string,
  scope: string,
  currentScope: () => string,
): ChatDraftHandoff {
  const [phase, , generation] = readAuthenticationTransition();
  let consumed = false;
  return {
    take() {
      if (consumed) return null;
      consumed = true;
      const [currentPhase, , currentGeneration] = readAuthenticationTransition();
      return !phase && !currentPhase && generation === currentGeneration && scope && scope === currentScope()
        ? text
        : null;
    },
  };
}
