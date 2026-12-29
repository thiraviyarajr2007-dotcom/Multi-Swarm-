import { Suspense, lazy, useEffect, useState } from 'react';
import { PanelLeft, PanelLeftClose, ShieldCheck } from 'lucide-react';
import { SuperViewId, useSuperAgentStore } from './store/superAgentStore';
import { AccountsLeftRail } from './components/claude/AccountsLeftRail';
import { BuildView } from './components/claude/BuildView';
import { CompactAntigravityPanel } from './components/claude/CompactAntigravityPanel';
import { AddGoogleAccountModal } from './components/claude/AddGoogleAccountModal';

const AccountsPowerView = lazy(() =>
  import('./components/claude/AccountsPowerView').then((m) => ({ default: m.AccountsPowerView }))
);
const SkillsPluginsView = lazy(() =>
  import('./components/claude/SkillsPluginsView').then((m) => ({ default: m.SkillsPluginsView }))
);
const SafetySpeedView = lazy(() =>
  import('./components/claude/SafetySpeedView').then((m) => ({ default: m.SafetySpeedView }))
);
import { computeRealPoolSummary } from './engine/quotaMath';
import {
  ANTIGRAVITY_LOCAL_CALLBACK,
  ANTIGRAVITY_URI_CALLBACK,
  getWebOAuthCallbackUrl,
} from './auth/oauthRedirectManager';
import {
  isWebCryptoVaultSupported,
  registerSwarmDiagnostics,
} from './diagnostics/swarmDiagnostics';

const TABS: Array<{ id: SuperViewId; label: string; testId: string; mobileTestId: string }> = [
  { id: 'build', label: 'Build', testId: 'nav-build', mobileTestId: 'nav-mobile-build' },
  { id: 'accounts', label: 'Accounts & Power', testId: 'nav-accounts', mobileTestId: 'nav-mobile-accounts' },
  { id: 'skills', label: 'Team & Skills', testId: 'nav-team-skills', mobileTestId: 'nav-mobile-team-skills' },
  { id: 'safety', label: 'Safety & Setup', testId: 'nav-safety-setup', mobileTestId: 'nav-mobile-safety-setup' },
];

