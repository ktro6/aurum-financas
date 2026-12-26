import React, { Suspense, lazy, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Spinner } from '@astryxdesign/core/Spinner';
import { SubNavTabs } from '@/components/ui/primitives';
import { BackupSettingsTab } from './settings/BackupSettingsTab';
import { ImportSettingsTab } from './settings/ImportSettingsTab';
import { UsersSettingsTab } from './settings/UsersSettingsTab';

const McpSettingsPanel = lazy(() =>
  import('@/components/McpSettingsPanel').then((m) => ({
    default: m.McpSettingsPanel,
  }))
);
const DueAlertsSettingsPanel = lazy(() =>
  import('@/components/DueAlertsSettingsPanel').then((m) => ({
    default: m.DueAlertsSettingsPanel,
  }))
);

type SettingsTab = 'importar' | 'backup' | 'usuarios' | 'alertas' | 'mcp';
const VALID_SETTINGS_TABS: SettingsTab[] = [
  'importar',
  'backup',
  'usuarios',
  'alertas',
  'mcp',
];

export function SettingsPage({
  refreshKey,
  onDataChanged,
}: {
  refreshKey: number;
  onDataChanged: () => void;
}) {
  const [searchParams, setSearchParams] = useSearchParams();
  const paramTab = searchParams.get('tab') as SettingsTab | null;
  const [tab, setTabState] = useState<SettingsTab>(
    paramTab && VALID_SETTINGS_TABS.includes(paramTab) ? paramTab : 'importar'
  );

  useEffect(() => {
    if (
      paramTab &&
      VALID_SETTINGS_TABS.includes(paramTab) &&
      paramTab !== tab
    ) {
      setTabState(paramTab);
    }
  }, [paramTab, tab]);

  const setTab = (next: SettingsTab) => {
    setTabState(next);
    setSearchParams({ tab: next }, { replace: true });
  };

  return (
    <div>
      <SubNavTabs
        title="Configurações e Dados"
        dataTour="settings-tabs"
        tabs={[
          { id: 'importar', label: 'Importar CSV / OFX' },
          { id: 'backup', label: 'Backup & Exportação' },
          { id: 'usuarios', label: 'Conta & Família' },
          { id: 'alertas', label: 'Alertas' },
          { id: 'mcp', label: 'MCP & Agentes' },
        ]}
        active={tab}
        onChange={setTab}
      />

      {tab === 'importar' && (
        <ImportSettingsTab
          refreshKey={refreshKey}
          onDataChanged={onDataChanged}
        />
      )}

      {tab === 'backup' && <BackupSettingsTab onDataChanged={onDataChanged} />}

      {tab === 'usuarios' && <UsersSettingsTab refreshKey={refreshKey} />}

      {tab === 'alertas' && (
        <Suspense
          fallback={
            <div className="py-12 flex items-center justify-center">
              <Spinner size="md" label="Carregando alertas..." />
            </div>
          }
        >
          <DueAlertsSettingsPanel onSaved={onDataChanged} />
        </Suspense>
      )}

      {tab === 'mcp' && (
        <Suspense
          fallback={
            <div className="py-12 flex items-center justify-center">
              <Spinner size="md" label="Carregando painel MCP..." />
            </div>
          }
        >
          <McpSettingsPanel />
        </Suspense>
      )}
    </div>
  );
}
