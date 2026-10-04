export const actor = { id: 'fixture-owner', tenantId: 'fixture-network', branchId: 'fixture-design', roles: ['owner'], permissions: ['product.view', 'product.manage'] };
export const useAuth = () => ({ user: actor, authorizationIdentity: 1 });
