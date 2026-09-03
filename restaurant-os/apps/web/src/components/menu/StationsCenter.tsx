import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, ChefHat, PackageCheck, Route, Wine } from 'lucide-react';
import { useState } from 'react';
import { api, type KitchenStationType } from '../../lib/api';
import i18n from '../../i18n';
import { i18nTranslate, operatorErrorMessage } from '../../lib/operator-error';
import {
  Button,
  EmptyState,
  Field,
  Input,
  Select,
  Toggle,
} from '../../ui/components';

type Props = {
  token: string;
  canManage: boolean;
};

export function StationsCenter({ token, canManage }: Props) {
  const queryClient = useQueryClient();
  const [name, setName] = useState('');
  const [type, setType] = useState<KitchenStationType>('KITCHEN');
  const [error, setError] = useState<string | null>(null);

  const stationsQuery = useQuery({
    queryKey: ['kitchen-stations'],
    queryFn: () => api.kitchenStations(token),
    enabled: Boolean(token),
  });
  const productsQuery = useQuery({
    queryKey: ['products', 'stations-impact'],
    queryFn: () => api.products(token),
    enabled: Boolean(token),
  });

  const stations = stationsQuery.data ?? [];
  const products = productsQuery.data ?? [];
  const activeProducts = products.filter((product) => product.isActive);
  const productsWithoutStation = activeProducts.filter(
    (product) => product.type !== 'SERVICE' && !product.kitchenStationId,
  );

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ['kitchen-stations'] });
    void queryClient.invalidateQueries({ queryKey: ['products'] });
    void queryClient.invalidateQueries({ queryKey: ['report'] });
    void queryClient.invalidateQueries({ queryKey: ['operational-alerts'] });
    void queryClient.invalidateQueries({
      queryKey: ['operational-alerts-summary'],
    });
  };

  const createStation = useMutation({
    mutationFn: () =>
      api.createKitchenStation(token, { name: name.trim(), type }),
    onSuccess: () => {
      setName('');
      setError(null);
      invalidate();
    },
    onError: (err) =>
      setError(
        operatorErrorMessage(
          err,
          i18nTranslate(i18n),
          i18n.t('menu.errors.stationCreate'),
        ),
      ),
  });

  const toggleActive = useMutation({
    mutationFn: (input: { id: string; isActive: boolean }) =>
      api.updateKitchenStation(token, input.id, { isActive: input.isActive }),
    onSuccess: invalidate,
    onError: (err) =>
      setError(
        operatorErrorMessage(
          err,
          i18nTranslate(i18n),
          i18n.t('menu.errors.stationUpdate'),
        ),
      ),
  });

  return (
    <div className="stations-center">
      <div className="stations-intro">
        <strong>Estacoes de preparo</strong>
        <span>
          O produto so entra em pedido quando tem uma rota valida para Cozinha,
          Bar ou quando e um servico sem producao.
        </span>
      </div>

      <div className="stations-summary">
        <div>
          <PackageCheck size={16} />
          <strong>{stations.filter((station) => station.isActive).length}</strong>
          <span>ativas</span>
        </div>
        <div>
          <ChefHat size={16} />
          <strong>
            {
              activeProducts.filter(
                (product) =>
                  product.type !== 'SERVICE' && Boolean(product.kitchenStationId),
              ).length
            }
          </strong>
          <span>produtos roteados</span>
        </div>
        <div className={productsWithoutStation.length ? 'is-warning' : ''}>
          <Route size={16} />
          <strong>{productsWithoutStation.length}</strong>
          <span>sem estacao</span>
        </div>
      </div>

      {productsWithoutStation.length > 0 && (
        <div className="stations-route-warning">
          <AlertTriangle size={16} />
          <div>
            <strong>{productsWithoutStation.length} produto(s) fora do pedido</strong>
            <span>
              {productsWithoutStation
                .slice(0, 3)
                .map((product) => product.name)
                .join(', ')}
              {productsWithoutStation.length > 3 ? '...' : ''}
            </span>
          </div>
        </div>
      )}

      {canManage && (
        <form
          className="stations-form"
          onSubmit={(event) => {
            event.preventDefault();
            if (name.trim().length >= 2) createStation.mutate();
          }}
        >
          <Field label="Nome da estacao">
            <Input
              value={name}
              placeholder="Ex.: Cozinha, Bar, Chapa, Sobremesas"
              onChange={(event) => setName(event.target.value)}
            />
          </Field>
          <Field label="Tipo">
            <Select
              value={type}
              onChange={(event) =>
                setType(event.target.value as KitchenStationType)
              }
            >
              <option value="KITCHEN">Cozinha</option>
              <option value="BAR">Bar</option>
            </Select>
          </Field>
          <Button
            type="submit"
            disabled={name.trim().length < 2 || createStation.isPending}
          >
            {createStation.isPending ? 'Criando...' : 'Adicionar estacao'}
          </Button>
        </form>
      )}

      {error && <div className="stations-error">{error}</div>}

      {stations.length === 0 ? (
        <EmptyState
          title="Nenhuma estacao criada"
          description="Crie ao menos uma estacao para liberar a venda de produtos."
        />
      ) : (
        <ul className="stations-list">
          {stations
            .slice()
            .sort((a, b) => a.sortOrder - b.sortOrder)
            .map((station) => {
              const stationProducts = activeProducts.filter(
                (product) => product.kitchenStationId === station.id,
              );
              return (
                <li
                  key={station.id}
                  className={
                    station.isActive
                      ? 'stations-row'
                      : 'stations-row is-inactive'
                  }
                >
                  <span className="stations-icon">
                    {station.type === 'BAR' ? (
                      <Wine size={18} />
                    ) : (
                      <ChefHat size={18} />
                    )}
                  </span>
                  <div className="stations-row-main">
                    <strong>{station.name}</strong>
                    <span>
                      {station.type === 'BAR' ? 'Bar' : 'Cozinha'} ·{' '}
                      {stationProducts.length} produto(s)
                    </span>
                  </div>
                  <span className="stations-route-count">
                    {stationProducts.filter((product) => product.isAvailable).length}
                    <small>vendendo</small>
                  </span>
                  {canManage ? (
                    <Toggle
                      checked={station.isActive}
                      label={station.isActive ? 'Ativa' : 'Inativa'}
                      onChange={(checked) =>
                        toggleActive.mutate({
                          id: station.id,
                          isActive: checked,
                        })
                      }
                    />
                  ) : (
                    <span className="stations-state">
                      {station.isActive ? 'Ativa' : 'Inativa'}
                    </span>
                  )}
                </li>
              );
            })}
        </ul>
      )}
    </div>
  );
}
