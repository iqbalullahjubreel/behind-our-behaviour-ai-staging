import { FormEvent, useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  BookOpenCheck,
  CheckCircle2,
  Clapperboard,
  Compass,
  FileCheck2,
  Globe,
  Link2,
  ListOrdered,
  Loader2,
  Pencil,
  Plus,
  RefreshCw,
  ShieldCheck,
  Trash2,
  Users,
  X,
} from 'lucide-react';

type StoryClassification = 'fictional' | 'documented_real' | 'inspired_by_real_events';
type StoryStructureType = 'standalone' | 'series';
type StoryWorkflowStatus = 'draft' | 'under_review' | 'approved' | 'archived';
type StoryClaimCategory =
  | 'documented_fact'
  | 'interpretation'
  | 'hypothesis'
  | 'creative_addition';

interface StoryActor {
  userId: string;
  role: string;
}

interface StoryCharacter {
  id: string;
  name: string;
  description: string;
  visual_appearance?: string;
  personality_traits: string[];
  motivations: string[];
  goals: string[];
  relationships: Array<{
    target_character_id: string;
    relation_type: string;
    description: string;
  }>;
  history: string;
  development_over_time?: Array<{
    id: string;
    episode_id: string | null;
    note: string;
    created_at: string;
  }>;
  continuity_constraints: string[];
  is_fictionalized: boolean;
}

interface StoryEpisode {
  id: string;
  episode_number: number;
  title: string;
  arc_id: string | null;
  summary: string;
  previous_episode_id: string | null;
  next_episode_id: string | null;
  unresolved_plot_points: string[];
  character_ids: string[];
  continuity_references: Array<{
    id: string;
    target_type: 'episode' | 'character' | 'world_event';
    target_id: string;
    note: string;
  }>;
}

interface StoryBible {
  world_description: string;
  setting: string;
  rules_and_constraints: string[];
  themes: string[];
  timeline: Array<{
    id: string;
    date_or_period: string;
    event: string;
    impact: string | null;
  }>;
  important_events: Array<{
    id: string;
    title: string;
    description: string;
    canonical: boolean;
  }>;
  continuity_notes: string[];
}

interface StoryBrief {
  premise: string;
  audience_promise: string;
  opening_hook: string;
  main_character_ids: string[];
  central_conflict: string;
  stakes: string;
  escalation: string;
  major_revelations_or_twists: string;
  ending_and_payoff: string;
  unresolved_questions_or_cliffhangers: string;
  intended_duration_seconds: number;
  classification: StoryClassification;
  research_reference_ids: string[];
}

interface LinkedDossierSummary {
  dossier_id: string;
  content_id: string;
  topic: string;
  topic_profile_id: string;
  review_status: string;
  evidence_quality_rating: string;
  available_reference_ids: string[];
  linked_at: string;
}

interface StoryFactualClaim {
  id: string;
  claim_text: string;
  claim_category: StoryClaimCategory;
  dossier_id: string | null;
  reference_ids: string[];
  verification_status:
    | 'source_linked_requires_human_review'
    | 'flagged_unsupported'
    | 'not_applicable_creative';
  reason: string;
}

interface StoryProject {
  id: string;
  title: string;
  description: string;
  genre: string;
  tags: string[];
  classification: StoryClassification;
  structure_type: StoryStructureType;
  intended_audience: string;
  intended_platform: string;
  video_format: string;
  target_duration_seconds: number;
  workflow_status: StoryWorkflowStatus;
  content_revision: number;
  approved_revision: number | null;
  approval_invalidated_at: string | null;
  approval_invalidation_reason: string | null;
  script_production_eligible: boolean;
  story_bible: StoryBible;
  characters: StoryCharacter[];
  series_info: {
    series_title: string;
    arc_summary: string;
    story_arcs: Array<{ id: string; title: string; summary: string; episode_ids: string[] }>;
  } | null;
  episodes: StoryEpisode[];
  brief: StoryBrief;
  research_integration: {
    linked_dossier_ids: string[];
    linked_dossiers: LinkedDossierSummary[];
    factual_claims: StoryFactualClaim[];
    documented_inspiration: string;
    fictionalized_elements: string[];
    factual_integrity_summary: {
      requires_research_citations: boolean;
      linked_dossiers_count: number;
      documented_claims_count: number;
      interpretations_or_hypotheses_count: number;
      creative_additions_count: number;
      unsupported_factual_claims_count: number;
      all_documented_claims_have_valid_sources: boolean;
      source_links_prove_truth: false;
      requires_human_verification: boolean;
      integrity_status:
        | 'not_required_fictional'
        | 'needs_sources'
        | 'has_unsupported_claims'
        | 'source_linked_requires_human_review';
    };
  };
  review_history: Array<{
    id: string;
    from_status: StoryWorkflowStatus;
    to_status: StoryWorkflowStatus;
    notes: string | null;
    actor: StoryActor;
    timestamp: string;
    content_revision: number;
  }>;
  continuity_report?: {
    issues: string[];
    warnings?: string[];
    character_episode_map: Record<string, string[]>;
  };
  created_by: StoryActor | null;
  approved_by: StoryActor | null;
  approved_at: string | null;
  created_at: string;
  updated_at: string;
}

interface AvailableDossierOption {
  id: string;
  topic: string;
  review_status: string;
  references: Array<{ reference_id: string }>;
}

type StudioTab = 'brief' | 'bible' | 'characters' | 'episodes' | 'research' | 'review';

interface StoryStudioPanelProps {
  canWrite: boolean;
  canApprove: boolean;
  apiFetch: (input: string, init?: RequestInit) => Promise<Response>;
  onNotice: (message: string, tone?: 'success' | 'warning') => void;
  onError: (message: string) => void;
}

function splitLines(text: string): string[] {
  return text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
}

function splitComma(text: string): string[] {
  return text
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
}

