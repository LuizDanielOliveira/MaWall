import { config } from './config';

export type LoginResponse = {
  accessToken: string;
};

export type AuthUser = {
  id: string;
  tenantId: string;
  branchId: string | null;
  email: string;
  name: string;
  roles: string[];
  permissions: string[];
};

export type RestaurantTable = {
  id: string;
  tenantId: string;
  branchId: string;
  code: string;
  name: string | null;
  capacity: number;
  minCapacity: number | null;
  status: string;
  currentSessionId: string | null;
  sortOrder: number;
};

export type TableSession = {
  id: string;
  tenantId: string;
  branchId: string;
  tableId: string;
  status: string;
  partySize: number | null;
  openedAt: string;
  table?: RestaurantTable;
};

export type KitchenTicket = {
  id: string;
  tenantId: string;
  branchId: string;
  orderId: string;
  kitchenStationId: string;
  status: string;
  priority: number;
  createdAt: string;
  kitchenStation?: {
    id: string;
    name: string;
    type: string;
  };
};

type ApiOptions = {
  method?: string;
  token?: string | null;
  body?: unknown;
};

async function apiFetch<T>(path: string, options: ApiOptions = {}): Promise<T> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };

  if (options.token) {
    headers.Authorization = `Bearer ${options.token}`;
  }

  const response = await fetch(`${config.apiUrl}${path}`, {
    method: options.method ?? 'GET',
    headers,
    body: options.body ? JSON.stringify(options.body) : undefined,
  });

  const text = await response.text();
  const data = text ? JSON.parse(text) : null;

  if (!response.ok) {
    const message =
      data?.message ??
      data?.error ??
      `Erro HTTP ${response.status} em ${path}`;

    throw new Error(Array.isArray(message) ? message.join(', ') : message);
  }

  return data as T;
}

export const api = {
  login(email: string, password: string) {
    return apiFetch<LoginResponse>('/auth/login', {
      method: 'POST',
      body: {
        email,
        password,
      },
    });
  },

  me(token: string) {
    return apiFetch<AuthUser>('/auth/me', {
      token,
    });
  },

  tables(token: string) {
    return apiFetch<RestaurantTable[]>('/tables', {
      token,
    });
  },

  updateTableStatus(
    token: string,
    tableId: string,
    status: string,
    reason: string,
  ) {
    return apiFetch<RestaurantTable>(`/tables/${tableId}/status`, {
      method: 'PATCH',
      token,
      body: {
        status,
        reason,
      },
    });
  },

  openSessions(token: string) {
    return apiFetch<TableSession[]>('/table-sessions/open', {
      token,
    });
  },

  kitchenTickets(token: string) {
    return apiFetch<KitchenTicket[]>('/kitchen/tickets', {
      token,
    });
  },

  barTickets(token: string) {
    return apiFetch<KitchenTicket[]>('/bar/tickets', {
      token,
    });
  },
};