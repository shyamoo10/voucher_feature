import { NavLink, Route, Routes } from 'react-router-dom';
import { cn, Select } from './components/ui';
import { DEMO_USERS, DemoSessionProvider, useDemoSession } from './lib/demoSession';
import AdminPage from './features/admin/AdminPage';
import VoucherDetailPage from './features/admin/VoucherDetailPage';
import CheckoutPage from './features/customer/CheckoutPage';
import ConfirmationPage from './features/customer/ConfirmationPage';

function Shell() {
  const { mode, setMode, user, setUserId } = useDemoSession();

  return (
    <div className="min-h-screen">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-3 px-4 py-3 sm:px-6">
          <div className="mr-auto flex items-center gap-2">
            <span aria-hidden="true" className="grid h-9 w-9 place-items-center rounded-xl bg-indigo-600 text-lg text-white">
              🎟️
            </span>
            <div>
              <p className="text-sm font-semibold leading-tight text-slate-900">voucher_feature</p>
              <p className="text-xs text-slate-500">Demo storefront</p>
            </div>
          </div>

          <nav aria-label="Demo sections" className="flex rounded-lg bg-slate-100 p-1">
            <NavLink
              to="/"
              end
              className={({ isActive }) =>
                cn(
                  'rounded-md px-3 py-1.5 text-sm font-medium',
                  isActive ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900',
                )
              }
            >
              Shop
            </NavLink>
            <NavLink
              to="/admin"
              className={({ isActive }) =>
                cn(
                  'rounded-md px-3 py-1.5 text-sm font-medium',
                  isActive ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900',
                )
              }
            >
              Admin
            </NavLink>
          </nav>

          <div className="flex items-center gap-2">
            <div role="group" aria-label="Demo mode" className="flex rounded-lg bg-slate-100 p-1">
              <button
                type="button"
                aria-pressed={mode === 'customer'}
                onClick={() => setMode('customer')}
                className={cn(
                  'rounded-md px-3 py-1.5 text-sm font-medium',
                  mode === 'customer' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600',
                )}
              >
                Customer
              </button>
              <button
                type="button"
                aria-pressed={mode === 'admin'}
                onClick={() => setMode('admin')}
                className={cn(
                  'rounded-md px-3 py-1.5 text-sm font-medium',
                  mode === 'admin' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600',
                )}
              >
                Admin
              </button>
            </div>

            {mode === 'customer' ? (
              <label className="flex items-center gap-2 text-sm text-slate-600">
                <span className="sr-only sm:not-sr-only">Demo user</span>
                <Select
                  aria-label="Demo user"
                  className="w-44"
                  value={user.id}
                  onChange={(event) => setUserId(event.target.value)}
                >
                  {DEMO_USERS.map((demoUser) => (
                    <option key={demoUser.id} value={demoUser.id}>
                      {demoUser.label}
                    </option>
                  ))}
                </Select>
              </label>
            ) : (
              <span className="rounded-lg bg-amber-50 px-3 py-1.5 text-xs font-medium text-amber-800 ring-1 ring-inset ring-amber-200">
                demo-admin
              </span>
            )}
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-4 py-6 sm:px-6">
        <Routes>
          <Route path="/" element={<CheckoutPage />} />
          <Route path="/order/:orderId" element={<ConfirmationPage />} />
          <Route path="/admin" element={<AdminPage />} />
          <Route path="/admin/:id" element={<VoucherDetailPage />} />
          <Route
            path="*"
            element={
              <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center">
                <p className="text-lg font-semibold">Page not found</p>
                <NavLink className="mt-2 inline-block text-sm text-indigo-600 underline" to="/">
                  Back to the shop
                </NavLink>
              </div>
            }
          />
        </Routes>
      </main>

      <footer className="mx-auto max-w-6xl px-4 pb-8 pt-2 text-xs text-slate-500 sm:px-6">
        Demo only. The browser sends demo identity headers (<code>x-demo-user</code>,{' '}
        <code>x-demo-admin</code>) so you can switch roles. A real backend must use its verified
        login session — never trust headers from the browser.
      </footer>
    </div>
  );
}

export default function App() {
  return (
    <DemoSessionProvider>
      <Shell />
    </DemoSessionProvider>
  );
}
