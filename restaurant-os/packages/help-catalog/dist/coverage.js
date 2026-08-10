const ID_PATTERN = /^[a-z0-9]+(?:[._-][a-z0-9]+)*$/;
const HTML_PATTERN = /<\/?[a-z][^>]*>/i;
function uniqueSorted(values) {
    return [...new Set(values)].sort();
}
function missing(expected, actual) {
    const actualSet = new Set(actual);
    return uniqueSorted(expected.filter((item) => !actualSet.has(item)));
}
function percent(documented, expected) {
    return expected === 0 ? 100 : Number(((documented / expected) * 100).toFixed(2));
}
function validateLocalized(path, value, invalid) {
    for (const locale of ["pt-BR", "en-US"]) {
        const content = value[locale];
        if (!content || content.trim().length === 0)
            invalid.push(`${path}:${locale}:empty`);
        if (HTML_PATTERN.test(content))
            invalid.push(`${path}:${locale}:html_not_allowed`);
    }
}
export function validateHelpCatalog(catalog) {
    const invalid = [];
    const permissions = new Set(catalog.permissions);
    const flags = new Set(catalog.flags);
    const stateIds = new Set(catalog.states.map((state) => state.stateId));
    const pageIds = catalog.pages.map((page) => page.pageId);
    const surfaceIds = catalog.pages.flatMap((page) => page.surfaces.map((surface) => surface.surfaceId));
    const actions = catalog.pages.flatMap((page) => page.surfaces.flatMap((surface) => surface.actions.map((action) => ({ page, surface, action }))));
    const actionIds = actions.map(({ action }) => action.actionId);
    for (const [kind, values] of [
        ["page", pageIds],
        ["surface", surfaceIds],
        ["action", actionIds],
    ]) {
        const seen = new Set();
        for (const id of values) {
            if (!ID_PATTERN.test(id))
                invalid.push(`${kind}:${id}:invalid_id`);
            if (seen.has(id))
                invalid.push(`${kind}:${id}:duplicate`);
            seen.add(id);
        }
    }
    for (const page of catalog.pages) {
        validateLocalized(`page:${page.pageId}:title`, page.title, invalid);
        validateLocalized(`page:${page.pageId}:summary`, page.summary, invalid);
        if (page.releaseSha !== catalog.releaseSha)
            invalid.push(`page:${page.pageId}:release_sha_mismatch`);
        if (page.contentStatus === "REVIEWED" && (!page.reviewedAt || page.owner === "UNASSIGNED_CONTENT_OWNER")) {
            invalid.push(`page:${page.pageId}:review_metadata_missing`);
        }
        for (const route of page.routePatterns) {
            if (!route.startsWith("/"))
                invalid.push(`page:${page.pageId}:invalid_route:${route}`);
        }
        for (const related of page.relatedPageIds) {
            if (!pageIds.includes(related))
                invalid.push(`page:${page.pageId}:unknown_related:${related}`);
            if (related === page.pageId)
                invalid.push(`page:${page.pageId}:self_related`);
        }
        for (const permission of page.requiredPermissions) {
            if (!permissions.has(permission))
                invalid.push(`page:${page.pageId}:unknown_permission:${permission}`);
        }
        for (const flag of page.requiredFlags) {
            if (!flags.has(flag))
                invalid.push(`page:${page.pageId}:unknown_flag:${flag}`);
        }
        for (const surface of page.surfaces) {
            validateLocalized(`surface:${surface.surfaceId}:label`, surface.label, invalid);
            validateLocalized(`surface:${surface.surfaceId}:summary`, surface.summary, invalid);
            for (const stateId of surface.stateIds) {
                if (!stateIds.has(stateId))
                    invalid.push(`surface:${surface.surfaceId}:unknown_state:${stateId}`);
            }
        }
        /*
         * PROCEDIMENTO INVÁLIDO É PIOR QUE PROCEDIMENTO AUSENTE.
         *
         * A página sem passo a passo diz que não tem, e quem lê procura noutro
         * lugar. Um procedimento que aponta para uma superfície inexistente, ou que
         * exige uma permissão que ninguém tem, manda a pessoa a um lugar que não
         * existe — no meio do serviço, e com a confiança de quem seguiu a ajuda
         * oficial. Por isso ele é validado com o mesmo rigor das ações.
         */
        /*
         * A superfície é conferida contra o catálogo INTEIRO, e não contra a página
         * onde o procedimento está pendurado. Procedimento bom atravessa tela: para
         * cobrar e fechar, a pessoa começa no mapa do salão e termina na conta.
         * Exigir que tudo estivesse na mesma página forçaria a descrever meia
         * tarefa — que é como se perde a única parte que interessa.
         */
        const todasAsSuperficies = new Set(surfaceIds);
        for (const procedure of page.procedures) {
            const escopo = `procedure:${procedure.procedureId}`;
            if (!ID_PATTERN.test(procedure.procedureId))
                invalid.push(`${escopo}:invalid_id`);
            validateLocalized(`${escopo}:title`, procedure.title, invalid);
            validateLocalized(`${escopo}:whenToUse`, procedure.whenToUse, invalid);
            validateLocalized(`${escopo}:outcome`, procedure.outcome, invalid);
            // Procedimento sem passo é título com promessa vazia.
            if (procedure.steps.length === 0)
                invalid.push(`${escopo}:no_steps`);
            procedure.steps.forEach((step, index) => {
                validateLocalized(`${escopo}:step${index}:action`, step.action, invalid);
                // A confirmação é obrigatória: sem ela, quem segue não sabe se avançou.
                validateLocalized(`${escopo}:step${index}:expect`, step.expect, invalid);
            });
            procedure.preconditions.forEach((item, index) => validateLocalized(`${escopo}:precondition${index}`, item, invalid));
            procedure.troubleshooting.forEach((item, index) => {
                validateLocalized(`${escopo}:trouble${index}:symptom`, item.symptom, invalid);
                validateLocalized(`${escopo}:trouble${index}:resolution`, item.resolution, invalid);
            });
            for (const permission of procedure.requiredPermissions) {
                if (!permissions.has(permission))
                    invalid.push(`${escopo}:unknown_permission:${permission}`);
            }
            for (const surfaceId of procedure.surfaceIds) {
                if (!todasAsSuperficies.has(surfaceId)) {
                    invalid.push(`${escopo}:unknown_surface:${surfaceId}`);
                }
            }
        }
    }
    for (const { surface, action } of actions) {
        if (action.surfaceId !== surface.surfaceId) {
            invalid.push(`action:${action.actionId}:surface_mismatch:${action.surfaceId}`);
        }
        validateLocalized(`action:${action.actionId}:label`, action.label, invalid);
        validateLocalized(`action:${action.actionId}:summary`, action.summary, invalid);
        for (const permission of action.requiredPermissions) {
            if (!permissions.has(permission))
                invalid.push(`action:${action.actionId}:unknown_permission:${permission}`);
        }
        for (const flag of action.requiredFlags) {
            if (!flags.has(flag))
                invalid.push(`action:${action.actionId}:unknown_flag:${flag}`);
        }
        for (const stateId of action.stateIds) {
            if (!stateIds.has(stateId))
                invalid.push(`action:${action.actionId}:unknown_state:${stateId}`);
        }
    }
    return uniqueSorted(invalid);
}
export function canonicalJson(value) {
    const normalize = (input) => {
        if (Array.isArray(input))
            return input.map(normalize);
        if (input && typeof input === "object") {
            return Object.fromEntries(Object.entries(input)
                .sort(([left], [right]) => left.localeCompare(right))
                .map(([key, child]) => [key, normalize(child)]));
        }
        return input;
    };
    return `${JSON.stringify(normalize(value), null, 2)}\n`;
}
export function buildHelpCoverageArtifact(catalog, catalogHash) {
    const actualRoutes = uniqueSorted(catalog.pages.flatMap((page) => page.routePatterns));
    const actualSurfaces = uniqueSorted(catalog.pages.flatMap((page) => page.surfaces.map((surface) => surface.surfaceId)));
    const actualActions = uniqueSorted(catalog.pages.flatMap((page) => page.surfaces.flatMap((surface) => surface.actions.map((action) => action.actionId))));
    const missingInventory = {
        routePatterns: missing(catalog.expectedInventory.routePatterns, actualRoutes),
        surfaceIds: missing(catalog.expectedInventory.surfaceIds, actualSurfaces),
        actionIds: missing(catalog.expectedInventory.actionIds, actualActions),
    };
    const invalid = validateHelpCatalog(catalog);
    const reviewedPages = catalog.pages.filter((page) => page.contentStatus === "REVIEWED").length;
    const counts = {
        pages: catalog.pages.length,
        routesExpected: catalog.expectedInventory.routePatterns.length,
        routesDocumented: catalog.expectedInventory.routePatterns.length - missingInventory.routePatterns.length,
        surfacesExpected: catalog.expectedInventory.surfaceIds.length,
        surfacesDocumented: catalog.expectedInventory.surfaceIds.length - missingInventory.surfaceIds.length,
        actionsExpected: catalog.expectedInventory.actionIds.length,
        actionsDocumented: catalog.expectedInventory.actionIds.length - missingInventory.actionIds.length,
        reviewedPages,
    };
    const coverage = {
        routes: percent(counts.routesDocumented, counts.routesExpected),
        surfaces: percent(counts.surfacesDocumented, counts.surfacesExpected),
        actions: percent(counts.actionsDocumented, counts.actionsExpected),
        reviewedContent: percent(reviewedPages, counts.pages),
    };
    const structurallyComplete = coverage.routes === 100 && coverage.surfaces === 100 && coverage.actions === 100;
    const blockers = catalog.blockers.map((blocker) => blocker.blockerId).sort();
    return {
        schemaVersion: "1.0.0",
        releaseSha: catalog.releaseSha,
        catalogHash,
        status: invalid.length > 0 || !structurallyComplete
            ? "INVALID"
            : coverage.reviewedContent === 100 && blockers.length === 0
                ? "READY"
                : "STRUCTURALLY_COMPLETE_CONTENT_BLOCKED",
        counts,
        coverage,
        missing: missingInventory,
        invalid,
        blockers,
    };
}
