import { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  BarChart3,
  BookOpen,
  CheckCircle2,
  ExternalLink,
  FileText,
  History,
  Loader2,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Sliders,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { formatApiError } from '../lib/api';
import {
  buildSalesReportMarkdown,
  computeWeightedMinor,
  deleteCrmResearchNote,
  formatMoneyMinor,
  refreshCrmDealResearch,
  saveCrmResearchNote,
  setCrmDealScoreOverride,
  type CrmCurrencyReport,
  type CrmDeal,
  type CrmDealIntelligence,
  type CrmResearchCategory,
  type CrmResearchConfidence,
  type CrmResearchNote,
  type CrmResearchSourceKind,
  type CrmSalesReportGranularity,
  type CrmScoreAuditEvent,
  type CrmTraceableDeal,
} from '../lib/crmApi';
import { useCrmStore } from '../stores/crmStore';
import { useMinionsStore } from '../stores/minionsStore';
import { useRolesStore } from '../stores/rolesStore';
import { useToastStore } from '../stores/toastStore';
import { Button, IconButton, cn } from '../ui';

const RESEARCH_CATEGORIES: Array<{ value: CrmResearchCategory; label: string }> = [
  { value: 'company_profile', label: 'Company profile' },
  { value: 'budget_signal', label: 'Budget signal' },
  { value: 'stakeholder', label: 'Stakeholder' },
  { value: 'timeline', label: 'Timeline' },
  { value: 'risk', label: 'Risk' },
  { value: 'competitor', label: 'Competitor' },
  { value: 'custom', label: 'Custom' },
];

const RESEARCH_CONFIDENCES: Array<{ value: CrmResearchConfidence; label: string }> = [
  { value: 'high', label: 'High confidence' },
  { value: 'medium', label: 'Medium confidence' },
  { value: 'low', label: 'Low confidence' },
];

function categoryLabel(cat: CrmResearchCategory): string {
  return RESEARCH_CATEGORIES.find((c) => c.value === cat)?.label ?? 'Research';
}

function confidenceLabel(conf: CrmResearchConfidence): string {
  if (conf === 'high') return 'High';
  if (conf === 'low') return 'Low';
  return 'Medium';
}

function sourceKindLabel(kind: CrmResearchSourceKind): string {
  if (kind === 'library_file') return 'Library file';
  if (kind === 'crm_activity') return 'CRM record';
  if (kind === 'conversation') return 'Conversation';
  if (kind === 'connected_app') return 'Connected app';
  if (kind === 'web_url') return 'Web link';
  return 'Owner input';
}

function scoreBandLabel(band: 'high' | 'medium' | 'low'): string {
  if (band === 'high') return 'High';
  if (band === 'low') return 'Low';
  return 'Medium';
}

function auditEventLabel(kind: CrmScoreAuditEvent['eventKind']): string {
  if (kind === 'research_corrected') return 'Input corrected';
  if (kind === 'research_added') return 'Input added';
  if (kind === 'score_overridden') return 'Score overridden';
  if (kind === 'override_cleared') return 'Override cleared';
  return 'Score updated';
}

function formatShortDateTime(ts: number): string {
  try {
    return new Intl.DateTimeFormat(undefined, {
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    }).format(new Date(ts));
  } catch {
    return '';
  }
}

function formatCloseDateShort(iso: string | null): string {
  if (!iso) return 'Unscheduled';
  const parts = iso.split('-');
  if (parts.length !== 3) return iso;
  const dt = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
  if (Number.isNaN(dt.getTime())) return iso;
  try {
    return new Intl.DateTimeFormat(undefined, {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    }).format(dt);
  } catch {
    return iso;
  }
}

// ---- 1. Deal Inspector Panel: Research Sources, Input Correction & Lead Score Override ----

export interface CrmDealIntelligencePanelProps {
  deal: CrmDeal;
  intelligence: CrmDealIntelligence | null;
  onIntelligenceChanged: (next: CrmDealIntelligence) => void;
  onOpenLibraryItem?: (itemId: string) => void;
  onOpenCompany?: (companyId: string) => void;
  onOpenContact?: (contactId: string) => void;
}

export function CrmDealIntelligencePanel({
  deal,
  intelligence,
  onIntelligenceChanged,
  onOpenLibraryItem,
  onOpenCompany,
  onOpenContact,
}: CrmDealIntelligencePanelProps) {
  const showToast = useToastStore((s) => s.showToast);

  const [refreshing, setRefreshing] = useState(false);
  const [overrideOpen, setOverrideOpen] = useState(false);
  const [overrideInput, setOverrideInput] = useState('');
  const [overrideReason, setOverrideReason] = useState('');
  const [savingOverride, setSavingOverride] = useState(false);

  const [addOpen, setAddOpen] = useState(false);
  const [addCategory, setAddCategory] = useState<CrmResearchCategory>('budget_signal');
  const [addConfidence, setAddConfidence] = useState<CrmResearchConfidence>('medium');
  const [addTitle, setAddTitle] = useState('');
  const [addSummary, setAddSummary] = useState('');
  const [addSourceLabel, setAddSourceLabel] = useState('Owner verification');
  const [addSourceUrl, setAddSourceUrl] = useState('');
  const [savingNote, setSavingNote] = useState(false);

  const [editingNoteId, setEditingNoteId] = useState<string | null>(null);
  const [editCategory, setEditCategory] = useState<CrmResearchCategory>('company_profile');
  const [editConfidence, setEditConfidence] = useState<CrmResearchConfidence>('medium');
  const [editTitle, setEditTitle] = useState('');
  const [editSummary, setEditSummary] = useState('');
  const [editSourceLabel, setEditSourceLabel] = useState('');
  const [editCorrectionNote, setEditCorrectionNote] = useState('');

  const [inspectedNoteId, setInspectedNoteId] = useState<string | null>(null);

  const overrideScoreId = useId();
  const overrideReasonId = useId();

  useEffect(() => {
    setOverrideOpen(false);
    setAddOpen(false);
    setEditingNoteId(null);
    setInspectedNoteId(null);
  }, [deal.id]);

  const leadScore = intelligence?.leadScore ?? null;
  const researchNotes = intelligence?.researchNotes ?? [];
  const auditEvents = intelligence?.auditEvents ?? [];
  const weightedDealMinor = computeWeightedMinor(deal.amountMinor, deal.effectiveProbability);

  const handleRefreshResearch = async () => {
    setRefreshing(true);
    try {
      const updated = await refreshCrmDealResearch(deal.id);
      onIntelligenceChanged(updated);
      showToast('Refreshed research inputs from CRM and Library.');
    } catch (err) {
      showToast(formatApiError(err));
    } finally {
      setRefreshing(false);
    }
  };

  const openOverrideEditor = () => {
    if (!leadScore) return;
    setOverrideInput(
      leadScore.ownerOverrideScore !== null
        ? String(leadScore.ownerOverrideScore)
        : String(leadScore.suggestedScore),
    );
    setOverrideReason(leadScore.ownerOverrideReason || '');
    setOverrideOpen(true);
  };

  const handleSaveOverride = async () => {
    const parsed = Number(overrideInput.trim());
    if (!overrideInput.trim() || !Number.isFinite(parsed) || parsed < 0 || parsed > 100) {
      showToast('Enter a lead score between 0 and 100.');
      return;
    }
    setSavingOverride(true);
    try {
      const updated = await setCrmDealScoreOverride({
        dealId: deal.id,
        overrideScore: Math.round(parsed),
        reason: overrideReason.trim(),
      });
      onIntelligenceChanged(updated);
      setOverrideOpen(false);
      showToast(`Saved lead score override (${Math.round(parsed)}/100). Stage probability unchanged.`);
    } catch (err) {
      showToast(formatApiError(err));
    } finally {
      setSavingOverride(false);
    }
  };

  const handleClearOverride = async () => {
    setSavingOverride(true);
    try {
      const updated = await setCrmDealScoreOverride({
        dealId: deal.id,
        overrideScore: null,
        reason: 'Restored suggested lead score',
      });
      onIntelligenceChanged(updated);
      setOverrideOpen(false);
      showToast('Cleared score override and restored suggested score.');
    } catch (err) {
      showToast(formatApiError(err));
    } finally {
      setSavingOverride(false);
    }
  };

  const handleAddResearch = async () => {
    if (!addTitle.trim()) {
      showToast('Enter a short fact title first.');
      return;
    }
    const url = addSourceUrl.trim();
    const hasUrl = url.length > 0;
    if (hasUrl && !/^https?:\/\//i.test(url)) {
      showToast('Web source links must start with https:// or http://.');
      return;
    }
    setSavingNote(true);
    try {
      const updated = await saveCrmResearchNote({
        dealId: deal.id,
        category: addCategory,
        confidence: addConfidence,
        factTitle: addTitle.trim(),
        factSummary: addSummary.trim(),
        sourceKind: hasUrl ? 'web_url' : 'owner_input',
        sourceLabel: addSourceLabel.trim() || (hasUrl ? url : 'Owner input'),
        sourceRef: hasUrl ? url : null,
        verifiedByOwner: true,
      });
      onIntelligenceChanged(updated);
      setAddTitle('');
      setAddSummary('');
      setAddSourceUrl('');
      setAddSourceLabel('Owner verification');
      setAddOpen(false);
      showToast('Saved research input and updated suggested score.');
    } catch (err) {
      showToast(formatApiError(err));
    } finally {
      setSavingNote(false);
    }
  };

  const startEditingNote = (note: CrmResearchNote) => {
    setEditingNoteId(note.id);
    setEditCategory(note.category);
    setEditConfidence(note.confidence);
    setEditTitle(note.factTitle);
    setEditSummary(note.factSummary);
    setEditSourceLabel(note.sourceLabel);
    setEditCorrectionNote('');
  };

  const handleSaveCorrection = async (note: CrmResearchNote) => {
    if (!editTitle.trim()) {
      showToast('Fact title cannot be empty.');
      return;
    }
    setSavingNote(true);
    try {
      const updated = await saveCrmResearchNote({
        id: note.id,
        dealId: deal.id,
        category: editCategory,
        confidence: editConfidence,
        factTitle: editTitle.trim(),
        factSummary: editSummary.trim(),
        sourceKind: note.sourceKind,
        sourceLabel: editSourceLabel.trim() || note.sourceLabel,
        sourceRef: note.sourceRef,
        sourceVersionNumber: note.sourceVersionNumber,
        verifiedByOwner: true,
        correctionNote: editCorrectionNote.trim() || 'Corrected by owner',
      });
      onIntelligenceChanged(updated);
      setEditingNoteId(null);
      showToast('Corrected input and recalculated suggested lead score.');
    } catch (err) {
      showToast(formatApiError(err));
    } finally {
      setSavingNote(false);
    }
  };

  const handleDeleteNote = async (noteId: string) => {
    try {
      const updated = await deleteCrmResearchNote(noteId);
      onIntelligenceChanged(updated);
      if (editingNoteId === noteId) setEditingNoteId(null);
      if (inspectedNoteId === noteId) setInspectedNoteId(null);
      showToast('Removed research input and recalculated score.');
    } catch (err) {
      showToast(formatApiError(err));
    }
  };

  const handleInspectSource = (note: CrmResearchNote) => {
    if (note.sourceKind === 'library_file' && note.sourceRef && onOpenLibraryItem) {
      onOpenLibraryItem(note.sourceRef);
      return;
    }
    setInspectedNoteId((prev) => (prev === note.id ? null : note.id));
  };

  return (
    <section
      aria-label="Lead score and research sources"
      data-testid="crm-deal-intelligence"
      className="rounded-xl border border-border-subtle bg-canvas p-3 space-y-3"
    >
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 min-w-0">
          <Sparkles className="h-3.5 w-3.5 text-fg-primary shrink-0" aria-hidden="true" />
          <h3 className="font-mono text-[10.5px] font-semibold uppercase tracking-wider text-fg-secondary">
            Lead score &amp; research
          </h3>
        </div>
        <Button
          variant="secondary"
          size="sm"
          data-testid="crm-refresh-research"
          disabled={refreshing}
          onClick={() => void handleRefreshResearch()}
        >
          <RefreshCw
            className={cn('h-3 w-3', refreshing ? 'motion-safe:animate-spin' : '')}
            aria-hidden="true"
          />
          <span>Refresh from CRM &amp; Library</span>
        </Button>
      </div>

      {/* Explicit Side-by-Side Separation: Lead Score vs Stage Probability */}
      {leadScore ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          <div
            data-testid="crm-lead-score-card"
            className="rounded-xl border border-border-strong bg-surface p-2.5 space-y-1.5"
          >
            <div className="flex items-center justify-between gap-1.5">
              <span className="font-mono text-[10px] font-semibold uppercase tracking-wider text-fg-secondary">
                Lead score
              </span>
              <span
                className={cn(
                  'rounded-full border px-1.5 py-px font-mono text-[9.5px] font-semibold uppercase',
                  leadScore.scoreBand === 'high'
                    ? 'border-fg-primary bg-fg-primary text-canvas'
                    : leadScore.scoreBand === 'low'
                      ? 'border-danger-border bg-danger-subtle text-danger-ink'
                      : 'border-border-strong bg-surface-2 text-fg-primary',
                )}
              >
                {scoreBandLabel(leadScore.scoreBand)}
              </span>
            </div>

            <div className="flex items-baseline gap-1.5">
              <span
                data-testid="crm-lead-score-value"
                className="font-mono text-xl font-bold text-fg-primary leading-none"
              >
                {leadScore.effectiveScore}
              </span>
              <span className="font-mono text-[11px] text-fg-secondary">/ 100</span>
            </div>

            {leadScore.isOverridden ? (
              <div className="space-y-0.5">
                <p
                  data-testid="crm-lead-score-override-badge"
                  className="font-mono text-[10px] font-semibold text-fg-primary"
                >
                  Overridden · Suggested {leadScore.suggestedScore}
                </p>
                {leadScore.ownerOverrideReason ? (
                  <p className="text-[10.5px] text-fg-secondary leading-snug">
                    “{leadScore.ownerOverrideReason}”
                  </p>
                ) : null}
              </div>
            ) : (
              <p
                data-testid="crm-lead-score-suggested-label"
                className="text-[10.5px] text-fg-secondary"
              >
                Suggested from {leadScore.factors.length} explainable factors
              </p>
            )}

            <div className="flex flex-wrap items-center gap-1 pt-0.5">
              <Button
                variant="secondary"
                size="sm"
                data-testid="crm-open-score-override"
                onClick={openOverrideEditor}
              >
                <Sliders className="h-3 w-3" aria-hidden="true" />
                <span>{leadScore.isOverridden ? 'Edit override' : 'Override score'}</span>
              </Button>
              {leadScore.isOverridden ? (
                <Button
                  variant="ghost"
                  size="sm"
                  data-testid="crm-clear-score-override"
                  disabled={savingOverride}
                  onClick={() => void handleClearOverride()}
                >
                  <RotateCcw className="h-3 w-3" aria-hidden="true" />
                  <span>Reset</span>
                </Button>
              ) : null}
            </div>
          </div>

          <div
            data-testid="crm-stage-prob-card"
            className="rounded-xl border border-border-subtle bg-surface p-2.5 space-y-1.5"
          >
            <div className="flex items-center justify-between gap-1.5">
              <span className="font-mono text-[10px] font-semibold uppercase tracking-wider text-fg-secondary">
                Stage probability
              </span>
              <span className="rounded-full border border-border-subtle bg-canvas px-1.5 py-px font-mono text-[9.5px] font-medium text-fg-secondary">
                {deal.manualProbability !== null ? 'Manual' : 'Stage default'}
              </span>
            </div>

            <div className="flex items-baseline gap-1.5">
              <span
                data-testid="crm-stage-prob-value"
                className="font-mono text-xl font-bold text-fg-primary leading-none"
              >
                {deal.effectiveProbability}%
              </span>
              <span className="font-mono text-[10.5px] text-fg-secondary">
                ({deal.stageName})
              </span>
            </div>

            <p className="font-mono text-[10.5px] text-fg-primary">
              Weighted:{' '}
              <strong>{formatMoneyMinor(weightedDealMinor, deal.currency)}</strong>
            </p>
            <p className="text-[10.5px] text-fg-secondary leading-snug">
              Separate from lead score — forecasts always multiply deal value by stage probability.
            </p>
          </div>
        </div>
      ) : (
        <p className="text-xs text-fg-secondary">Calculating lead score…</p>
      )}

      {/* Inline Score Override Form */}
      {overrideOpen && leadScore ? (
        <div
          data-testid="crm-score-override-form"
          className="rounded-xl border border-border-strong bg-surface p-2.5 space-y-2"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-fg-primary">Override suggested score</span>
            <span className="font-mono text-[10px] text-fg-secondary">
              Suggested: {leadScore.suggestedScore}/100
            </span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-[96px_1fr] gap-2">
            <div className="space-y-1">
              <label
                htmlFor={overrideScoreId}
                className="block text-[10.5px] font-semibold text-fg-primary"
              >
                Score (0–100)
              </label>
              <input
                id={overrideScoreId}
                aria-label="Override lead score"
                type="number"
                min={0}
                max={100}
                value={overrideInput}
                onChange={(e) => setOverrideInput(e.target.value)}
                className="w-full h-8 rounded-lg border border-border-subtle bg-canvas px-2.5 font-mono text-xs text-fg-primary focus:border-accent focus:outline-none"
              />
            </div>
            <div className="space-y-1">
              <label
                htmlFor={overrideReasonId}
                className="block text-[10.5px] font-semibold text-fg-primary"
              >
                Reason
              </label>
              <input
                id={overrideReasonId}
                aria-label="Override score reason"
                type="text"
                value={overrideReason}
                onChange={(e) => setOverrideReason(e.target.value)}
                placeholder="e.g. Executive sponsor confirmed Q1 budget"
                className="w-full h-8 rounded-lg border border-border-subtle bg-canvas px-2.5 text-xs text-fg-primary focus:border-accent focus:outline-none"
              />
            </div>
          </div>
          <p className="text-[10.5px] text-fg-secondary">
            Overriding the lead score never modifies this deal&apos;s {deal.effectiveProbability}%
            stage probability.
          </p>
          <div className="flex items-center justify-end gap-1.5">
            <Button variant="ghost" size="sm" onClick={() => setOverrideOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="action"
              size="sm"
              data-testid="crm-save-score-override"
              disabled={savingOverride}
              onClick={() => void handleSaveOverride()}
            >
              Save override
            </Button>
          </div>
        </div>
      ) : null}

      {/* Explainable 5-Factor Breakdown */}
      {leadScore && leadScore.factors.length > 0 ? (
        <div data-testid="crm-score-factors" className="space-y-1.5">
          <h4 className="font-mono text-[10px] font-semibold uppercase tracking-wider text-fg-secondary">
            Score breakdown (Suggested {leadScore.suggestedScore}/100)
          </h4>
          <div className="space-y-1.5">
            {leadScore.factors.map((factor) => {
              const pct =
                factor.maxPoints > 0
                  ? Math.max(0, Math.min(100, Math.round((factor.points / factor.maxPoints) * 100)))
                  : 0;
              return (
                <div
                  key={factor.key}
                  data-crm-score-factor={factor.key}
                  className="rounded-lg border border-border-subtle bg-surface px-2.5 py-2 space-y-1"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-semibold text-fg-primary">
                      {factor.label}
                    </span>
                    <span className="font-mono text-[10.5px] font-semibold text-fg-primary shrink-0">
                      {factor.points}/{factor.maxPoints}
                    </span>
                  </div>
                  <div className="h-1.5 w-full rounded-full bg-surface-2 overflow-hidden">
                    <div
                      className="h-full rounded-full bg-fg-primary transition-all duration-fast"
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                  <p className="text-[10.5px] text-fg-secondary leading-snug">
                    {factor.evidenceSummary}
                  </p>
                </div>
              );
            })}
          </div>
        </div>
      ) : null}

      {/* Research & Sources List + Inline Correction */}
      <div className="space-y-2 pt-1 border-t border-border-subtle">
        <div className="flex flex-wrap items-center justify-between gap-1.5">
          <h4 className="font-mono text-[10px] font-semibold uppercase tracking-wider text-fg-secondary">
            Research &amp; sources ({researchNotes.length})
          </h4>
          <Button
            variant={addOpen ? 'primary' : 'secondary'}
            size="sm"
            data-testid="crm-add-research-btn"
            onClick={() => setAddOpen((v) => !v)}
          >
            <Plus className="h-3 w-3" aria-hidden="true" />
            <span>Add input</span>
          </Button>
        </div>

        {addOpen ? (
          <div
            data-testid="crm-add-research-form"
            className="rounded-lg border border-border-strong bg-surface p-2.5 space-y-2"
          >
            <div className="grid grid-cols-2 gap-2">
              <select
                aria-label="New research category"
                value={addCategory}
                onChange={(e) => setAddCategory(e.target.value as CrmResearchCategory)}
                className="h-8 rounded-lg border border-border-subtle bg-canvas px-2 text-xs text-fg-primary focus:border-accent focus:outline-none"
              >
                {RESEARCH_CATEGORIES.map((c) => (
                  <option key={c.value} value={c.value}>
                    {c.label}
                  </option>
                ))}
              </select>
              <select
                aria-label="New research confidence"
                value={addConfidence}
                onChange={(e) => setAddConfidence(e.target.value as CrmResearchConfidence)}
                className="h-8 rounded-lg border border-border-subtle bg-canvas px-2 text-xs text-fg-primary focus:border-accent focus:outline-none"
              >
                {RESEARCH_CONFIDENCES.map((c) => (
                  <option key={c.value} value={c.value}>
                    {c.label}
                  </option>
                ))}
              </select>
            </div>
            <input
              type="text"
              aria-label="New research fact title"
              value={addTitle}
              onChange={(e) => setAddTitle(e.target.value)}
              placeholder="Fact title (e.g. Approved Q1 software budget)…"
              className="w-full h-8 rounded-lg border border-border-subtle bg-canvas px-2.5 text-xs text-fg-primary focus:border-accent focus:outline-none"
            />
            <textarea
              rows={2}
              aria-label="New research fact summary"
              value={addSummary}
              onChange={(e) => setAddSummary(e.target.value)}
              placeholder="Supporting details from call, customer doc, or website…"
              className="w-full rounded-lg border border-border-subtle bg-canvas px-2.5 py-1.5 text-xs text-fg-primary focus:border-accent focus:outline-none"
            />
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <input
                type="text"
                aria-label="New research source label"
                value={addSourceLabel}
                onChange={(e) => setAddSourceLabel(e.target.value)}
                placeholder="Source label"
                className="h-8 rounded-lg border border-border-subtle bg-canvas px-2.5 text-xs text-fg-primary focus:border-accent focus:outline-none"
              />
              <input
                type="url"
                aria-label="Optional web source URL"
                value={addSourceUrl}
                onChange={(e) => setAddSourceUrl(e.target.value)}
                placeholder="Optional https:// link"
                className="h-8 rounded-lg border border-border-subtle bg-canvas px-2.5 font-mono text-xs text-fg-primary focus:border-accent focus:outline-none"
              />
            </div>
            <div className="flex justify-end gap-1.5">
              <Button variant="ghost" size="sm" onClick={() => setAddOpen(false)}>
                Cancel
              </Button>
              <Button
                variant="action"
                size="sm"
                data-testid="crm-save-new-research"
                disabled={savingNote}
                onClick={() => void handleAddResearch()}
              >
                Save input
              </Button>
            </div>
          </div>
        ) : null}

        {researchNotes.length === 0 ? (
          <p className="rounded-lg border border-dashed border-border-subtle bg-surface px-3 py-3 text-xs text-fg-secondary text-center">
            No research inputs attached yet. Click <strong>Refresh from CRM &amp; Library</strong>{' '}
            to pull verified facts from linked records, or add an input manually.
          </p>
        ) : (
          <div data-testid="crm-research-list" className="space-y-2">
            {researchNotes.map((note) => {
              const isEditing = editingNoteId === note.id;
              const isInspected = inspectedNoteId === note.id;
              const isRisk = note.category === 'risk';
              return (
                <article
                  key={note.id}
                  data-crm-research-note={note.id}
                  className="rounded-lg border border-border-subtle bg-surface p-2.5 space-y-1.5"
                >
                  {isEditing ? (
                    <div
                      data-testid="crm-edit-research-form"
                      className="space-y-2"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-semibold text-fg-primary">
                          Correct research input
                        </span>
                        <span className="font-mono text-[10px] text-fg-secondary">
                          Recalculates lead score
                        </span>
                      </div>
                      <div className="grid grid-cols-2 gap-1.5">
                        <select
                          aria-label="Research category"
                          value={editCategory}
                          onChange={(e) => setEditCategory(e.target.value as CrmResearchCategory)}
                          className="h-8 rounded-lg border border-border-subtle bg-canvas px-2 text-xs text-fg-primary focus:border-accent focus:outline-none"
                        >
                          {RESEARCH_CATEGORIES.map((c) => (
                            <option key={c.value} value={c.value}>
                              {c.label}
                            </option>
                          ))}
                        </select>
                        <select
                          aria-label="Research confidence"
                          value={editConfidence}
                          onChange={(e) =>
                            setEditConfidence(e.target.value as CrmResearchConfidence)
                          }
                          className="h-8 rounded-lg border border-border-subtle bg-canvas px-2 text-xs text-fg-primary focus:border-accent focus:outline-none"
                        >
                          {RESEARCH_CONFIDENCES.map((c) => (
                            <option key={c.value} value={c.value}>
                              {c.label}
                            </option>
                          ))}
                        </select>
                      </div>
                      <input
                        type="text"
                        aria-label="Fact title"
                        value={editTitle}
                        onChange={(e) => setEditTitle(e.target.value)}
                        className="w-full h-8 rounded-lg border border-border-subtle bg-canvas px-2.5 text-xs text-fg-primary focus:border-accent focus:outline-none"
                      />
                      <textarea
                        rows={2}
                        aria-label="Fact summary"
                        value={editSummary}
                        onChange={(e) => setEditSummary(e.target.value)}
                        className="w-full rounded-lg border border-border-subtle bg-canvas px-2.5 py-1.5 text-xs text-fg-primary focus:border-accent focus:outline-none"
                      />
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                        <input
                          type="text"
                          aria-label="Source label"
                          value={editSourceLabel}
                          onChange={(e) => setEditSourceLabel(e.target.value)}
                          placeholder="Source label"
                          className="h-8 rounded-lg border border-border-subtle bg-canvas px-2.5 text-xs text-fg-primary focus:border-accent focus:outline-none"
                        />
                        <input
                          type="text"
                          aria-label="Correction note"
                          value={editCorrectionNote}
                          onChange={(e) => setEditCorrectionNote(e.target.value)}
                          placeholder="Why was this corrected?"
                          className="h-8 rounded-lg border border-border-subtle bg-canvas px-2.5 text-xs text-fg-primary focus:border-accent focus:outline-none"
                        />
                      </div>
                      <div className="flex justify-end gap-1.5">
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => setEditingNoteId(null)}
                        >
                          Cancel
                        </Button>
                        <Button
                          variant="action"
                          size="sm"
                          data-testid="crm-save-research-correction"
                          disabled={savingNote}
                          onClick={() => void handleSaveCorrection(note)}
                        >
                          Save correction
                        </Button>
                      </div>
                    </div>
                  ) : (
                    <>
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-1">
                          <span
                            className={cn(
                              'inline-flex items-center gap-1 rounded-full border px-1.5 py-px font-mono text-[9.5px] font-semibold uppercase',
                              isRisk
                                ? 'border-danger-border bg-danger-subtle text-danger-ink'
                                : 'border-border-strong bg-canvas text-fg-primary',
                            )}
                          >
                            {isRisk ? (
                              <AlertTriangle className="h-2.5 w-2.5" aria-hidden="true" />
                            ) : null}
                            <span>{categoryLabel(note.category)}</span>
                          </span>
                          <span className="rounded-full border border-border-subtle bg-canvas px-1.5 py-px font-mono text-[9.5px] text-fg-secondary">
                            {confidenceLabel(note.confidence)}
                          </span>
                          {note.verifiedByOwner ? (
                            <span className="inline-flex items-center gap-0.5 rounded-full border border-fg-primary bg-fg-primary px-1.5 py-px font-mono text-[9.5px] font-semibold text-canvas">
                              <CheckCircle2 className="h-2.5 w-2.5" aria-hidden="true" />
                              <span>Verified</span>
                            </span>
                          ) : null}
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            data-testid={`crm-correct-research-${note.id}`}
                            onClick={() => startEditingNote(note)}
                            className="inline-flex items-center gap-1 rounded-md border border-border-subtle bg-canvas px-1.5 py-0.5 text-[10.5px] font-medium text-fg-primary hover:border-border-strong transition-colors duration-fast"
                          >
                            <Pencil className="h-2.5 w-2.5" aria-hidden="true" />
                            <span>Correct input</span>
                          </button>
                          <IconButton
                            aria-label={`Delete research note ${note.factTitle}`}
                            size="sm"
                            onClick={() => void handleDeleteNote(note.id)}
                          >
                            <Trash2 className="h-3 w-3" aria-hidden="true" />
                          </IconButton>
                        </div>
                      </div>

                      <p className="text-xs font-semibold text-fg-primary leading-snug">
                        {note.factTitle}
                      </p>
                      {note.factSummary ? (
                        <p className="text-[11px] text-fg-secondary leading-relaxed">
                          {note.factSummary}
                        </p>
                      ) : null}

                      {/* Source Provenance Bar */}
                      <div className="flex flex-wrap items-center justify-between gap-1.5 pt-1 border-t border-border-subtle text-[10.5px]">
                        <span className="inline-flex items-center gap-1 text-fg-secondary min-w-0 truncate">
                          {note.sourceKind === 'library_file' ? (
                            <FileText className="h-3 w-3 shrink-0" aria-hidden="true" />
                          ) : (
                            <BookOpen className="h-3 w-3 shrink-0" aria-hidden="true" />
                          )}
                          <span className="truncate">
                            {sourceKindLabel(note.sourceKind)}:{' '}
                            {note.sourceLabel.replace(/^Library\s*·\s*/i, '')}
                            {note.sourceVersionNumber &&
                            !new RegExp(`\\bv${note.sourceVersionNumber}\\b`, 'i').test(
                              note.sourceLabel,
                            )
                              ? ` · v${note.sourceVersionNumber}`
                              : ''}
                          </span>
                        </span>

                        <button
                          type="button"
                          data-testid={`crm-inspect-source-${note.id}`}
                          onClick={() => handleInspectSource(note)}
                          className="inline-flex items-center gap-1 font-mono text-[10px] font-semibold text-fg-primary hover:underline shrink-0"
                        >
                          <span>
                            {note.sourceKind === 'library_file' && onOpenLibraryItem
                              ? 'Open source file'
                              : isInspected
                                ? 'Hide source'
                                : 'Inspect source'}
                          </span>
                          <ArrowUpRight className="h-2.5 w-2.5" aria-hidden="true" />
                        </button>
                      </div>

                      {isInspected ? (
                        <div
                          data-testid={`crm-source-details-${note.id}`}
                          className="rounded-md border border-border-subtle bg-canvas px-2.5 py-2 space-y-1 text-[10.5px] text-fg-secondary"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-1">
                            <span>
                              Source type:{' '}
                              <strong className="text-fg-primary">
                                {sourceKindLabel(note.sourceKind)}
                              </strong>
                            </span>
                            <span className="font-mono text-[10px]">
                              {formatShortDateTime(note.updatedAt)}
                            </span>
                          </div>
                          <p>
                            Recorded by <strong className="text-fg-primary">{note.authorName}</strong>{' '}
                            · Label: <strong className="text-fg-primary">{note.sourceLabel}</strong>
                          </p>
                          {note.sourceKind === 'web_url' && note.sourceRef ? (
                            <p className="font-mono text-[10px] break-all text-fg-primary flex items-center gap-1">
                              <ExternalLink className="h-3 w-3 shrink-0" aria-hidden="true" />
                              <span>{note.sourceRef}</span>
                            </p>
                          ) : null}
                          <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                            {note.sourceKind === 'crm_activity' &&
                            note.sourceRef?.startsWith('company:') &&
                            onOpenCompany ? (
                              <Button
                                variant="secondary"
                                size="sm"
                                onClick={() => onOpenCompany(note.sourceRef!.slice('company:'.length))}
                              >
                                Open company profile
                              </Button>
                            ) : null}
                            {note.sourceKind === 'crm_activity' &&
                            note.sourceRef?.startsWith('contact:') &&
                            onOpenContact ? (
                              <Button
                                variant="secondary"
                                size="sm"
                                onClick={() => onOpenContact(note.sourceRef!.slice('contact:'.length))}
                              >
                                Open contact profile
                              </Button>
                            ) : null}
                          </div>
                        </div>
                      ) : null}
                    </>
                  )}
                </article>
              );
            })}
          </div>
        )}
      </div>

      {/* Audit Log of Corrections & Score Overrides */}
      {auditEvents.length > 0 ? (
        <div
          data-testid="crm-score-audit-list"
          className="space-y-1.5 pt-1 border-t border-border-subtle"
        >
          <div className="flex items-center gap-1.5">
            <History className="h-3 w-3 text-fg-secondary" aria-hidden="true" />
            <h4 className="font-mono text-[10px] font-semibold uppercase tracking-wider text-fg-secondary">
              Score &amp; input history ({auditEvents.length})
            </h4>
          </div>
          <div className="space-y-1">
            {auditEvents.slice(0, 6).map((evt) => (
              <div
                key={evt.id}
                className="rounded-lg border border-border-subtle bg-surface px-2.5 py-1.5 text-[10.5px] space-y-0.5"
              >
                <div className="flex flex-wrap items-center justify-between gap-1">
                  <span className="font-semibold text-fg-primary">
                    {auditEventLabel(evt.eventKind)}
                    {evt.previousScore !== null && evt.newScore !== null
                      ? ` · ${evt.previousScore} → ${evt.newScore}`
                      : evt.newScore !== null
                        ? ` · ${evt.newScore}/100`
                        : ''}
                  </span>
                  <span className="font-mono text-[9.5px] text-fg-secondary">
                    {evt.actorName} · {formatShortDateTime(evt.createdAt)}
                  </span>
                </div>
                {evt.note ? (
                  <p className="text-fg-secondary leading-snug">{evt.note}</p>
                ) : null}
              </div>
            ))}
          </div>
        </div>
      ) : null}
    </section>
  );
}