export function StoryStudioPanel({
  canWrite,
  canApprove,
  apiFetch,
  onNotice,
  onError,
}: StoryStudioPanelProps) {
  const [stories, setStories] = useState<StoryProject[]>([]);
  const [suggestedGenres, setSuggestedGenres] = useState<string[]>([
    'mystery',
    'suspense',
    'human-drama',
    'psychological-thriller',
    'survival',
    'emotional',
    'documented-real-life',
    'original-fiction',
  ]);
  const [availableDossiers, setAvailableDossiers] = useState<AvailableDossierOption[]>([]);
  const [selectedStoryId, setSelectedStoryId] = useState('');
  const [activeTab, setActiveTab] = useState<StudioTab>('brief');
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [showCreateForm, setShowCreateForm] = useState(false);

  const [filterClassification, setFilterClassification] = useState<string>('all');
  const [filterStatus, setFilterStatus] = useState<string>('all');

  // Create form state
  const [newTitle, setNewTitle] = useState('');
  const [newDescription, setNewDescription] = useState('');
  const [newGenre, setNewGenre] = useState('mystery');
  const [newTags, setNewTags] = useState('');
  const [newClassification, setNewClassification] = useState<StoryClassification>('fictional');
  const [newStructure, setNewStructure] = useState<StoryStructureType>('standalone');
  const [newDuration, setNewDuration] = useState(60);
  const [newPlatform, setNewPlatform] = useState('YouTube Shorts');
  const [newAudience, setNewAudience] = useState('General audience');

  // Brief editor state
  const [briefDraft, setBriefDraft] = useState<StoryBrief | null>(null);
  const [docInspirationDraft, setDocInspirationDraft] = useState('');
  const [fictionalizedDraft, setFictionalizedDraft] = useState('');

  // Bible editor state
  const [worldDescDraft, setWorldDescDraft] = useState('');
  const [settingDraft, setSettingDraft] = useState('');
  const [rulesDraft, setRulesDraft] = useState('');
  const [themesDraft, setThemesDraft] = useState('');
  const [continuityNotesDraft, setContinuityNotesDraft] = useState('');
  const [newWorldEventTitle, setNewWorldEventTitle] = useState('');
  const [newWorldEventDesc, setNewWorldEventDesc] = useState('');

  // Character form state
  const [editingCharacterId, setEditingCharacterId] = useState<string | null>(null);
  const [charName, setCharName] = useState('');
  const [charDesc, setCharDesc] = useState('');
  const [charVisualAppearance, setCharVisualAppearance] = useState('');
  const [charTraits, setCharTraits] = useState('');
  const [charMotivations, setCharMotivations] = useState('');
  const [charGoals, setCharGoals] = useState('');
  const [charHistory, setCharHistory] = useState('');
  const [charConstraints, setCharConstraints] = useState('');
  const [charFictionalized, setCharFictionalized] = useState(true);
  const [charRelationships, setCharRelationships] = useState<
    Array<{ target_character_id: string; relation_type: string; description: string }>
  >([]);
  const [relTargetId, setRelTargetId] = useState('');
  const [relType, setRelType] = useState('');
  const [relDesc, setRelDesc] = useState('');
  const [charDevelopment, setCharDevelopment] = useState<
    Array<{ id?: string; episode_id: string | null; note: string; created_at?: string }>
  >([]);
  const [devNoteInput, setDevNoteInput] = useState('');
  const [devEpisodeId, setDevEpisodeId] = useState('');

  // Episode form state
  const [editingEpisodeId, setEditingEpisodeId] = useState<string | null>(null);
  const [epNumber, setEpNumber] = useState(1);
  const [epTitle, setEpTitle] = useState('');
  const [epSummary, setEpSummary] = useState('');
  const [epUnresolved, setEpUnresolved] = useState('');
  const [epCharIds, setEpCharIds] = useState<string[]>([]);
  const [epContinuityRefs, setEpContinuityRefs] = useState<
    Array<{
      id?: string;
      target_type: 'episode' | 'character' | 'world_event';
      target_id: string;
      note: string;
    }>
  >([]);
  const [crefTargetType, setCrefTargetType] = useState<'episode' | 'character' | 'world_event'>(
    'episode',
  );
  const [crefTargetId, setCrefTargetId] = useState('');
  const [crefNote, setCrefNote] = useState('');

  // Research & claims state
  const [dossierToLink, setDossierToLink] = useState('');
  const [claimText, setClaimText] = useState('');
  const [claimCategory, setClaimCategory] = useState<StoryClaimCategory>('documented_fact');
  const [claimDossierId, setClaimDossierId] = useState('');
  const [claimRefIds, setClaimRefIds] = useState('');

  // Review state
  const [reviewNotes, setReviewNotes] = useState('');

  const loadStories = useCallback(
    async (preferredId?: string) => {
      setLoading(true);
      try {
        const params = new URLSearchParams();
        if (filterClassification !== 'all') params.set('classification', filterClassification);
        if (filterStatus !== 'all') params.set('workflowStatus', filterStatus);
        const qs = params.toString() ? `?${params.toString()}` : '';

        const [storiesRes, dossiersRes] = await Promise.all([
          apiFetch(`/api/stories${qs}`),
          apiFetch('/api/dossiers'),
        ]);
        const storiesData = await storiesRes.json();
        if (!storiesRes.ok) throw new Error(storiesData.error || 'Failed to load stories.');

        const list: StoryProject[] = Array.isArray(storiesData.stories) ? storiesData.stories : [];
        setStories(list);
        if (Array.isArray(storiesData.suggestedGenres)) {
          setSuggestedGenres(storiesData.suggestedGenres);
        }
        setSelectedStoryId((prev) => {
          if (preferredId && list.some((s) => s.id === preferredId)) return preferredId;
          if (prev && list.some((s) => s.id === prev)) return prev;
          return list[0]?.id ?? '';
        });

        if (dossiersRes.ok) {
          const dossierData = await dossiersRes.json();
          const dList = Array.isArray(dossierData.dossiers) ? dossierData.dossiers : [];
          setAvailableDossiers(dList);
          if (dList.length > 0 && !dossierToLink) {
            setDossierToLink(dList[0].id);
          }
        }
      } catch (err) {
        onError(err instanceof Error ? err.message : 'Unable to load Story Intelligence Studio.');
      } finally {
        setLoading(false);
      }
    },
    [apiFetch, dossierToLink, filterClassification, filterStatus, onError],
  );

  useEffect(() => {
    void loadStories();
  }, [loadStories]);

  const activeStory = useMemo(
    () => stories.find((s) => s.id === selectedStoryId) ?? stories[0] ?? null,
    [stories, selectedStoryId],
  );

  // Hydrate editor drafts when active story changes
  useEffect(() => {
    if (!activeStory) {
      setBriefDraft(null);
      return;
    }
    setBriefDraft({ ...activeStory.brief });
    setDocInspirationDraft(activeStory.research_integration.documented_inspiration);
    setFictionalizedDraft(activeStory.research_integration.fictionalized_elements.join('\n'));
    setWorldDescDraft(activeStory.story_bible.world_description);
    setSettingDraft(activeStory.story_bible.setting);
    setRulesDraft(activeStory.story_bible.rules_and_constraints.join('\n'));
    setThemesDraft(activeStory.story_bible.themes.join(', '));
    setContinuityNotesDraft(activeStory.story_bible.continuity_notes.join('\n'));
    setCharFictionalized(activeStory.classification !== 'documented_real');
    if (!editingEpisodeId) {
      setEpNumber(activeStory.episodes.length + 1);
    }
    setClaimDossierId(activeStory.research_integration.linked_dossier_ids[0] ?? '');
  }, [activeStory?.id, activeStory?.updated_at, editingEpisodeId]);

  const resetCharacterForm = useCallback(
    (classification?: StoryClassification) => {
      setEditingCharacterId(null);
      setCharName('');
      setCharDesc('');
      setCharVisualAppearance('');
      setCharTraits('');
      setCharMotivations('');
      setCharGoals('');
      setCharHistory('');
      setCharConstraints('');
      setCharFictionalized(
        (classification ?? activeStory?.classification) !== 'documented_real',
      );
      setCharRelationships([]);
      setRelTargetId('');
      setRelType('');
      setRelDesc('');
      setCharDevelopment([]);
      setDevNoteInput('');
      setDevEpisodeId('');
    },
    [activeStory?.classification],
  );

  const resetEpisodeForm = useCallback(
    (nextEpisodeNumber?: number) => {
      setEditingEpisodeId(null);
      setEpNumber(nextEpisodeNumber ?? (activeStory?.episodes.length ?? 0) + 1);
      setEpTitle('');
      setEpSummary('');
      setEpUnresolved('');
      setEpCharIds([]);
      setEpContinuityRefs([]);
      setCrefTargetType('episode');
      setCrefTargetId('');
      setCrefNote('');
    },
    [activeStory?.episodes.length],
  );

  useEffect(() => {
    resetCharacterForm(activeStory?.classification);
    resetEpisodeForm((activeStory?.episodes.length ?? 0) + 1);
  }, [activeStory?.id]);

  function startEditCharacter(ch: StoryCharacter) {
    setEditingCharacterId(ch.id);
    setCharName(ch.name);
    setCharDesc(ch.description);
    setCharVisualAppearance(ch.visual_appearance ?? '');
    setCharTraits(ch.personality_traits.join(', '));
    setCharMotivations(ch.motivations.join('\n'));
    setCharGoals(ch.goals.join('\n'));
    setCharHistory(ch.history);
    setCharConstraints(ch.continuity_constraints.join('\n'));
    setCharFictionalized(ch.is_fictionalized);
    setCharRelationships(ch.relationships.map((r) => ({ ...r })));
    setRelTargetId('');
    setRelType('');
    setRelDesc('');
    setCharDevelopment((ch.development_over_time ?? []).map((d) => ({ ...d })));
    setDevNoteInput('');
    setDevEpisodeId('');
  }

  function startEditEpisode(ep: StoryEpisode) {
    setEditingEpisodeId(ep.id);
    setEpNumber(ep.episode_number);
    setEpTitle(ep.title);
    setEpSummary(ep.summary);
    setEpUnresolved(ep.unresolved_plot_points.join('\n'));
    setEpCharIds([...ep.character_ids]);
    setEpContinuityRefs(ep.continuity_references.map((r) => ({ ...r })));
    setCrefTargetType('episode');
    setCrefTargetId('');
    setCrefNote('');
  }

  function replaceStoryInList(updated: StoryProject) {
    setStories((prev) => {
      const exists = prev.some((s) => s.id === updated.id);
      if (!exists) return [updated, ...prev];
      return prev.map((s) => (s.id === updated.id ? updated : s));
    });
    setSelectedStoryId(updated.id);
  }

  async function handleCreateStory(e: FormEvent) {
    e.preventDefault();
    if (!canWrite || !newTitle.trim()) return;
    setSaving(true);
    try {
      const res = await apiFetch('/api/stories', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: newTitle.trim(),
          description: newDescription.trim(),
          genre: newGenre.trim() || 'original-fiction',
          tags: splitComma(newTags),
          classification: newClassification,
          structureType: newStructure,
          targetDurationSeconds: newDuration,
          intendedPlatform: newPlatform,
          intendedAudience: newAudience,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to create story project.');
      replaceStoryInList(data as StoryProject);
      setNewTitle('');
      setNewDescription('');
      setNewTags('');
      setShowCreateForm(false);
      setActiveTab('brief');
      onNotice(`Created draft story "${data.title}" (${data.classification}).`);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to create story.');
    } finally {
      setSaving(false);
    }
  }

  async function handleSaveBrief() {
    if (!activeStory || !briefDraft || !canWrite) return;
    setSaving(true);
    try {
      const res = await apiFetch(`/api/stories/${encodeURIComponent(activeStory.id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          brief: briefDraft,
          documentedInspiration: docInspirationDraft,
          fictionalizedElements: splitLines(fictionalizedDraft),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to save story brief.');
      replaceStoryInList(data as StoryProject);
      onNotice(`Saved story brief for "${data.title}".`);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to save story brief.');
    } finally {
      setSaving(false);
    }
  }

  async function handleSaveBible() {
    if (!activeStory || !canWrite) return;
    setSaving(true);
    try {
      const extraEvents =
        newWorldEventTitle.trim()
          ? [
              ...activeStory.story_bible.important_events,
              {
                title: newWorldEventTitle.trim(),
                description: newWorldEventDesc.trim(),
                canonical: true,
              },
            ]
          : activeStory.story_bible.important_events;

      const res = await apiFetch(`/api/stories/${encodeURIComponent(activeStory.id)}/bible`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          world_description: worldDescDraft,
          setting: settingDraft,
          rules_and_constraints: splitLines(rulesDraft),
          themes: splitComma(themesDraft),
          continuity_notes: splitLines(continuityNotesDraft),
          important_events: extraEvents,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to save story bible.');
      replaceStoryInList(data as StoryProject);
      setNewWorldEventTitle('');
      setNewWorldEventDesc('');
      onNotice(`Updated story bible for "${data.title}".`);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to save story bible.');
    } finally {
      setSaving(false);
    }
  }

  async function handleSaveCharacter(e: FormEvent) {
    e.preventDefault();
    if (!activeStory || !canWrite || !charName.trim()) return;
    setSaving(true);
    try {
      const isEditing = editingCharacterId !== null;
      const endpoint = isEditing
        ? `/api/stories/${encodeURIComponent(activeStory.id)}/characters/${encodeURIComponent(editingCharacterId)}`
        : `/api/stories/${encodeURIComponent(activeStory.id)}/characters`;

      const res = await apiFetch(endpoint, {
        method: isEditing ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: charName.trim(),
          description: charDesc.trim(),
          visual_appearance: charVisualAppearance.trim(),
          personality_traits: splitComma(charTraits),
          motivations: splitLines(charMotivations),
          goals: splitLines(charGoals),
          history: charHistory.trim(),
          continuity_constraints: splitLines(charConstraints),
          relationships: charRelationships,
          development_over_time: charDevelopment,
          is_fictionalized:
            activeStory.classification === 'documented_real' ? false : charFictionalized,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || `Failed to ${isEditing ? 'update' : 'add'} character.`);
      replaceStoryInList(data.story as StoryProject);
      resetCharacterForm(data.story.classification);
      onNotice(
        `${isEditing ? 'Updated' : 'Added'} character "${data.character.name}" (${data.character.id.slice(0, 12)}).`,
      );
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to save character.');
    } finally {
      setSaving(false);
    }
  }

  async function handleSaveEpisode(e: FormEvent) {
    e.preventDefault();
    if (!activeStory || !canWrite || !epTitle.trim()) return;
    setSaving(true);
    try {
      const isEditing = editingEpisodeId !== null;
      const endpoint = isEditing
        ? `/api/stories/${encodeURIComponent(activeStory.id)}/episodes/${encodeURIComponent(editingEpisodeId)}`
        : `/api/stories/${encodeURIComponent(activeStory.id)}/episodes`;

      const res = await apiFetch(endpoint, {
        method: isEditing ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          episode_number: epNumber,
          title: epTitle.trim(),
          summary: epSummary.trim(),
          unresolved_plot_points: splitLines(epUnresolved),
          character_ids: epCharIds,
          continuity_references: epContinuityRefs,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || `Failed to ${isEditing ? 'update' : 'add'} episode.`);
      replaceStoryInList(data.story as StoryProject);
      resetEpisodeForm(data.story.episodes.length + 1);
      onNotice(
        `${isEditing ? 'Updated' : 'Added'} Episode ${data.episode.episode_number}: "${data.episode.title}".`,
      );
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to save episode.');
    } finally {
      setSaving(false);
    }
  }

  async function handleLinkDossier() {
    if (!activeStory || !canWrite || !dossierToLink) return;
    setSaving(true);
    try {
      const res = await apiFetch(`/api/stories/${encodeURIComponent(activeStory.id)}/dossiers`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ dossierId: dossierToLink }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to link research dossier.');
      replaceStoryInList(data as StoryProject);
      onNotice(`Linked research dossier #${dossierToLink.slice(0, 8)} to "${data.title}".`);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to link research dossier.');
    } finally {
      setSaving(false);
    }
  }

  async function handleAddClaim(e: FormEvent) {
    e.preventDefault();
    if (!activeStory || !canWrite || !claimText.trim()) return;
    setSaving(true);
    try {
      const res = await apiFetch(`/api/stories/${encodeURIComponent(activeStory.id)}/claims`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          claim_text: claimText.trim(),
          claim_category: claimCategory,
          dossier_id: claimDossierId || null,
          reference_ids: splitComma(claimRefIds),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to add factual claim.');
      replaceStoryInList(data.story as StoryProject);
      setClaimText('');
      setClaimRefIds('');
      onNotice(
        data.claim.verification_status === 'flagged_unsupported'
          ? 'Claim recorded and flagged as unsupported (missing/invalid source citation).'
          : 'Claim recorded with explicit classification.',
        data.claim.verification_status === 'flagged_unsupported' ? 'warning' : 'success',
      );
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to add claim.');
    } finally {
      setSaving(false);
    }
  }

  async function handleWorkflowTransition(nextStatus: StoryWorkflowStatus) {
    if (!activeStory) return;
    setSaving(true);
    try {
      const res = await apiFetch(`/api/stories/${encodeURIComponent(activeStory.id)}/review`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          status: nextStatus,
          notes: reviewNotes.trim() || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Workflow transition failed.');
      replaceStoryInList(data as StoryProject);
      setReviewNotes('');
      onNotice(`Transitioned "${data.title}" to ${nextStatus.replace(/_/g, ' ')}.`);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Workflow transition failed.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="rounded-lg border border-stone-200 bg-white">
      {/* Header */}
      <div className="flex flex-col gap-3 border-b border-stone-200 px-4 py-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-wrap items-center gap-2">
          <Clapperboard className="h-4 w-4 text-stone-700" />
          <h2 className="text-sm font-semibold text-stone-900">Story Intelligence Studio</h2>
          <span className="rounded border border-stone-300 bg-stone-100 px-1.5 py-0.5 text-[10px] font-medium text-stone-700">
            Stage 1H Foundation
          </span>
          <span className="rounded border border-amber-300 bg-amber-50 px-1.5 py-0.5 text-[10px] font-medium text-amber-900">
            In-Memory Staging Store
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Filter stories by classification"
            value={filterClassification}
            onChange={(e) => setFilterClassification(e.target.value)}
            className="rounded border border-stone-300 bg-white px-2 py-1 text-xs text-stone-700"
          >
            <option value="all">All Classifications</option>
            <option value="fictional">Fictional</option>
            <option value="documented_real">Documented Real</option>
            <option value="inspired_by_real_events">Inspired by Real Events</option>
          </select>

          <select
            aria-label="Filter stories by workflow status"
            value={filterStatus}
            onChange={(e) => setFilterStatus(e.target.value)}
            className="rounded border border-stone-300 bg-white px-2 py-1 text-xs text-stone-700"
          >
            <option value="all">All Statuses</option>
            <option value="draft">Draft</option>
            <option value="under_review">Under Review</option>
            <option value="approved">Approved</option>
            <option value="archived">Archived</option>
          </select>

          <button
            type="button"
            onClick={() => void loadStories()}
            disabled={loading}
            className="inline-flex items-center gap-1 rounded border border-stone-300 px-2.5 py-1.5 text-xs font-medium text-stone-700 hover:bg-stone-100 disabled:opacity-50"
          >
            <RefreshCw className={`h-3 w-3 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>

          <button
            type="button"
            disabled={!canWrite}
            onClick={() => setShowCreateForm((v) => !v)}
            className="inline-flex items-center gap-1.5 rounded-md bg-stone-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-stone-800 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Plus className="h-3.5 w-3.5" />
            New Story Project
          </button>
        </div>
      </div>

      {/* Create Story Form */}
      {showCreateForm && canWrite && (
        <form
          onSubmit={handleCreateStory}
          className="space-y-3 border-b border-stone-200 bg-stone-50/70 p-4 text-xs"
        >
          <div className="grid gap-3 md:grid-cols-3">
            <div className="md:col-span-2">
              <label className="block font-medium text-stone-700">Story Title *</label>
              <input
                type="text"
                required
                value={newTitle}
                onChange={(e) => setNewTitle(e.target.value)}
                placeholder="e.g., The Midnight Voicemail, or The Quiet Cost of Waiting"
                className="mt-1 w-full rounded border border-stone-300 bg-white px-2.5 py-1.5 text-xs text-stone-900"
              />
            </div>

            <div>
              <label className="block font-medium text-stone-700">Genre (extensible)</label>
              <input
                type="text"
                list="story-genre-suggestions"
                value={newGenre}
                onChange={(e) => setNewGenre(e.target.value)}
                placeholder="mystery, survival, drama..."
                className="mt-1 w-full rounded border border-stone-300 bg-white px-2.5 py-1.5 text-xs text-stone-900"
              />
              <datalist id="story-genre-suggestions">
                {suggestedGenres.map((g) => (
                  <option key={g} value={g} />
                ))}
              </datalist>
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div>
              <label className="block font-medium text-stone-700">Classification *</label>
              <select
                value={newClassification}
                onChange={(e) => setNewClassification(e.target.value as StoryClassification)}
                className="mt-1 w-full rounded border border-stone-300 bg-white px-2.5 py-1.5 text-xs text-stone-900"
              >
                <option value="fictional">Fictional (No citations required)</option>
                <option value="documented_real">Documented Real (Citations required)</option>
                <option value="inspired_by_real_events">Inspired by Real Events</option>
              </select>
            </div>

            <div>
              <label className="block font-medium text-stone-700">Structure</label>
              <select
                value={newStructure}
                onChange={(e) => setNewStructure(e.target.value as StoryStructureType)}
                className="mt-1 w-full rounded border border-stone-300 bg-white px-2.5 py-1.5 text-xs text-stone-900"
              >
                <option value="standalone">Standalone Story</option>
                <option value="series">Connected Series</option>
              </select>
            </div>

            <div>
              <label className="block font-medium text-stone-700">Target Duration (sec)</label>
              <input
                type="number"
                min={5}
                max={3600}
                value={newDuration}
                onChange={(e) => setNewDuration(Number(e.target.value) || 60)}
                className="mt-1 w-full rounded border border-stone-300 bg-white px-2.5 py-1.5 text-xs text-stone-900"
              />
            </div>

            <div>
              <label className="block font-medium text-stone-700">Platform</label>
              <input
                type="text"
                value={newPlatform}
                onChange={(e) => setNewPlatform(e.target.value)}
                className="mt-1 w-full rounded border border-stone-300 bg-white px-2.5 py-1.5 text-xs text-stone-900"
              />
            </div>
          </div>

          <div className="grid gap-3 md:grid-cols-2">
            <div>
              <label className="block font-medium text-stone-700">Description</label>
              <textarea
                rows={2}
                value={newDescription}
                onChange={(e) => setNewDescription(e.target.value)}
                placeholder="Core premise or editorial summary..."
                className="mt-1 w-full rounded border border-stone-300 bg-white px-2.5 py-1.5 text-xs text-stone-900"
              />
            </div>
            <div className="grid gap-2">
              <div>
                <label className="block font-medium text-stone-700">Intended Audience</label>
                <input
                  type="text"
                  value={newAudience}
                  onChange={(e) => setNewAudience(e.target.value)}
                  className="mt-1 w-full rounded border border-stone-300 bg-white px-2.5 py-1.5 text-xs text-stone-900"
                />
              </div>
              <div>
                <label className="block font-medium text-stone-700">Tags (comma-separated)</label>
                <input
                  type="text"
                  value={newTags}
                  onChange={(e) => setNewTags(e.target.value)}
                  placeholder="twist, cliffhanger, tension"
                  className="mt-1 w-full rounded border border-stone-300 bg-white px-2.5 py-1.5 text-xs text-stone-900"
                />
              </div>
            </div>
          </div>

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowCreateForm(false)}
              className="rounded border border-stone-300 bg-white px-3 py-1.5 text-xs font-medium text-stone-700 hover:bg-stone-100"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving || !newTitle.trim()}
              className="inline-flex items-center gap-1.5 rounded bg-stone-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-stone-800 disabled:opacity-50"
            >
              {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              Create Draft Story
            </button>
          </div>
        </form>
      )}

      {/* Body */}
      {!activeStory ? (
        <div className="px-4 py-8 text-center text-xs text-stone-500">
          {loading ? (
            <span className="inline-flex items-center gap-2">
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              Loading story projects...
            </span>
          ) : canWrite ? (
            'No story projects yet. Click “New Story Project” to develop a fictional story, documented real-life story, or inspired-by-real-events series.'
          ) : (
            'No story projects recorded yet. Read-only viewers cannot create or edit stories.'
          )}
        </div>
      ) : (
        <div className="space-y-4 p-4">
          {/* Selector + Badges */}
          <div className="flex flex-col gap-3 rounded-md border border-stone-200 bg-stone-50/70 p-3 lg:flex-row lg:items-center lg:justify-between">
            <div className="flex flex-wrap items-center gap-2">
              <select
                aria-label="Select story project"
                value={activeStory.id}
                onChange={(e) => setSelectedStoryId(e.target.value)}
                className="rounded border border-stone-300 bg-white px-2.5 py-1 text-xs font-semibold text-stone-900"
              >
                {stories.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.title} [{s.classification}] ({s.workflow_status})
                  </option>
                ))}
              </select>
              <ClassificationBadge classification={activeStory.classification} />
              <WorkflowBadge status={activeStory.workflow_status} />
              <span className="rounded bg-stone-200 px-1.5 py-0.5 text-[10px] font-medium text-stone-800 capitalize">
                {activeStory.structure_type}
              </span>
              <span className="rounded border border-stone-300 bg-white px-1.5 py-0.5 font-mono text-[10px] text-stone-700">
                {activeStory.genre}
              </span>
              <span className="rounded border border-stone-300 bg-white px-1.5 py-0.5 font-mono text-[10px] text-stone-700">
                Rev v{activeStory.content_revision}
              </span>
              {activeStory.approved_revision !== null && (
                <span className="rounded border border-emerald-300 bg-emerald-50 px-1.5 py-0.5 font-mono text-[10px] font-medium text-emerald-900">
                  Approved v{activeStory.approved_revision}
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2 text-[11px]">
              <span
                className={`rounded px-2 py-0.5 font-semibold ${
                  activeStory.script_production_eligible
                    ? 'bg-emerald-100 text-emerald-900'
                    : 'bg-stone-200 text-stone-700'
                }`}
              >
                {activeStory.script_production_eligible
                  ? 'Approved for Future Scripting'
                  : 'Script Gate: Blocked Until Eligible & Approved'}
              </span>
              <span className="text-stone-500">
                {activeStory.target_duration_seconds}s • {activeStory.intended_platform}
              </span>
            </div>
          </div>

          {activeStory.approval_invalidated_at && (
            <div className="flex items-start gap-2 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-950">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
              <div>
                <strong>Approval invalidated:</strong>{' '}
                {activeStory.approval_invalidation_reason ||
                  'Content was modified after approval.'}{' '}
                <span className="text-[11px] text-amber-800">
                  ({new Date(activeStory.approval_invalidated_at).toLocaleString()} — now at
                  revision v{activeStory.content_revision}, requires fresh ADMIN approval.)
                </span>
              </div>
            </div>
          )}

          {/* Sub-tabs */}
          <div className="flex flex-wrap gap-1.5 border-b border-stone-200 pb-3">
            {(
              [
                ['brief', 'Brief & Hook', Compass],
                ['bible', 'Story Bible', Globe],
                ['characters', `Characters (${activeStory.characters.length})`, Users],
                ['episodes', `Episodes (${activeStory.episodes.length})`, ListOrdered],
                [
                  'research',
                  `Research & Integrity (${activeStory.research_integration.linked_dossier_ids.length})`,
                  BookOpenCheck,
                ],
                ['review', 'Review & Approval', ShieldCheck],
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

          {/* BRIEF TAB */}
          {activeTab === 'brief' && briefDraft && (
            <div className="space-y-3 text-xs">
              <p className="text-stone-600">
                Develop the structured story brief before considering full script production (not
                included in Stage 1H).
              </p>
              <div className="grid gap-3 md:grid-cols-2">
                <TextAreaField
                  label="Premise"
                  value={briefDraft.premise}
                  disabled={!canWrite}
                  onChange={(v) => setBriefDraft({ ...briefDraft, premise: v })}
                />
                <TextAreaField
                  label="Audience Promise"
                  value={briefDraft.audience_promise}
                  disabled={!canWrite}
                  onChange={(v) => setBriefDraft({ ...briefDraft, audience_promise: v })}
                />
                <TextAreaField
                  label="Opening Hook"
                  value={briefDraft.opening_hook}
                  disabled={!canWrite}
                  onChange={(v) => setBriefDraft({ ...briefDraft, opening_hook: v })}
                />
                <TextAreaField
                  label="Central Conflict"
                  value={briefDraft.central_conflict}
                  disabled={!canWrite}
                  onChange={(v) => setBriefDraft({ ...briefDraft, central_conflict: v })}
                />
                <TextAreaField
                  label="Stakes"
                  value={briefDraft.stakes}
                  disabled={!canWrite}
                  onChange={(v) => setBriefDraft({ ...briefDraft, stakes: v })}
                />
                <TextAreaField
                  label="Escalation"
                  value={briefDraft.escalation}
                  disabled={!canWrite}
                  onChange={(v) => setBriefDraft({ ...briefDraft, escalation: v })}
                />
                <TextAreaField
                  label="Major Revelations or Twists"
                  value={briefDraft.major_revelations_or_twists}
                  disabled={!canWrite}
                  onChange={(v) =>
                    setBriefDraft({ ...briefDraft, major_revelations_or_twists: v })
                  }
                />
                <TextAreaField
                  label="Ending & Payoff"
                  value={briefDraft.ending_and_payoff}
                  disabled={!canWrite}
                  onChange={(v) => setBriefDraft({ ...briefDraft, ending_and_payoff: v })}
                />
              </div>
              <TextAreaField
                label="Unresolved Questions / Cliffhangers"
                value={briefDraft.unresolved_questions_or_cliffhangers}
                disabled={!canWrite}
                onChange={(v) =>
                  setBriefDraft({ ...briefDraft, unresolved_questions_or_cliffhangers: v })
                }
              />

              {activeStory.classification === 'inspired_by_real_events' && (
                <div className="grid gap-3 rounded-md border border-amber-200 bg-amber-50/70 p-3 md:grid-cols-2">
                  <TextAreaField
                    label="Documented Inspiration (Real Events)"
                    value={docInspirationDraft}
                    disabled={!canWrite}
                    onChange={setDocInspirationDraft}
                  />
                  <TextAreaField
                    label="Fictionalized Elements (one per line)"
                    value={fictionalizedDraft}
                    disabled={!canWrite}
                    onChange={setFictionalizedDraft}
                  />
                </div>
              )}

              {canWrite && (
                <div className="flex justify-end">
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => void handleSaveBrief()}
                    className="inline-flex items-center gap-1.5 rounded bg-stone-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-stone-800 disabled:opacity-50"
                  >
                    {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                    Save Story Brief
                  </button>
                </div>
              )}
            </div>
          )}

          {/* STORY BIBLE TAB */}
          {activeTab === 'bible' && (
            <div className="space-y-3 text-xs">
              <div className="grid gap-3 md:grid-cols-2">
                <TextAreaField
                  label="World Description"
                  value={worldDescDraft}
                  disabled={!canWrite}
                  onChange={setWorldDescDraft}
                />
                <TextAreaField
                  label="Setting"
                  value={settingDraft}
                  disabled={!canWrite}
                  onChange={setSettingDraft}
                />
                <TextAreaField
                  label="World Rules & Constraints (one per line)"
                  value={rulesDraft}
                  disabled={!canWrite}
                  onChange={setRulesDraft}
                />
                <TextAreaField
                  label="Continuity Notes (one per line)"
                  value={continuityNotesDraft}
                  disabled={!canWrite}
                  onChange={setContinuityNotesDraft}
                />
              </div>
              <div>
                <label className="block font-medium text-stone-700">Themes (comma-separated)</label>
                <input
                  type="text"
                  disabled={!canWrite}
                  value={themesDraft}
                  onChange={(e) => setThemesDraft(e.target.value)}
                  className="mt-1 w-full rounded border border-stone-300 bg-white px-2.5 py-1.5 text-xs disabled:bg-stone-100"
                />
              </div>

              {activeStory.story_bible.important_events.length > 0 && (
                <div className="space-y-1.5">
                  <div className="font-semibold text-stone-700">Canonical World Events</div>
                  {activeStory.story_bible.important_events.map((ev) => (
                    <div
                      key={ev.id}
                      className="rounded border border-stone-200 bg-stone-50 px-3 py-2"
                    >
                      <span className="font-semibold text-stone-900">{ev.title}</span>
                      <span className="ml-2 font-mono text-[10px] text-stone-500">{ev.id}</span>
                      {ev.description && <p className="mt-0.5 text-stone-600">{ev.description}</p>}
                    </div>
                  ))}
                </div>
              )}

              {canWrite && (
                <div className="grid gap-2 rounded-md border border-stone-200 bg-stone-50 p-3 md:grid-cols-2">
                  <input
                    type="text"
                    value={newWorldEventTitle}
                    onChange={(e) => setNewWorldEventTitle(e.target.value)}
                    placeholder="Add world event title (optional)"
                    className="rounded border border-stone-300 bg-white px-2.5 py-1.5 text-xs"
                  />
                  <input
                    type="text"
                    value={newWorldEventDesc}
                    onChange={(e) => setNewWorldEventDesc(e.target.value)}
                    placeholder="Event description..."
                    className="rounded border border-stone-300 bg-white px-2.5 py-1.5 text-xs"
                  />
                </div>
              )}

              {canWrite && (
                <div className="flex justify-end">
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => void handleSaveBible()}
                    className="inline-flex items-center gap-1.5 rounded bg-stone-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-stone-800 disabled:opacity-50"
                  >
                    {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                    Save Story Bible
                  </button>
                </div>
              )}
            </div>
          )}

          {/* CHARACTERS TAB */}
          {activeTab === 'characters' && (
            <div className="space-y-4 text-xs">
              {activeStory.characters.length === 0 ? (
                <p className="italic text-stone-500">No characters added yet.</p>
              ) : (
                <div className="grid gap-3 md:grid-cols-2">
                  {activeStory.characters.map((ch) => (
                    <div
                      key={ch.id}
                      className="rounded-md border border-stone-200 bg-stone-50/70 p-3 space-y-1.5"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-sm font-semibold text-stone-900">{ch.name}</span>
                        <div className="flex items-center gap-1.5">
                          <span className="rounded bg-stone-200 px-1.5 py-0.5 font-mono text-[10px] text-stone-700">
                            {ch.id.slice(0, 13)}
                          </span>
                          <span
                            className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${
                              ch.is_fictionalized
                                ? 'bg-amber-100 text-amber-900'
                                : 'bg-blue-100 text-blue-900'
                            }`}
                          >
                            {ch.is_fictionalized ? 'Fictionalized' : 'Documented / Real'}
                          </span>
                          {canWrite && (
                            <button
                              type="button"
                              onClick={() => startEditCharacter(ch)}
                              className="inline-flex items-center gap-1 rounded border border-stone-300 bg-white px-1.5 py-0.5 text-[10px] font-medium text-stone-700 hover:bg-stone-100"
                            >
                              <Pencil className="h-2.5 w-2.5" />
                              Edit
                            </button>
                          )}
                        </div>
                      </div>
                      {ch.description && <p className="text-stone-700">{ch.description}</p>}
                      {ch.visual_appearance && (
                        <p className="text-[11px] text-stone-600">
                          <strong>Visual appearance:</strong> {ch.visual_appearance}
                        </p>
                      )}
                      {ch.personality_traits.length > 0 && (
                        <div className="flex flex-wrap gap-1">
                          {ch.personality_traits.map((t) => (
                            <span
                              key={t}
                              className="rounded border border-stone-200 bg-white px-1.5 py-0.5 text-[10px] text-stone-600"
                            >
                              {t}
                            </span>
                          ))}
                        </div>
                      )}
                      {ch.motivations.length > 0 && (
                        <p className="text-[11px] text-stone-600">
                          <strong>Motivations:</strong> {ch.motivations.join('; ')}
                        </p>
                      )}
                      {ch.goals.length > 0 && (
                        <p className="text-[11px] text-stone-600">
                          <strong>Goals:</strong> {ch.goals.join('; ')}
                        </p>
                      )}
                      {ch.history && (
                        <p className="text-[11px] text-stone-600">
                          <strong>History:</strong> {ch.history}
                        </p>
                      )}
                      {ch.relationships.length > 0 && (
                        <div className="text-[11px] text-stone-700">
                          <strong>Relationships:</strong>
                          <ul className="mt-0.5 list-disc pl-4 space-y-0.5">
                            {ch.relationships.map((rel, idx) => {
                              const target = activeStory.characters.find(
                                (c) => c.id === rel.target_character_id,
                              );
                              return (
                                <li key={`${rel.target_character_id}-${idx}`}>
                                  <span className="font-medium">
                                    {target?.name ?? rel.target_character_id}
                                  </span>{' '}
                                  ({rel.relation_type})
                                  {rel.description ? ` — ${rel.description}` : ''}
                                </li>
                              );
                            })}
                          </ul>
                        </div>
                      )}
                      {ch.development_over_time && ch.development_over_time.length > 0 && (
                        <div className="text-[11px] text-stone-700">
                          <strong>Development over time:</strong>
                          <ul className="mt-0.5 list-disc pl-4 space-y-0.5">
                            {ch.development_over_time.map((dev) => {
                              const linkedEp = dev.episode_id
                                ? activeStory.episodes.find((e) => e.id === dev.episode_id)
                                : null;
                              return (
                                <li key={dev.id}>
                                  {linkedEp && (
                                    <span className="mr-1 rounded bg-stone-200 px-1 py-0.5 font-mono text-[9px] text-stone-800">
                                      EP {linkedEp.episode_number}
                                    </span>
                                  )}
                                  {dev.note}
                                </li>
                              );
                            })}
                          </ul>
                        </div>
                      )}
                      {ch.continuity_constraints.length > 0 && (
                        <p className="text-[11px] text-amber-900">
                          <strong>Continuity rules:</strong> {ch.continuity_constraints.join('; ')}
                        </p>
                      )}
                    </div>
                  ))}
                </div>
              )}

              {canWrite && (
                <form
                  onSubmit={handleSaveCharacter}
                  className="space-y-3 rounded-md border border-stone-200 bg-stone-50 p-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 font-semibold text-stone-800">
                      <span>
                        {editingCharacterId ? 'Edit Persistent Character' : 'Add Persistent Character'}
                      </span>
                      {editingCharacterId && (
                        <span className="rounded bg-stone-200 px-1.5 py-0.5 font-mono text-[10px] font-normal text-stone-700">
                          {editingCharacterId}
                        </span>
                      )}
                    </div>
                    {editingCharacterId && (
                      <button
                        type="button"
                        onClick={() => resetCharacterForm()}
                        className="inline-flex items-center gap-1 rounded border border-stone-300 bg-white px-2 py-1 text-[11px] font-medium text-stone-700 hover:bg-stone-100"
                      >
                        <X className="h-3 w-3" />
                        Cancel Edit
                      </button>
                    )}
                  </div>
                  <div className="grid gap-3 md:grid-cols-2">
                    <input
                      type="text"
                      required
                      value={charName}
                      onChange={(e) => setCharName(e.target.value)}
                      placeholder="Character name *"
                      className="rounded border border-stone-300 bg-white px-2.5 py-1.5 text-xs"
                    />
                    <input
                      type="text"
                      value={charTraits}
                      onChange={(e) => setCharTraits(e.target.value)}
                      placeholder="Traits (comma-separated)"
                      className="rounded border border-stone-300 bg-white px-2.5 py-1.5 text-xs"
                    />
                  </div>
                  <textarea
                    rows={2}
                    value={charDesc}
                    onChange={(e) => setCharDesc(e.target.value)}
                    placeholder="Description & role in story..."
                    className="w-full rounded border border-stone-300 bg-white px-2.5 py-1.5 text-xs"
                  />
                  <div>
                    <label className="block text-[11px] font-medium text-stone-700">
                      Visual Appearance (for consistent scenes)
                    </label>
                    <input
                      type="text"
                      value={charVisualAppearance}
                      onChange={(e) => setCharVisualAppearance(e.target.value)}
                      placeholder="Tall, dark trench coat, round glasses, calm silhouette"
                      className="mt-1 w-full rounded border border-stone-300 bg-white px-2.5 py-1.5 text-xs"
                    />
                  </div>
                  <div className="grid gap-3 md:grid-cols-2">
                    <textarea
                      rows={2}
                      value={charMotivations}
                      onChange={(e) => setCharMotivations(e.target.value)}
                      placeholder="Motivations (one per line)"
                      className="rounded border border-stone-300 bg-white px-2.5 py-1.5 text-xs"
                    />
                    <textarea
                      rows={2}
                      value={charGoals}
                      onChange={(e) => setCharGoals(e.target.value)}
                      placeholder="Goals (one per line)"
                      className="rounded border border-stone-300 bg-white px-2.5 py-1.5 text-xs"
                    />
                  </div>
                  <div className="grid gap-3 md:grid-cols-2">
                    <textarea
                      rows={2}
                      value={charHistory}
                      onChange={(e) => setCharHistory(e.target.value)}
                      placeholder="Backstory / history..."
                      className="rounded border border-stone-300 bg-white px-2.5 py-1.5 text-xs"
                    />
                    <textarea
                      rows={2}
                      value={charConstraints}
                      onChange={(e) => setCharConstraints(e.target.value)}
                      placeholder="Continuity constraints (one per line)"
                      className="rounded border border-stone-300 bg-white px-2.5 py-1.5 text-xs"
                    />
                  </div>

                  {/* Relationships editor */}
                  <div className="space-y-2 rounded border border-stone-200 bg-white p-2.5">
                    <div className="font-medium text-stone-700">Relationships</div>
                    {charRelationships.length > 0 && (
                      <div className="space-y-1">
                        {charRelationships.map((rel, idx) => {
                          const target = activeStory.characters.find(
                            (c) => c.id === rel.target_character_id,
                          );
                          return (
                            <div
                              key={`${rel.target_character_id}-${idx}`}
                              className="flex items-center justify-between gap-2 rounded bg-stone-50 px-2 py-1 text-[11px]"
                            >
                              <span>
                                <strong>{target?.name ?? rel.target_character_id}</strong> (
                                {rel.relation_type})
                                {rel.description ? ` — ${rel.description}` : ''}
                              </span>
                              <button
                                type="button"
                                aria-label="Remove relationship"
                                onClick={() =>
                                  setCharRelationships((prev) => prev.filter((_, i) => i !== idx))
                                }
                                className="text-stone-500 hover:text-red-700"
                              >
                                <Trash2 className="h-3 w-3" />
                              </button>
                            </div>
                          );
                        })}
                      </div>
                    )}
                    {activeStory.characters.filter((c) => c.id !== editingCharacterId).length >
                    0 ? (
                      <div className="grid gap-2 md:grid-cols-4">
                        <select
                          aria-label="Relationship target character"
                          value={relTargetId}
                          onChange={(e) => setRelTargetId(e.target.value)}
                          className="rounded border border-stone-300 bg-white px-2 py-1 text-xs"
                        >
                          <option value="">Select character...</option>
                          {activeStory.characters
                            .filter((c) => c.id !== editingCharacterId)
                            .map((c) => (
                              <option key={c.id} value={c.id}>
                                {c.name}
                              </option>
                            ))}
                        </select>
                        <input
                          type="text"
                          value={relType}
                          onChange={(e) => setRelType(e.target.value)}
                          placeholder="Type (e.g., ally, rival)"
                          className="rounded border border-stone-300 bg-white px-2 py-1 text-xs"
                        />
                        <input
                          type="text"
                          value={relDesc}
                          onChange={(e) => setRelDesc(e.target.value)}
                          placeholder="Description (optional)"
                          className="rounded border border-stone-300 bg-white px-2 py-1 text-xs"
                        />
                        <button
                          type="button"
                          disabled={!relTargetId}
                          onClick={() => {
                            if (!relTargetId) return;
                            setCharRelationships((prev) => [
                              ...prev,
                              {
                                target_character_id: relTargetId,
                                relation_type: relType.trim() || 'connected',
                                description: relDesc.trim(),
                              },
                            ]);
                            setRelTargetId('');
                            setRelType('');
                            setRelDesc('');
                          }}
                          className="rounded border border-stone-300 bg-stone-100 px-2 py-1 text-xs font-medium text-stone-800 hover:bg-stone-200 disabled:opacity-50"
                        >
                          Add Relationship
                        </button>
                      </div>
                    ) : (
                      <p className="text-[11px] text-stone-500">
                        Add another character to link relationships.
                      </p>
                    )}
                  </div>

                  {/* Development over time editor */}
                  <div className="space-y-2 rounded border border-stone-200 bg-white p-2.5">
                    <div className="font-medium text-stone-700">Development Over Time</div>
                    {charDevelopment.length > 0 && (
                      <div className="space-y-1">
                        {charDevelopment.map((dev, idx) => {
                          const linkedEp = dev.episode_id
                            ? activeStory.episodes.find((e) => e.id === dev.episode_id)
                            : null;
                          return (
                            <div
                              key={dev.id ?? `dev-${idx}`}
                              className="flex items-center justify-between gap-2 rounded bg-stone-50 px-2 py-1 text-[11px]"
                            >
                              <span>
                                {linkedEp && (
                                  <span className="mr-1 rounded bg-stone-200 px-1 py-0.5 font-mono text-[9px] text-stone-800">
                                    EP {linkedEp.episode_number}
                                  </span>
                                )}
                                {dev.note}
                              </span>
                              <button
                                type="button"
                                aria-label="Remove development note"
                                onClick={() =>
                                  setCharDevelopment((prev) => prev.filter((_, i) => i !== idx))
                                }
                                className="text-stone-500 hover:text-red-700"
                              >
                                <Trash2 className="h-3 w-3" />
                              </button>
                            </div>
                          );
                        })}
                      </div>
                    )}
                    <div className="grid gap-2 md:grid-cols-4">
                      <select
                        aria-label="Development note episode"
                        value={devEpisodeId}
                        onChange={(e) => setDevEpisodeId(e.target.value)}
                        className="rounded border border-stone-300 bg-white px-2 py-1 text-xs"
                      >
                        <option value="">General (no episode)</option>
                        {activeStory.episodes.map((ep) => (
                          <option key={ep.id} value={ep.id}>
                            EP {ep.episode_number}: {ep.title}
                          </option>
                        ))}
                      </select>
                      <input
                        type="text"
                        value={devNoteInput}
                        onChange={(e) => setDevNoteInput(e.target.value)}
                        placeholder="Character arc / evolution note..."
                        className="md:col-span-2 rounded border border-stone-300 bg-white px-2 py-1 text-xs"
                      />
                      <button
                        type="button"
                        disabled={!devNoteInput.trim()}
                        onClick={() => {
                          if (!devNoteInput.trim()) return;
                          setCharDevelopment((prev) => [
                            ...prev,
                            {
                              episode_id: devEpisodeId || null,
                              note: devNoteInput.trim(),
                            },
                          ]);
                          setDevNoteInput('');
                          setDevEpisodeId('');
                        }}
                        className="rounded border border-stone-300 bg-stone-100 px-2 py-1 text-xs font-medium text-stone-800 hover:bg-stone-200 disabled:opacity-50"
                      >
                        Add Note
                      </button>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2">
                    {activeStory.classification !== 'documented_real' && (
                      <label className="flex items-center gap-2 text-stone-700">
                        <input
                          type="checkbox"
                          checked={charFictionalized}
                          onChange={(e) => setCharFictionalized(e.target.checked)}
                        />
                        Mark character as fictional / fictionalized
                      </label>
                    )}
                    <button
                      type="submit"
                      disabled={saving || !charName.trim()}
                      className="inline-flex items-center gap-1.5 rounded bg-stone-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-stone-800 disabled:opacity-50"
                    >
                      {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                      {editingCharacterId ? 'Save Character Changes' : 'Add Character'}
                    </button>
                  </div>
                </form>
              )}
            </div>
          )}

          {/* EPISODES TAB */}
          {activeTab === 'episodes' && (
            <div className="space-y-4 text-xs">
              {activeStory.continuity_report && activeStory.continuity_report.issues.length > 0 && (
                <div className="rounded-md border border-red-200 bg-red-50 p-3 text-red-900">
                  <div className="font-semibold">Continuity Issues Detected</div>
                  <ul className="mt-1 list-disc pl-5">
                    {activeStory.continuity_report.issues.map((issue, idx) => (
                      <li key={idx}>{issue}</li>
                    ))}
                  </ul>
                </div>
              )}
              {activeStory.continuity_report?.warnings &&
                activeStory.continuity_report.warnings.length > 0 && (
                  <div className="rounded-md border border-amber-200 bg-amber-50 p-3 text-amber-950">
                    <div className="font-semibold">Continuity Warnings</div>
                    <ul className="mt-1 list-disc pl-5">
                      {activeStory.continuity_report.warnings.map((w, idx) => (
                        <li key={idx}>{w}</li>
                      ))}
                    </ul>
                  </div>
                )}

              {activeStory.episodes.length === 0 ? (
                <p className="italic text-stone-500">
                  No episodes added yet.{' '}
                  {activeStory.structure_type === 'standalone'
                    ? 'Standalone stories hold up to 1 episode.'
                    : 'Add connected episodes in sequence below.'}
                </p>
              ) : (
                <div className="space-y-2">
                  {activeStory.episodes.map((ep) => (
                    <div
                      key={ep.id}
                      className="rounded-md border border-stone-200 bg-stone-50/70 p-3"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="rounded bg-stone-900 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-white">
                            EP {ep.episode_number}
                          </span>
                          <span className="font-semibold text-stone-900">{ep.title}</span>
                        </div>
                        <div className="flex items-center gap-2">
                          <div className="flex items-center gap-1.5 font-mono text-[10px] text-stone-500">
                            {ep.previous_episode_id && <span>prev linked</span>}
                            {ep.next_episode_id && <span>• next linked</span>}
                          </div>
                          {canWrite && (
                            <button
                              type="button"
                              onClick={() => startEditEpisode(ep)}
                              className="inline-flex items-center gap-1 rounded border border-stone-300 bg-white px-1.5 py-0.5 text-[10px] font-medium text-stone-700 hover:bg-stone-100"
                            >
                              <Pencil className="h-2.5 w-2.5" />
                              Edit
                            </button>
                          )}
                        </div>
                      </div>
                      {ep.summary && <p className="mt-1.5 text-stone-700">{ep.summary}</p>}
                      {ep.unresolved_plot_points.length > 0 && (
                        <p className="mt-1 text-[11px] text-amber-900">
                          <strong>Unresolved plot points:</strong>{' '}
                          {ep.unresolved_plot_points.join(' | ')}
                        </p>
                      )}
                      {ep.character_ids.length > 0 && (
                        <p className="mt-1 text-[11px] text-stone-600">
                          <strong>Characters:</strong>{' '}
                          {ep.character_ids
                            .map(
                              (id) =>
                                activeStory.characters.find((c) => c.id === id)?.name ?? id,
                            )
                            .join(', ')}
                        </p>
                      )}
                      {ep.continuity_references.length > 0 && (
                        <div className="mt-1 text-[11px] text-stone-700">
                          <strong>Continuity references:</strong>
                          <ul className="mt-0.5 list-disc pl-4 space-y-0.5">
                            {ep.continuity_references.map((ref) => {
                              const label =
                                ref.target_type === 'episode'
                                  ? (() => {
                                      const target = activeStory.episodes.find(
                                        (e) => e.id === ref.target_id,
                                      );
                                      return target
                                        ? `EP ${target.episode_number}: ${target.title}`
                                        : ref.target_id;
                                    })()
                                  : ref.target_type === 'character'
                                    ? (activeStory.characters.find((c) => c.id === ref.target_id)
                                        ?.name ?? ref.target_id)
                                    : (activeStory.story_bible.important_events.find(
                                        (w) => w.id === ref.target_id,
                                      )?.title ?? ref.target_id);
                              return (
                                <li key={ref.id}>
                                  <span className="font-mono text-[10px] uppercase text-stone-500">
                                    {ref.target_type.replace(/_/g, ' ')}
                                  </span>{' '}
                                  — <span className="font-medium">{label}</span>
                                  {ref.note ? `: ${ref.note}` : ''}
                                </li>
                              );
                            })}
                          </ul>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}

              {canWrite &&
                (editingEpisodeId !== null ||
                  activeStory.structure_type === 'series' ||
                  activeStory.episodes.length === 0) && (
                  <form
                    onSubmit={handleSaveEpisode}
                    className="space-y-3 rounded-md border border-stone-200 bg-stone-50 p-3"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 font-semibold text-stone-800">
                        <span>
                          {editingEpisodeId
                            ? 'Edit Episode'
                            : `Add ${activeStory.structure_type === 'series' ? 'Series Episode' : 'Standalone Episode'}`}
                        </span>
                        {editingEpisodeId && (
                          <span className="rounded bg-stone-200 px-1.5 py-0.5 font-mono text-[10px] font-normal text-stone-700">
                            {editingEpisodeId}
                          </span>
                        )}
                      </div>
                      {editingEpisodeId && (
                        <button
                          type="button"
                          onClick={() => resetEpisodeForm()}
                          className="inline-flex items-center gap-1 rounded border border-stone-300 bg-white px-2 py-1 text-[11px] font-medium text-stone-700 hover:bg-stone-100"
                        >
                          <X className="h-3 w-3" />
                          Cancel Edit
                        </button>
                      )}
                    </div>
                    <div className="grid gap-3 md:grid-cols-4">
                      <div>
                        <label className="block font-medium text-stone-700">Episode #</label>
                        <input
                          type="number"
                          min={1}
                          value={epNumber}
                          onChange={(e) => setEpNumber(Number(e.target.value) || 1)}
                          className="mt-1 w-full rounded border border-stone-300 bg-white px-2.5 py-1.5 text-xs"
                        />
                      </div>
                      <div className="md:col-span-3">
                        <label className="block font-medium text-stone-700">Title *</label>
                        <input
                          type="text"
                          required
                          value={epTitle}
                          onChange={(e) => setEpTitle(e.target.value)}
                          placeholder="Episode title..."
                          className="mt-1 w-full rounded border border-stone-300 bg-white px-2.5 py-1.5 text-xs"
                        />
                      </div>
                    </div>
                    <textarea
                      rows={2}
                      value={epSummary}
                      onChange={(e) => setEpSummary(e.target.value)}
                      placeholder="Episode summary..."
                      className="w-full rounded border border-stone-300 bg-white px-2.5 py-1.5 text-xs"
                    />
                    <textarea
                      rows={2}
                      value={epUnresolved}
                      onChange={(e) => setEpUnresolved(e.target.value)}
                      placeholder="Unresolved plot points / cliffhangers (one per line)"
                      className="w-full rounded border border-stone-300 bg-white px-2.5 py-1.5 text-xs"
                    />
                    {activeStory.characters.length > 0 && (
                      <div className="flex flex-wrap gap-3">
                        {activeStory.characters.map((ch) => (
                          <label key={ch.id} className="flex items-center gap-1.5 text-stone-700">
                            <input
                              type="checkbox"
                              checked={epCharIds.includes(ch.id)}
                              onChange={(e) =>
                                setEpCharIds((prev) =>
                                  e.target.checked
                                    ? [...prev, ch.id]
                                    : prev.filter((id) => id !== ch.id),
                                )
                              }
                            />
                            {ch.name}
                          </label>
                        ))}
                      </div>
                    )}

                    {/* Continuity references editor */}
                    <div className="space-y-2 rounded border border-stone-200 bg-white p-2.5">
                      <div className="font-medium text-stone-700">Continuity References</div>
                      {epContinuityRefs.length > 0 && (
                        <div className="space-y-1">
                          {epContinuityRefs.map((ref, idx) => {
                            const label =
                              ref.target_type === 'episode'
                                ? (() => {
                                    const target = activeStory.episodes.find(
                                      (e) => e.id === ref.target_id,
                                    );
                                    return target
                                      ? `EP ${target.episode_number}: ${target.title}`
                                      : ref.target_id;
                                  })()
                                : ref.target_type === 'character'
                                  ? (activeStory.characters.find((c) => c.id === ref.target_id)
                                      ?.name ?? ref.target_id)
                                  : (activeStory.story_bible.important_events.find(
                                      (w) => w.id === ref.target_id,
                                    )?.title ?? ref.target_id);
                            return (
                              <div
                                key={ref.id ?? `cref-${idx}`}
                                className="flex items-center justify-between gap-2 rounded bg-stone-50 px-2 py-1 text-[11px]"
                              >
                                <span>
                                  <span className="font-mono text-[10px] uppercase text-stone-500">
                                    {ref.target_type.replace(/_/g, ' ')}
                                  </span>{' '}
                                  — <strong>{label}</strong>
                                  {ref.note ? `: ${ref.note}` : ''}
                                </span>
                                <button
                                  type="button"
                                  aria-label="Remove continuity reference"
                                  onClick={() =>
                                    setEpContinuityRefs((prev) => prev.filter((_, i) => i !== idx))
                                  }
                                  className="text-stone-500 hover:text-red-700"
                                >
                                  <Trash2 className="h-3 w-3" />
                                </button>
                              </div>
                            );
                          })}
                        </div>
                      )}
                      {(() => {
                        const targetOptions =
                          crefTargetType === 'episode'
                            ? activeStory.episodes
                                .filter((e) => e.id !== editingEpisodeId)
                                .map((e) => ({
                                  id: e.id,
                                  label: `EP ${e.episode_number}: ${e.title}`,
                                }))
                            : crefTargetType === 'character'
                              ? activeStory.characters.map((c) => ({ id: c.id, label: c.name }))
                              : activeStory.story_bible.important_events.map((w) => ({
                                  id: w.id,
                                  label: w.title,
                                }));

                        return (
                          <div className="grid gap-2 md:grid-cols-4">
                            <select
                              aria-label="Continuity target type"
                              value={crefTargetType}
                              onChange={(e) => {
                                setCrefTargetType(
                                  e.target.value as 'episode' | 'character' | 'world_event',
                                );
                                setCrefTargetId('');
                              }}
                              className="rounded border border-stone-300 bg-white px-2 py-1 text-xs"
                            >
                              <option value="episode">Episode</option>
                              <option value="character">Character</option>
                              <option value="world_event">World Event</option>
                            </select>
                            <select
                              aria-label="Continuity target item"
                              value={crefTargetId}
                              onChange={(e) => setCrefTargetId(e.target.value)}
                              className="rounded border border-stone-300 bg-white px-2 py-1 text-xs"
                            >
                              <option value="">
                                {targetOptions.length > 0
                                  ? 'Select target...'
                                  : `No ${crefTargetType.replace(/_/g, ' ')}s yet`}
                              </option>
                              {targetOptions.map((opt) => (
                                <option key={opt.id} value={opt.id}>
                                  {opt.label}
                                </option>
                              ))}
                            </select>
                            <input
                              type="text"
                              value={crefNote}
                              onChange={(e) => setCrefNote(e.target.value)}
                              placeholder="Continuity note (optional)"
                              className="rounded border border-stone-300 bg-white px-2 py-1 text-xs"
                            />
                            <button
                              type="button"
                              disabled={!crefTargetId}
                              onClick={() => {
                                if (!crefTargetId) return;
                                setEpContinuityRefs((prev) => [
                                  ...prev,
                                  {
                                    target_type: crefTargetType,
                                    target_id: crefTargetId,
                                    note: crefNote.trim(),
                                  },
                                ]);
                                setCrefTargetId('');
                                setCrefNote('');
                              }}
                              className="rounded border border-stone-300 bg-stone-100 px-2 py-1 text-xs font-medium text-stone-800 hover:bg-stone-200 disabled:opacity-50"
                            >
                              Add Reference
                            </button>
                          </div>
                        );
                      })()}
                    </div>

                    <div className="flex justify-end">
                      <button
                        type="submit"
                        disabled={saving || !epTitle.trim()}
                        className="inline-flex items-center gap-1.5 rounded bg-stone-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-stone-800 disabled:opacity-50"
                      >
                        {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                        {editingEpisodeId ? 'Save Episode Changes' : 'Add Episode'}
                      </button>
                    </div>
                  </form>
                )}
            </div>
          )}

          {/* RESEARCH & INTEGRITY TAB */}
          {activeTab === 'research' && (
            <div className="space-y-4 text-xs">
              <div className="flex items-start gap-2 rounded-md border border-stone-200 bg-stone-50 p-3">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
                <div>
                  <strong>Factual Integrity Status: </strong>
                  <span className="font-mono">
                    {activeStory.research_integration.factual_integrity_summary.integrity_status}
                  </span>{' '}
                  • Documented claims:{' '}
                  {
                    activeStory.research_integration.factual_integrity_summary
                      .documented_claims_count
                  }{' '}
                  • Unsupported flags:{' '}
                  {
                    activeStory.research_integration.factual_integrity_summary
                      .unsupported_factual_claims_count
                  }
                  <p className="mt-1 text-stone-600">
                    {activeStory.classification === 'fictional'
                      ? 'This story is explicitly classified as fictional. Research citations are not required for invented elements, though any explicitly declared factual claims are still evaluated.'
                      : activeStory.classification === 'documented_real'
                        ? 'Documented real-life stories require linked research dossiers and valid reference IDs for factual claims. Creative additions are flagged.'
                        : 'Inspired-by-real-events stories clearly separate documented inspiration from fictionalized characters, dialogue, and details.'}
                  </p>
                  <p className="mt-1 text-[11px] font-medium text-amber-900">
                    Human verification required: linked source reference IDs confirm traceability
                    only — they do not prove factual truth automatically
                    {activeStory.research_integration.factual_integrity_summary
                      .requires_human_verification
                      ? ' (human review active for this story).'
                      : '.'}
                  </p>
                </div>
              </div>

              {/* Link dossier */}
              {canWrite && (
                <div className="flex flex-wrap items-center gap-2 rounded-md border border-stone-200 bg-stone-50 p-3">
                  <Link2 className="h-4 w-4 text-stone-600" />
                  <select
                    aria-label="Select dossier to link"
                    value={dossierToLink}
                    onChange={(e) => setDossierToLink(e.target.value)}
                    className="flex-1 rounded border border-stone-300 bg-white px-2.5 py-1.5 text-xs"
                  >
                    {availableDossiers.length === 0 ? (
                      <option value="">No research dossiers generated yet</option>
                    ) : (
                      availableDossiers.map((d) => (
                        <option key={d.id} value={d.id}>
                          #{d.id.slice(0, 8)} • {d.topic} ({d.review_status},{' '}
                          {d.references.length} refs)
                        </option>
                      ))
                    )}
                  </select>
                  <button
                    type="button"
                    disabled={saving || !dossierToLink}
                    onClick={() => void handleLinkDossier()}
                    className="rounded bg-stone-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-stone-800 disabled:opacity-50"
                  >
                    Link Dossier
                  </button>
                </div>
              )}

              {activeStory.research_integration.linked_dossiers.length > 0 && (
                <div className="space-y-1.5">
                  <div className="font-semibold text-stone-700">Linked Research Dossiers</div>
                  {activeStory.research_integration.linked_dossiers.map((ld) => (
                    <div
                      key={ld.dossier_id}
                      className="rounded border border-stone-200 bg-white px-3 py-2"
                    >
                      <span className="font-mono font-semibold text-stone-900">
                        #{ld.dossier_id.slice(0, 8)}
                      </span>{' '}
                      • {ld.topic} •{' '}
                      <span className="text-stone-600">
                        Refs: {ld.available_reference_ids.join(', ') || 'none'}
                      </span>
                    </div>
                  ))}
                </div>
              )}

              {/* Claims list */}
              {activeStory.research_integration.factual_claims.length > 0 && (
                <div className="space-y-2">
                  <div className="font-semibold text-stone-700">Tracked Story Claims</div>
                  {activeStory.research_integration.factual_claims.map((claim) => (
                    <div
                      key={claim.id}
                      className={`rounded-md border p-3 ${
                        claim.verification_status === 'flagged_unsupported'
                          ? 'border-red-200 bg-red-50/70 text-red-950'
                          : claim.verification_status === 'not_applicable_creative'
                            ? 'border-stone-200 bg-stone-50 text-stone-800'
                            : 'border-amber-200 bg-amber-50/70 text-amber-950'
                      }`}
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="rounded bg-white px-1.5 py-0.5 text-[10px] font-semibold border border-stone-200">
                          {claim.claim_category.replace(/_/g, ' ')}
                        </span>
                        <span className="font-mono text-[10px]">
                          {claim.verification_status}
                        </span>
                        {claim.reference_ids.length > 0 && (
                          <span className="font-mono text-[10px]">
                            [{claim.reference_ids.join(', ')}]
                          </span>
                        )}
                      </div>
                      <p className="mt-1 font-medium">{claim.claim_text}</p>
                      <p className="mt-0.5 text-[11px] opacity-85">{claim.reason}</p>
                    </div>
                  ))}
                </div>
              )}

              {canWrite && (
                <form
                  onSubmit={handleAddClaim}
                  className="space-y-2 rounded-md border border-stone-200 bg-stone-50 p-3"
                >
                  <div className="font-semibold text-stone-800">Add Claim / Fact / Creative Note</div>
                  <input
                    type="text"
                    required
                    value={claimText}
                    onChange={(e) => setClaimText(e.target.value)}
                    placeholder="Enter claim or creative detail..."
                    className="w-full rounded border border-stone-300 bg-white px-2.5 py-1.5 text-xs"
                  />
                  <div className="grid gap-2 md:grid-cols-3">
                    <select
                      value={claimCategory}
                      onChange={(e) => setClaimCategory(e.target.value as StoryClaimCategory)}
                      className="rounded border border-stone-300 bg-white px-2.5 py-1.5 text-xs"
                    >
                      <option value="documented_fact">Documented Fact</option>
                      <option value="interpretation">Interpretation</option>
                      <option value="hypothesis">Hypothesis</option>
                      <option value="creative_addition">Creative Addition</option>
                    </select>
                    <input
                      type="text"
                      value={claimDossierId}
                      onChange={(e) => setClaimDossierId(e.target.value)}
                      placeholder="Linked dossier ID (if factual)"
                      className="rounded border border-stone-300 bg-white px-2.5 py-1.5 text-xs"
                    />
                    <input
                      type="text"
                      value={claimRefIds}
                      onChange={(e) => setClaimRefIds(e.target.value)}
                      placeholder="Ref IDs e.g. R1, R3"
                      className="rounded border border-stone-300 bg-white px-2.5 py-1.5 text-xs"
                    />
                  </div>
                  <div className="flex justify-end">
                    <button
                      type="submit"
                      disabled={saving || !claimText.trim()}
                      className="rounded bg-stone-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-stone-800 disabled:opacity-50"
                    >
                      Add Claim
                    </button>
                  </div>
                </form>
              )}
            </div>
          )}

          {/* REVIEW & APPROVAL TAB */}
          {activeTab === 'review' && (
            <div className="space-y-4 text-xs">
              <div className="rounded-md border border-stone-200 bg-stone-50 p-3 space-y-2">
                <div className="font-semibold text-stone-800">
                  Workflow Approval Controls (Enforced Server-Side)
                </div>
                <textarea
                  rows={2}
                  value={reviewNotes}
                  onChange={(e) => setReviewNotes(e.target.value)}
                  disabled={!canWrite && !canApprove}
                  placeholder="Optional review or approval notes..."
                  className="w-full rounded border border-stone-300 bg-white px-2.5 py-1.5 text-xs disabled:bg-stone-100"
                />
                <div className="flex flex-wrap gap-2">
                  {activeStory.workflow_status === 'draft' && (
                    <button
                      type="button"
                      disabled={!canWrite || saving}
                      onClick={() => void handleWorkflowTransition('under_review')}
                      className="rounded bg-blue-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-800 disabled:opacity-50"
                    >
                      Submit for Review
                    </button>
                  )}
                  {activeStory.workflow_status === 'under_review' && (
                    <>
                      <button
                        type="button"
                        disabled={!canWrite || saving}
                        onClick={() => void handleWorkflowTransition('draft')}
                        className="rounded border border-stone-300 bg-white px-3 py-1.5 text-xs font-medium text-stone-700 hover:bg-stone-100 disabled:opacity-50"
                      >
                        Return to Draft
                      </button>
                      <button
                        type="button"
                        disabled={!canApprove || saving}
                        onClick={() => void handleWorkflowTransition('approved')}
                        title={!canApprove ? 'Requires ADMIN approval permission' : undefined}
                        className="inline-flex items-center gap-1 rounded bg-emerald-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-800 disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        Approve Story (ADMIN)
                      </button>
                    </>
                  )}
                  {activeStory.workflow_status === 'approved' && (
                    <button
                      type="button"
                      disabled={!canApprove || saving}
                      onClick={() => void handleWorkflowTransition('under_review')}
                      className="rounded border border-stone-300 bg-white px-3 py-1.5 text-xs font-medium text-stone-700 hover:bg-stone-100 disabled:opacity-50"
                    >
                      Return to Review (ADMIN)
                    </button>
                  )}
                  {activeStory.workflow_status !== 'archived' && (
                    <button
                      type="button"
                      disabled={!canApprove || saving}
                      onClick={() => void handleWorkflowTransition('archived')}
                      className="inline-flex items-center gap-1 rounded border border-stone-300 bg-white px-3 py-1.5 text-xs font-medium text-stone-700 hover:bg-stone-100 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      <Archive className="h-3.5 w-3.5" />
                      Archive (ADMIN)
                    </button>
                  )}
                  {activeStory.workflow_status === 'archived' && (
                    <button
                      type="button"
                      disabled={!canApprove || saving}
                      onClick={() => void handleWorkflowTransition('draft')}
                      className="rounded bg-stone-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-stone-800 disabled:opacity-50"
                    >
                      Restore to Draft (ADMIN)
                    </button>
                  )}
                </div>
                {!canApprove && (
                  <p className="text-[11px] text-stone-500">
                    Final approval and archiving require the ADMIN role (`stories:approve`).
                    RESEARCHER accounts can draft, edit, and submit stories for review.
                  </p>
                )}
              </div>

              <div className="space-y-1.5">
                <div className="font-semibold text-stone-700">Review History</div>
                {activeStory.review_history.length === 0 ? (
                  <p className="italic text-stone-500">No workflow transitions recorded yet.</p>
                ) : (
                  activeStory.review_history.map((entry) => (
                    <div
                      key={entry.id}
                      className="rounded border border-stone-200 bg-white px-3 py-2"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="flex items-center gap-2 font-medium text-stone-900">
                          <span>
                            {entry.from_status.replace(/_/g, ' ')} →{' '}
                            {entry.to_status.replace(/_/g, ' ')}
                          </span>
                          <span className="rounded bg-stone-100 px-1.5 py-0.5 font-mono text-[10px] text-stone-700">
                            v{entry.content_revision}
                          </span>
                        </span>
                        <span className="text-[11px] text-stone-500">
                          {entry.actor.userId} ({entry.actor.role}) •{' '}
                          {new Date(entry.timestamp).toLocaleString()}
                        </span>
                      </div>
                      {entry.notes && <p className="mt-0.5 text-stone-600">{entry.notes}</p>}
                    </div>
                  ))
                )}
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}

function TextAreaField({
  label,
  value,
  disabled,
  onChange,
}: {
  label: string;
  value: string;
  disabled?: boolean;
  onChange: (next: string) => void;
}) {
  return (
    <div>
      <label className="block font-medium text-stone-700">{label}</label>
      <textarea
        rows={2}
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
        className="mt-1 w-full rounded border border-stone-300 bg-white px-2.5 py-1.5 text-xs text-stone-900 disabled:bg-stone-100"
      />
    </div>
  );
}

function ClassificationBadge({ classification }: { classification: StoryClassification }) {
  const styles: Record<StoryClassification, { label: string; cls: string }> = {
    fictional: {
      label: 'Fictional',
      cls: 'bg-purple-100 text-purple-900 border border-purple-200',
    },
    documented_real: {
      label: 'Documented Real',
      cls: 'bg-blue-100 text-blue-900 border border-blue-200',
    },
    inspired_by_real_events: {
      label: 'Inspired by Real Events',
      cls: 'bg-amber-100 text-amber-900 border border-amber-200',
    },
  };
  const item = styles[classification];
  return (
    <span className={`rounded px-2 py-0.5 text-[10px] font-semibold ${item.cls}`}>
      {item.label}
    </span>
  );
}

function WorkflowBadge({ status }: { status: StoryWorkflowStatus }) {
  const styles: Record<StoryWorkflowStatus, string> = {
    draft: 'bg-stone-200 text-stone-800',
    under_review: 'bg-blue-100 text-blue-900',
    approved: 'bg-emerald-100 text-emerald-900',
    archived: 'bg-red-100 text-red-900',
  };
  return (
    <span className={`inline-flex items-center gap-1 rounded px-2 py-0.5 text-[10px] font-semibold capitalize ${styles[status]}`}>
      <FileCheck2 className="h-3 w-3" />
      {status.replace(/_/g, ' ')}
    </span>
  );
}
