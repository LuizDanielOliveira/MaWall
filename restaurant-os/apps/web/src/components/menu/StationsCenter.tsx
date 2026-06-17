import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChefHat, Wine } from "lucide-react";
import { useState } from "react";
import { api, ApiError, type KitchenStationType } from "../../lib/api";
import { Button, EmptyState, Field, Input, Select, Toggle } from "../../ui/components";

type Props = {
  token: string;
  canManage: boolean;
};

export function StationsCenter({ token, canManage }: Props) {
  const queryClient = useQueryClient();
  const [name, setName] = useState("");
  const [type, setType] = useState<KitchenStationType>("KITCHEN");
  const [error, setError] = useState<string | null>(null);

  const stationsQuery = useQuery({
    queryKey: ["kitchen-stations"],
    queryFn: () => api.kitchenStations(token),
    enabled: Boolean(token),
  });
  const stations = stationsQuery.data ?? [];

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ["kitchen-stations"] });
    void queryClient.invalidateQueries({ queryKey: ["products"] });
  };

  const createStation = useMutation({
    mutationFn: () =>
      api.createKitchenStation(token, { name: name.trim(), type }),
    onSuccess: () => {
      setName("");
      setError(null);
      invalidate();
    },
    onError: (err) =>
      setError(
        err instanceof ApiError ? err.message : "Não foi possível criar a estação.",
      ),
  });

  const toggleActive = useMutation({
    mutationFn: (input: { id: string; isActive: boolean }) =>
      api.updateKitchenStation(token, input.id, { isActive: input.isActive }),
    onSuccess: invalidate,
    onError: (err) =>
      setError(
        err instanceof ApiError ? err.message : "Não foi possível atualizar.",
      ),
  });

  return (
    <div className="stations-center">
      <div className="stations-intro">
        <strong>Estações de preparo</strong>
        <span>
          Todo produto vendável precisa de uma estação (Cozinha ou Bar) para
          poder ser incluído em pedidos.
        </span>
      </div>

      {canManage && (
        <form
          className="stations-form"
          onSubmit={(event) => {
            event.preventDefault();
            if (name.trim().length >= 2) createStation.mutate();
          }}
        >
          <Field label="Nome da estação">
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
            {createStation.isPending ? "Criando..." : "Adicionar estação"}
          </Button>
        </form>
      )}

      {error && <div className="stations-error">{error}</div>}

      {stations.length === 0 ? (
        <EmptyState
          title="Nenhuma estação criada"
          description="Crie ao menos uma estação para liberar a venda de produtos."
        />
      ) : (
        <ul className="stations-list">
          {stations
            .slice()
            .sort((a, b) => a.sortOrder - b.sortOrder)
            .map((station) => (
              <li key={station.id} className="stations-row">
                <span className="stations-icon">
                  {station.type === "BAR" ? (
                    <Wine size={18} />
                  ) : (
                    <ChefHat size={18} />
                  )}
                </span>
                <div className="stations-row-main">
                  <strong>{station.name}</strong>
                  <span>{station.type === "BAR" ? "Bar" : "Cozinha"}</span>
                </div>
                {canManage ? (
                  <Toggle
                    checked={station.isActive}
                    label={station.isActive ? "Ativa" : "Inativa"}
                    onChange={(checked) =>
                      toggleActive.mutate({ id: station.id, isActive: checked })
                    }
                  />
                ) : (
                  <span className="stations-state">
                    {station.isActive ? "Ativa" : "Inativa"}
                  </span>
                )}
              </li>
            ))}
        </ul>
      )}
    </div>
  );
}
