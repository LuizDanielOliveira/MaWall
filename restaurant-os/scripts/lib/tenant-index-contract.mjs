/** A compound primary key provides the same left-prefix scope index. */
export function hasTenantBranchIndex(modelBody) {
  return /@@(?:index|unique|id)\(\[\s*tenantId\s*,\s*branchId(?:\s*,|\s*\])/m.test(
    modelBody,
  );
}
