import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  BookMarked,
  CheckCircle2,
  ClipboardList,
  ExternalLink,
  FileText,
  HelpCircle,
  Lightbulb,
  Loader2,
  RefreshCw,
  Scale,
  ShieldAlert,
} from 'lucide-react';

type DossierReviewStatus = 'draft' | 'reviewed';
type EvidenceQualityRating = 'insufficient' | 'preliminary_abstract_only' | 'limited_mixed';
type VerificationStatus =
  | 'verified_source_excerpt'
  | 'human_review_required'
  | 'title_only'
  | 'flagged_unsupported';
type EvidenceScope = 'abstract_excerpt' | 'title_only';
type ExcerptCategory =
  | 'result_candidate'
  | 'background_or_context'
  | 'objective_or_aim'
  | 'methodology'
  | 'unclassified'
  | 'title_only';

interface DossierActor {
  userId: string;
  role: string;
}

interface DossierReference {
  reference_id: string;
  paper_id: string;
  title: string;
  authors: string[];
  publication_year: number | null;
  publication_name: string | null;
  doi: string | null;
  source_url: string | null;
  screening_status: 'pending' | 'relevant' | 'uncertain' | 'irrelevant';
  relevance_score: number | null;
  evaluator_version: string | null;
  has_abstract: boolean;
  abstract_length: number;
  evidence_level: 'abstract_available' | 'short_abstract' | 'missing_abstract';
  provider: string | null;
  citation_label: string;
}

interface DossierFinding {
  id: string;
  claim_type: 'reported_finding' | 'unclassified_abstract_excerpt' | 'title_only_evidence';
  excerpt_category: ExcerptCategory;
  classification_reason: string;
  verification_status: VerificationStatus;
  source_scope: EvidenceScope;
  statement: string;
  excerpt: string;
  matched_concepts: string[];
  supporting_paper_ids: string[];
  reference_ids: string[];
  note: string;
}

interface DossierInterpretation {
  id: string;
  claim_type: 'interpretation';
  verification_status: 'human_review_required';
  concept_key: string;
  statement: string;
  supporting_paper_ids: string[];
  reference_ids: string[];
  caveat: string;
}

interface DossierMethodEntry {
  id: string;
  paper_id: string;
  reference_id: string;
  source_scope: EvidenceScope;
  method_labels: string[];
  documented_excerpt: string;
  caveat: string;
}

interface DossierLimitationEntry {
  id: string;
  paper_id: string;
  reference_id: string;
  source_scope: EvidenceScope;
  limitation_signals: string[];
  documented_excerpt: string;
  note: string;
}

interface DossierAgreementGroup {
  id: string;
  concept_key: string;
  summary: string;
  supporting_paper_ids: string[];
  reference_ids: string[];
  caveat: string;
}

interface DossierDisagreementEntry {
  id: string;
  kind: 'explicit_tension_in_abstract' | 'cross_study_contrast' | 'evidence_asymmetry';
  summary: string;
  concept_keys: string[];
  supporting_paper_ids: string[];
  reference_ids: string[];
  excerpts: Array<{ paper_id: string; reference_id: string; text: string }>;
  requires_full_text_check: true;
}

interface DossierStoryAngle {
  id: string;
  claim_type: 'story_hypothesis';
  title: string;
  hook_question: string;
  rationale: string;
  evidence_strength: 'moderate_abstract' | 'limited_abstract' | 'insufficient';
  established_fact: false;
  requires_investigation: true;
  supporting_paper_ids: string[];
  reference_ids: string[];
  caveat: string;
}

interface DossierEvidenceGap {
  id: string;
  gap_type: string;
  severity: 'info' | 'warning' | 'high';
  message: string;
  affected_paper_ids: string[];
  reference_ids: string[];
}

interface UnsupportedClaimFlag {
  id: string;
  claim_text: string;
  cited_paper_ids: string[];
  status: 'flagged_unsupported';
  check_method: 'preliminary_lexical_screening';
  scientifically_verified: false;
  requires_human_verification: true;
  reason: string;
}

interface ClaimValidationResult {
  id: string;
  claim_text: string;
  cited_paper_ids: string[];
  status: 'flagged_unsupported' | 'preliminary_lexical_match_requires_human_review';
  check_method: 'preliminary_lexical_screening';
  scientifically_verified: false;
  requires_human_verification: true;
  matched_terms: string[];
  reason: string;
}

interface DossierTraceabilitySummary {
  total_claims_checked: number;
  verified_claims: number;
  human_review_required_claims: number;
  title_only_claims: number;
  preliminary_lexical_matches: number;
  flagged_unsupported_claims: number;
  validation_method: 'preliminary_lexical_screening_not_semantic_verification';
  all_supported_claims_have_references: boolean;
}

interface DossierCounts {
  papers_considered: number;
  screened_relevant: number;
  screened_uncertain: number;
  screened_irrelevant: number;
  screened_pending: number;
  papers_with_abstract: number;
  papers_missing_abstract: number;
  papers_short_abstract: number;
  findings_count: number;
  unclassified_excerpts_count: number;
  title_only_records_count: number;
  methods_documented_count: number;
  limitations_documented_count: number;
  agreements_count: number;
  disagreements_count: number;
  story_angles_count: number;
  evidence_gaps_count: number;
}

