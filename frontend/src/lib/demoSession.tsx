import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { setDemoIdentity } from './api';

export type DemoMode = 'customer' | 'admin';

export interface DemoUser {
  id: string;
  label: string;
  description: string;
  isFirstOrder: boolean;
}

export const DEMO_USERS: DemoUser[] = [
  {
    id: 'user-new',
    label: 'New customer',
    description: 'First order, so first-order offers apply.',
    isFirstOrder: true,
  },
  {
    id: 'user-returning',
    label: 'Returning customer',
    description: 'Has ordered before, so first-order offers are hidden.',
    isFirstOrder: false,
  },
];

interface DemoSessionValue {
  mode: DemoMode;
  setMode: (mode: DemoMode) => void;
  user: DemoUser;
  setUserId: (id: string) => void;
  isFirstOrder: boolean;
}

const DemoSessionContext = createContext<DemoSessionValue | null>(null);

export function DemoSessionProvider({ children }: { children: ReactNode }) {
  const [mode, setMode] = useState<DemoMode>('customer');
  const [userId, setUserId] = useState(DEMO_USERS[1]?.id ?? 'user-returning');

  const user = DEMO_USERS.find((candidate) => candidate.id === userId) ?? DEMO_USERS[1]!;

  useEffect(() => {
    setDemoIdentity({
      userId: mode === 'admin' ? 'demo-admin' : user.id,
      isAdmin: mode === 'admin',
    });
  }, [mode, user.id]);

  const value = useMemo<DemoSessionValue>(
    () => ({
      mode,
      setMode,
      user,
      setUserId,
      isFirstOrder: user.isFirstOrder,
    }),
    [mode, user],
  );

  return <DemoSessionContext.Provider value={value}>{children}</DemoSessionContext.Provider>;
}

export function useDemoSession(): DemoSessionValue {
  const value = useContext(DemoSessionContext);
  if (!value) throw new Error('useDemoSession must be used inside DemoSessionProvider');
  return value;
}
