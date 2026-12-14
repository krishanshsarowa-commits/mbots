import type { ActionApproval } from './api';

const BROWSER_TOOL_NAMES = new Set([
  'browser_click',
  'browser_press_key',
  'browser_run_workflow',
  'browser_type',
]);

export function isBrowserApproval(approval: ActionApproval): boolean {
  return (
    approval.appId === null &&
    approval.appName === 'Minion Browser' &&
    BROWSER_TOOL_NAMES.has(approval.toolName)
  );
}
