export const getMenuErrorMessage = (error: unknown) => error instanceof Error ? error.message : 'Falha local';
