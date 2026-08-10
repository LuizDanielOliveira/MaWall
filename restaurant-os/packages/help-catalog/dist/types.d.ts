export declare const HELP_LOCALES: readonly ["pt-BR", "en-US"];
export type HelpLocale = (typeof HELP_LOCALES)[number];
export type LocalizedText = Readonly<Record<HelpLocale, string>>;
export type HelpContentStatus = "STRUCTURAL_ONLY" | "REVIEWED";
export type HelpPermissionMode = "all" | "any";
export type HelpAudience = "authenticated" | "platform" | "waiter" | "kds" | "anonymous";
export type HelpStateKind = "default" | "loading" | "empty" | "error" | "permission" | "offline" | "disabled";
export type HelpState = Readonly<{
    stateId: string;
    kind: HelpStateKind;
    label: LocalizedText;
    description: LocalizedText;
}>;
export type HelpAction = Readonly<{
    actionId: string;
    surfaceId: string;
    label: LocalizedText;
    summary: LocalizedText;
    requiredPermissions: readonly string[];
    permissionMode: HelpPermissionMode;
    requiredFlags: readonly string[];
    stateIds: readonly string[];
    contentStatus: HelpContentStatus;
}>;
export type HelpSurface = Readonly<{
    surfaceId: string;
    label: LocalizedText;
    summary: LocalizedText;
    stateIds: readonly string[];
    actions: readonly HelpAction[];
}>;
/**
 * UM PASSO DE UM PROCEDIMENTO — o que fazer, onde, e como saber que deu certo.
 *
 * `expect` existe porque instrucao sem confirmacao nao serve na operacao: quem
 * segue o passo precisa saber se pode avancar ou se algo ficou pelo caminho. E
 * a diferenca entre "clique em Enviar" e "clique em Enviar; a comanda muda para
 * Em preparo e a cozinha recebe o som de entrada".
 */
export type HelpStep = Readonly<{
    /** O que fazer, em uma frase imperativa. */
    action: LocalizedText;
    /** Como confirmar que o passo funcionou. */
    expect: LocalizedText;
}>;
/**
 * PROCEDIMENTO: como se faz uma tarefa de ponta a ponta.
 *
 * POR QUE ISTO PRECISOU EXISTIR. Ate 10/08/2026 o catalogo de ajuda so sabia
 * descrever ESTRUTURA — que telas existem, que botoes elas tem, que permissao
 * cada um exige. Util para auditar cobertura, inutil para quem esta com o
 * salao cheio e precisa saber COMO transferir uma mesa. Todas as paginas
 * exibiam a mesma frase: "o procedimento detalhado aguarda validacao humana".
 * Nao havia campo onde guardar esse procedimento nem que alguem o escrevesse.
 *
 * `troubleshooting` faz parte do procedimento, e nao de uma secao separada de
 * problemas: o momento em que a duvida aparece e o momento em que o passo
 * falha, e obrigar a pessoa a procurar noutro lugar e onde a ajuda se perde.
 */
export type HelpProcedure = Readonly<{
    procedureId: string;
    title: LocalizedText;
    /** Quando usar este procedimento — a situacao real, nao a tela. */
    whenToUse: LocalizedText;
    /** O que precisa estar verdadeiro ANTES de comecar (turno aberto, etc.). */
    preconditions: readonly LocalizedText[];
    steps: readonly HelpStep[];
    /** Como fica a operacao quando termina. */
    outcome: LocalizedText;
    /** Sintoma observado → o que fazer. */
    troubleshooting: readonly Readonly<{
        symptom: LocalizedText;
        resolution: LocalizedText;
    }>[];
    requiredPermissions: readonly string[];
    permissionMode: HelpPermissionMode;
    /** Superficies desta pagina que o procedimento percorre. */
    surfaceIds: readonly string[];
    contentStatus: HelpContentStatus;
}>;
export type HelpPage = Readonly<{
    pageId: string;
    routePatterns: readonly string[];
    title: LocalizedText;
    summary: LocalizedText;
    audiences: readonly HelpAudience[];
    requiredPermissions: readonly string[];
    permissionMode: HelpPermissionMode;
    requiredFlags: readonly string[];
    surfaces: readonly HelpSurface[];
    /**
     * Passo a passo das tarefas desta tela. Vazio significa "ainda nao escrito",
     * e a tela diz isso com todas as letras em vez de fingir que a referencia
     * estrutural e um procedimento.
     */
    procedures: readonly HelpProcedure[];
    states: readonly HelpState[];
    synonyms: Readonly<Record<HelpLocale, readonly string[]>>;
    relatedPageIds: readonly string[];
    contentStatus: HelpContentStatus;
    owner: string;
    reviewedAt: string | null;
    releaseSha: string;
}>;
export type HelpInventory = Readonly<{
    routePatterns: readonly string[];
    surfaceIds: readonly string[];
    actionIds: readonly string[];
}>;
export type HelpBlocker = Readonly<{
    blockerId: string;
    scope: "content" | "product" | "release";
    detail: LocalizedText;
}>;
export type HelpCatalog = Readonly<{
    schemaVersion: "1.0.0";
    releaseSha: string;
    locales: readonly HelpLocale[];
    permissions: readonly string[];
    flags: readonly string[];
    states: readonly HelpState[];
    pages: readonly HelpPage[];
    expectedInventory: HelpInventory;
    blockers: readonly HelpBlocker[];
}>;
export type HelpAccessContext = Readonly<{
    audience?: HelpAudience;
    permissions?: readonly string[];
    flags?: readonly string[];
}>;
export type HelpSearchHit = Readonly<{
    page: HelpPage;
    surface: HelpSurface | null;
    action: HelpAction | null;
    score: number;
    matchedBy: readonly string[];
}>;
export type HelpCoverageArtifact = Readonly<{
    schemaVersion: "1.0.0";
    releaseSha: string;
    catalogHash: string;
    status: "STRUCTURALLY_COMPLETE_CONTENT_BLOCKED" | "READY" | "INVALID";
    counts: Readonly<{
        pages: number;
        routesExpected: number;
        routesDocumented: number;
        surfacesExpected: number;
        surfacesDocumented: number;
        actionsExpected: number;
        actionsDocumented: number;
        reviewedPages: number;
    }>;
    coverage: Readonly<{
        routes: number;
        surfaces: number;
        actions: number;
        reviewedContent: number;
    }>;
    missing: HelpInventory;
    invalid: readonly string[];
    blockers: readonly string[];
}>;
