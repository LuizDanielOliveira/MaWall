import { Component, Suspense, type ReactNode } from 'react';
import { Box } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import './floor-studio-shell.css';

function StudioBoundaryStatus({ failed = false, onBack, onRetry }: { failed?: boolean; onBack: () => void; onRetry?: () => void }) {
  const { t } = useTranslation();
  if (failed) return <div className="studio-load-error" role="alert"><strong>{t('floor.studio.loadError')}</strong><p>{t('floor.studio.loadHint')}</p><div><button type="button" className="map-action-button" onClick={onBack}>{t('floor.studio.back')}</button><button type="button" className="map-action-button" onClick={onRetry}>{t('floor.studio.retry')}</button></div></div>;
  return <div className="studio-scene-loading" role="status"><Box size={26} /><strong>{t('floor.studio.loading')}</strong><button type="button" className="map-action-button" onClick={onBack}>{t('floor.studio.back')}</button></div>;
}

export class FloorStudioBoundary extends Component<{ children: ReactNode; onBack: () => void }, { failed: boolean; attempt: number }> {
  state = { failed: false, attempt: 0 };
  static getDerivedStateFromError() { return { failed: true }; }
  render() {
    if (this.state.failed) return <StudioBoundaryStatus failed onBack={this.props.onBack} onRetry={() => this.setState(state => ({ failed: false, attempt: state.attempt + 1 }))} />;
    return <Suspense key={this.state.attempt} fallback={<StudioBoundaryStatus onBack={this.props.onBack} />}>{this.props.children}</Suspense>;
  }
}
