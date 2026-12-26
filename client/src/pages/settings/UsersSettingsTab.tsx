import React, { useCallback, useEffect, useState } from 'react';
import { KeyRound, Trash2, UserPlus, Users } from 'lucide-react';
import { Avatar } from '@astryxdesign/core/Avatar';
import { Badge } from '@astryxdesign/core/Badge';
import type { AuthUser } from '@shared/types';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { Button, Card, Input, Label, Select } from '@/components/ui/primitives';
import { useConfirm } from '@/components/ui/ConfirmDialog';
import { useToast } from '@/components/ui/Toast';

export function UsersSettingsTab({ refreshKey }: { refreshKey: number }) {
  const { notify } = useToast();
  const { confirm } = useConfirm();
  const { user } = useAuth();

  const [usersList, setUsersList] = useState<AuthUser[]>([]);
  const [newUser, setNewUser] = useState({
    name: '',
    email: '',
    password: '',
    role: 'member' as 'admin' | 'member',
  });
  const [passForm, setPassForm] = useState({
    currentPassword: '',
    newPassword: '',
  });

  const loadUsers = useCallback(async () => {
    if (user?.role !== 'admin') return;
    try {
      const uRes = await api.get<{ users: AuthUser[] }>('/api/auth/users');
      setUsersList(uRes.users);
    } catch {
      // ignora silenciosamente
    }
  }, [user?.role]);

  useEffect(() => {
    void loadUsers();
  }, [loadUsers, refreshKey]);

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api.post('/api/auth/users', newUser);
      notify('Membro familiar adicionado.');
      setNewUser({ name: '', email: '', password: '', role: 'member' });
      await loadUsers();
    } catch (err) {
      notify(
        err instanceof Error ? err.message : 'Erro ao criar usuário',
        'error'
      );
    }
  };

  const handleDeleteUser = async (u: AuthUser) => {
    const ok = await confirm({
      title: `Remover acesso de "${u.name}"?`,
      description: `O usuário ${u.email} perderá imediatamente o acesso a esta instância. Contas, lançamentos e demais dados financeiros compartilhados serão preservados.`,
      actionLabel: 'Remover usuário',
    });
    if (!ok) return;
    try {
      await api.delete(`/api/auth/users/${u.id}`);
      notify('Usuário removido.');
      await loadUsers();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Erro ao remover', 'error');
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api.put('/api/auth/password', passForm);
      notify('Senha atualizada com sucesso.');
      setPassForm({ currentPassword: '', newPassword: '' });
    } catch (err) {
      notify(
        err instanceof Error ? err.message : 'Erro ao alterar senha',
        'error'
      );
    }
  };

  return (
    <div
      data-tour="settings-users-grid"
      className="grid grid-cols-1 lg:grid-cols-2 gap-6"
    >
      <Card>
        <div className="flex items-center gap-2 mb-4">
          <KeyRound className="w-5 h-5 text-[var(--accent-gold)]" />
          <h3 className="font-bold text-base text-[var(--text-primary)]">
            Alterar Minha Senha
          </h3>
        </div>
        <form onSubmit={handleChangePassword} className="space-y-4">
          <div>
            <Label>Senha atual</Label>
            <Input
              type="password"
              value={passForm.currentPassword}
              onChange={(e) =>
                setPassForm({ ...passForm, currentPassword: e.target.value })
              }
              required
            />
          </div>
          <div>
            <Label>Nova senha (mínimo 6 caracteres)</Label>
            <Input
              type="password"
              minLength={6}
              value={passForm.newPassword}
              onChange={(e) =>
                setPassForm({ ...passForm, newPassword: e.target.value })
              }
              required
            />
          </div>
          <Button type="submit">Atualizar senha</Button>
        </form>
      </Card>

      {user?.role === 'admin' && (
        <Card>
          <div className="flex items-center gap-2 mb-4">
            <Users className="w-5 h-5 text-[var(--accent-gold)]" />
            <div>
              <h3 className="font-bold text-base text-[var(--text-primary)]">
                Membros da Família
              </h3>
              <p className="text-xs text-[var(--text-muted)]">
                Acesso multiusuário opcional compartilhando o livro financeiro
                local.
              </p>
            </div>
          </div>

          <div className="divide-y divide-[var(--border-subtle)] mb-5 border-y border-[var(--border-subtle)]">
            {usersList.map((u) => (
              <div
                key={u.id}
                className="flex items-center justify-between py-3 text-xs"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <Avatar name={u.name} size="sm" tooltip={false} />
                  <div className="min-w-0">
                    <div className="font-semibold text-[var(--text-primary)] flex items-center gap-2 flex-wrap">
                      <span className="truncate">{u.name}</span>
                      <Badge
                        variant={u.role === 'admin' ? 'info' : 'neutral'}
                        label={u.role === 'admin' ? 'Admin' : 'Membro'}
                      />
                    </div>
                    <div className="text-[var(--text-muted)] truncate">
                      {u.email}
                    </div>
                  </div>
                </div>
                {u.id !== user.id && (
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-label={`Remover usuário ${u.name}`}
                    onClick={() => void handleDeleteUser(u)}
                  >
                    <Trash2 className="w-4 h-4 text-[var(--accent-danger)]" />
                  </Button>
                )}
              </div>
            ))}
          </div>

          <form
            onSubmit={handleCreateUser}
            className="space-y-3 pt-4 border-t border-[var(--border-subtle)]"
          >
            <h4 className="text-xs font-bold uppercase tracking-wider text-[var(--accent-gold)]">
              Adicionar membro
            </h4>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <Label>Nome</Label>
                <Input
                  value={newUser.name}
                  onChange={(e) =>
                    setNewUser({ ...newUser, name: e.target.value })
                  }
                  required
                />
              </div>
              <div>
                <Label>E-mail</Label>
                <Input
                  type="email"
                  value={newUser.email}
                  onChange={(e) =>
                    setNewUser({ ...newUser, email: e.target.value })
                  }
                  required
                />
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <Label>Senha inicial</Label>
                <Input
                  type="password"
                  minLength={6}
                  value={newUser.password}
                  onChange={(e) =>
                    setNewUser({ ...newUser, password: e.target.value })
                  }
                  required
                />
              </div>
              <div>
                <Label>Perfil</Label>
                <Select
                  value={newUser.role}
                  onChange={(e) =>
                    setNewUser({
                      ...newUser,
                      role: e.target.value as 'admin' | 'member',
                    })
                  }
                >
                  <option value="member">Membro</option>
                  <option value="admin">Administrador</option>
                </Select>
              </div>
            </div>
            <Button type="submit" size="sm">
              <UserPlus className="w-4 h-4" /> Adicionar usuário
            </Button>
          </form>
        </Card>
      )}
    </div>
  );
}