export default function App() {
  const s = useSuperAgentStore();
  const [mobileDrawer, setMobileDrawer] = useState(false);

  // Check real server readiness once on boot (no fake status flags)
  useEffect(() => {
    void s.checkServerHealth();
  }, [s.checkServerHealth]);

  // Only tick rolling window timers when accounts actually have active windows or cooldowns
  const needsLiveTick = s.accounts.some(
    (a) => (a.cooldownUntil && a.cooldownUntil > s.nowMs) || a.usageEvents.length > 0
  );
  useEffect(() => {
    if (!needsLiveTick) return;
    const id = window.setInterval(() => s.setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [needsLiveTick, s.setNowMs]);

  // Gentle auto-dismissing toast notification
  useEffect(() => {
    if (!s.toast) return;
    const id = window.setTimeout(() => s.showToast(null), 3800);
    return () => window.clearTimeout(id);
  }, [s.toast, s.showToast]);

  // Expose strictly read-only, secret-free runtime diagnostics for external browser QA
  useEffect(() => {
    registerSwarmDiagnostics(() => {
      const state = useSuperAgentStore.getState();
      const summary = computeRealPoolSummary(state.accounts, Date.now(), state.autoSwitchThresholdPct);
      const latest = state.sessions[0] ?? null;
      const creditsList = state.accounts
        .map((a) => a.creditsRemainingUsd)
        .filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
      const totalCreditsRemainingUsd =
        creditsList.length > 0 ? Math.round(creditsList.reduce((acc, v) => acc + v, 0) * 100) / 100 : null;
      const origin = typeof window !== 'undefined' ? window.location.origin : '';
      const lastError =
        latest?.errorMessage ||
        state.accounts.find((a) => a.lastError)?.lastError ||
        null;

      return {
        app: 'QuantaPool',
        timestamp: Date.now(),
        origin,
        isHttps: origin.startsWith('https://'),
        webOAuthCallbackUrl: getWebOAuthCallbackUrl(state.appUrl || undefined),
        antigravityUriCallback: ANTIGRAVITY_URI_CALLBACK,
        antigravityLocalCallback: ANTIGRAVITY_LOCAL_CALLBACK,
        activeView: state.activeView,
        layoutMode: state.layoutMode,
        connectedAccountCount: state.accounts.length,
        readyAccountCount: summary.readyCount,
        providersConnected: Array.from(new Set(state.accounts.map((a) => a.group))),
        vaultEncryption: {
          supported: isWebCryptoVaultSupported(),
          algorithm: 'AES-GCM-256',
          storageBackend: 'localStorage+WebCrypto',
        },
        activePreset: state.swarmPreset,
        multiAiBestAnswer: state.multiAiBestAnswer,
        privacyShield: state.privacyShield,
        askBeforeCommands: state.askBeforeCommands,
        autoSwitchThresholdPct: state.autoSwitchThresholdPct,
        roleOverridesCount: Object.keys(state.roleOverrides).length,
        skillsCount: state.skills.length,
        activeSkillsCount: state.skills.filter((k) => k.enabled).length,
        enabledPluginsCount: state.plugins.filter((p) => p.enabled).length,
        serverHealthChecked: state.serverHealthChecked,
        serverGeminiConfigured: state.serverGeminiConfigured,
        serverGoogleClientIdConfigured: state.serverGoogleClientIdConfigured,
        googleClientIdConfigured: Boolean(state.googleOAuthClientId.trim()),
        sessionCount: state.sessions.length,
        lastBuild: latest
          ? {
              id: latest.id,
              phase: latest.phase,
              preset: latest.preset,
              totalWallMs: latest.totalWallMs,
              speedupMultiplier: latest.speedupMultiplier,
              totalTokens: latest.totalTokens,
              distinctAuditorProvider: latest.distinctAuditorProvider,
              healedCount: latest.healedCount,
              errorMessage: latest.errorMessage ?? null,
            }
          : null,
        lastAvgLatencyMs: summary.avgLatencyMs,
        lastError,
        totalCreditsRemainingUsd,
      };
    });
  }, []);

  return (
    <div className="min-h-screen bg-[#0A0A0A] text-[#F5F5F5] flex flex-col">
      {/* Ultra-Clean Top Header */}
      <header className="sticky top-0 z-30 border-b border-[#262626] bg-[#0A0A0A]/92 backdrop-blur-md">
        <div className="flex h-14 items-center justify-between gap-4 px-4 lg:px-6">
          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={() => setMobileDrawer((v) => !v)}
              aria-label="Toggle accounts drawer"
              className="inline-flex lg:hidden rounded-lg border border-[#262626] bg-[#141414] p-1.5 text-[#A1A1AA] hover:text-[#F5F5F5] cursor-pointer"
            >
              {mobileDrawer ? <PanelLeftClose className="h-4 w-4" /> : <PanelLeft className="h-4 w-4" />}
            </button>

            <button
              type="button"
              onClick={() => {
                s.setLayoutMode('full');
                s.setActiveView('build');
              }}
              className="inline-flex items-center gap-2 text-sm font-semibold tracking-tight text-[#F5F5F5] cursor-pointer whitespace-nowrap"
            >
              <span className="h-2.5 w-2.5 rounded-full bg-[#D97757]" aria-hidden="true" />
              QuantaPool
            </button>
          </div>

          <nav aria-label="Workspace views" className="hidden md:flex items-center gap-6 text-xs font-medium">
            {TABS.map((tab) => {
              const active = s.layoutMode === 'full' && s.activeView === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  data-testid={tab.testId}
                  aria-current={active ? 'page' : undefined}
                  onClick={() => s.setActiveView(tab.id)}
                  className={`py-1 border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    active
                      ? 'border-[#D97757] text-[#F5F5F5]'
                      : 'border-transparent text-[#A1A1AA] hover:text-[#F5F5F5]'
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </nav>

          <div className="flex items-center gap-2 shrink-0">
            <span
              data-testid="privacy-shield-badge"
              className="hidden sm:inline-flex items-center gap-1.5 rounded-lg border border-[#262626] bg-[#141414] px-2.5 py-1 text-[11px] text-[#10B981] whitespace-nowrap"
            >
              <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
              {s.privacyShield ? 'Privacy Shield: On' : 'Shield Off'}
            </span>
            <button
              type="button"
              data-testid="toggle-layout-mode"
              onClick={() => s.setLayoutMode(s.layoutMode === 'full' ? 'sidebar' : 'full')}
              aria-label={s.layoutMode === 'full' ? 'Switch to sidebar mode' : 'Expand full workspace'}
              title={s.layoutMode === 'full' ? 'Compact Sidebar Mode' : 'Full Workspace Mode'}
              className="rounded-lg border border-[#262626] bg-[#141414] p-1.5 text-[#A1A1AA] hover:text-[#F5F5F5] cursor-pointer"
            >
              <PanelLeft className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        {/* Mobile View Tabs */}
        <div className="flex md:hidden items-center gap-0.5 overflow-x-auto px-3 pb-2 border-t border-[#262626] pt-2">
          {TABS.map((tab) => {
            const active = s.layoutMode === 'full' && s.activeView === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                data-testid={tab.mobileTestId}
                aria-current={active ? 'page' : undefined}
                onClick={() => s.setActiveView(tab.id)}
                className={`rounded-lg px-2.5 py-1 text-[11px] font-medium whitespace-nowrap shrink-0 cursor-pointer ${
                  active ? 'bg-[#1C1C1C] text-[#F5F5F5]' : 'text-[#A1A1AA]'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>
      </header>

      {/* Main Layout */}
      <div className="flex flex-1 flex-col lg:flex-row min-h-0">
        {s.layoutMode === 'full' && (
          <div className={`${mobileDrawer ? 'block' : 'hidden'} lg:block lg:shrink-0`}>
            <AccountsLeftRail
              accounts={s.accounts}
              nowMs={s.nowMs}
              autoSwitchThresholdPct={s.autoSwitchThresholdPct}
              serverGeminiConfigured={s.serverGeminiConfigured}
              onOpenAdd={() => s.setOnboardingOpen(true)}
              onConnectBuiltInGemini={s.connectBuiltInServerGemini}
              onSelectGroup={() => {
                setMobileDrawer(false);
                s.setActiveView('accounts');
              }}
              onTogglePin={s.toggleAccountPin}
            />
          </div>
        )}

        <main className="flex-1 min-w-0 px-4 sm:px-6 lg:px-10 py-8">
          {s.layoutMode === 'sidebar' ? (
            <CompactAntigravityPanel
              accounts={s.accounts}
              nowMs={s.nowMs}
              autoSwitchThresholdPct={s.autoSwitchThresholdPct}
              latestSession={s.sessions[0] ?? null}
              privacyShield={s.privacyShield}
              onStartBuild={(p) => void s.startRealBuild(p)}
              onExpand={() => s.setLayoutMode('full')}
            />
          ) : s.activeView === 'build' ? (
            <BuildView
              accountCount={s.accounts.length}
              serverGeminiConfigured={s.serverGeminiConfigured}
              sessions={s.sessions}
              activeSessionId={s.activeSessionId}
              privacyShield={s.privacyShield}
              autoScoutWeb={s.autoScoutWeb}
              isScouting={s.isScouting}
              swarmPreset={s.swarmPreset}
              multiAiBestAnswer={s.multiAiBestAnswer}
              attachedFiles={s.attachedFiles}
              attachedSymbolMap={s.attachedSymbolMap}
              attachedSecretsHidden={s.attachedSecretsHidden}
              attachedSkippedCount={s.attachedSkippedCount}
              retryingLaneId={s.retryingLaneId}
              onAttachFiles={s.attachProjectFiles}
              onRemoveAttachedFile={s.removeAttachedFile}
              onClearAttachedFiles={s.clearAttachedFiles}
              onSelectSession={s.setActiveSessionId}
              onStartBuild={(p) => void s.startRealBuild(p)}
              onStartFollowUp={(id, ins) => void s.startFollowUpBuild(id, ins)}
              onStopBuild={s.stopActiveBuild}
              onRetryLane={(sid, lid) => void s.retrySessionLane(sid, lid)}
              onConnectBuiltInGemini={s.connectBuiltInServerGemini}
              onOpenAddAccount={() => s.setOnboardingOpen(true)}
              onToggleAutoScout={s.setAutoScoutWeb}
              onSetSwarmPreset={s.setSwarmPreset}
              onToggleMultiAiBestAnswer={s.setMultiAiBestAnswer}
              onUndo={s.undoSession}
              onClearHistory={s.clearSessions}
            />
          ) : (
            <Suspense
              fallback={
                <div
                  className="mx-auto max-w-5xl min-h-[420px] rounded-2xl border border-[#262626] bg-[#141414]/60 p-6 flex items-center justify-center"
                  role="status"
                  aria-live="polite"
                >
                  <span className="text-xs text-[#A1A1AA]">Loading view…</span>
                </div>
              }
            >
              {s.activeView === 'accounts' ? (
                <AccountsPowerView
                  accounts={s.accounts}
                  nowMs={s.nowMs}
                  autoSwitchThresholdPct={s.autoSwitchThresholdPct}
                  serverGeminiConfigured={s.serverGeminiConfigured}
                  onOpenAdd={() => s.setOnboardingOpen(true)}
                  onOpenAddProvider={s.openAddModalWithProvider}
                  onConnectBuiltInGemini={s.connectBuiltInServerGemini}
                  onRefreshAccount={s.refreshAccountCredits}
                  onToggleEnabled={s.toggleAccountEnabled}
                  onClearCooldown={s.clearAccountCooldown}
                  onRemoveAccount={s.removeAccount}
                  gatewayKeys={s.gatewayKeys}
                  gatewayEndpoint={s.gatewayEndpoint}
                  gatewayStatus={s.gatewayStatus}
                  onCreateGatewayKey={s.createGatewayKeyAction}
                  onToggleGatewayKeyPause={s.toggleGatewayKeyPause}
                  onRotateGatewayKey={s.rotateGatewayKeyAction}
                  onRevokeGatewayKey={s.revokeGatewayKeyAction}
                  onDeleteGatewayKey={s.deleteGatewayKeyAction}
                  onSetGatewayEndpoint={s.setGatewayEndpoint}
                  onCheckLocalGateway={s.checkLocalGatewayHealth}
                />
              ) : s.activeView === 'skills' ? (
                <SkillsPluginsView
                  accounts={s.accounts}
                  swarmPreset={s.swarmPreset}
                  layerOverrides={s.layerOverrides}
                  autoSwitchThresholdPct={s.autoSwitchThresholdPct}
                  skills={s.skills}
                  plugins={s.plugins}
                  serverGeminiConfigured={s.serverGeminiConfigured}
                  isScouting={s.isScouting}
                  onSetSwarmPreset={s.setSwarmPreset}
                  onSetLayerOverride={s.setLayerOverride}
                  onAutoAssignLayers={s.autoAssignBestLayers}
                  onRunLiveScout={s.runLiveSkillScout}
                  onImportUrl={s.importSkillUrl}
                  onToggleSkillPin={s.toggleSkillPin}
                  onToggleSkillEnabled={s.toggleSkillEnabled}
                  onAddSkill={s.addCustomSkill}
                  onRemoveSkill={s.removeCustomSkill}
                  onTogglePlugin={s.togglePlugin}
                />
              ) : (
                <SafetySpeedView
                  privacyShield={s.privacyShield}
                  askBeforeCommands={s.askBeforeCommands}
                  autoSwitchThresholdPct={s.autoSwitchThresholdPct}
                  hyperSpeedMode={s.hyperSpeedMode}
                  googleOAuthClientId={s.googleOAuthClientId}
                  appUrl={s.appUrl}
                  pendingActions={s.pendingActions}
                  sessions={s.sessions}
                  onSetPrivacyShield={s.setPrivacyShield}
                  onSetAskBeforeCommands={s.setAskBeforeCommands}
                  onSetAutoSwitchThreshold={s.setAutoSwitchThresholdPct}
                  onSetHyperSpeedMode={s.setHyperSpeedMode}
                  onSetGoogleOAuthClientId={s.setGoogleOAuthClientId}
                  onResolveAction={s.resolveSafeAction}
                  onUndoSession={s.undoSession}
                  onRunSelfTest={s.runSelfTestDiagnostics}
                  onClearAllData={s.clearAllLocalData}
                />
              )}
            </Suspense>
          )}
        </main>
      </div>

      <AddGoogleAccountModal
        open={s.onboardingOpen}
        initialGroup={s.onboardingProviderGroup}
        existingCount={s.accounts.length}
        googleOAuthClientId={s.googleOAuthClientId}
        appUrl={s.appUrl}
        onOpenSetup={() => s.setActiveView('safety')}
        onClose={() => s.setOnboardingOpen(false)}
        onAdd={s.addAccount}
      />

      {s.toast && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-5 right-5 z-40 max-w-sm rounded-xl border border-[#262626] bg-[#141414]/95 backdrop-blur-md px-4 py-2.5 text-xs font-medium text-[#F5F5F5] shadow-2xl flex items-center gap-2.5 claude-slide-up"
        >
          <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[#10B981]" />
          <span>{s.toast}</span>
        </div>
      )}
    </div>
  );
}
