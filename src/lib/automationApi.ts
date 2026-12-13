import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import {
  browserAutomationListeners, browserRuntime, type Automation, type AutomationRun,
  type AutomationUiEvent, type AutostartStatus, type CliProviderId,
  type MorningBriefingSnapshot, type SaveAutomationInput, type StarterAutomationTemplate,
} from './api';
import { isTauriEnvironment } from './tauri';

export async function listStarterAutomationTemplates(): Promise<StarterAutomationTemplate[]> {
  if (isTauriEnvironment()) {
    return invoke<StarterAutomationTemplate[]>('list_starter_automation_templates');
  }
  return (await import('./browserAutomations')).listStarterAutomationTemplates();
}

export async function listAutomations(): Promise<Automation[]> {
  if (isTauriEnvironment()) {
    return invoke<Automation[]>('list_automations');
  }
  return (await import('./browserAutomations')).listAutomations(browserRuntime);
}

export async function saveAutomation(input: SaveAutomationInput): Promise<Automation> {
  if (isTauriEnvironment()) {
    return invoke<Automation>('save_automation', { input });
  }
  return (await import('./browserAutomations')).saveAutomation(browserRuntime, input);
}

export async function setAutomationEnabled(id: string, enabled: boolean): Promise<Automation> {
  if (isTauriEnvironment()) {
    return invoke<Automation>('set_automation_enabled', { id, enabled });
  }
  return (await import('./browserAutomations')).setAutomationEnabled(browserRuntime, id, enabled);
}

export async function deleteAutomation(id: string): Promise<void> {
  if (isTauriEnvironment()) {
    await invoke<void>('delete_automation', { id });
    return;
  }
  return (await import('./browserAutomations')).deleteAutomation(browserRuntime, id);
}

export async function runAutomationNow(
  id: string,
  detectedDefault: CliProviderId | null = null,
): Promise<AutomationRun> {
  if (isTauriEnvironment()) {
    return invoke<AutomationRun>('run_automation_now', { id, detectedDefault });
  }
  return (await import('./browserAutomations')).runAutomationNow(
    browserRuntime,
    id,
    detectedDefault,
  );
}

export async function stopAutomationRun(runId: string): Promise<boolean> {
  if (isTauriEnvironment()) {
    return invoke<boolean>('stop_automation_run', { runId });
  }
  return (await import('./browserAutomations')).stopAutomationRun(browserRuntime, runId);
}

export async function listAutomationRuns(
  automationId?: string | null,
  limit = 30,
): Promise<AutomationRun[]> {
  if (isTauriEnvironment()) {
    return invoke<AutomationRun[]>('list_automation_runs', {
      automationId: automationId ?? null,
      limit,
    });
  }
  return (await import('./browserAutomations')).listAutomationRuns(
    browserRuntime,
    automationId,
    limit,
  );
}

export async function getMorningBriefing(hoursBack = 24): Promise<MorningBriefingSnapshot> {
  if (isTauriEnvironment()) {
    return invoke<MorningBriefingSnapshot>('get_morning_briefing', { hoursBack });
  }
  return (await import('./browserAutomations')).getMorningBriefing(browserRuntime, hoursBack);
}

export async function acknowledgeBriefingRuns(runIds?: string[] | null): Promise<number> {
  if (isTauriEnvironment()) {
    return invoke<number>('acknowledge_briefing_runs', { runIds: runIds ?? null });
  }
  return (await import('./browserAutomations')).acknowledgeBriefingRuns(browserRuntime, runIds);
}

export async function generateMorningBriefing(
  detectedDefault: CliProviderId | null = null,
): Promise<AutomationRun> {
  if (isTauriEnvironment()) {
    return invoke<AutomationRun>('generate_morning_briefing', { detectedDefault });
  }
  return (await import('./browserAutomations')).generateMorningBriefing(
    browserRuntime,
    detectedDefault,
  );
}

export async function getAutostartStatus(): Promise<AutostartStatus> {
  if (isTauriEnvironment()) {
    return invoke<AutostartStatus>('get_autostart_status');
  }
  return (await import('./browserAutomations')).getAutostartStatus(browserRuntime);
}

export async function setAutostartEnabled(enabled: boolean): Promise<AutostartStatus> {
  if (isTauriEnvironment()) {
    return invoke<AutostartStatus>('set_autostart_enabled', { enabled });
  }
  return (await import('./browserAutomations')).setAutostartEnabled(browserRuntime, enabled);
}

export async function subscribeAutomationEvents(
  handler: (event: AutomationUiEvent) => void,
): Promise<() => void> {
  if (isTauriEnvironment()) {
    return listen<AutomationUiEvent>('automations:event', (ev) => {
      handler(ev.payload);
    });
  }
  browserAutomationListeners.add(handler);
  return () => {
    browserAutomationListeners.delete(handler);
  };
}
