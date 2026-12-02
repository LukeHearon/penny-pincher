import { useEffect } from 'react';
import { useStore, dismissToast, type Toast } from '../store';

export function Toasts() {
  const toasts = useStore((s) => s.ui.toasts);
  const onSort = useStore((s) => s.ui.view === 'sort');
  return (
    <div className={`toasts ${onSort ? 'on-sort' : ''}`}>
      {toasts.map((t) => (
        <ToastItem key={t.id} t={t} />
      ))}
    </div>
  );
}

function ToastItem({ t }: { t: Toast }) {
  useEffect(() => {
    if (!t.timeout) return;
    const id = setTimeout(() => dismissToast(t.id), t.timeout);
    return () => clearTimeout(id);
  }, [t.id, t.timeout]);
  return (
    <div className={`toast ${t.tone ?? 'info'}`}>
      <span className="toast-msg">{t.message}</span>
      {t.actions?.map((a) => (
        <button
          key={a.label}
          className="toast-btn"
          onClick={() => {
            dismissToast(t.id);
            a.run();
          }}
        >
          {a.label}
        </button>
      ))}
      <button className="toast-x" onClick={() => dismissToast(t.id)} aria-label="Dismiss">
        ×
      </button>
    </div>
  );
}
