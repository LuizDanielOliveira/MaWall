import "./substrate.css";
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, ChefHat, PackageCheck, Route, Wine } from 'lucide-react';
import { useImperativeHandle, useRef, useState, type Ref } from 'react';
import { useTranslation } from 'react-i18next';
import { api, type KitchenStationType } from '../../lib/api';
import i18n from '../../i18n';
import { i18nTranslate, operatorErrorMessage } from '../../lib/operator-error';
import { stationOffEffect } from '../../lib/station-off-effect';
import { authenticationTransitionPending } from '../../lib/authorization-session';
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
  createActionRef?: Ref<StationsCenterActions>;
};

export type StationsCenterActions = { openCreate: () => void };

export function StationsCenter({ token, canManage, createActionRef }: Props) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [name, setName] = useState('');
  const [type, setType] = useState<KitchenStationType>('KITCHEN');
  const [error, setError] = useState<string | null>(null);
  // A estacao esperando o "sim, desligar": a pergunta fica na propria linha.
  const [confirmingOff, setConfirmingOff] = useState<string | null>(null);
  const createForm = useRef<HTMLFormElement>(null);
  useImperativeHandle(
    createActionRef,
    () => ({
      openCreate() {
        if (!canManage || authenticationTransitionPending()) return;
        createForm.current?.scrollIntoView({ block: 'center' });
        createForm.current?.querySelector<HTMLInputElement>('input')?.focus();
      },
    }),
    [canManage],
  );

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
  // Sem estacao vende, na padrao que o servidor informa; so fica fora do pedido
  // se a filial nao tem nenhuma ativa. Estacao inativa e outra conta: e decisao
  // do dono, e trava a venda do que sai dela.
  const fallbackStation = productsWithoutStation.find(
    (product) => product.fallbackStation,
  )?.fallbackStation;
  const productsOnInactiveStation = activeProducts.filter(
    (product) => product.kitchenStation?.isActive === false,
  );

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ['kitchen-stations'] });
    void queryClient.invalidateQueries({ queryKey: ['products'] });
    // O aviso de loja toda esgotada le esta lista, com 60 s de validade.
    void queryClient.invalidateQueries({
      queryKey: ['storefront-v5-products'],
    });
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
        <strong>{t('menu.stations.title')}</strong>
        <span>{t('menu.stations.intro')}</span>
      </div>

      <div className="stations-summary">
        <div>
          <PackageCheck size={16} />
          <strong>{stations.filter((station) => station.isActive).length}</strong>
          <span>{t('menu.stations.activeCount')}</span>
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
          <span>{t('menu.stations.routed')}</span>
        </div>
        <div className={productsWithoutStation.length ? 'is-warning' : ''}>
          <Route size={16} />
          <strong>{productsWithoutStation.length}</strong>
          <span>{t('menu.stations.noStation')}</span>
        </div>
      </div>

      {productsWithoutStation.length > 0 && (
        <div className="stations-route-warning">
          <AlertTriangle size={16} />
          <div>
            <strong>
              {fallbackStation
                ? t('menu.stations.usingDefault', {
                    count: productsWithoutStation.length,
                    name: fallbackStation.name,
                  })
                : t('menu.stations.outOfOrder', {
                    count: productsWithoutStation.length,
                  })}
            </strong>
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

      {productsOnInactiveStation.length > 0 && (
        <div className="stations-route-warning">
          <AlertTriangle size={16} />
          <div>
            <strong>
              {t('menu.stations.lockedByInactive', {
                count: productsOnInactiveStation.length,
              })}
            </strong>
            <span>
              {productsOnInactiveStation
                .slice(0, 3)
                .map((product) => product.name)
                .join(', ')}
              {productsOnInactiveStation.length > 3 ? '...' : ''}
            </span>
          </div>
        </div>
      )}

      {canManage && (
        <form
          className="stations-form"
          ref={createForm}
          onSubmit={(event) => {
            event.preventDefault();
            if (authenticationTransitionPending()) return;
            if (name.trim().length >= 2) createStation.mutate();
          }}
        >
          <Field label={t('menu.stations.nameLabel')}>
            <Input
              value={name}
              placeholder={t('menu.stations.namePlaceholder')}
              onChange={(event) => setName(event.target.value)}
            />
          </Field>
          <Field label={t('menu.stations.typeLabel')}>
            <Select
              value={type}
              onChange={(event) =>
                setType(event.target.value as KitchenStationType)
              }
            >
              <option value="KITCHEN">{t('menu.stations.kitchen')}</option>
              <option value="BAR">{t('menu.stations.bar')}</option>
            </Select>
          </Field>
          <Button
            type="submit"
            disabled={name.trim().length < 2 || createStation.isPending}
          >
            {createStation.isPending
              ? t('menu.stations.creating')
              : t('menu.stations.add')}
          </Button>
        </form>
      )}

      {error && <div className="stations-error">{error}</div>}

      {stations.length === 0 ? (
        <EmptyState
          title={t('menu.stations.emptyTitle')}
          description={t('menu.stations.emptyBody')}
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
              const offEffect =
                confirmingOff === station.id
                  ? stationOffEffect(station, stations)
                  : null;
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
                      {station.type === 'BAR'
                        ? t('menu.stations.bar')
                        : t('menu.stations.kitchen')}{' '}
                      · {t('menu.stations.productCount', { count: stationProducts.length })}
                      {station.isDefault
                        ? ` · ${t('menu.stations.defaultBadge')}`
                        : ''}
                    </span>
                  </div>
                  <span className="stations-route-count">
                    {stationProducts.filter((product) => product.isAvailable).length}
                    <small>{t('menu.stations.selling')}</small>
                  </span>
                  {canManage ? (
                    <Toggle
                      checked={station.isActive}
                      label={
                        station.isActive
                          ? t('menu.stations.activeState')
                          : t('menu.stations.inactiveState')
                      }
                      onChange={(checked) => {
                        if (!checked && stationOffEffect(station, stations)) {
                          setConfirmingOff(station.id);
                          return;
                        }
                        setConfirmingOff(null);
                        toggleActive.mutate({
                          id: station.id,
                          isActive: checked,
                        });
                      }}
                    />
                  ) : (
                    <span className="stations-state">
                      {station.isActive
                        ? t('menu.stations.activeState')
                        : t('menu.stations.inactiveState')}
                    </span>
                  )}
                  {offEffect && (
                    <div className="stations-confirm-off" role="alert">
                      <span>
                        {t(
                          offEffect === 'LAST_ACTIVE'
                            ? 'menu.stations.offLastActive'
                            : 'menu.stations.offDefault',
                          { name: station.name },
                        )}
                      </span>
                      <Button
                        type="button"
                        variant="secondary"
                        onClick={() => setConfirmingOff(null)}
                      >
                        {t('menu.stations.offKeep')}
                      </Button>
                      <Button
                        type="button"
                        variant="danger"
                        onClick={() => {
                          setConfirmingOff(null);
                          toggleActive.mutate({
                            id: station.id,
                            isActive: false,
                          });
                        }}
                      >
                        {t('menu.stations.offConfirm')}
                      </Button>
                    </div>
                  )}
                </li>
              );
            })}
        </ul>
      )}
    </div>
  );
}
