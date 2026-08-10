import type { HelpCatalog, HelpCoverageArtifact } from "./types.js";
export declare function validateHelpCatalog(catalog: HelpCatalog): readonly string[];
export declare function canonicalJson(value: unknown): string;
export declare function buildHelpCoverageArtifact(catalog: HelpCatalog, catalogHash: string): HelpCoverageArtifact;
