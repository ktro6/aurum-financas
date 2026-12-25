import React, { useState } from 'react';
import { ShieldCheck, Wallet } from 'lucide-react';
import { Banner } from '@astryxdesign/core/Banner';
import { TextInput } from '@astryxdesign/core/TextInput';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { AurumLogo } from '@/components/layout/AurumLogo';
import { Button, Card, CurrencyInput, Label } from '@/components/ui/primitives';

export function SetupPage() {
  const { setup, completeSetup } = useAuth();
  const [step, setStep] = useState<'admin' | 'account'>('admin');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  // Passo 2 opcional: primeira conta
  const [accountName, setAccountName] = useState('');
  const [accountBalanceCents, setAccountBalanceCents] = useState(0);
  const [creatingAccount, setCreatingAccount] = useState(false);
  const [accountError, setAccountError] = useState<string | null>(null);

  const passwordsMismatch = confirm.length > 0 && password !== confirm;
  const passwordTooShort = password.length > 0 && password.length < 6;

  const handleAdminSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (password.length < 6) {
      setError('A senha precisa ter pelo menos 6 caracteres.');
      return;
    }
    if (password !== confirm) {
      setError('As senhas não coincidem.');
      return;
    }
    setSubmitting(true);
    try {
      await setup({ name, email, password }, { deferAuth: true });
      setStep('account');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao criar conta');
    } finally {
      setSubmitting(false);
    }
  };

  const handleFirstAccountSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAccountError(null);
    const trimmedName = accountName.trim();
    if (!trimmedName) {
      completeSetup();
      return;
    }

    setCreatingAccount(true);
    try {
      await api.post('/api/accounts', {
        name: trimmedName,
        type: 'checking',
        initialBalanceCents: accountBalanceCents,
        includeInTotal: true,
      });
      completeSetup();
    } catch (err) {
      setAccountError(
        err instanceof Error ? err.message : 'Erro ao cadastrar conta inicial.'
      );
    } finally {
      setCreatingAccount(false);
    }
  };

  return (
    <div className="min-h-screen aurum-canvas flex items-center justify-center p-4">
      <div className="w-full max-w-md">
        <div className="flex flex-col items-center mb-6 text-center">
          <AurumLogo />
          <h1 className="mt-4 text-xl font-bold text-[var(--text-primary)]">
            {step === 'admin' ? 'Configuração Inicial' : 'Adicione sua primeira conta'}
          </h1>
          <p className="text-xs text-[var(--text-muted)] mt-1 max-w-xs">
            {step === 'admin'
              ? 'Crie a conta administradora da sua instância local. Todos os dados ficam salvos apenas no seu servidor SQLite.'
              : 'Passo opcional para já abrir o painel com seu saldo real. Você pode adicionar outras contas depois.'}
          </p>
        </div>

        <Card>
          {step === 'admin' ? (
            <>
              <div className="mb-5">
                <Banner
                  status="info"
                  icon={<ShieldCheck className="w-5 h-5" />}
                  title="Privacidade local garantida"
                  description="100% offline, sem telemetria e com categorias padrão em Português prontas após o cadastro."
                />
              </div>

              <form onSubmit={handleAdminSubmit} className="space-y-4">
                <TextInput
                  label="Seu nome"
                  value={name}
                  onChange={(val) => setName(val)}
                  placeholder="Ex: Paulo Germano"
                  autoComplete="name"
                  width="100%"
                  isRequired
                  hasAutoFocus
                />

                <TextInput
                  label="E-mail de acesso"
                  type="email"
                  value={email}
                  onChange={(val) => setEmail(val)}
                  placeholder="voce@exemplo.com"
                  autoComplete="email"
                  inputMode="email"
                  width="100%"
                  isRequired
                />

                <TextInput
                  label="Senha"
                  description="Mínimo de 6 caracteres"
                  type="password"
                  value={password}
                  onChange={(val) => setPassword(val)}
                  placeholder="••••••••"
                  autoComplete="new-password"
                  width="100%"
                  isRequired
                  status={
                    passwordTooShort
                      ? { type: 'warning', message: 'Use pelo menos 6 caracteres.' }
                      : undefined
                  }
                />

                <TextInput
                  label="Confirmar senha"
                  type="password"
                  value={confirm}
                  onChange={(val) => setConfirm(val)}
                  placeholder="••••••••"
                  autoComplete="new-password"
                  width="100%"
                  isRequired
                  status={
                    passwordsMismatch
                      ? { type: 'error', message: 'As senhas não coincidem.' }
                      : confirm.length >= 6 && password === confirm
                        ? { type: 'success', message: 'Senhas conferem.' }
                        : undefined
                  }
                />

                {error && (
                  <Banner
                    status="error"
                    title="Erro na configuração"
                    description={error}
                  />
                )}

                <Button
                  type="submit"
                  isLoading={submitting}
                  disabled={passwordsMismatch || passwordTooShort}
                  className="w-full"
                  size="lg"
                  label={
                    submitting
                      ? 'Criando ambiente...'
                      : 'Continuar'
                  }
                />
              </form>
            </>
          ) : (
            <>
              <div className="mb-5">
                <Banner
                  status="success"
                  icon={<Wallet className="w-5 h-5" />}
                  title="Ambiente criado com sucesso"
                  description="Categorias padrão configuradas. Informe sua conta principal ou pule esta etapa."
                />
              </div>

              <form onSubmit={handleFirstAccountSubmit} className="space-y-4">
                <TextInput
                  label="Nome da conta"
                  value={accountName}
                  onChange={(val) => setAccountName(val)}
                  placeholder="Ex: Nubank, Itaú CC, Carteira"
                  width="100%"
                  hasAutoFocus
                />

                <div>
                  <Label htmlFor="setup-account-balance">Saldo atual</Label>
                  <CurrencyInput
                    id="setup-account-balance"
                    valueCents={accountBalanceCents}
                    onChangeCents={setAccountBalanceCents}
                    allowNegative
                  />
                </div>

                {accountError && (
                  <Banner
                    status="error"
                    title="Não foi possível criar a conta"
                    description={accountError}
                  />
                )}

                <div className="flex flex-col sm:flex-row gap-2.5 pt-1">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={completeSetup}
                    className="sm:flex-1"
                    size="lg"
                  >
                    Pular por agora
                  </Button>
                  <Button
                    type="submit"
                    isLoading={creatingAccount}
                    className="sm:flex-[1.5]"
                    size="lg"
                    label={
                      creatingAccount
                        ? 'Salvando...'
                        : accountName.trim()
                          ? 'Criar conta e começar'
                          : 'Entrar no painel'
                    }
                  />
                </div>
              </form>
            </>
          )}
        </Card>
      </div>
    </div>
  );
}