export interface ResearchDossier {
  id: string;
  content_id: string;
  topic: string;
  topic_profile_id: string;
  topic_profile_display_name: string;
  extractor_version: string;
  is_ai_generated: false;
  extraction_disclaimer: string;
  evidence_scope: 'title_and_abstract_only';
  evidence_quality_rating: EvidenceQualityRating;
  review_status: DossierReviewStatus;
  review_notes: string | null;
  created_by: DossierActor | null;
  reviewed_by: DossierActor | null;
  created_at: string;
  updated_at: string;
  reviewed_at: string | null;
  counts: DossierCounts;
  references: DossierReference[];
  findings: DossierFinding[];
  interpretations: DossierInterpretation[];
  methods: DossierMethodEntry[];
  limitations: DossierLimitationEntry[];
  agreements: DossierAgreementGroup[];
  disagreements: DossierDisagreementEntry[];
  story_angles: DossierStoryAngle[];
  evidence_gaps: DossierEvidenceGap[];
  unsupported_claims: UnsupportedClaimFlag[];
  claim_validation_results?: ClaimValidationResult[];
  traceability: DossierTraceabilitySummary;
}

type DossierTab =
  | 'findings'
  | 'interpretations'
  | 'methods'
  | 'consensus'
  | 'angles'
  | 'gaps'
  | 'references';

interface DossierPanelProps {
  contentId: string;
  profileId: string;
  canWrite: boolean;
  apiFetch: (input: string, init?: RequestInit) => Promise<Response>;
  onNotice: (message: string, tone?: 'success' | 'warning') => void;
  onError: (message: string) => void;
}

