import React, { useState } from 'react';
import { Navigate, useSearchParams } from 'react-router-dom';
import { useAuth } from '../../hooks/useAuth';
import { useAuthStore } from '../../store/auth.store';
import { Button } from '../../components/ui/Button';
import { LoadingSpinner } from '../../components/ui/LoadingSpinner';

// Only app-internal paths, never "//host", "/\host" or absolute URLs (open redirect)
export function safeRedirect(value: string | null): string {
  return value && value.startsWith('/') && !/^\/[/\\]/.test(value) ? value : '/dashboard';
}

export function LoginPage() {
  const { login, isLoading } = useAuth();
  const status = useAuthStore((s) => s.status);
  const [searchParams] = useSearchParams();
  const redirectTo = safeRedirect(searchParams.get('redirect'));
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');

  if (status === 'unknown') return <LoadingSpinner size="lg" />;
  if (status === 'authenticated') return <Navigate to={redirectTo} replace />;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    try {
      await login(username, password, redirectTo);
    } catch (err: unknown) {
      const msg = (err as { response?: { data?: { error?: string } } })?.response?.data?.error || 'Anmeldung fehlgeschlagen';
      setError(msg);
    }
  };

  return (
    <div className="min-h-screen bg-linear-to-br from-gray-900 via-primary-900 to-gray-900 flex items-center justify-center p-4">
      <div className="w-full max-w-md">
        {/* Logo */}
        <div className="text-center mb-8">
          <img src="/fenix-icon.svg" alt="FENIX Logo" className="mx-auto h-24 w-24 rounded-full object-contain mb-4" />
          <h1 className="text-3xl font-black text-white tracking-widest">FENIX</h1>
          <p className="text-red-300 text-xs tracking-widest mt-0.5 uppercase">Feuerwehr-Einsatz-Netzwerk-Informations-eXchange</p>
          <p className="text-gray-400 mt-3 text-sm">Bitte melden Sie sich an</p>
        </div>

        {/* Login Card */}
        <div className="bg-white rounded-xl shadow-2xl p-8">
          <form onSubmit={handleSubmit} className="space-y-5">
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1.5">
                Benutzername
              </label>
              <input
                type="text"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                className="block w-full px-3 py-2.5 border border-gray-300 rounded-md text-sm focus:border-primary-500 focus:ring-1 focus:ring-primary-500 outline-hidden"
                placeholder="Benutzername eingeben"
                autoComplete="username"
                required
              />
            </div>

            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1.5">
                Passwort
              </label>
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="block w-full px-3 py-2.5 border border-gray-300 rounded-md text-sm focus:border-primary-500 focus:ring-1 focus:ring-primary-500 outline-hidden"
                placeholder="Passwort eingeben"
                autoComplete="current-password"
                required
              />
            </div>

            {error && (
              <div className="bg-red-50 border border-red-200 text-red-700 text-sm px-4 py-3 rounded-md">
                {error}
              </div>
            )}

            <Button
              type="submit"
              variant="primary"
              loading={isLoading}
              className="w-full py-2.5"
            >
              Anmelden
            </Button>
          </form>
        </div>

        <p className="text-center text-xs text-gray-500 mt-6">
          Feuerwehr Management System
        </p>
      </div>
    </div>
  );
}
