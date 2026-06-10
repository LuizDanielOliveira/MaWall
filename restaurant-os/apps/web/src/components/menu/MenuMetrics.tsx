import {
  AlertTriangle,
  Boxes,
  Layers3,
  PackageCheck,
} from 'lucide-react';
import type { Category, Product } from '../../lib/api';

export function MenuMetrics({
  products,
  categories,
}: {
  products: Product[];
  categories: Category[];
}) {
  const metrics = [
    {
      label: 'Produtos ativos',
      value: products.filter((product) => product.isActive).length,
      icon: <PackageCheck size={17} />,
      tone: 'success',
    },
    {
      label: 'Indisponíveis',
      value: products.filter(
        (product) => product.isActive && !product.isAvailable,
      ).length,
      icon: <AlertTriangle size={17} />,
      tone: 'warning',
    },
    {
      label: 'Categorias',
      value: categories.filter((category) => category.isActive).length,
      icon: <Layers3 size={17} />,
      tone: 'neutral',
    },
    {
      label: 'Sem estação',
      value: products.filter(
        (product) =>
          product.isActive &&
          product.type !== 'SERVICE' &&
          !product.kitchenStationId,
      ).length,
      icon: <Boxes size={17} />,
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