// ---- 2. Sales Reports & Traceable Forecasts Tab ----

interface TraceSelection {
  key: string;
  title: string;
  subtitle: string;
  currency: string;
  mode: 'open' | 'won' | 'lost';
  dealIds: string[];
}

export interface CrmReportsSectionProps {
  onOpenDeal: (dealId: string) => void;
  onOpenNewDeal: () => void;
  onOpenLibraryItem?: (itemId: string) => void;
}

export function CrmReportsSection({
  onOpenDeal,
  onOpenNewDeal,
  onOpenLibraryItem,
}: CrmReportsSectionProps) {
  const salesReport = useCrmStore((s) => s.salesReport);
  const loadingReport = useCrmStore((s) => s.loadingReport);
  const reportGranularity = useCrmStore((s) => s.reportGranularity);
  const reportCurrencyFilter = useCrmStore((s) => s.reportCurrencyFilter);
  const reportOwnerFilter = useCrmStore((s) => s.reportOwnerFilter);
  const error = useCrmStore((s) => s.error);

  const setReportGranularity = useCrmStore((s) => s.setReportGranularity);
  const setReportCurrencyFilter = useCrmStore((s) => s.setReportCurrencyFilter);
  const setReportOwnerFilter = useCrmStore((s) => s.setReportOwnerFilter);
  const loadSalesReport = useCrmStore((s) => s.loadSalesReport);

  const minions = useMinionsStore((s) => s.minions);
  const roles = useRolesStore((s) => s.roles);
  const showToast = useToastStore((s) => s.showToast);

  const roleNameById = useMemo(
    () => new Map(roles.map((r) => [r.id, r.name])),
    [roles],
  );

  const [traceSelection, setTraceSelection] = useState<TraceSelection | null>(null);
  const [savingToLibrary, setSavingToLibrary] = useState(false);
  const [savedReportItemId, setSavedReportItemId] = useState<string | null>(null);
  const tracePanelRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    void loadSalesReport();
  }, [loadSalesReport]);

  const dealsById = useMemo(() => {
    const map = new Map<string, CrmTraceableDeal>();
    for (const d of salesReport?.deals ?? []) {
      map.set(d.id, d);
    }
    return map;
  }, [salesReport]);

  const tracedDeals = useMemo(() => {
    if (!traceSelection) return [];
    const out: CrmTraceableDeal[] = [];
    for (const id of traceSelection.dealIds) {
      const found = dealsById.get(id);
      if (found) out.push(found);
    }
    return out;
  }, [dealsById, traceSelection]);

  useEffect(() => {
    if (traceSelection && tracedDeals.length === 0) {
      setTraceSelection(null);
    }
  }, [traceSelection, tracedDeals.length]);

  const openTrace = (next: TraceSelection) => {
    if (next.dealIds.length === 0) return;
    setTraceSelection((prev) => (prev?.key === next.key ? null : next));
    window.requestAnimationFrame(() => {
      tracePanelRef.current?.scrollIntoView?.({ behavior: 'auto', block: 'nearest' });
    });
  };

  const handleSaveReportToLibrary = async () => {
    if (!salesReport || salesReport.currencies.length === 0) {
      showToast('Create at least one deal before saving a report.');
      return;
    }
    const chosenMinion =
      (reportOwnerFilter && reportOwnerFilter !== '__unassigned__'
        ? minions.find((m) => m.id === reportOwnerFilter)
        : null) ?? minions[0];
    if (!chosenMinion) {
      showToast('Hire at least one teammate first so the report can be filed in Library.');
      return;
    }
    setSavingToLibrary(true);
    try {
      const { saveDeliverableToLibrary } = await import('../lib/libraryApi');
      const md = buildSalesReportMarkdown(salesReport);
      const label = reportGranularity === 'quarter' ? 'Quarterly' : 'Monthly';
      const stamp = new Date().toISOString().slice(0, 10);
      const saved = await saveDeliverableToLibrary({
        minionId: chosenMinion.id,
        title: `Sales Forecast Report (${label} · ${stamp})`,
        content: md,
        filename: `sales-forecast-${reportGranularity}-${stamp}.md`,
      });
      setSavedReportItemId(saved.id);
      showToast(`Saved "${saved.title}" to Library.`);
    } catch (err) {
      showToast(formatApiError(err));
    } finally {
      setSavingToLibrary(false);
    }
  };

  const tracedGrossSum = tracedDeals.reduce((acc, d) => acc + d.amountMinor, 0);
  const tracedWeightedSum = tracedDeals.reduce((acc, d) => acc + d.weightedMinor, 0);

  return (
    <div
      data-testid="crm-reports-section"
      className="relative z-10 flex-1 min-w-0 min-h-0 flex flex-col overflow-hidden"
    >
      {/* Reports Filter & Granularity Strip */}
      <div className="shrink-0 border-b border-border-subtle bg-surface/95 px-3 min-[900px]:px-5 py-2 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <div
            role="group"
            aria-label="Forecast period granularity"
            className="inline-flex items-center rounded-full border border-border-strong bg-surface-2 p-0.5"
          >
            <button
              type="button"
              data-testid="crm-report-granularity-month"
              aria-pressed={reportGranularity === 'month'}
              onClick={() => void setReportGranularity('month' as CrmSalesReportGranularity)}
              className={cn(
                'rounded-full px-2.5 h-6 text-[11px] font-semibold transition-colors duration-fast',
                reportGranularity === 'month'
                  ? 'bg-accent text-accent-fg shadow-xs'
                  : 'text-fg-secondary hover:text-fg-primary',
              )}
            >
              Monthly
            </button>
            <button
              type="button"
              data-testid="crm-report-granularity-quarter"
              aria-pressed={reportGranularity === 'quarter'}
              onClick={() => void setReportGranularity('quarter' as CrmSalesReportGranularity)}
              className={cn(
                'rounded-full px-2.5 h-6 text-[11px] font-semibold transition-colors duration-fast',
                reportGranularity === 'quarter'
                  ? 'bg-accent text-accent-fg shadow-xs'
                  : 'text-fg-secondary hover:text-fg-primary',
              )}
            >
              Quarterly
            </button>
          </div>

          <span className="hidden md:inline-flex items-center gap-1 rounded-full border border-border-subtle bg-canvas px-2.5 py-0.5 text-[11px] text-fg-secondary">
            <ShieldCheck className="h-3 w-3 text-fg-primary" aria-hidden="true" />
            <span>Stage probability only · Separate currencies &amp; wins</span>
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <select
            aria-label="Filter report by currency"
            value={reportCurrencyFilter}
            onChange={(e) => void setReportCurrencyFilter(e.target.value)}
            className="h-7 rounded-full border border-border-subtle bg-canvas px-2.5 font-mono text-[11px] text-fg-primary focus:border-accent focus:outline-none"
          >
            <option value="">All currencies</option>
            {(salesReport?.availableCurrencies ?? []).map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter report by assigned bot"
            value={reportOwnerFilter}
            onChange={(e) => void setReportOwnerFilter(e.target.value)}
            className="h-7 max-w-[165px] rounded-full border border-border-subtle bg-canvas px-2.5 text-[11px] text-fg-primary focus:border-accent focus:outline-none"
          >
            <option value="">All bots</option>
            <option value="__unassigned__">Unassigned</option>
            {minions.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name} ({roleNameById.get(m.roleId) ?? m.roleId})
              </option>
            ))}
          </select>

          <Button
            variant="secondary"
            size="sm"
            data-testid="crm-save-report-library"
            disabled={savingToLibrary || !salesReport || salesReport.currencies.length === 0}
            onClick={() => void handleSaveReportToLibrary()}
          >
            <FileText className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{savingToLibrary ? 'Saving…' : 'Save to Library'}</span>
          </Button>
          {savedReportItemId && onOpenLibraryItem ? (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => onOpenLibraryItem(savedReportItemId)}
            >
              <span>Open saved</span>
            </Button>
          ) : null}
        </div>
      </div>

      {/* Main Scrollable Body */}
      <div className="flex-1 min-w-0 min-h-0 overflow-y-auto mbots-scroll p-3 min-[900px]:p-5 space-y-4">
        {error ? (
          <div
            role="alert"
            className="rounded-lg border border-danger-border bg-danger-subtle px-3 py-2 text-xs text-danger-ink"
          >
            {error}
          </div>
        ) : null}

        {loadingReport && !salesReport ? (
          <div className="py-16 flex items-center justify-center gap-2 text-xs text-fg-secondary">
            <Loader2 className="h-4 w-4 motion-safe:animate-spin" aria-hidden="true" />
            <span>Building sales forecast…</span>
          </div>
        ) : !salesReport || salesReport.currencies.length === 0 ? (
          <div
            data-testid="crm-reports-empty"
            className="mx-auto my-8 max-w-md rounded-2xl border border-dashed border-border-strong bg-surface/95 p-7 text-center space-y-3"
          >
            <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-full border border-border-subtle bg-surface-2 text-fg-primary">
              <BarChart3 className="h-5 w-5" aria-hidden="true" />
            </div>
            <h2 className="text-sm font-semibold text-fg-primary">
              No pipeline or revenue figures yet
            </h2>
            <p className="text-xs text-fg-secondary leading-relaxed">
              Add deals to your CRM pipeline to see stage totals, weighted forecasts by expected
              close period, and actual won revenue broken down separately by currency. Lead scores
              always stay separate from stage probabilities.
            </p>
            <div className="pt-1">
              <Button variant="action" size="sm" onClick={onOpenNewDeal}>
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Create first deal</span>
              </Button>
            </div>
          </div>
        ) : (
          <>
            {/* Inline Trace Underlying Deals Drill-Down Panel */}
            {traceSelection && tracedDeals.length > 0 ? (
              <section
                ref={tracePanelRef}
                aria-label="Traced underlying deals"
                data-testid="crm-report-trace-panel"
                className="rounded-2xl border-2 border-fg-primary bg-surface p-3.5 space-y-3 shadow-xs"
              >
                <div className="flex flex-wrap items-start justify-between gap-2 pb-2 border-b border-border-subtle">
                  <div className="space-y-0.5 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="rounded-full border border-fg-primary bg-fg-primary px-2 py-0.5 font-mono text-[9.5px] font-semibold uppercase tracking-wider text-canvas">
                        Underlying deals
                      </span>
                      <h2 className="text-sm font-semibold text-fg-primary">
                        {traceSelection.title}
                      </h2>
                      <span className="font-mono text-[11px] text-fg-secondary">
                        ({tracedDeals.length} {tracedDeals.length === 1 ? 'deal' : 'deals'})
                      </span>
                    </div>
                    <p className="text-[11px] text-fg-secondary">{traceSelection.subtitle}</p>
                  </div>
                  <IconButton
                    aria-label="Close trace panel"
                    size="sm"
                    onClick={() => setTraceSelection(null)}
                  >
                    <X className="h-4 w-4" aria-hidden="true" />
                  </IconButton>
                </div>

                <div className="space-y-2">
                  {tracedDeals.map((d) => (
                    <div
                      key={d.id}
                      data-crm-trace-deal={d.id}
                      className="rounded-xl border border-border-subtle bg-canvas px-3 py-2.5 flex flex-wrap items-center justify-between gap-2.5"
                    >
                      <div className="min-w-[180px] flex-1 space-y-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-xs font-semibold text-fg-primary">{d.title}</span>
                          <span className="rounded-full border border-border-strong bg-surface px-2 py-px font-mono text-[10px] font-medium text-fg-primary">
                            {d.stageName} · {d.effectiveStageProbability}%
                            {d.manualProbability !== null ? ' manual' : ' default'}
                          </span>
                          <span className="rounded-full border border-border-subtle bg-surface-2 px-2 py-px font-mono text-[10px] text-fg-secondary">
                            Lead score {d.effectiveLeadScore}/100
                            {d.isScoreOverridden ? ' (overridden)' : ''}
                          </span>
                        </div>
                        <p className="text-[11px] text-fg-secondary">
                          {[
                            d.companyName ?? 'No company',
                            d.ownerArchived ? `${d.ownerName} (Archived)` : d.ownerName,
                            d.stageOutcome === 'open'
                              ? `Expected close: ${formatCloseDateShort(d.expectedCloseDate)}`
                              : d.closedAt
                                ? `Closed: ${formatShortDateTime(d.closedAt)}`
                                : 'Closed',
                          ].join(' · ')}
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-2.5">
                        <div className="text-right font-mono">
                          {traceSelection.mode === 'open' ? (
                            <>
                              <p className="text-[11px] text-fg-secondary">
                                {formatMoneyMinor(d.amountMinor, d.currency)} ×{' '}
                                {d.effectiveStageProbability}% =
                              </p>
                              <p className="text-xs font-bold text-fg-primary">
                                {formatMoneyMinor(d.weightedMinor, d.currency)}
                              </p>
                            </>
                          ) : (
                            <>
                              <p className="text-[10.5px] text-fg-secondary">
                                {d.stageOutcome === 'won' ? 'Actual won' : 'Closed lost'}
                              </p>
                              <p className="text-xs font-bold text-fg-primary">
                                {formatMoneyMinor(d.amountMinor, d.currency)}
                              </p>
                            </>
                          )}
                        </div>
                        <Button
                          variant="secondary"
                          size="sm"
                          data-testid={`crm-trace-inspect-${d.id}`}
                          onClick={() => onOpenDeal(d.id)}
                        >
                          <span>Inspect deal</span>
                          <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>

                {/* Exact Sum Check Footer */}
                <div
                  data-testid="crm-report-trace-footer"
                  className="rounded-xl border border-border-strong bg-surface-2 px-3 py-2 flex flex-wrap items-center justify-between gap-2 font-mono text-[11px]"
                >
                  <span className="text-fg-secondary">
                    Traced sum ({tracedDeals.length}{' '}
                    {tracedDeals.length === 1 ? 'deal' : 'deals'} · {traceSelection.currency})
                  </span>
                  {traceSelection.mode === 'open' ? (
                    <span className="font-semibold text-fg-primary">
                      Gross {formatMoneyMinor(tracedGrossSum, traceSelection.currency)} · Weighted{' '}
                      {formatMoneyMinor(tracedWeightedSum, traceSelection.currency)}
                    </span>
                  ) : (
                    <span className="font-semibold text-fg-primary">
                      Actual {traceSelection.mode === 'won' ? 'Won' : 'Lost'}{' '}
                      {formatMoneyMinor(tracedGrossSum, traceSelection.currency)}
                    </span>
                  )}
                </div>
              </section>
            ) : null}

            {/* Per-Currency Sections (Strictly Separate — Never Mixing Currencies) */}
            {salesReport.currencies.map((cur) => (
              <CurrencyReportBlock
                key={cur.currency}
                report={cur}
                granularity={salesReport.granularity}
                activeTraceKey={traceSelection?.key ?? null}
                onSelectTrace={openTrace}
              />
            ))}
          </>
        )}
      </div>
    </div>
  );
}

interface CurrencyReportBlockProps {
  report: CrmCurrencyReport;
  granularity: CrmSalesReportGranularity;
  activeTraceKey: string | null;
  onSelectTrace: (sel: TraceSelection) => void;
}

function CurrencyReportBlock({
  report,
  granularity,
  activeTraceKey,
  onSelectTrace,
}: CurrencyReportBlockProps) {
  const allOpenDealIds = useMemo(
    () => report.stages.flatMap((s) => s.dealIds),
    [report.stages],
  );
  const maxStageGross = Math.max(1, ...report.stages.map((s) => s.grossMinor));
  const maxPeriodGross = Math.max(1, ...report.closePeriods.map((p) => p.grossMinor));

  return (
    <section
      aria-label={`${report.currency} sales forecast and revenue`}
      data-testid={`crm-currency-report-${report.currency}`}
      className="rounded-2xl border border-border-subtle bg-surface/95 p-3.5 min-[900px]:p-4 space-y-4"
    >
      {/* Currency Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-border-subtle">
        <div className="flex items-center gap-2">
          <span className="rounded-full border border-fg-primary bg-fg-primary px-2.5 py-0.5 font-mono text-[11px] font-bold text-canvas">
            {report.currency}
          </span>
          <h2 className="text-sm font-semibold text-fg-primary">
            Pipeline forecast &amp; actual revenue
          </h2>
        </div>
        <span className="font-mono text-[10.5px] text-fg-secondary">
          Click any total or row to trace underlying deals
        </span>
      </div>

      {/* 4 KPI Cards (Open Gross · Weighted Forecast · Separate Actual Won · Win Rate / Lost) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
        <button
          type="button"
          data-testid={`crm-report-open-kpi-${report.currency}`}
          disabled={allOpenDealIds.length === 0}
          onClick={() =>
            onSelectTrace({
              key: `open:${report.currency}`,
              title: `${report.currency} Open Pipeline`,
              subtitle: 'All open deals contributing to gross and weighted forecast.',
              currency: report.currency,
              mode: 'open',
              dealIds: allOpenDealIds,
            })
          }
          className={cn(
            'rounded-xl border p-3 text-left transition-colors duration-fast space-y-1',
            activeTraceKey === `open:${report.currency}`
              ? 'border-fg-primary bg-surface-2'
              : 'border-border-subtle bg-canvas hover:border-border-strong disabled:opacity-70',
          )}
        >
          <span className="block font-mono text-[10px] font-semibold uppercase tracking-wider text-fg-secondary">
            Open pipeline (gross)
          </span>
          <span className="block font-mono text-lg font-bold text-fg-primary">
            {formatMoneyMinor(report.openGrossMinor, report.currency)}
          </span>
          <span className="block text-[10.5px] text-fg-secondary">
            {report.openDealCount} open {report.openDealCount === 1 ? 'deal' : 'deals'}
          </span>
        </button>

        <button
          type="button"
          data-testid={`crm-report-weighted-kpi-${report.currency}`}
          disabled={allOpenDealIds.length === 0}
          onClick={() =>
            onSelectTrace({
              key: `weighted:${report.currency}`,
              title: `${report.currency} Weighted Forecast`,
              subtitle:
                'Sum of deal value × stage probability (manual override when set, otherwise stage default).',
              currency: report.currency,
              mode: 'open',
              dealIds: allOpenDealIds,
            })
          }
          className={cn(
            'rounded-xl border p-3 text-left transition-colors duration-fast space-y-1',
            activeTraceKey === `weighted:${report.currency}`
              ? 'border-fg-primary bg-surface-2'
              : 'border-border-subtle bg-canvas hover:border-border-strong disabled:opacity-70',
          )}
        >
          <span className="block font-mono text-[10px] font-semibold uppercase tracking-wider text-fg-secondary">
            Weighted forecast
          </span>
          <span className="block font-mono text-lg font-bold text-fg-primary">
            {formatMoneyMinor(report.openWeightedMinor, report.currency)}
          </span>
          <span className="block text-[10.5px] text-fg-secondary">
            Value × stage probability
          </span>
        </button>

        <button
          type="button"
          data-testid={`crm-report-won-kpi-${report.currency}`}
          disabled={report.wonDealIds.length === 0}
          onClick={() =>
            onSelectTrace({
              key: `won:${report.currency}`,
              title: `${report.currency} Actual Won Revenue`,
              subtitle: 'Closed-won deals reported separately from open weighted pipeline.',
              currency: report.currency,
              mode: 'won',
              dealIds: report.wonDealIds,
            })
          }
          className={cn(
            'rounded-xl border p-3 text-left transition-colors duration-fast space-y-1',
            activeTraceKey === `won:${report.currency}`
              ? 'border-fg-primary bg-surface-2'
              : 'border-border-strong bg-canvas hover:border-fg-primary disabled:opacity-70',
          )}
        >
          <span className="block font-mono text-[10px] font-semibold uppercase tracking-wider text-fg-primary">
            Actual won (separate)
          </span>
          <span className="block font-mono text-lg font-bold text-fg-primary">
            {formatMoneyMinor(report.wonTotalMinor, report.currency)}
          </span>
          <span className="block text-[10.5px] text-fg-secondary">
            {report.wonDealCount} won {report.wonDealCount === 1 ? 'deal' : 'deals'}
            {report.wonDealCount > 0 ? ' · Click to trace' : ''}
          </span>
        </button>

        <button
          type="button"
          data-testid={`crm-report-lost-kpi-${report.currency}`}
          disabled={report.lostDealIds.length === 0}
          onClick={() =>
            onSelectTrace({
              key: `lost:${report.currency}`,
              title: `${report.currency} Closed Lost Deals`,
              subtitle: 'Closed-lost deals excluded from open weighted forecasts.',
              currency: report.currency,
              mode: 'lost',
              dealIds: report.lostDealIds,
            })
          }
          className={cn(
            'rounded-xl border p-3 text-left transition-colors duration-fast space-y-1',
            activeTraceKey === `lost:${report.currency}`
              ? 'border-fg-primary bg-surface-2'
              : 'border-border-subtle bg-canvas hover:border-border-strong disabled:opacity-70',
          )}
        >
          <span className="block font-mono text-[10px] font-semibold uppercase tracking-wider text-fg-secondary">
            Win rate &amp; closed lost
          </span>
          <span className="block font-mono text-lg font-bold text-fg-primary">
            {report.winRatePercent !== null ? `${report.winRatePercent}%` : '—'}
          </span>
          <span className="block text-[10.5px] text-fg-secondary">
            {report.lostDealCount} lost ({formatMoneyMinor(report.lostTotalMinor, report.currency)})
          </span>
        </button>
      </div>

      {/* Stage Totals & Expected Close Periods Grid */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-3.5">
        {/* Stage Totals */}
        <div
          data-testid={`crm-report-stages-${report.currency}`}
          className="rounded-xl border border-border-subtle bg-canvas p-3 space-y-2"
        >
          <div className="flex items-center justify-between gap-2">
            <h3 className="font-mono text-[10.5px] font-semibold uppercase tracking-wider text-fg-secondary">
              Open pipeline by stage
            </h3>
            <span className="font-mono text-[10px] text-fg-secondary">Gross · Weighted</span>
          </div>

          <div className="space-y-1.5">
            {report.stages.map((stage) => {
              const rowKey = `stage:${report.currency}:${stage.stageId}`;
              const isSelected = activeTraceKey === rowKey;
              const grossPct = Math.round((stage.grossMinor / maxStageGross) * 100);
              const weightedPct = Math.round((stage.weightedMinor / maxStageGross) * 100);
              return (
                <button
                  key={stage.stageId}
                  type="button"
                  data-testid={`crm-report-stage-row-${report.currency}-${stage.stageId}`}
                  disabled={stage.dealCount === 0}
                  onClick={() =>
                    onSelectTrace({
                      key: rowKey,
                      title: `${stage.stageName} stage (${report.currency})`,
                      subtitle: `Default stage probability ${stage.defaultProbability}%. Individual deals may use manual stage probability.`,
                      currency: report.currency,
                      mode: 'open',
                      dealIds: stage.dealIds,
                    })
                  }
                  className={cn(
                    'w-full rounded-lg border px-2.5 py-2 text-left transition-colors duration-fast space-y-1.5',
                    isSelected
                      ? 'border-fg-primary bg-surface-2'
                      : 'border-border-subtle bg-surface hover:border-border-strong disabled:opacity-55 disabled:cursor-default',
                  )}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="text-xs font-semibold text-fg-primary truncate">
                        {stage.stageName}
                      </span>
                      <span className="font-mono text-[10px] text-fg-secondary">
                        {stage.defaultProbability}% · {stage.dealCount}
                      </span>
                    </div>
                    <div className="flex items-center gap-2 font-mono text-[11px] shrink-0">
                      <span className="text-fg-secondary">
                        {formatMoneyMinor(stage.grossMinor, report.currency)}
                      </span>
                      <span className="font-bold text-fg-primary">
                        {formatMoneyMinor(stage.weightedMinor, report.currency)}
                      </span>
                    </div>
                  </div>
                  <div className="relative h-1.5 w-full rounded-full bg-surface-2 overflow-hidden">
                    <div
                      className="absolute inset-y-0 left-0 rounded-full bg-border-strong"
                      style={{ width: `${stage.dealCount > 0 ? Math.max(4, grossPct) : 0}%` }}
                    />
                    <div
                      className="absolute inset-y-0 left-0 rounded-full bg-fg-primary"
                      style={{ width: `${stage.weightedMinor > 0 ? Math.max(3, weightedPct) : 0}%` }}
                    />
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Forecast by Expected Close Period */}
        <div
          data-testid={`crm-report-periods-${report.currency}`}
          className="rounded-xl border border-border-subtle bg-canvas p-3 space-y-2"
        >
          <div className="flex items-center justify-between gap-2">
            <h3 className="font-mono text-[10.5px] font-semibold uppercase tracking-wider text-fg-secondary">
              Weighted forecast by close {granularity === 'quarter' ? 'quarter' : 'month'}
            </h3>
            <span className="font-mono text-[10px] text-fg-secondary">Gross · Weighted</span>
          </div>

          {report.closePeriods.length === 0 ? (
            <p className="py-4 text-center text-xs text-fg-secondary">
              No open deals in {report.currency}.
            </p>
          ) : (
            <div className="space-y-1.5">
              {report.closePeriods.map((period) => {
                const rowKey = `period:${report.currency}:${period.periodKey}`;
                const isSelected = activeTraceKey === rowKey;
                const grossPct = Math.round((period.grossMinor / maxPeriodGross) * 100);
                const weightedPct = Math.round((period.weightedMinor / maxPeriodGross) * 100);
                return (
                  <button
                    key={period.periodKey}
                    type="button"
                    data-testid={`crm-report-period-row-${report.currency}-${period.periodKey}`}
                    onClick={() =>
                      onSelectTrace({
                        key: rowKey,
                        title: `${period.periodLabel} expected close (${report.currency})`,
                        subtitle:
                          period.periodKey === 'unscheduled'
                            ? 'Open deals without an expected close date yet.'
                            : 'Open deals expected to close in this period.',
                        currency: report.currency,
                        mode: 'open',
                        dealIds: period.dealIds,
                      })
                    }
                    className={cn(
                      'w-full rounded-lg border px-2.5 py-2 text-left transition-colors duration-fast space-y-1.5',
                      isSelected
                        ? 'border-fg-primary bg-surface-2'
                        : 'border-border-subtle bg-surface hover:border-border-strong',
                    )}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span className="text-xs font-semibold text-fg-primary">
                          {period.periodLabel}
                        </span>
                        <span className="font-mono text-[10px] text-fg-secondary">
                          {period.dealCount} {period.dealCount === 1 ? 'deal' : 'deals'}
                        </span>
                      </div>
                      <div className="flex items-center gap-2 font-mono text-[11px] shrink-0">
                        <span className="text-fg-secondary">
                          {formatMoneyMinor(period.grossMinor, report.currency)}
                        </span>
                        <span className="font-bold text-fg-primary">
                          {formatMoneyMinor(period.weightedMinor, report.currency)}
                        </span>
                      </div>
                    </div>
                    <div className="relative h-1.5 w-full rounded-full bg-surface-2 overflow-hidden">
                      <div
                        className="absolute inset-y-0 left-0 rounded-full bg-border-strong"
                        style={{ width: `${Math.max(4, grossPct)}%` }}
                      />
                      <div
                        className="absolute inset-y-0 left-0 rounded-full bg-fg-primary"
                        style={{ width: `${period.weightedMinor > 0 ? Math.max(3, weightedPct) : 0}%` }}
                      />
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Actual Won Revenue by Period + Performance by Assigned Bot */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-3.5">
        <div
          data-testid={`crm-report-won-${report.currency}`}
          className="rounded-xl border border-border-strong bg-canvas p-3 space-y-2"
        >
          <div className="flex items-center justify-between gap-2">
            <h3 className="font-mono text-[10.5px] font-semibold uppercase tracking-wider text-fg-primary">
              Actual won revenue by close {granularity === 'quarter' ? 'quarter' : 'month'}
            </h3>
            <span className="font-mono text-[10px] text-fg-secondary">Separate from forecast</span>
          </div>

          {report.wonPeriods.length === 0 ? (
            <p className="py-3 text-xs text-fg-secondary">
              No won deals recorded in {report.currency} yet.
            </p>
          ) : (
            <div className="space-y-1.5">
              {report.wonPeriods.map((wp) => {
                const rowKey = `won-period:${report.currency}:${wp.periodKey}`;
                const isSelected = activeTraceKey === rowKey;
                return (
                  <button
                    key={wp.periodKey}
                    type="button"
                    data-testid={`crm-report-won-row-${report.currency}-${wp.periodKey}`}
                    onClick={() =>
                      onSelectTrace({
                        key: rowKey,
                        title: `Actual won · ${wp.periodLabel} (${report.currency})`,
                        subtitle: 'Closed-won revenue recorded in this period (never mixed into open forecast).',
                        currency: report.currency,
                        mode: 'won',
                        dealIds: wp.dealIds,
                      })
                    }
                    className={cn(
                      'w-full rounded-lg border px-2.5 py-2 text-left transition-colors duration-fast flex items-center justify-between gap-2',
                      isSelected
                        ? 'border-fg-primary bg-surface-2'
                        : 'border-border-subtle bg-surface hover:border-border-strong',
                    )}
                  >
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="text-xs font-semibold text-fg-primary">
                        {wp.periodLabel}
                      </span>
                      <span className="font-mono text-[10px] text-fg-secondary">
                        {wp.dealCount} won
                      </span>
                    </div>
                    <span className="font-mono text-xs font-bold text-fg-primary">
                      {formatMoneyMinor(wp.wonMinor, report.currency)}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Team / Bot Performance */}
        <div
          data-testid={`crm-report-bots-${report.currency}`}
          className="rounded-xl border border-border-subtle bg-canvas p-3 space-y-2"
        >
          <div className="flex items-center justify-between gap-2">
            <h3 className="font-mono text-[10.5px] font-semibold uppercase tracking-wider text-fg-secondary">
              Pipeline &amp; wins by bot
            </h3>
            <span className="font-mono text-[10px] text-fg-secondary">Weighted · Won</span>
          </div>

          <div className="space-y-1.5">
            {report.bots.map((bot) => (
              <div
                key={bot.ownerKey}
                className="rounded-lg border border-border-subtle bg-surface px-2.5 py-2 flex flex-wrap items-center justify-between gap-2"
              >
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-fg-primary truncate">
                    {bot.ownerName}
                    {bot.ownerArchived ? ' (Archived)' : ''}
                    {bot.ownerRoleName ? ` · ${bot.ownerRoleName}` : ''}
                  </p>
                  <p className="font-mono text-[10px] text-fg-secondary">
                    Open {bot.openCount} ({formatMoneyMinor(bot.openGrossMinor, report.currency)}{' '}
                    gross) · Lost {bot.lostCount}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-1.5 font-mono text-[11px]">
                  <button
                    type="button"
                    disabled={bot.openDealIds.length === 0}
                    onClick={() =>
                      onSelectTrace({
                        key: `bot-open:${report.currency}:${bot.ownerKey}`,
                        title: `${bot.ownerName} · Open Pipeline (${report.currency})`,
                        subtitle: 'Open deals assigned to this teammate.',
                        currency: report.currency,
                        mode: 'open',
                        dealIds: bot.openDealIds,
                      })
                    }
                    className="rounded-md border border-border-subtle bg-canvas px-2 py-0.5 text-fg-primary hover:border-border-strong disabled:opacity-45"
                  >
                    {formatMoneyMinor(bot.openWeightedMinor, report.currency)} wtd
                  </button>
                  <button
                    type="button"
                    disabled={bot.wonDealIds.length === 0}
                    onClick={() =>
                      onSelectTrace({
                        key: `bot-won:${report.currency}:${bot.ownerKey}`,
                        title: `${bot.ownerName} · Actual Won (${report.currency})`,
                        subtitle: 'Closed-won deals credited to this teammate.',
                        currency: report.currency,
                        mode: 'won',
                        dealIds: bot.wonDealIds,
                      })
                    }
                    className="rounded-md border border-border-strong bg-canvas px-2 py-0.5 font-semibold text-fg-primary hover:border-fg-primary disabled:opacity-45"
                  >
                    {formatMoneyMinor(bot.wonMinor, report.currency)} won
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