export function DossierPanel({
  contentId,
  profileId,
  canWrite,
  apiFetch,
  onNotice,
  onError,
}: DossierPanelProps) {
  const [dossiers, setDossiers] = useState<ResearchDossier[]>([]);
  const [selectedDossierId, setSelectedDossierId] = useState<string>('');
  const [loading, setLoading] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [savingReview, setSavingReview] = useState(false);
  const [activeTab, setActiveTab] = useState<DossierTab>('findings');
  const [highlightedRefId, setHighlightedRefId] = useState<string | null>(null);
  const [reviewNotesDraft, setReviewNotesDraft] = useState('');

  const loadDossiers = useCallback(
    async (preferredId?: string) => {
      if (!contentId) {
        setDossiers([]);
        setSelectedDossierId('');
        return;
      }
      setLoading(true);
      try {
        const res = await apiFetch(`/api/dossiers?contentId=${encodeURIComponent(contentId)}`);
        const data = await res.json();
        if (!res.ok) {
          throw new Error(data.error || 'Unable to load research dossiers.');
        }
        const list: ResearchDossier[] = Array.isArray(data.dossiers) ? data.dossiers : [];
        setDossiers(list);
        setSelectedDossierId((prev) => {
          if (preferredId && list.some((d) => d.id === preferredId)) return preferredId;
          if (prev && list.some((d) => d.id === prev)) return prev;
          return list[0]?.id ?? '';
        });
      } catch (err) {
        onError(err instanceof Error ? err.message : 'Unable to load research dossiers.');
      } finally {
        setLoading(false);
      }
    },
    [apiFetch, contentId, onError],
  );

  useEffect(() => {
    void loadDossiers();
  }, [loadDossiers]);

  const activeDossier = useMemo(
    () => dossiers.find((d) => d.id === selectedDossierId) ?? dossiers[0] ?? null,
    [dossiers, selectedDossierId],
  );

  useEffect(() => {
    setReviewNotesDraft(activeDossier?.review_notes ?? '');
    setHighlightedRefId(null);
  }, [activeDossier?.id, activeDossier?.review_notes]);

  const referenceMap = useMemo(() => {
    const map = new Map<string, DossierReference>();
    for (const ref of activeDossier?.references ?? []) {
      map.set(ref.reference_id, ref);
    }
    return map;
  }, [activeDossier]);

  async function handleGenerateDossier() {
    if (!contentId || !canWrite) return;
    setGenerating(true);
    try {
      const res = await apiFetch('/api/dossiers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contentId,
          profileId: profileId || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Failed to generate research dossier.');
      }
      const created = data as ResearchDossier;
      setDossiers((prev) => [created, ...prev.filter((d) => d.id !== created.id)]);
      setSelectedDossierId(created.id);
      setActiveTab('findings');
      onNotice(
        `Generated draft research dossier #${created.id.slice(0, 8)} (${created.counts.papers_considered} papers, ${created.counts.findings_count} findings, ${created.counts.story_angles_count} story hypotheses).`,
        created.evidence_quality_rating === 'insufficient' ? 'warning' : 'success',
      );
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to generate research dossier.');
    } finally {
      setGenerating(false);
    }
  }

  async function handleUpdateReview(nextStatus: DossierReviewStatus) {
    if (!activeDossier || !canWrite) return;
    setSavingReview(true);
    try {
      const res = await apiFetch(`/api/dossiers/${encodeURIComponent(activeDossier.id)}/review`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          status: nextStatus,
          reviewNotes: reviewNotesDraft.trim() || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Failed to update dossier review status.');
      }
      const updated = data as ResearchDossier;
      setDossiers((prev) => prev.map((d) => (d.id === updated.id ? updated : d)));
      onNotice(
        nextStatus === 'reviewed'
          ? `Marked dossier #${updated.id.slice(0, 8)} as reviewed.`
          : `Returned dossier #${updated.id.slice(0, 8)} to draft.`,
      );
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to update dossier review status.');
    } finally {
      setSavingReview(false);
    }
  }

  function jumpToReference(refId: string) {
    setHighlightedRefId(refId);
    setActiveTab('references');
  }

  function renderRefBadges(refIds: string[]) {
    if (!refIds.length) {
      return <span className="text-[11px] italic text-stone-400">No linked reference</span>;
    }
    return (
      <div className="flex flex-wrap items-center gap-1">
        {refIds.map((refId) => {
          const ref = referenceMap.get(refId);
          return (
            <button
              key={refId}
              type="button"
              title={ref ? `${ref.citation_label}: ${ref.title}` : refId}
              onClick={() => jumpToReference(refId)}
              className="rounded border border-stone-300 bg-stone-50 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-stone-700 hover:border-stone-500 hover:bg-stone-200"
            >
              [{refId}]
            </button>
          );
        })}
      </div>
    );
  }

  return (
    <section className="rounded-lg border border-stone-200 bg-white">
      {/* Header */}
      <div className="flex flex-col gap-3 border-b border-stone-200 px-4 py-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-wrap items-center gap-2">
          <ClipboardList className="h-4 w-4 text-stone-700" />
          <h2 className="text-sm font-semibold text-stone-900">Research Dossier</h2>
          <span className="rounded border border-stone-300 bg-stone-100 px-1.5 py-0.5 text-[10px] font-medium text-stone-700">
            Deterministic Extraction (Not AI)
          </span>
          <span className="rounded border border-amber-300 bg-amber-50 px-1.5 py-0.5 text-[10px] font-medium text-amber-900">
            Title &amp; Abstract Only
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void loadDossiers()}
            disabled={loading}
            className="inline-flex items-center gap-1 rounded border border-stone-300 px-2.5 py-1.5 text-xs font-medium text-stone-700 hover:bg-stone-100 disabled:opacity-50"
          >
            <RefreshCw className={`h-3 w-3 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
          <button
            type="button"
            onClick={() => void handleGenerateDossier()}
            disabled={!canWrite || !contentId || generating}
            className="inline-flex items-center gap-1.5 rounded-md bg-stone-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-stone-800 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {generating ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <FileText className="h-3.5 w-3.5" />
            )}
            Generate Draft Dossier
          </button>
        </div>
      </div>

      {/* Empty State */}
      {!activeDossier ? (
        <div className="px-4 py-8 text-center text-xs text-stone-500">
          {loading ? (
            <span className="inline-flex items-center gap-2">
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              Loading research dossiers...
            </span>
          ) : canWrite ? (
            'No dossier generated for this topic yet. Click “Generate Draft Dossier” to compile source-traceable findings, methods, limitations, tensions, evidence gaps, and story hypotheses.'
          ) : (
            'No dossier generated for this topic yet. Read-only viewers cannot generate new dossiers.'
          )}
        </div>
      ) : (
        <div className="space-y-4 p-4">
          {/* Disclaimer Banner */}
          <div className="flex items-start gap-2 rounded-md border border-amber-200 bg-amber-50/80 px-3 py-2.5 text-xs leading-relaxed text-amber-950">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
            <div>
              <span className="font-semibold">Epistemic Scope Notice: </span>
              {activeDossier.extraction_disclaimer}
            </div>
          </div>

          {/* Selector + Status Metadata */}
          <div className="flex flex-col gap-3 rounded-md border border-stone-200 bg-stone-50/70 p-3 lg:flex-row lg:items-center lg:justify-between">
            <div className="flex flex-wrap items-center gap-2">
              {dossiers.length > 1 && (
                <select
                  aria-label="Select research dossier"
                  value={activeDossier.id}
                  onChange={(e) => setSelectedDossierId(e.target.value)}
                  className="rounded border border-stone-300 bg-white px-2.5 py-1 text-xs font-medium text-stone-800"
                >
                  {dossiers.map((d) => (
                    <option key={d.id} value={d.id}>
                      #{d.id.slice(0, 8)} • {d.review_status} •{' '}
                      {new Date(d.created_at).toLocaleString()}
                    </option>
                  ))}
                </select>
              )}
              <span className="rounded bg-stone-200 px-1.5 py-0.5 font-mono text-[10px] font-medium text-stone-700">
                #{activeDossier.id.slice(0, 8)}
              </span>
              <ReviewStatusBadge status={activeDossier.review_status} />
              <EvidenceQualityBadge rating={activeDossier.evidence_quality_rating} />
              <span className="text-xs text-stone-600">
                Profile:{' '}
                <strong className="text-stone-800">
                  {activeDossier.topic_profile_display_name}
                </strong>
              </span>
              <span className="font-mono text-[10px] text-stone-500">
                {activeDossier.extractor_version}
              </span>
            </div>

            <div className="text-[11px] text-stone-500">
              Created {new Date(activeDossier.created_at).toLocaleString()}
              {activeDossier.created_by && (
                <span>
                  {' '}
                  by {activeDossier.created_by.userId} ({activeDossier.created_by.role})
                </span>
              )}
            </div>
          </div>

          {/* Summary Metrics */}
          <div className="grid grid-cols-3 gap-2 sm:grid-cols-5 lg:grid-cols-9">
            <MiniStat label="Considered" value={activeDossier.counts.papers_considered} />
            <MiniStat
              label="With Abstract"
              value={activeDossier.counts.papers_with_abstract}
              tone="emerald"
            />
            <MiniStat
              label="Missing Abs"
              value={activeDossier.counts.papers_missing_abstract}
              tone="amber"
            />
            <MiniStat label="Findings" value={activeDossier.counts.findings_count} />
            <MiniStat label="Methods" value={activeDossier.counts.methods_documented_count} />
            <MiniStat
              label="Limitations"
              value={activeDossier.counts.limitations_documented_count}
            />
            <MiniStat
              label="Disagreements"
              value={activeDossier.counts.disagreements_count}
              tone={activeDossier.counts.disagreements_count > 0 ? 'amber' : 'default'}
            />
            <MiniStat label="Story Angles" value={activeDossier.counts.story_angles_count} />
            <MiniStat
              label="Gaps"
              value={activeDossier.counts.evidence_gaps_count}
              tone={activeDossier.counts.evidence_gaps_count > 0 ? 'amber' : 'default'}
            />
          </div>

          {/* Section Tabs */}
          <div className="flex flex-wrap gap-1.5 border-b border-stone-200 pb-3">
            {(
              [
                [
                  'findings',
                  `Findings & Excerpts (${activeDossier.counts.findings_count} / ${activeDossier.findings.length})`,
                  FileText,
                ],
                [
                  'interpretations',
                  `Interpretations (${activeDossier.interpretations.length})`,
                  HelpCircle,
                ],
                [
                  'methods',
                  `Methods & Limitations (${activeDossier.methods.length + activeDossier.limitations.length})`,
                  BookMarked,
                ],
                [
                  'consensus',
                  `Agreements & Tensions (${activeDossier.agreements.length + activeDossier.disagreements.length})`,
                  Scale,
                ],
                [
                  'angles',
                  `Story Angles (${activeDossier.story_angles.length})`,
                  Lightbulb,
                ],
                [
                  'gaps',
                  `Gaps & Flags (${activeDossier.evidence_gaps.length + activeDossier.unsupported_claims.length})`,
                  ShieldAlert,
                ],
                [
                  'references',
                  `References (${activeDossier.references.length})`,
                  ClipboardList,
                ],
              ] as const
            ).map(([key, label, Icon]) => (
              <button
                key={key}
                type="button"
                onClick={() => setActiveTab(key)}
                className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium transition ${
                  activeTab === key
                    ? 'bg-stone-900 text-white'
                    : 'bg-stone-100 text-stone-700 hover:bg-stone-200'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {label}
              </button>
            ))}
          </div>

          {/* Tab Content */}
          <div className="min-h-[140px]">
            {activeTab === 'findings' && (
              <div className="space-y-3">
                {activeDossier.findings.length === 0 ? (
                  <p className="text-xs italic text-stone-500">
                    No findings extracted because no eligible papers were available for this topic.
                  </p>
                ) : (
                  activeDossier.findings.map((finding) => (
                    <div
                      key={finding.id}
                      className="rounded-md border border-stone-200 bg-stone-50/60 p-3"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <VerificationBadge status={finding.verification_status} />
                          <span className="rounded bg-stone-200 px-1.5 py-0.5 text-[10px] font-medium text-stone-700">
                            {finding.claim_type === 'reported_finding'
                              ? 'Result Candidate (Abstract)'
                              : finding.claim_type === 'title_only_evidence'
                                ? 'Title-Only Evidence (Not a Finding)'
                                : `Unclassified Excerpt: ${finding.excerpt_category.replace(/_/g, ' ')}`}
                          </span>
                        </div>
                        {renderRefBadges(finding.reference_ids)}
                      </div>
                      <p className="mt-2 text-xs leading-relaxed text-stone-900">
                        {finding.statement}
                      </p>
                      {finding.classification_reason && (
                        <p className="mt-1 text-[11px] text-stone-600">
                          Classification basis: {finding.classification_reason}
                        </p>
                      )}
                      {finding.matched_concepts.length > 0 && (
                        <div className="mt-2 flex flex-wrap gap-1">
                          {finding.matched_concepts.map((concept) => (
                            <span
                              key={concept}
                              className="rounded bg-white px-1.5 py-0.5 font-mono text-[10px] text-stone-600 border border-stone-200"
                            >
                              {concept}
                            </span>
                          ))}
                        </div>
                      )}
                      <p className="mt-1.5 text-[11px] text-stone-500">{finding.note}</p>
                    </div>
                  ))
                )}
              </div>
            )}

            {activeTab === 'interpretations' && (
              <div className="space-y-3">
                <p className="text-xs text-stone-600">
                  Tentative, non-causal observations derived deterministically from abstract concept
                  matches. Require human review before editorial use.
                </p>
                {activeDossier.interpretations.length === 0 ? (
                  <p className="text-xs italic text-stone-500">
                    No abstract-backed interpretations generated (insufficient abstract coverage).
                  </p>
                ) : (
                  activeDossier.interpretations.map((item) => (
                    <div
                      key={item.id}
                      className="rounded-md border border-stone-200 bg-stone-50/60 p-3"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <VerificationBadge status={item.verification_status} />
                          <span className="rounded bg-blue-100 px-1.5 py-0.5 text-[10px] font-semibold text-blue-900">
                            Tentative Interpretation
                          </span>
                          <span className="font-mono text-[10px] text-stone-500">
                            {item.concept_key}
                          </span>
                        </div>
                        {renderRefBadges(item.reference_ids)}
                      </div>
                      <p className="mt-2 text-xs text-stone-900">{item.statement}</p>
                      <p className="mt-1.5 text-[11px] text-stone-500">{item.caveat}</p>
                    </div>
                  ))
                )}
              </div>
            )}

            {activeTab === 'methods' && (
              <div className="grid gap-4 md:grid-cols-2">
                <div className="space-y-2">
                  <h3 className="text-xs font-semibold uppercase tracking-wide text-stone-600">
                    Documented Research Methods
                  </h3>
                  {activeDossier.methods.length === 0 ? (
                    <div className="rounded-md border border-stone-200 bg-stone-50 p-3 text-xs italic text-stone-500">
                      No research methods were explicitly described in the available titles or
                      abstracts. Nothing has been inferred or fabricated.
                    </div>
                  ) : (
                    activeDossier.methods.map((method) => (
                      <div
                        key={method.id}
                        className="rounded-md border border-stone-200 bg-stone-50/60 p-3 text-xs"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex flex-wrap gap-1">
                            {method.method_labels.map((label) => (
                              <span
                                key={label}
                                className="rounded bg-stone-800 px-1.5 py-0.5 text-[10px] font-medium text-white"
                              >
                                {label}
                              </span>
                            ))}
                            <span className="rounded bg-stone-200 px-1.5 py-0.5 text-[10px] text-stone-700">
                              {method.source_scope === 'title_only' ? 'title only' : 'abstract'}
                            </span>
                          </div>
                          {renderRefBadges([method.reference_id])}
                        </div>
                        <p className="mt-2 text-stone-800">“{method.documented_excerpt}”</p>
                        <p className="mt-1 text-[11px] text-stone-500">{method.caveat}</p>
                      </div>
                    ))
                  )}
                </div>

                <div className="space-y-2">
                  <h3 className="text-xs font-semibold uppercase tracking-wide text-stone-600">
                    Documented Study Limitations
                  </h3>
                  {activeDossier.limitations.length === 0 ? (
                    <div className="rounded-md border border-stone-200 bg-stone-50 p-3 text-xs italic text-stone-500">
                      No study limitations were explicitly documented in the available titles or
                      abstracts. Full-text review is required to assess methodological limits.
                    </div>
                  ) : (
                    activeDossier.limitations.map((limitation) => (
                      <div
                        key={limitation.id}
                        className="rounded-md border border-stone-200 bg-stone-50/60 p-3 text-xs"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex flex-wrap gap-1">
                            {limitation.limitation_signals.map((sig) => (
                              <span
                                key={sig}
                                className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-medium text-amber-900"
                              >
                                {sig}
                              </span>
                            ))}
                          </div>
                          {renderRefBadges([limitation.reference_id])}
                        </div>
                        <p className="mt-2 text-stone-800">“{limitation.documented_excerpt}”</p>
                        <p className="mt-1 text-[11px] text-stone-500">{limitation.note}</p>
                      </div>
                    ))
                  )}
                </div>
              </div>
            )}

            {activeTab === 'consensus' && (
              <div className="grid gap-4 md:grid-cols-2">
                <div className="space-y-2">
                  <h3 className="text-xs font-semibold uppercase tracking-wide text-stone-600">
                    Areas of Agreement Across Abstracts
                  </h3>
                  {activeDossier.agreements.length === 0 ? (
                    <div className="rounded-md border border-stone-200 bg-stone-50 p-3 text-xs italic text-stone-500">
                      Fewer than two abstracts shared overlapping concepts, so cross-study agreement
                      could not be established.
                    </div>
                  ) : (
                    activeDossier.agreements.map((group) => (
                      <div
                        key={group.id}
                        className="rounded-md border border-emerald-200 bg-emerald-50/50 p-3 text-xs"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono text-[10px] font-semibold text-emerald-900">
                            {group.concept_key}
                          </span>
                          {renderRefBadges(group.reference_ids)}
                        </div>
                        <p className="mt-1.5 text-stone-900">{group.summary}</p>
                        <p className="mt-1 text-[11px] text-stone-500">{group.caveat}</p>
                      </div>
                    ))
                  )}
                </div>

                <div className="space-y-2">
                  <h3 className="text-xs font-semibold uppercase tracking-wide text-stone-600">
                    Disagreements, Tensions &amp; Asymmetries
                  </h3>
                  {activeDossier.disagreements.length === 0 ? (
                    <div className="rounded-md border border-stone-200 bg-stone-50 p-3 text-xs italic text-stone-500">
                      No directional tensions or contrasts detected in available abstract text.
                    </div>
                  ) : (
                    activeDossier.disagreements.map((entry) => (
                      <div
                        key={entry.id}
                        className="rounded-md border border-amber-200 bg-amber-50/60 p-3 text-xs"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="rounded bg-amber-200 px-1.5 py-0.5 text-[10px] font-semibold text-amber-950">
                              {entry.kind.replace(/_/g, ' ')}
                            </span>
                            <span className="rounded border border-amber-300 bg-white px-1.5 py-0.5 text-[10px] text-amber-900">
                              Full-text check required
                            </span>
                          </div>
                          {renderRefBadges(entry.reference_ids)}
                        </div>
                        <p className="mt-2 text-stone-900">{entry.summary}</p>
                        <div className="mt-2 space-y-1">
                          {entry.excerpts.map((ex, idx) => (
                            <div
                              key={`${entry.id}-${idx}`}
                              className="rounded border border-amber-200/80 bg-white px-2.5 py-1.5 text-[11px] text-stone-700"
                            >
                              <button
                                type="button"
                                onClick={() => jumpToReference(ex.reference_id)}
                                className="mr-1.5 font-mono font-semibold text-stone-900 underline"
                              >
                                [{ex.reference_id}]
                              </button>
                              “{ex.text}”
                            </div>
                          ))}
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            )}

            {activeTab === 'angles' && (
              <div className="space-y-3">
                <p className="text-xs text-stone-600">
                  Every story angle below is a <strong>hypothesis requiring investigation</strong>,
                  never an established scientific fact or finished script.
                </p>
                {activeDossier.story_angles.length === 0 ? (
                  <div className="rounded-md border border-stone-200 bg-stone-50 p-3 text-xs italic text-stone-500">
                    No story hypotheses generated because available evidence is insufficient (no
                    usable abstracts). Recover abstracts or collect more literature first.
                  </div>
                ) : (
                  activeDossier.story_angles.map((angle) => (
                    <div
                      key={angle.id}
                      className="rounded-md border border-stone-200 bg-stone-50/60 p-3"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="rounded border border-amber-300 bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-950">
                            Hypothesis — Not Established Fact
                          </span>
                          <span className="rounded bg-stone-200 px-1.5 py-0.5 text-[10px] font-medium text-stone-700">
                            Strength: {angle.evidence_strength.replace(/_/g, ' ')}
                          </span>
                        </div>
                        {renderRefBadges(angle.reference_ids)}
                      </div>
                      <h4 className="mt-2 text-sm font-semibold text-stone-900">{angle.title}</h4>
                      <p className="mt-1 text-xs font-medium text-stone-800">
                        Hook question: {angle.hook_question}
                      </p>
                      <p className="mt-1 text-xs text-stone-700">{angle.rationale}</p>
                      <p className="mt-1.5 text-[11px] text-stone-500">{angle.caveat}</p>
                    </div>
                  ))
                )}
              </div>
            )}

            {activeTab === 'gaps' && (
              <div className="space-y-3">
                {activeDossier.unsupported_claims.length > 0 && (
                  <div className="space-y-2">
                    <h3 className="text-xs font-semibold uppercase tracking-wide text-red-700">
                      Flagged Unsupported Claims ({activeDossier.unsupported_claims.length})
                    </h3>
                    {activeDossier.unsupported_claims.map((flag) => (
                      <div
                        key={flag.id}
                        className="rounded-md border border-red-200 bg-red-50 p-3 text-xs text-red-900"
                      >
                        <div className="font-semibold">Flagged Unsupported</div>
                        <p className="mt-1">“{flag.claim_text || '(empty claim)'}”</p>
                        <p className="mt-1 text-[11px] text-red-800">{flag.reason}</p>
                      </div>
                    ))}
                  </div>
                )}

                {Array.isArray(activeDossier.claim_validation_results) &&
                  activeDossier.claim_validation_results.some(
                    (r) => r.status === 'preliminary_lexical_match_requires_human_review',
                  ) && (
                    <div className="space-y-2">
                      <h3 className="text-xs font-semibold uppercase tracking-wide text-amber-800">
                        Preliminary Lexical Matches (Not Scientifically Verified)
                      </h3>
                      {activeDossier.claim_validation_results
                        .filter(
                          (r) => r.status === 'preliminary_lexical_match_requires_human_review',
                        )
                        .map((item) => (
                          <div
                            key={item.id}
                            className="rounded-md border border-amber-200 bg-amber-50 p-3 text-xs text-amber-950"
                          >
                            <div className="font-semibold">
                              Preliminary Keyword Overlap — Human Review Required
                            </div>
                            <p className="mt-1">“{item.claim_text}”</p>
                            <p className="mt-1 text-[11px] text-amber-900">{item.reason}</p>
                            {item.matched_terms.length > 0 && (
                              <p className="mt-1 font-mono text-[10px] text-amber-800">
                                Matched terms: {item.matched_terms.join(', ')}
                              </p>
                            )}
                          </div>
                        ))}
                    </div>
                  )}

                <h3 className="text-xs font-semibold uppercase tracking-wide text-stone-600">
                  Evidence Gaps ({activeDossier.evidence_gaps.length})
                </h3>
                {activeDossier.evidence_gaps.length === 0 ? (
                  <p className="text-xs italic text-stone-500">No evidence gaps flagged.</p>
                ) : (
                  <div className="space-y-2">
                    {activeDossier.evidence_gaps.map((gap) => (
                      <div
                        key={gap.id}
                        className={`rounded-md border p-3 text-xs ${
                          gap.severity === 'high'
                            ? 'border-red-200 bg-red-50/70 text-red-950'
                            : gap.severity === 'warning'
                              ? 'border-amber-200 bg-amber-50/70 text-amber-950'
                              : 'border-stone-200 bg-stone-50 text-stone-800'
                        }`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <span className="rounded bg-white/80 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide border border-stone-200">
                              {gap.severity}
                            </span>
                            <span className="font-mono text-[10px] text-stone-600">
                              {gap.gap_type}
                            </span>
                          </div>
                          {gap.reference_ids.length > 0 && renderRefBadges(gap.reference_ids)}
                        </div>
                        <p className="mt-1.5">{gap.message}</p>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {activeTab === 'references' && (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center gap-3 rounded-md border border-stone-200 bg-stone-50 px-3 py-2 text-[11px] text-stone-700">
                  <span>
                    <strong>Traceability:</strong>{' '}
                    {activeDossier.traceability.all_supported_claims_have_references
                      ? 'All supported claims linked to references'
                      : 'Unlinked claims detected'}
                  </span>
                  <span>Checked: {activeDossier.traceability.total_claims_checked}</span>
                  <span>Result excerpts: {activeDossier.traceability.verified_claims}</span>
                  <span>
                    Human review required:{' '}
                    {activeDossier.traceability.human_review_required_claims}
                  </span>
                  <span>Title-only: {activeDossier.traceability.title_only_claims}</span>
                  <span>
                    Lexical matches (unverified):{' '}
                    {activeDossier.traceability.preliminary_lexical_matches}
                  </span>
                  <span>
                    Flagged unsupported: {activeDossier.traceability.flagged_unsupported_claims}
                  </span>
                </div>

                {activeDossier.references.length === 0 ? (
                  <p className="text-xs italic text-stone-500">No source references available.</p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead>
                        <tr className="border-b border-stone-200 text-stone-500 uppercase">
                          <th className="py-2 pr-3 font-semibold">Ref</th>
                          <th className="py-2 pr-3 font-semibold">Paper</th>
                          <th className="py-2 pr-3 font-semibold">Evidence Level</th>
                          <th className="py-2 pr-3 font-semibold">Screening</th>
                          <th className="py-2 font-semibold">Identifier</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-stone-100">
                        {activeDossier.references.map((ref) => {
                          const isHighlighted = highlightedRefId === ref.reference_id;
                          return (
                            <tr
                              key={ref.reference_id}
                              className={isHighlighted ? 'bg-amber-50' : ''}
                            >
                              <td className="py-2.5 pr-3 align-top font-mono font-semibold text-stone-900">
                                [{ref.reference_id}]
                              </td>
                              <td className="py-2.5 pr-3 align-top">
                                <div className="font-medium text-stone-900">{ref.title}</div>
                                <div className="mt-0.5 text-[11px] text-stone-600">
                                  {ref.authors.slice(0, 4).join(', ')}
                                  {ref.authors.length > 4
                                    ? ` +${ref.authors.length - 4} more`
                                    : ''}
                                  {ref.publication_year ? ` (${ref.publication_year})` : ''}
                                  {ref.publication_name ? ` • ${ref.publication_name}` : ''}
                                </div>
                              </td>
                              <td className="py-2.5 pr-3 align-top">
                                <span
                                  className={`inline-block rounded px-1.5 py-0.5 text-[10px] font-medium ${
                                    ref.evidence_level === 'abstract_available'
                                      ? 'bg-emerald-100 text-emerald-900'
                                      : ref.evidence_level === 'short_abstract'
                                        ? 'bg-amber-100 text-amber-900'
                                        : 'bg-stone-200 text-stone-700'
                                  }`}
                                >
                                  {ref.evidence_level.replace(/_/g, ' ')}
                                </span>
                                {ref.abstract_length > 0 && (
                                  <div className="mt-0.5 font-mono text-[10px] text-stone-500">
                                    {ref.abstract_length} chars
                                  </div>
                                )}
                              </td>
                              <td className="py-2.5 pr-3 align-top">
                                <div className="font-medium capitalize text-stone-800">
                                  {ref.screening_status}
                                  {ref.relevance_score !== null
                                    ? ` (${ref.relevance_score}/100)`
                                    : ''}
                                </div>
                                {ref.evaluator_version && (
                                  <div className="font-mono text-[10px] text-stone-500">
                                    {ref.evaluator_version}
                                  </div>
                                )}
                              </td>
                              <td className="py-2.5 align-top font-mono text-[10px] text-stone-600">
                                {ref.doi && <div>DOI: {ref.doi}</div>}
                                {ref.source_url && (
                                  <a
                                    href={ref.source_url}
                                    target="_blank"
                                    rel="noreferrer"
                                    className="mt-0.5 inline-flex items-center gap-1 font-sans text-[11px] font-medium text-stone-800 underline hover:text-stone-600"
                                  >
                                    Open Source
                                    <ExternalLink className="h-3 w-3" />
                                  </a>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Human Review Controls */}
          <div className="rounded-md border border-stone-200 bg-stone-50 p-3">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
              <div className="flex-1 space-y-2">
                <label
                  htmlFor={`dossier-review-notes-${activeDossier.id}`}
                  className="block text-xs font-semibold uppercase tracking-wide text-stone-600"
                >
                  Human Review Notes
                </label>
                <textarea
                  id={`dossier-review-notes-${activeDossier.id}`}
                  rows={2}
                  value={reviewNotesDraft}
                  onChange={(e) => setReviewNotesDraft(e.target.value)}
                  disabled={!canWrite || savingReview}
                  placeholder="Record verification caveats, full-text papers to check, or editorial notes..."
                  className="w-full rounded border border-stone-300 bg-white px-2.5 py-1.5 text-xs text-stone-800 focus:border-stone-600 focus:outline-none disabled:bg-stone-100"
                />
                {activeDossier.reviewed_by && activeDossier.reviewed_at && (
                  <div className="flex items-center gap-1.5 text-[11px] text-emerald-800">
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    <span>
                      Last reviewed by <strong>{activeDossier.reviewed_by.userId}</strong> (
                      {activeDossier.reviewed_by.role}) on{' '}
                      {new Date(activeDossier.reviewed_at).toLocaleString()}
                    </span>
                  </div>
                )}
              </div>

              <div className="flex shrink-0 flex-wrap items-center gap-2 sm:pt-6">
                {activeDossier.review_status === 'reviewed' ? (
                  <button
                    type="button"
                    disabled={!canWrite || savingReview}
                    onClick={() => void handleUpdateReview('draft')}
                    className="inline-flex items-center gap-1.5 rounded-md border border-stone-300 bg-white px-3 py-1.5 text-xs font-medium text-stone-700 hover:bg-stone-100 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {savingReview && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                    Return to Draft
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={!canWrite || savingReview}
                    onClick={() => void handleUpdateReview('reviewed')}
                    className="inline-flex items-center gap-1.5 rounded-md bg-emerald-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-800 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {savingReview ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <CheckCircle2 className="h-3.5 w-3.5" />
                    )}
                    Mark as Reviewed
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}

function MiniStat({
  label,
  value,
  tone = 'default',
}: {
  label: string;
  value: number;
  tone?: 'default' | 'emerald' | 'amber';
}) {
  const colors = {
    default: 'text-stone-900',
    emerald: 'text-emerald-700',
    amber: 'text-amber-700',
  };
  return (
    <div className="rounded border border-stone-200 bg-stone-50 px-2 py-1.5 text-center">
      <div className={`text-sm font-semibold ${colors[tone]}`}>{value}</div>
      <div className="text-[10px] font-medium text-stone-500">{label}</div>
    </div>
  );
}

function ReviewStatusBadge({ status }: { status: DossierReviewStatus }) {
  if (status === 'reviewed') {
    return (
      <span className="inline-flex items-center gap-1 rounded bg-emerald-100 px-2 py-0.5 text-[11px] font-medium text-emerald-800">
        <CheckCircle2 className="h-3 w-3" />
        Reviewed
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded bg-amber-100 px-2 py-0.5 text-[11px] font-medium text-amber-900">
      Draft
    </span>
  );
}

function EvidenceQualityBadge({ rating }: { rating: EvidenceQualityRating }) {
  const map: Record<EvidenceQualityRating, { label: string; style: string }> = {
    insufficient: {
      label: 'Evidence: Insufficient',
      style: 'bg-red-100 text-red-900 border border-red-200',
    },
    limited_mixed: {
      label: 'Evidence: Limited / Mixed',
      style: 'bg-amber-100 text-amber-900 border border-amber-200',
    },
    preliminary_abstract_only: {
      label: 'Evidence: Preliminary (Abstract Only)',
      style: 'bg-blue-100 text-blue-900 border border-blue-200',
    },
  };
  const info = map[rating];
  return (
    <span className={`rounded px-2 py-0.5 text-[10px] font-semibold ${info.style}`}>
      {info.label}
    </span>
  );
}

function VerificationBadge({ status }: { status: VerificationStatus }) {
  if (status === 'verified_source_excerpt') {
    return (
      <span className="rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-900">
        Verified Source Excerpt
      </span>
    );
  }
  if (status === 'human_review_required') {
    return (
      <span className="rounded bg-blue-100 px-1.5 py-0.5 text-[10px] font-semibold text-blue-900">
        Human Review Required
      </span>
    );
  }
  if (status === 'title_only') {
    return (
      <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-900">
        Title Only (No Abstract)
      </span>
    );
  }
  return (
    <span className="rounded bg-red-100 px-1.5 py-0.5 text-[10px] font-semibold text-red-900">
      Flagged Unsupported
    </span>
  );
}
