import {
  AlertTriangle,
  Boxes,
  ChefHat,
  Layers3,
  PackageCheck,
} from 'lucide-react';
import type { Category, KitchenStation, Product } from '../../lib/api';
import { productCanBeSold } from './menu.utils';

export function MenuMetrics({
  products,
  categories,
  stations,
}: {
  products: Product[];
  categories: Category[];
  stations: KitchenStation[];
}) {
  const activeProducts = products.filter((product) => product.isActive);
  const sellableProducts = products.filter(productCanBeSold);
  const blockedProducts = activeProducts.filter(
    (product) => !productCanBeSold(product),
  );

  const metrics = [
    {
      label: 'Visiveis no pedido',
      value: sellableProducts.length,
      icon: <PackageCheck size={17} />,
      tone: 'success',
    },
    {
      label: 'Bloqueados',
      value: blockedProducts.length,
      icon: <Boxes size={17} />,
      tone: 'info',
    },
    {
      label: 'Indisponiveis',
      value: products.filter(
        (product) => product.isActive && !product.isAvailable,
      ).length,
      icon: <AlertTriangle size={17} />,
      tone: 'warning',
    },
    {
      label: 'Categorias ativas',
      value: categories.filter((category) => category.isActive).length,
      icon: <Layers3 size={17} />,
      tone: 'neutral',
    },
    {
      label: 'Estacoes ativas',
      value: stations.filter((station) => station.isActive).length,
      icon: <ChefHat size={17} />,
      tone: 'info',
    },
  ];

  return (
    <div className="menu-metrics">
      {metrics.map((metric) => (
        <div key={metric.label} className={`menu-metric is-${metric.tone}`}>
          <span>{metric.icon}</span>
          <div>
            <strong>{metric.value}</strong>
            <small>{metric.label}</small>
          </div>
        </div>
      ))}
    </div>
  );
}
