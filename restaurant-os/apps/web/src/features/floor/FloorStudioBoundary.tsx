import { Component, Suspense, type ReactNode } from 'react';
import { Box } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { retryRejectedLazy } from '../../lib/retryable-lazy';
import './floor-studio-shell.css';

function StudioBoundaryStatus({ failed = false, onBack, onRetry }: { failed?: boolean; onBack: () => void; onRetry?: () => void }) {
  const { t } = useTranslation();
  if (failed) return <div className="studio-load-error" role="alert"><strong>{t('floor.studio.loadError')}</strong><p>{t('floor.studio.loadHint')}</p><div><button type="button" className="map-action-button" onClick={onBack}>{t('floor.studio.back')}</button><button type="button" className="map-action-button" onClick={onRetry}>{t('floor.studio.retry')}</button></div></div>;
  return <div className="studio-scene-loading" role="status"><Box size={26} /><strong>{t('floor.studio.loading')}</strong><button type="button" className="map-action-button" onClick={onBack}>{t('floor.studio.back')}</button></div>;
}

type FloorStudioBoundaryState = { failed: boolean; attempt: number; error?: unknown };

// The 3D chunks are not precached, so a failed import is an ordinary offline
// path. A remount alone would rethrow the rejected lazy payload: retry must
// release it first, as SafeErrorBoundary does, so the chunk is fetched again.
export class FloorStudioBoundary extends Component<{ children: ReactNode; onBack: () => void }, FloorStudioBoundaryState> {
  state: FloorStudioBoundaryState = { failed: false, attempt: 0 };
  static getDerivedStateFromError(error: unknown): Partial<FloorStudioBoundaryState> { return { failed: true, error }; }
  private retry = () => {
    retryRejectedLazy(this.state.error);
    this.setState(state => ({ failed: false, error: undefined, attempt: state.attempt + 1 }));
  };
  render() {
    if (this.state.failed) return <StudioBoundaryStatus failed onBack={this.props.onBack} onRetry={this.retry} />;
    return <Suspense key={this.state.attempt} fallback={<StudioBoundaryStatus onBack={this.props.onBack} />}>{this.props.children}</Suspense>;
  }
}
