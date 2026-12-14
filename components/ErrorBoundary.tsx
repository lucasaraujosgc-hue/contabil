import React from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';

// Erro numa tela não pode deixar o sistema inteiro em branco (o React desmonta
// tudo num erro de render sem boundary — inclusive notificações e conexão ao vivo).
interface Props { children: React.ReactNode; resetKey?: string }
interface State { error: Error | null }

export default class ErrorBoundary extends React.Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    console.error('[tela] erro de renderização', error, info.componentStack);
  }

  componentDidUpdate(prev: Props) {
    // trocou de tela -> tenta de novo
    if (prev.resetKey !== this.props.resetKey && this.state.error) this.setState({ error: null });
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="flex flex-col items-center justify-center text-center gap-3 py-20 text-gray-600">
        <AlertTriangle className="w-10 h-10 text-amber-500" />
        <p className="font-semibold text-gray-800">Esta tela encontrou um erro.</p>
        <p className="text-sm max-w-md">O restante do sistema continua funcionando. Tente abrir de novo; se repetir, envie ao suporte: <code className="text-xs bg-gray-100 px-1 rounded">{this.state.error.message}</code></p>
        <button onClick={() => this.setState({ error: null })} className="mt-2 inline-flex items-center gap-2 bg-blue-600 text-white px-4 py-2 rounded-lg hover:bg-blue-700 text-sm">
          <RotateCcw className="w-4 h-4" /> Tentar de novo
        </button>
      </div>
    );
  }
}
