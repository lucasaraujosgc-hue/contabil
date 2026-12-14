import { useEffect, useState } from 'react';
import { getTodoAccount, isTodoConfigured, onTodoChanged } from '../../services/msTodo';

/** Estado da integração com o To Do neste navegador: configurado? conectado? */
export const useTodoStatus = () => {
  const [configured, setConfigured] = useState(isTodoConfigured());
  const [account, setAccount] = useState<{ name: string; username: string } | null>(null);
  const [checking, setChecking] = useState(true);

  useEffect(() => {
    let alive = true;
    const refresh = async () => {
      const cfg = isTodoConfigured();
      const acc = cfg ? await getTodoAccount() : null;
      if (!alive) return;
      setConfigured(cfg);
      setAccount(acc);
      setChecking(false);
    };
    refresh();
    const off = onTodoChanged(refresh);
    return () => { alive = false; off(); };
  }, []);

  return { configured, account, connected: !!account, checking };
};
