export const useAuth = () => ({ user: {id:'fixture-operator',tenantId:'fixture-tenant',branchId:'fixture-design',roles:['owner'],permissions:['branch.manage','tenant.manage','settings.view','settings.manage','menu.view','menu.manage','product.view','product.manage','table.view','table.manage','customer.view','customer.manage']},sessionVersion:1,authorizationIdentity:1 });
export const useBranchSettingsContext = () => ({settings:{accentColor:'#cf870b'}});
export const useToast = () => ({success:()=>{}, danger:()=>{}});
export const STOREFRONT_ORIGIN = 'http://127.0.0.1:3091';
export const useImageProbe = () => ({status:'idle'});
