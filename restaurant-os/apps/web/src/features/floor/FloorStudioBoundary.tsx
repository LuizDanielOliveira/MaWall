import { Component, Suspense, type ReactNode } from 'react';
import { Box } from 'lucide-react';
import './floor-studio-shell.css';

export class FloorStudioBoundary extends Component<{ children: ReactNode; onBack: () => void }, { failed: boolean; attempt: number }> {
  state = { failed: false, attempt: 0 };
  static getDerivedStateFromError() { return { failed: true }; }
  render() {
    if (this.state.failed) return <div className="studio-load-error" role="alert"><strong>O salão 3D não pôde ser carregado.</strong><p>Confira a conexão e tente novamente. Você pode continuar atendendo pelo mapa atual.</p><div><button type="button" className="map-action-button" onClick={this.props.onBack}>Voltar ao mapa atual</button><button type="button" className="map-action-button" onClick={() => this.setState(state => ({ failed: false, attempt: state.attempt + 1 }))}>Tentar novamente</button></div></div>;
    return <Suspense key={this.state.attempt} fallback={<div className="studio-scene-loading" role="status"><Box size={26} /><strong>Preparando seu salão 3D…</strong><button type="button" className="map-action-button" onClick={this.props.onBack}>Voltar ao mapa atual</button></div>}>{this.props.children}</Suspense>;
  }
}
