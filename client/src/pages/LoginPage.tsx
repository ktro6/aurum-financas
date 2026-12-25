import React, { useState } from 'react';
import { Lock } from 'lucide-react';
import { Banner } from '@astryxdesign/core/Banner';
import { TextInput } from '@astryxdesign/core/TextInput';
import { useAuth } from '@/lib/auth';
import { AurumLogo } from '@/components/layout/AurumLogo';
import { Button, Card } from '@/components/ui/primitives';

export function LoginPage() {
  const { login } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      await login({ email, password });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao entrar');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen aurum-canvas flex items-center justify-center p-4">
      <div className="w-full max-w-md">
        <div className="flex flex-col items-center mb-6 text-center">
          <AurumLogo />
          <h1 className="mt-4 text-xl font-bold text-[var(--text-primary)]">
            Acesse suas Finanças
          </h1>
          <p className="text-xs text-[var(--text-muted)] mt-1">
            Instância privada autohospedada
          </p>
        </div>

        <Card>
          <form onSubmit={handleSubmit} className="space-y-4">
            <TextInput
              label="E-mail"
              type="email"
              value={email}
              onChange={(val) => setEmail(val)}
              placeholder="voce@exemplo.com"
              autoComplete="email"
              inputMode="email"
              enterKeyHint="next"
              width="100%"
              isRequired
              hasAutoFocus
            />

            <TextInput
              label="Senha"
              type="password"
              value={password}
              onChange={(val) => setPassword(val)}
              placeholder="••••••••"
              autoComplete="current-password"
              enterKeyHint="go"
              width="100%"
              isRequired
            />

            {error && (
              <Banner
                status="error"
                title="Não foi possível entrar"
                description={error}
              />
            )}

            <Button
              type="submit"
              isLoading={submitting}
              className="w-full"
              size="lg"
              icon={<Lock className="w-4 h-4" />}
              label={submitting ? 'Entrando...' : 'Entrar'}
            />
          </form>
        </Card>
      </div>
    </div>
  );
}
