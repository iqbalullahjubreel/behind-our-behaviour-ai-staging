import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clapperboard,
  ClipboardCheck,
  Copy,
  Download,
  FileAudio,
  FileText,
  Film,
  Image as ImageIcon,
  Loader2,
  Play,
  RefreshCw,
  Send,
  ShieldCheck,
  Sparkles,
  Volume2,
  XCircle,
} from 'lucide-react';

type AspectRatio = '9:16' | '16:9' | '1:1';
type BgmPreset = 'suspense-drone' | 'mystery-pulse' | 'warm-drama' | 'calm-doc' | 'survival-tension';
type WatermarkPosition = 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right';
type PublishingPlatform = 'youtube' | 'tiktok' | 'instagram' | 'facebook' | 'x';
type StudioTab = 'script' | 'audio' | 'visuals' | 'render' | 'qc' | 'publishing';
type StoryPacing = 'slow-burn' | 'balanced' | 'fast-hook';
type StorytellingStyle =
  | 'faceless-thriller'
  | 'intimate-drama'
  | 'investigative-doc'
  | 'campfire-suspense'
  | 'twist-noir';
type ProductionStageState = 'draft_script' | 'storyboard_preview' | 'completed_narrated_video';
type ApprovalScope = 'storyboard_preview' | 'completed_production';

interface StoryConceptCard {
  id: string;
  title: string;
  hook: string;
  logline: string;
  genre: string;
  tone: string;
  emotional_core: string;
  central_conflict: string;
  twist_direction: string;
  ending_payoff: string;
  follow_up_opportunity: string;
  suggested_duration_seconds: number;
  classification: 'fictional' | 'documented_real' | 'inspired_by_real_events';
  provider_id: string;
  provider_name: string;
  is_ai_generated: boolean;
  generation_note: string;
}

interface VisualAssetLibraryItem {
  id: string;
  story_id: string;
  production_id: string | null;
  scene_number: number | null;
  title: string;
  mood: string;
  aspect_ratio: AspectRatio;
  mime_type: 'image/svg+xml' | 'image/png';
  asset_source: 'ai_generated' | 'local_illustration' | 'placeholder_card';
  is_ai_generated: boolean;
  character_appearance_snapshot: string;
}

interface StoryOption {
  id: string;
  title: string;
  genre: string;
  classification: string;
  workflow_status: string;
  script_production_eligible: boolean;
  content_revision: number;
  approved_revision: number | null;
  episodes?: Array<{ id: string; episode_number: number; title: string }>;
}

interface DialogueLine {
  speaker: string;
  character_id: string | null;
  line: string;
  emotion: string;
}

interface ScriptScene {
  scene_number: number;
  title: string;
  duration_seconds: number;
  location: string;
  camera_direction: string;
  mood: string;
  narration: string;
  dialogue: DialogueLine[];
  caption_text: string;
  visual_prompt: string;
  sfx_cue: string;
  character_ids: string[];
  source_reference_ids: string[];
}

interface ProductionPackage {
  id: string;
  story_id: string;
  story_title: string;
  story_classification: string;
  story_genre: string;
  episode_id: string | null;
  story_content_revision: number;
  aspect_ratio: AspectRatio;
  target_duration_seconds: number;
  production_stage_state?: ProductionStageState;
  disclosure_label: string;
  disclosure_text: string;
  script: {
    revision: number;
    title: string;
    hook: string;
    opening_beat: string;
    twist_or_revelation: string;
    ending_payoff: string;
    cliffhanger_or_cta: string;
    follow_up_opportunity?: string;
    emotional_progression?: string[];
    scenes: ScriptScene[];
    word_count: number;
    estimated_duration_seconds: number;
    provider: string;
    provider_name?: string;
    is_ai_generated?: boolean;
    fallback_used?: boolean;
    generation_note?: string;
    updated_at: string;
  };
  audio: {
    revision: number;
    narrator_voice: string;
    voice_settings?: {
      voiceId: string;
      gender: 'male' | 'female' | 'neutral';
      style: string;
      speed: number;
    };
    bgm_preset: BgmPreset;
    bgm_volume: number;
    ducking_level: number;
    total_duration_seconds: number;
    word_count: number;
    cue_sheet: Array<{
      id: string;
      scene_number: number;
      speaker: string;
      text: string;
      start_seconds: number;
      end_seconds: number;
      voice_profile: string;
      is_simulated: boolean;
    }>;
    scene_timings?: Array<{
      scene_number: number;
      start_seconds: number;
      end_seconds: number;
      duration_seconds: number;
      bytes: number;
      file_name: string;
    }>;
    ambient_wav_ready: boolean;
    ambient_wav_bytes: number;
    ambient_error: string | null;
    narration_status?: 'unavailable' | 'ready' | 'error';
    narration_audio_ready?: boolean;
    narration_audio_bytes?: number;
    narration_duration_seconds?: number;
    narration_provider_id?: string | null;
    narration_error?: string | null;
    is_actual_narration?: boolean;
    voiceover_status: string;
    is_simulated_voice: boolean;
    provider: string;
    generated_at: string;
  } | null;
  visuals: {
    revision: number;
    style_preset: string;
    aspect_ratio: AspectRatio;
    palette: { bgStart: string; bgEnd: string; accent: string; text: string };
    frames: Array<{
      scene_number: number;
      shot_type: string;
      aspect_ratio: AspectRatio;
      mood: string;
      visual_prompt: string;
      caption_text: string;
      camera_direction: string;
      location: string;
      accent_color: string;
      bg_start: string;
      bg_end: string;
      asset_id?: string;
      asset_source?: 'ai_generated' | 'local_illustration' | 'placeholder_card';
      mime_type?: 'image/svg+xml' | 'image/png';
      character_appearance_snapshot?: string;
      svg_ready: boolean;
      asset_kind: string;
      is_ai_generated: boolean;
    }>;
    is_ai_generated: boolean;
    fallback_used?: boolean;
    provider_error?: string | null;
    ai_generated_count?: number;
    fallback_count?: number;
    visual_source_summary?: 'ai_generated' | 'mixed' | 'local_illustration_fallback';
    provider: string;
    generated_at: string;
  } | null;
  render: {
    id: string;
    revision: number;
    status: string;
    encoding_mode: string;
    render_profile?: 'full_hd' | 'preview';
    video_file_generated: boolean;
    mp4_artifact_ready: boolean;
    mp4_size_bytes: number;
    mp4_duration_seconds: number;
    render_kind: 'storyboard_preview_mp4' | 'completed_narrated_mp4' | 'package_only';
    visual_assembly_mode: 'scene_image_sequence' | 'scene_svg_sequence' | 'placeholder_card' | 'none';
    scene_frames_assembled: number;
    subtitles_burned_in: boolean;
    narration_mixed_in?: boolean;
    has_audio_stream?: boolean;
    motion_applied?: boolean;
    transitions_applied?: boolean;
    verified_mp4?: boolean;
    verified_width?: number | null;
    verified_height?: number | null;
    video_codec?: string | null;
    audio_codec?: string | null;
    transition_style?: 'cut' | 'fade';
    is_ai_generated_video: boolean;
    resolution: string;
    fps: number;
    codec: string;
    voiceover_track_status: string;
    subtitles_generated: boolean;
    subtitle_cue_count: number;
    max_subtitle_cps: number;
    srt_content: string;
    vtt_content: string;
    watermark: {
      enabled: boolean;
      text: string;
      position: WatermarkPosition;
      opacity: number;
    };
    ffmpeg_recipe: string;
    error_message: string | null;
    rendered_at: string | null;
  };
  qc: {
    overall_status: 'pass' | 'pass_with_warnings' | 'fail';
    score: number;
    checks: Array<{
      id: string;
      label: string;
      status: 'pass' | 'warn' | 'fail';
      blocking: boolean;
      message: string;
    }>;
    blocking_failures: string[];
    warnings: string[];
    checked_at: string;
  } | null;
  production_readiness?: {
    is_production_ready: boolean;
    readiness_status: 'production_ready' | 'preview_only' | 'blocked';
    blockers: string[];
    warnings: string[];
    checked_at: string;
  };
  approval: {
    status: 'pending' | 'approved' | 'rejected' | 'invalidated';
    approval_scope?: ApprovalScope | null;
    approved_script_revision: number | null;
    approved_render_id: string | null;
    approved_by: { userId: string; role: string } | null;
    approved_at: string | null;
    notes: string | null;
    invalidation_reason: string | null;
    history: Array<{
      id: string;
      from_status: string;
      to_status: string;
      notes: string | null;
      actor: { userId: string; role: string };
      script_revision: number;
      render_id: string | null;
      timestamp: string;
    }>;
  };
  updated_at: string;
}

interface AdapterStatus {
  id: string;
  name: string;
  mode: string;
  credentialsConfigured: boolean;
  missingEnvVars: string[];
  description: string;
}

interface PublishRecord {
  id: string;
  production_id: string;
  platform: PublishingPlatform;
  mode: string;
  status: string;
  is_live_published: boolean;
  simulated: boolean;
  published_url: string | null;
  attempt_count: number;
  last_error: string | null;
  manual_kit: {
    title: string;
    caption: string;
    hashtags: string[];
    disclosure_line: string;
    aspect_ratio: string;
    character_limit: number;
    checklist: string[];
  };
  updated_at: string;
}

interface ProductionStudioPanelProps {
  canWrite: boolean;
  canApprove: boolean;
  canPublish: boolean;
  apiFetch: (input: string, init?: RequestInit) => Promise<Response>;
  onNotice: (message: string, tone?: 'success' | 'warning') => void;
  onError: (message: string) => void;
  onWorkflowQueued?: () => void;
}

const BGM_OPTIONS: Array<{ id: BgmPreset; label: string }> = [
  { id: 'suspense-drone', label: 'Suspense Drone' },
  { id: 'mystery-pulse', label: 'Mystery Pulse' },
  { id: 'warm-drama', label: 'Warm Drama' },
  { id: 'calm-doc', label: 'Calm Documentary' },
  { id: 'survival-tension', label: 'Survival Tension' },
];

const PLATFORMS: Array<{ id: PublishingPlatform; label: string; limit: string }> = [
  { id: 'youtube', label: 'YouTube', limit: '100-char title' },
  { id: 'tiktok', label: 'TikTok', limit: '2,200 chars' },
  { id: 'instagram', label: 'Instagram', limit: '2,200 chars' },
  { id: 'facebook', label: 'Facebook', limit: '5,000 chars' },
  { id: 'x', label: 'X', limit: '280 chars' },
];

const CREATIVE_GENRES = [
  'mystery',
  'suspense',
  'psychological-thriller',
  'human-drama',
  'betrayal',
  'ambition',
  'jealousy',
  'friendship',
  'family-secrets',
  'survival',
  'emotional',
  'documented-real-life',
  'inspired-by-real-events',
  'original-fiction',
];

export function ProductionStudioPanel({
  canWrite,
  canApprove,
  canPublish,
  apiFetch,
  onNotice,
  onError,
  onWorkflowQueued,
}: ProductionStudioPanelProps) {
  const [activeTab, setActiveTab] = useState<StudioTab>('script');
  const [stories, setStories] = useState<StoryOption[]>([]);
  const [productions, setProductions] = useState<ProductionPackage[]>([]);
  const [selectedStoryId, setSelectedStoryId] = useState('');
  const [selectedEpisodeId, setSelectedEpisodeId] = useState('');
  const [selectedProdId, setSelectedProdId] = useState('');
  const [aspectRatio, setAspectRatio] = useState<AspectRatio>('9:16');
  const [bgmPreset, setBgmPreset] = useState<BgmPreset>('suspense-drone');
  const [narratorVoice, setNarratorVoice] = useState('warm-baritone-narrator');
  const [bgmVolume, setBgmVolume] = useState(0.35);
  const [duckingLevel, setDuckingLevel] = useState(0.2);

  const [wmEnabled, setWmEnabled] = useState(true);
  const [wmText, setWmText] = useState('Behind Our Behaviour');
  const [wmPos, setWmPos] = useState<WatermarkPosition>('bottom-right');
  const [wmOpacity, setWmOpacity] = useState(0.72);
  const [renderTransition, setRenderTransition] = useState<'cut' | 'fade'>('fade');
  const [renderProfile, setRenderProfile] = useState<'full_hd' | 'preview'>('full_hd');
  const [enableMotion, setEnableMotion] = useState(true);
  const [providerAvailability, setProviderAvailability] = useState<{
    tts?: { configured: boolean; providerName: string; defaultVoice: string; missingEnvVars: string[]; note: string };
    imageGen?: { configured: boolean; providerName: string; isAiProvider: boolean; missingEnvVars: string[]; note: string };
  } | null>(null);

  // Creative Concept Lab state
  const [conceptLabOpen, setConceptLabOpen] = useState(false);
  const [conceptTopic, setConceptTopic] = useState('');
  const [conceptGenre, setConceptGenre] = useState('mystery');
  const [conceptTone, setConceptTone] = useState('tense');
  const [conceptPacing, setConceptPacing] = useState<StoryPacing>('balanced');
  const [conceptStyle, setConceptStyle] = useState<StorytellingStyle>('faceless-thriller');
  const [conceptDuration, setConceptDuration] = useState(45);
  const [concepts, setConcepts] = useState<StoryConceptCard[]>([]);
  const [conceptMeta, setConceptMeta] = useState<{
    providerName: string;
    isAi: boolean;
    fallbackUsed: boolean;
    providerError: string | null;
  } | null>(null);

  // Voice narration settings (calm, deep male default)
  const [voiceGender, setVoiceGender] = useState<'male' | 'female' | 'neutral'>('male');
  const [voiceId, setVoiceId] = useState('onyx');
  const [voiceSpeed, setVoiceSpeed] = useState(0.95);

  // Reusable asset library state
  const [libraryAssets, setLibraryAssets] = useState<VisualAssetLibraryItem[]>([]);
  const [assetBlobUrls, setAssetBlobUrls] = useState<Record<string, string>>({});
  const assetBlobUrlsRef = useRef<Record<string, string>>({});
  const [assignChoiceByScene, setAssignChoiceByScene] = useState<Record<number, string>>({});

  const [approvalNotes, setApprovalNotes] = useState('');
  const [adapters, setAdapters] = useState<Record<PublishingPlatform, AdapterStatus> | null>(null);
  const [publishRecords, setPublishRecords] = useState<PublishRecord[]>([]);
  const [confirmUrlByRecord, setConfirmUrlByRecord] = useState<Record<string, string>>({});

  const [draftTitle, setDraftTitle] = useState('');
  const [draftHook, setDraftHook] = useState('');
  const [draftScenes, setDraftScenes] = useState<ScriptScene[]>([]);

  const [loading, setLoading] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [videoBlobUrl, setVideoBlobUrl] = useState<string | null>(null);
  const [audioBlobUrl, setAudioBlobUrl] = useState<string | null>(null);
  const [narrationBlobUrl, setNarrationBlobUrl] = useState<string | null>(null);
  const [speakingPreview, setSpeakingPreview] = useState(false);
  const videoUrlRef = useRef<string | null>(null);
  const audioUrlRef = useRef<string | null>(null);
  const narrationUrlRef = useRef<string | null>(null);

  const activeProduction = useMemo(
    () => productions.find((p) => p.id === selectedProdId) ?? productions[0] ?? null,
    [productions, selectedProdId],
  );

  const selectedStory = useMemo(
    () => stories.find((s) => s.id === selectedStoryId) ?? null,
    [stories, selectedStoryId],
  );

  const revokeUrl = (ref: React.MutableRefObject<string | null>, setter: (v: string | null) => void) => {
    if (ref.current) {
      URL.revokeObjectURL(ref.current);
      ref.current = null;
    }
    setter(null);
  };

  useEffect(() => {
    return () => {
      if (videoUrlRef.current) URL.revokeObjectURL(videoUrlRef.current);
      if (audioUrlRef.current) URL.revokeObjectURL(audioUrlRef.current);
      if (narrationUrlRef.current) URL.revokeObjectURL(narrationUrlRef.current);
      Object.values(assetBlobUrlsRef.current).forEach((u) => URL.revokeObjectURL(u));
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
    };
  }, []);

  const syncDraftFromProduction = useCallback((prod: ProductionPackage | null) => {
    if (!prod) {
      setDraftTitle('');
      setDraftHook('');
      setDraftScenes([]);
      return;
    }
    setDraftTitle(prod.script.title);
    setDraftHook(prod.script.hook);
    setDraftScenes(prod.script.scenes.map((s) => ({ ...s, dialogue: s.dialogue.map((d) => ({ ...d })) })));
    setAspectRatio(prod.aspect_ratio);
    setWmEnabled(prod.render.watermark.enabled);
    setWmText(prod.render.watermark.text);
    setWmPos(prod.render.watermark.position);
    setWmOpacity(prod.render.watermark.opacity);
    if (prod.audio) {
      setBgmPreset(prod.audio.bgm_preset);
      setNarratorVoice(prod.audio.narrator_voice);
      setBgmVolume(prod.audio.bgm_volume);
      setDuckingLevel(prod.audio.ducking_level);
    }
  }, []);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [storiesRes, prodsRes, pubRes, assetsRes, creativeRes] = await Promise.all([
        apiFetch('/api/stories'),
        apiFetch('/api/productions'),
        apiFetch('/api/publishing'),
        apiFetch('/api/assets'),
        apiFetch('/api/creative/options'),
      ]);
      const [storiesData, prodsData, pubData, assetsData, creativeData] = await Promise.all([
        storiesRes.json(),
        prodsRes.json(),
        pubRes.json(),
        assetsRes.json(),
        creativeRes.json(),
      ]);

      if (storiesRes.ok && Array.isArray(storiesData.stories)) {
        const list: StoryOption[] = storiesData.stories;
        setStories(list);
        setSelectedStoryId((prev) => {
          if (prev && list.some((s) => s.id === prev)) return prev;
          const eligible = list.find((s) => s.script_production_eligible);
          return eligible?.id ?? list[0]?.id ?? '';
        });
      }
      if (prodsRes.ok && Array.isArray(prodsData.productions)) {
        const list: ProductionPackage[] = prodsData.productions;
        setProductions(list);
        setSelectedProdId((prev) => {
          if (prev && list.some((p) => p.id === prev)) return prev;
          return list[0]?.id ?? '';
        });
      }
      if (pubRes.ok) {
        setAdapters(pubData.adapters ?? null);
        setPublishRecords(Array.isArray(pubData.records) ? pubData.records : []);
      }
      if (assetsRes.ok && Array.isArray(assetsData.assets)) {
        setLibraryAssets(assetsData.assets);
      }
      if (creativeRes.ok && creativeData.providerAvailability) {
        setProviderAvailability(creativeData.providerAvailability);
      }
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to load Production Studio data.');
    } finally {
      setLoading(false);
    }
  }, [apiFetch, onError]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  useEffect(() => {
    syncDraftFromProduction(activeProduction);
  }, [activeProduction?.id, activeProduction?.script.revision, syncDraftFromProduction]);

  const loadMediaPreview = useCallback(
    async (kind: 'video' | 'audio' | 'narration', prod: ProductionPackage | null) => {
      if (!prod) return;
      const endpoint =
        kind === 'video'
          ? `/api/productions/${encodeURIComponent(prod.id)}/media/video.mp4`
          : kind === 'narration'
            ? `/api/productions/${encodeURIComponent(prod.id)}/media/narration.mp3`
            : `/api/productions/${encodeURIComponent(prod.id)}/media/ambient.wav`;
      try {
        const res = await apiFetch(endpoint);
        if (!res.ok) return;
        const blob = await res.blob();
        const url = URL.createObjectURL(blob);
        if (kind === 'video') {
          revokeUrl(videoUrlRef, setVideoBlobUrl);
          videoUrlRef.current = url;
          setVideoBlobUrl(url);
        } else if (kind === 'narration') {
          revokeUrl(narrationUrlRef, setNarrationBlobUrl);
          narrationUrlRef.current = url;
          setNarrationBlobUrl(url);
        } else {
          revokeUrl(audioUrlRef, setAudioBlobUrl);
          audioUrlRef.current = url;
          setAudioBlobUrl(url);
        }
      } catch {
        // Ignore preview fetch errors; user can retry manually
      }
    },
    [apiFetch],
  );

  useEffect(() => {
    if (activeProduction?.render.mp4_artifact_ready) {
      void loadMediaPreview('video', activeProduction);
    } else {
      revokeUrl(videoUrlRef, setVideoBlobUrl);
    }
    if (activeProduction?.audio?.ambient_wav_ready) {
      void loadMediaPreview('audio', activeProduction);
    } else {
      revokeUrl(audioUrlRef, setAudioBlobUrl);
    }
    if (activeProduction?.audio?.narration_audio_ready) {
      void loadMediaPreview('narration', activeProduction);
    } else {
      revokeUrl(narrationUrlRef, setNarrationBlobUrl);
    }
  }, [
    activeProduction?.id,
    activeProduction?.render.id,
    activeProduction?.render.mp4_artifact_ready,
    activeProduction?.audio?.revision,
    activeProduction?.audio?.ambient_wav_ready,
    activeProduction?.audio?.narration_audio_ready,
    loadMediaPreview,
  ]);

  // Fetch authenticated image blobs for scene library assets (never raw inline SVG HTML)
  useEffect(() => {
    const frames = activeProduction?.visuals?.frames ?? [];
    const missingIds = frames
      .map((f) => f.asset_id)
      .filter((id): id is string => Boolean(id) && !assetBlobUrlsRef.current[id!]);
    if (missingIds.length === 0) return;

    let cancelled = false;
    void (async () => {
      const additions: Record<string, string> = {};
      await Promise.all(
        missingIds.map(async (assetId) => {
          try {
            const res = await apiFetch(`/api/assets/${encodeURIComponent(assetId)}/file`);
            if (!res.ok) return;
            const blob = await res.blob();
            if (!cancelled) {
              additions[assetId] = URL.createObjectURL(blob);
            }
          } catch {
            // Keep placeholder fallback
          }
        }),
      );
      if (!cancelled && Object.keys(additions).length > 0) {
        assetBlobUrlsRef.current = { ...assetBlobUrlsRef.current, ...additions };
        setAssetBlobUrls((prev) => ({ ...prev, ...additions }));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [activeProduction?.visuals?.revision, activeProduction?.id, apiFetch]);

  function replaceProduction(updated: ProductionPackage) {
    setProductions((prev) => {
      const exists = prev.some((p) => p.id === updated.id);
      if (!exists) return [updated, ...prev];
      return prev.map((p) => (p.id === updated.id ? updated : p));
    });
    setSelectedProdId(updated.id);
  }

  async function downloadAuthenticatedAsset(url: string, filename: string) {
    try {
      const res = await apiFetch(url);
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.error || `Failed to download ${filename}`);
      }
      const blob = await res.blob();
      const objUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = objUrl;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(objUrl), 2000);
      onNotice(`Downloaded ${filename}.`);
    } catch (err) {
      onError(err instanceof Error ? err.message : `Download failed for ${filename}.`);
    }
  }

  async function handleCopyText(text: string, label: string) {
    try {
      await navigator.clipboard.writeText(text);
      onNotice(`Copied ${label} to clipboard.`);
    } catch {
      onError(`Could not copy ${label}; select and copy manually.`);
    }
  }

  async function handleGenerateConcepts(e: FormEvent) {
    e.preventDefault();
    if (!conceptTopic.trim()) return;
    setBusyAction('concepts');
    try {
      const res = await apiFetch('/api/creative/concepts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          topic: conceptTopic.trim(),
          genre: conceptGenre,
          tone: conceptTone,
          pacing: conceptPacing,
          style: conceptStyle,
          targetDurationSeconds: conceptDuration,
          aspectRatio,
          classification:
            conceptGenre === 'documented-real-life'
              ? 'documented_real'
              : conceptGenre === 'inspired-by-real-events'
                ? 'inspired_by_real_events'
                : 'fictional',
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Concept generation failed.');
      setConcepts(Array.isArray(data.concepts) ? data.concepts : []);
      setConceptMeta({
        providerName: data.provider_name || 'Local Deterministic Story Engine',
        isAi: Boolean(data.is_ai_generated),
        fallbackUsed: Boolean(data.fallback_used),
        providerError: data.provider_error ?? null,
      });
      onNotice(
        `Generated ${data.concepts?.length ?? 0} story concept(s) via ${data.provider_name}.`,
        data.fallback_used ? 'warning' : 'success',
      );
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to generate concepts.');
    } finally {
      setBusyAction(null);
    }
  }

  async function handleCreateStoryFromConcept(concept: StoryConceptCard) {
    setBusyAction(`concept-create-${concept.id}`);
    try {
      const res = await apiFetch('/api/stories', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: concept.title,
          description: concept.logline,
          genre: concept.genre,
          classification: concept.classification,
          structureType: 'standalone',
          targetDurationSeconds: concept.suggested_duration_seconds,
          brief: {
            premise: concept.logline,
            opening_hook: concept.hook,
            central_conflict: concept.central_conflict,
            major_revelations_or_twists: concept.twist_direction,
            ending_and_payoff: concept.ending_payoff,
            unresolved_questions_or_cliffhangers: concept.follow_up_opportunity,
          },
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to create story draft.');
      setStories((prev) => [data, ...prev]);
      setSelectedStoryId(data.id);
      onNotice(`Created draft story "${data.title}". Review & approve it in Story Studio to unlock production.`);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to create story from concept.');
    } finally {
      setBusyAction(null);
    }
  }

  async function handleRunFullPipeline(mode: 'sync' | 'async' | 'script_only') {
    if (!selectedStoryId) {
      onError('Select a story first.');
      return;
    }
    setBusyAction(mode);
    try {
      if (mode === 'async') {
        const res = await apiFetch('/api/workflows/runs', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'production_pipeline',
            targetId: selectedStoryId,
            options: {
              episodeId: selectedEpisodeId || null,
              aspectRatio,
              bgmPreset,
              watermarkText: wmText,
              watermarkPosition: wmPos,
              tone: conceptTone,
              pacing: conceptPacing,
              style: conceptStyle,
            },
          }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Failed to enqueue production workflow.');
        onNotice(
          `Queued async production pipeline run #${String(data.id).slice(0, 8)}. Monitor progress in Analytics & Ops.`,
        );
        onWorkflowQueued?.();
        return;
      }

      const endpoint = mode === 'sync' ? '/api/productions/pipeline' : '/api/productions';
      const res = await apiFetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          storyId: selectedStoryId,
          episodeId: selectedEpisodeId || null,
          aspectRatio,
          bgmPreset,
          watermarkText: wmText,
          watermarkPosition: wmPos,
          tone: conceptTone,
          pacing: conceptPacing,
          style: conceptStyle,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to run production stage.');
      replaceProduction(data);
      void loadData();
      onNotice(
        mode === 'sync'
          ? `Pipeline complete (Script → Audio → Visuals → Preview MP4 → QC). Stopped at Human Approval Gate.`
          : `Created script production package (${data.script.scenes.length} scenes).`,
        data.qc?.overall_status === 'fail' ? 'warning' : 'success',
      );
      if (mode === 'sync') setActiveTab('render');
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Production action failed.');
    } finally {
      setBusyAction(null);
    }
  }

  async function handleSaveScript(e: FormEvent) {
    e.preventDefault();
    if (!activeProduction) return;
    setBusyAction('save-script');
    try {
      const res = await apiFetch(`/api/productions/${encodeURIComponent(activeProduction.id)}/script`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: draftTitle,
          hook: draftHook,
          scenes: draftScenes,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to save script.');
      replaceProduction(data);
      onNotice(`Saved script revision v${data.script.revision} and synced SRT/VTT subtitles.`);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to save script.');
    } finally {
      setBusyAction(null);
    }
  }

  async function handleGenerateAudio() {
    if (!activeProduction) return;
    setBusyAction('audio');
    try {
      const res = await apiFetch(`/api/productions/${encodeURIComponent(activeProduction.id)}/audio`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ narratorVoice, bgmPreset, bgmVolume, duckingLevel }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Audio generation failed.');
      replaceProduction(data);
      onNotice(
        data.audio?.ambient_wav_ready
          ? `Synthesized real ambient WAV (${Math.round(data.audio.ambient_wav_bytes / 1024)} KB) + mock voice cue sheet.`
          : `Built mock voice cue sheet (ambient WAV unavailable).`,
        data.audio?.ambient_wav_ready ? 'success' : 'warning',
      );
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Audio generation failed.');
    } finally {
      setBusyAction(null);
    }
  }

  function handleBrowserSpeechPreview() {
    if (typeof window === 'undefined' || !('speechSynthesis' in window) || !activeProduction) {
      onError('Browser speech synthesis preview is unavailable in this browser.');
      return;
    }
    if (speakingPreview) {
      window.speechSynthesis.cancel();
      setSpeakingPreview(false);
      return;
    }
    const text = activeProduction.script.scenes
      .map((s) => `${s.narration} ${s.dialogue.map((d) => `${d.speaker}: ${d.line}`).join(' ')}`)
      .join(' ');
    const utter = new SpeechSynthesisUtterance(text);
    utter.onend = () => setSpeakingPreview(false);
    utter.onerror = () => setSpeakingPreview(false);
    window.speechSynthesis.cancel();
    setSpeakingPreview(true);
    window.speechSynthesis.speak(utter);
  }

  async function handleSynthesizeNarration() {
    if (!activeProduction) return;
    setBusyAction('narration');
    try {
      const res = await apiFetch(`/api/productions/${encodeURIComponent(activeProduction.id)}/narration`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          voiceSettings: {
            voiceId: voiceId.trim() || 'onyx',
            gender: voiceGender,
            style: 'calm-deep-narrator',
            speed: voiceSpeed,
          },
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Narration synthesis failed.');
      replaceProduction(data);
      onNotice(
        data.audio?.narration_audio_ready
          ? `Synthesized real narration audio (${data.audio.narration_duration_seconds}s) via ${data.audio.narration_provider_id}.`
          : `Narration unavailable: ${data.audio?.narration_error || 'No TTS provider key configured.'}`,
        data.audio?.narration_audio_ready ? 'success' : 'warning',
      );
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Narration synthesis failed.');
    } finally {
      setBusyAction(null);
    }
  }

  async function handleAssignLibraryAsset(sceneNumber: number) {
    if (!activeProduction) return;
    const assetId = assignChoiceByScene[sceneNumber];
    if (!assetId) {
      onError('Pick a library asset first.');
      return;
    }
    setBusyAction(`assign-${sceneNumber}`);
    try {
      const res = await apiFetch(`/api/productions/${encodeURIComponent(activeProduction.id)}/visuals/assign`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sceneNumber, assetId }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to assign asset.');
      replaceProduction(data);
      onNotice(`Assigned library asset to Scene ${sceneNumber} and re-ran QC.`);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Asset assignment failed.');
    } finally {
      setBusyAction(null);
    }
  }

  async function handleComposeFullVideo() {
    if (!activeProduction) return;
    setBusyAction('compose');
    try {
      const res = await apiFetch(`/api/productions/${encodeURIComponent(activeProduction.id)}/compose`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          aspectRatio,
          renderProfile,
          transition: renderTransition,
          enableMotion,
          watermarkEnabled: wmEnabled,
          watermarkText: wmText,
          watermarkPosition: wmPos,
          watermarkOpacity: wmOpacity,
          voiceSettings: {
            voiceId: voiceId.trim() || 'onyx',
            gender: voiceGender,
            style: 'calm-deep-narrator',
            speed: voiceSpeed,
          },
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Full composition failed.');
      replaceProduction(data);
      onNotice(
        data.production_stage_state === 'completed_narrated_video'
          ? `Composed completed narrated video (${data.render.resolution}, ${data.render.mp4_duration_seconds}s) and ran QC.`
          : `Composed storyboard preview MP4 (${data.render.resolution}; ${data.render.narration_mixed_in ? 'below Full HD or missing requirements' : 'no real TTS narration available'}).`,
        data.production_stage_state === 'completed_narrated_video' ? 'success' : 'warning',
      );
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Full composition failed.');
    } finally {
      setBusyAction(null);
    }
  }

  async function handleGenerateVisuals() {
    if (!activeProduction) return;
    setBusyAction('visuals');
    try {
      const res = await apiFetch(`/api/productions/${encodeURIComponent(activeProduction.id)}/visuals`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ aspectRatio }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Storyboard generation failed.');
      replaceProduction(data);
      void loadData();
      const aiCount = Number(data.visuals?.ai_generated_count ?? 0);
      const fbCount = Number(data.visuals?.fallback_count ?? 0);
      const isFallback = Boolean(data.visuals?.fallback_used || fbCount > 0);
      onNotice(
        aiCount === data.visuals.frames.length && data.visuals.frames.length > 0
          ? `Generated ${aiCount} AI scene PNG image(s) (${aspectRatio}) and saved them to the Asset Library.`
          : `Generated ${aiCount} AI PNG / ${fbCount} local SVG fallback illustration(s) (${aspectRatio}).`,
        isFallback ? 'warning' : 'success',
      );
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Storyboard generation failed.');
    } finally {
      setBusyAction(null);
    }
  }

  async function handleRenderVideo() {
    if (!activeProduction) return;
    setBusyAction('render');
    try {
      const res = await apiFetch(`/api/productions/${encodeURIComponent(activeProduction.id)}/render`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          aspectRatio,
          renderProfile,
          transition: renderTransition,
          enableMotion,
          watermarkEnabled: wmEnabled,
          watermarkText: wmText,
          watermarkPosition: wmPos,
          watermarkOpacity: wmOpacity,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Video render failed.');
      replaceProduction(data);
      onNotice(
        data.render.mp4_artifact_ready
          ? `Rendered real playable MP4 (${Math.round(data.render.mp4_size_bytes / 1024)} KB, ${data.render.resolution}) and executed QC.`
          : `Render package created (mode: ${data.render.encoding_mode}).`,
        data.render.status === 'failed' ? 'warning' : 'success',
      );
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Video render failed.');
    } finally {
      setBusyAction(null);
    }
  }

  async function handleRunQc() {
    if (!activeProduction) return;
    setBusyAction('qc');
    try {
      const res = await apiFetch(`/api/productions/${encodeURIComponent(activeProduction.id)}/qc`, {
        method: 'POST',
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'QC run failed.');
      replaceProduction(data);
      onNotice(
        `QC complete: ${data.qc.overall_status.toUpperCase()} (${data.qc.score}/100).`,
        data.qc.overall_status === 'fail' ? 'warning' : 'success',
      );
    } catch (err) {
      onError(err instanceof Error ? err.message : 'QC run failed.');
    } finally {
      setBusyAction(null);
    }
  }

  async function handleReviewApproval(
    status: 'approved' | 'rejected' | 'pending',
    scope: ApprovalScope = 'storyboard_preview',
  ) {
    if (!activeProduction) return;
    setBusyAction(`approval-${status}-${scope}`);
    try {
      const res = await apiFetch(`/api/productions/${encodeURIComponent(activeProduction.id)}/approval`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status, scope, notes: approvalNotes }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Approval update failed.');
      replaceProduction(data);
      setApprovalNotes('');
      onNotice(
        status === 'approved'
          ? `Production approved (${scope.replace(/_/g, ' ')}).`
          : `Production status updated to "${status}".`,
        status === 'rejected' ? 'warning' : 'success',
      );
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Approval update failed.');
    } finally {
      setBusyAction(null);
    }
  }

  async function handleCreatePublish(
    platform: PublishingPlatform,
    mode: 'manual_upload' | 'auto_api',
    dryRun = false,
  ) {
    if (!activeProduction) return;
    setBusyAction(`pub-${platform}-${mode}`);
    try {
      const res = await apiFetch('/api/publishing', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          productionId: activeProduction.id,
          platform,
          mode,
          dryRun,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Publishing action failed.');
      setPublishRecords((prev) => [data, ...prev]);
      onNotice(
        data.status === 'manual_required'
          ? `${platform.toUpperCase()}: credentials missing — prepared manual-upload fallback kit (not published live).`
          : data.status === 'simulated_dry_run'
            ? `${platform.toUpperCase()}: simulated dry-run recorded (not published live).`
            : `${platform.toUpperCase()}: manual-upload kit ready.`,
        data.status === 'manual_required' ? 'warning' : 'success',
      );
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Publishing action failed.');
    } finally {
      setBusyAction(null);
    }
  }

  async function handleConfirmManualUpload(recordId: string) {
    const publishedUrl = (confirmUrlByRecord[recordId] ?? '').trim();
    if (!publishedUrl) {
      onError('Enter the live HTTPS URL where you uploaded the video.');
      return;
    }
    setBusyAction(`confirm-${recordId}`);
    try {
      const res = await apiFetch(`/api/publishing/${encodeURIComponent(recordId)}/confirm`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ publishedUrl }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to confirm upload URL.');
      setPublishRecords((prev) => prev.map((r) => (r.id === recordId ? data : r)));
      onNotice(`Confirmed manual publication on ${data.platform.toUpperCase()}.`);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to confirm upload URL.');
    } finally {
      setBusyAction(null);
    }
  }

  async function handleRetryPublish(recordId: string) {
    setBusyAction(`retry-${recordId}`);
    try {
      const res = await apiFetch(`/api/publishing/${encodeURIComponent(recordId)}/retry`, {
        method: 'POST',
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to retry publish.');
      setPublishRecords((prev) => prev.map((r) => (r.id === recordId ? data : r)));
      onNotice(`Retried ${data.platform.toUpperCase()} (attempt ${data.attempt_count}: ${data.status}).`);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to retry publish.');
    } finally {
      setBusyAction(null);
    }
  }

  const productionPublishRecords = useMemo(
    () =>
      activeProduction
        ? publishRecords.filter((r) => r.production_id === activeProduction.id)
        : [],
    [publishRecords, activeProduction],
  );

  const tabs: Array<{ id: StudioTab; label: string; icon: React.ReactNode }> = [
    { id: 'script', label: '4. Script', icon: <FileText className="h-3.5 w-3.5" /> },
    { id: 'audio', label: '5. Audio', icon: <FileAudio className="h-3.5 w-3.5" /> },
    { id: 'visuals', label: '6. Visuals', icon: <ImageIcon className="h-3.5 w-3.5" /> },
    { id: 'render', label: '7. Render', icon: <Film className="h-3.5 w-3.5" /> },
    { id: 'qc', label: '8–9. QC & Approval', icon: <ClipboardCheck className="h-3.5 w-3.5" /> },
    { id: 'publishing', label: '10. Publish', icon: <Send className="h-3.5 w-3.5" /> },
  ];

  return (
    <section className="rounded-lg border border-stone-200 bg-white">
      <div className="flex flex-col gap-3 border-b border-stone-200 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-2">
          <Clapperboard className="h-4 w-4 text-stone-800" />
          <div>
            <h2 className="text-sm font-semibold text-stone-900">
              Production Studio (Stages 4–10)
            </h2>
            <p className="text-xs text-stone-500">
              Scripts, ambient WAV audio, SVG storyboards, FFmpeg storyboard preview renders, QC, human approval, and publishing kits.
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
          <button
            type="button"
            onClick={() => setConceptLabOpen((v) => !v)}
            className="inline-flex items-center gap-1.5 rounded border border-stone-300 bg-stone-50 px-2.5 py-1.5 text-xs font-medium text-stone-800 hover:bg-stone-100"
          >
            <Sparkles className="h-3.5 w-3.5" />
            {conceptLabOpen ? 'Hide Concept Lab' : 'Creative Concept Lab'}
          </button>
          <button
            type="button"
            onClick={() => void loadData()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 rounded border border-stone-300 px-2.5 py-1.5 text-xs font-medium text-stone-700 hover:bg-stone-100 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>
      </div>

      {/* Collapsible Creative Concept Lab */}
      {conceptLabOpen && (
        <div className="border-b border-stone-200 bg-white p-4 space-y-3">
          <form onSubmit={handleGenerateConcepts} className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold text-stone-900">
                Creative Concept Lab — Develop Faceless Short-Form Story Ideas
              </span>
              {conceptMeta && (
                <span
                  className={`rounded px-2 py-0.5 text-[10px] font-semibold ${
                    conceptMeta.isAi
                      ? 'bg-blue-100 text-blue-900'
                      : 'bg-amber-100 text-amber-900'
                  }`}
                >
                  {conceptMeta.isAi
                    ? `AI LLM: ${conceptMeta.providerName}`
                    : `LOCAL DETERMINISTIC • NOT AI${conceptMeta.fallbackUsed ? ' (fallback)' : ''}`}
                </span>
              )}
            </div>
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-6">
              <input
                type="text"
                required
                value={conceptTopic}
                onChange={(e) => setConceptTopic(e.target.value)}
                placeholder="Topic or premise (e.g., a friend stealing credit for a secret letter)"
                className="sm:col-span-2 lg:col-span-2 rounded border border-stone-300 px-2.5 py-1.5 text-xs"
              />
              <select
                value={conceptGenre}
                onChange={(e) => setConceptGenre(e.target.value)}
                className="rounded border border-stone-300 bg-white px-2 py-1.5 text-xs"
              >
                {CREATIVE_GENRES.map((g) => (
                  <option key={g} value={g}>
                    {g.replace(/-/g, ' ')}
                  </option>
                ))}
              </select>
              <select
                value={conceptTone}
                onChange={(e) => setConceptTone(e.target.value)}
                className="rounded border border-stone-300 bg-white px-2 py-1.5 text-xs"
              >
                {['tense', 'cinematic', 'intimate', 'haunting', 'reflective', 'sharp', 'ominous', 'bittersweet'].map((t) => (
                  <option key={t} value={t}>
                    tone: {t}
                  </option>
                ))}
              </select>
              <select
                value={conceptPacing}
                onChange={(e) => setConceptPacing(e.target.value as StoryPacing)}
                className="rounded border border-stone-300 bg-white px-2 py-1.5 text-xs"
              >
                <option value="fast-hook">Fast Hook</option>
                <option value="balanced">Balanced</option>
                <option value="slow-burn">Slow Burn</option>
              </select>
              <select
                value={conceptDuration}
                onChange={(e) => setConceptDuration(Number(e.target.value))}
                className="rounded border border-stone-300 bg-white px-2 py-1.5 text-xs"
              >
                {[20, 30, 45, 60, 90, 120].map((d) => (
                  <option key={d} value={d}>
                    {d}s target
                  </option>
                ))}
              </select>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={conceptStyle}
                onChange={(e) => setConceptStyle(e.target.value as StorytellingStyle)}
                className="rounded border border-stone-300 bg-white px-2 py-1.5 text-xs"
              >
                <option value="faceless-thriller">Style: Faceless Thriller</option>
                <option value="intimate-drama">Style: Intimate Drama</option>
                <option value="investigative-doc">Style: Investigative Doc</option>
                <option value="campfire-suspense">Style: Campfire Suspense</option>
                <option value="twist-noir">Style: Twist Noir</option>
              </select>
              <button
                type="submit"
                disabled={!canWrite || busyAction !== null || !conceptTopic.trim()}
                className="inline-flex items-center gap-1.5 rounded bg-stone-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-stone-800 disabled:opacity-50"
              >
                {busyAction === 'concepts' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
                Generate 3 Story Concepts
              </button>
            </div>
          </form>

          {conceptMeta?.providerError && (
            <div className="rounded border border-amber-200 bg-amber-50 px-3 py-1.5 text-[11px] text-amber-950">
              Provider fallback note: {conceptMeta.providerError}
            </div>
          )}

          {concepts.length > 0 && (
            <div className="grid gap-3 md:grid-cols-3">
              {concepts.map((c) => (
                <div key={c.id} className="flex flex-col justify-between rounded-md border border-stone-200 bg-stone-50 p-3 text-xs space-y-2">
                  <div className="space-y-1">
                    <div className="flex items-start justify-between gap-2">
                      <h4 className="font-semibold text-stone-900">{c.title}</h4>
                      <span className="shrink-0 rounded bg-stone-200 px-1.5 py-0.5 text-[10px] font-medium text-stone-700">
                        {c.suggested_duration_seconds}s
                      </span>
                    </div>
                    <p className="italic text-stone-800">&ldquo;{c.hook}&rdquo;</p>
                    <p className="text-[11px] text-stone-600">{c.logline}</p>
                    <p className="text-[11px] text-stone-600">
                      <strong>Turn:</strong> {c.twist_direction}
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={!canWrite || busyAction !== null}
                    onClick={() => void handleCreateStoryFromConcept(c)}
                    className="rounded border border-stone-300 bg-white px-2.5 py-1.5 text-[11px] font-medium text-stone-900 hover:bg-stone-100 disabled:opacity-50"
                  >
                    Create Story Draft
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Create / Run Connected Pipeline Bar */}
      <div className="border-b border-stone-200 bg-stone-50 p-4">
        <div className="grid gap-3 md:grid-cols-4">
          <div className="md:col-span-2">
            <label className="block text-[11px] font-semibold tracking-wide text-stone-500 uppercase">
              Source Story Project (must be ADMIN-approved &amp; eligible)
            </label>
            <select
              value={selectedStoryId}
              onChange={(e) => {
                setSelectedStoryId(e.target.value);
                setSelectedEpisodeId('');
              }}
              className="mt-1 w-full rounded-md border border-stone-300 bg-white px-2.5 py-2 text-xs font-medium text-stone-900"
            >
              {stories.length === 0 && <option value="">No stories yet — create one in Story Studio</option>}
              {stories.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.title} [{s.genre}] — {s.script_production_eligible ? 'ELIGIBLE' : s.workflow_status}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-[11px] font-semibold tracking-wide text-stone-500 uppercase">
              Episode (optional)
            </label>
            <select
              value={selectedEpisodeId}
              onChange={(e) => setSelectedEpisodeId(e.target.value)}
              className="mt-1 w-full rounded-md border border-stone-300 bg-white px-2.5 py-2 text-xs text-stone-900"
            >
              <option value="">Standalone / Story Brief</option>
              {(selectedStory?.episodes ?? []).map((ep) => (
                <option key={ep.id} value={ep.id}>
                  EP {ep.episode_number}: {ep.title}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-[11px] font-semibold tracking-wide text-stone-500 uppercase">
              Aspect Ratio
            </label>
            <select
              value={aspectRatio}
              onChange={(e) => setAspectRatio(e.target.value as AspectRatio)}
              className="mt-1 w-full rounded-md border border-stone-300 bg-white px-2.5 py-2 text-xs text-stone-900"
            >
              <option value="9:16">9:16 Vertical (Shorts/Reels/TikTok)</option>
              <option value="16:9">16:9 Landscape (YouTube)</option>
              <option value="1:1">1:1 Square (Feed)</option>
            </select>
          </div>
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-2">
          <select
            aria-label="Story pacing"
            value={conceptPacing}
            onChange={(e) => setConceptPacing(e.target.value as StoryPacing)}
            className="rounded-md border border-stone-300 bg-white px-2 py-2 text-xs text-stone-700"
          >
            <option value="fast-hook">Fast Hook</option>
            <option value="balanced">Balanced Pacing</option>
            <option value="slow-burn">Slow Burn</option>
          </select>
          <select
            aria-label="Story tone"
            value={conceptTone}
            onChange={(e) => setConceptTone(e.target.value)}
            className="rounded-md border border-stone-300 bg-white px-2 py-2 text-xs text-stone-700"
          >
            {['tense', 'cinematic', 'intimate', 'haunting', 'reflective', 'sharp', 'ominous', 'bittersweet'].map((t) => (
              <option key={t} value={t}>
                Tone: {t}
              </option>
            ))}
          </select>
          <select
            aria-label="Storytelling style"
            value={conceptStyle}
            onChange={(e) => setConceptStyle(e.target.value as StorytellingStyle)}
            className="rounded-md border border-stone-300 bg-white px-2 py-2 text-xs text-stone-700"
          >
            <option value="faceless-thriller">Faceless Thriller</option>
            <option value="intimate-drama">Intimate Drama</option>
            <option value="investigative-doc">Investigative Doc</option>
            <option value="campfire-suspense">Campfire Suspense</option>
            <option value="twist-noir">Twist Noir</option>
          </select>

          <button
            type="button"
            disabled={!canWrite || !selectedStory?.script_production_eligible || busyAction !== null}
            onClick={() => void handleRunFullPipeline('sync')}
            className="inline-flex items-center gap-1.5 rounded-md bg-stone-900 px-3 py-2 text-xs font-medium text-white hover:bg-stone-800 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {busyAction === 'sync' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
            Run Full Pipeline (4→8)
          </button>
          <button
            type="button"
            disabled={!canWrite || !selectedStory?.script_production_eligible || busyAction !== null}
            onClick={() => void handleRunFullPipeline('async')}
            className="inline-flex items-center gap-1.5 rounded-md border border-stone-300 bg-white px-3 py-2 text-xs font-medium text-stone-800 hover:bg-stone-100 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {busyAction === 'async' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Play className="h-3.5 w-3.5" />}
            Queue Async Run
          </button>
          <button
            type="button"
            disabled={!canWrite || !selectedStory?.script_production_eligible || busyAction !== null}
            onClick={() => void handleRunFullPipeline('script_only')}
            className="inline-flex items-center gap-1.5 rounded-md border border-stone-300 bg-white px-3 py-2 text-xs font-medium text-stone-700 hover:bg-stone-100 disabled:cursor-not-allowed disabled:opacity-50"
          >
            Script Only
          </button>

          {selectedStory && !selectedStory.script_production_eligible && (
            <span className="inline-flex items-center gap-1 text-xs text-amber-800">
              <AlertTriangle className="h-3.5 w-3.5" />
              Approve this story in Story Studio (zero unsupported claims) to unlock production.
            </span>
          )}
        </div>
      </div>

      {/* Active Production Selector */}
      <div className="flex flex-col gap-3 border-b border-stone-200 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex-1">
          <label className="block text-[11px] font-semibold tracking-wide text-stone-500 uppercase">
            Active Production Package ({productions.length})
          </label>
          <select
            value={activeProduction?.id ?? ''}
            onChange={(e) => setSelectedProdId(e.target.value)}
            className="mt-1 w-full rounded-md border border-stone-300 bg-white px-2.5 py-1.5 text-xs font-medium text-stone-900 sm:max-w-lg"
          >
            {productions.length === 0 && <option value="">No production packages generated yet</option>}
            {productions.map((p) => (
              <option key={p.id} value={p.id}>
                {p.script.title} • {p.aspect_ratio} • QC: {p.qc?.overall_status ?? 'pending'} • Approval: {p.approval.status}
              </option>
            ))}
          </select>
        </div>

        {activeProduction && (
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <StageStateBadge state={activeProduction.production_stage_state} />
            <span className="rounded bg-stone-100 px-2 py-1 font-medium text-stone-700">
              {activeProduction.disclosure_label}
            </span>
            <ApprovalBadge status={activeProduction.approval.status} />
            {activeProduction.qc && <QcBadge status={activeProduction.qc.overall_status} score={activeProduction.qc.score} />}
          </div>
        )}
      </div>

      {!activeProduction ? (
        <div className="px-4 py-10 text-center text-xs text-stone-500">
          Select an eligible ADMIN-approved story above and run the pipeline to start producing scripts, audio, storyboards, and MP4 previews.
        </div>
      ) : (
        <>
          {/* Mobile-friendly scrollable tab bar */}
          <div className="flex overflow-x-auto border-b border-stone-200 bg-stone-50 px-2">
            {tabs.map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`inline-flex shrink-0 items-center gap-1.5 border-b-2 px-3.5 py-2.5 text-xs font-medium transition ${
                  activeTab === tab.id
                    ? 'border-stone-900 text-stone-900'
                    : 'border-transparent text-stone-500 hover:text-stone-800'
                }`}
              >
                {tab.icon}
                {tab.label}
              </button>
            ))}
          </div>

          <div className="p-4">
            {/* TAB 4: SCRIPT */}
            {activeTab === 'script' && (
              <form onSubmit={handleSaveScript} className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-stone-600">
                  <div className="flex flex-wrap items-center gap-2">
                    <span>
                      Script revision <strong>v{activeProduction.script.revision}</strong> •{' '}
                      <strong>{activeProduction.script.word_count}</strong> words •{' '}
                      <strong>{activeProduction.script.estimated_duration_seconds}s</strong> total
                    </span>
                    <span
                      className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                        activeProduction.script.is_ai_generated
                          ? 'bg-blue-100 text-blue-900'
                          : 'bg-amber-100 text-amber-900'
                      }`}
                    >
                      {activeProduction.script.is_ai_generated
                        ? `AI LLM: ${activeProduction.script.provider_name ?? activeProduction.script.provider}`
                        : `LOCAL DETERMINISTIC${activeProduction.script.fallback_used ? ' (fallback)' : ''}`}
                    </span>
                  </div>
                  <button
                    type="submit"
                    disabled={!canWrite || busyAction !== null}
                    className="inline-flex items-center gap-1.5 rounded-md bg-stone-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-stone-800 disabled:opacity-50"
                  >
                    {busyAction === 'save-script' && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                    Save Script &amp; Sync Subtitles
                  </button>
                </div>
                {activeProduction.script.generation_note && (
                  <p className="text-[11px] text-stone-500">{activeProduction.script.generation_note}</p>
                )}

                <div className="grid gap-3 md:grid-cols-2">
                  <div>
                    <label className="block text-xs font-medium text-stone-700">Script Title</label>
                    <input
                      type="text"
                      value={draftTitle}
                      onChange={(e) => setDraftTitle(e.target.value)}
                      disabled={!canWrite}
                      className="mt-1 w-full rounded border border-stone-300 px-2.5 py-1.5 text-xs disabled:bg-stone-100"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-stone-700">Opening Hook</label>
                    <input
                      type="text"
                      value={draftHook}
                      onChange={(e) => setDraftHook(e.target.value)}
                      disabled={!canWrite}
                      className="mt-1 w-full rounded border border-stone-300 px-2.5 py-1.5 text-xs disabled:bg-stone-100"
                    />
                  </div>
                </div>

                <div className="space-y-3">
                  {draftScenes.map((scene, idx) => (
                    <div key={scene.scene_number} className="rounded-md border border-stone-200 bg-stone-50 p-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-stone-900">
                          Scene {scene.scene_number}: {scene.title}
                        </span>
                        <label className="flex items-center gap-1.5 text-xs text-stone-600">
                          Duration (s)
                          <input
                            type="number"
                            min={1}
                            max={120}
                            disabled={!canWrite}
                            value={scene.duration_seconds}
                            onChange={(e) => {
                              const next = [...draftScenes];
                              next[idx] = { ...scene, duration_seconds: Number(e.target.value) || 5 };
                              setDraftScenes(next);
                            }}
                            className="w-16 rounded border border-stone-300 bg-white px-2 py-0.5 text-right text-xs"
                          />
                        </label>
                      </div>
                      <div className="mt-2 grid gap-2 md:grid-cols-2">
                        <div>
                          <label className="block text-[11px] font-medium text-stone-600">Narration</label>
                          <textarea
                            rows={2}
                            disabled={!canWrite}
                            value={scene.narration}
                            onChange={(e) => {
                              const next = [...draftScenes];
                              next[idx] = { ...scene, narration: e.target.value };
                              setDraftScenes(next);
                            }}
                            className="mt-0.5 w-full rounded border border-stone-300 bg-white px-2 py-1 text-xs disabled:bg-stone-100"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-medium text-stone-600">Visual Prompt</label>
                          <textarea
                            rows={2}
                            disabled={!canWrite}
                            value={scene.visual_prompt}
                            onChange={(e) => {
                              const next = [...draftScenes];
                              next[idx] = { ...scene, visual_prompt: e.target.value };
                              setDraftScenes(next);
                            }}
                            className="mt-0.5 w-full rounded border border-stone-300 bg-white px-2 py-1 text-xs disabled:bg-stone-100"
                          />
                        </div>
                      </div>
                      {scene.dialogue.length > 0 && (
                        <div className="mt-2 space-y-1 text-xs text-stone-700">
                          {scene.dialogue.map((d, dIdx) => (
                            <div key={dIdx} className="rounded bg-white px-2 py-1 border border-stone-200">
                              <strong>{d.speaker}</strong> ({d.emotion}): &ldquo;{d.line}&rdquo;
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </form>
            )}

            {/* TAB 5: AUDIO & TTS NARRATION */}
            {activeTab === 'audio' && (
              <div className="space-y-4">
                {/* Real TTS Narration Section */}
                <div className="rounded-lg border border-stone-200 bg-stone-50 p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 className="text-xs font-semibold text-stone-900">
                        Voiceover Narration (Real TTS Provider)
                      </h3>
                      <p className="text-[11px] text-stone-600">
                        Calm, deep male default voice. Synthesizes per-scene audio clips, measures duration via ffprobe, and syncs SRT/VTT subtitles. Never fakes narration with silence or ambient music.
                      </p>
                    </div>
                    <span
                      className={`rounded px-2 py-0.5 text-[10px] font-semibold uppercase ${
                        activeProduction.audio?.narration_audio_ready
                          ? 'bg-emerald-100 text-emerald-900'
                          : 'bg-red-100 text-red-900'
                      }`}
                    >
                      {activeProduction.audio?.narration_audio_ready
                        ? `Ready (${activeProduction.audio.narration_duration_seconds ?? 0}s)`
                        : 'Narration Unavailable'}
                    </span>
                  </div>

                  {!activeProduction.audio?.narration_audio_ready && (
                    <div className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-950">
                      <strong>Narration Unavailable — no TTS provider connected.</strong>{' '}
                      {activeProduction.audio?.narration_error ||
                        'Configure server-side ELEVENLABS_API_KEY or OPENAI_API_KEY to synthesize real voiceover audio. You can still use the browser speech preview below for editorial review.'}
                    </div>
                  )}

                  <div className="grid gap-3 sm:grid-cols-3">
                    <div>
                      <label className="block text-xs font-medium text-stone-700">Voice Gender</label>
                      <select
                        value={voiceGender}
                        onChange={(e) => setVoiceGender(e.target.value as 'male' | 'female' | 'neutral')}
                        disabled={!canWrite}
                        className="mt-1 w-full rounded border border-stone-300 bg-white px-2.5 py-1.5 text-xs"
                      >
                        <option value="male">Male (Default: calm, deep)</option>
                        <option value="female">Female</option>
                        <option value="neutral">Neutral</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-stone-700">Voice Profile ID</label>
                      <input
                        type="text"
                        value={voiceId}
                        onChange={(e) => setVoiceId(e.target.value)}
                        disabled={!canWrite}
                        placeholder="onyx"
                        className="mt-1 w-full rounded border border-stone-300 bg-white px-2.5 py-1.5 text-xs"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-stone-700">
                        Speed ({voiceSpeed.toFixed(2)}x)
                      </label>
                      <input
                        type="range"
                        min={0.7}
                        max={1.3}
                        step={0.05}
                        value={voiceSpeed}
                        onChange={(e) => setVoiceSpeed(Number(e.target.value))}
                        disabled={!canWrite}
                        className="mt-2 w-full"
                      />
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={!canWrite || busyAction !== null}
                      onClick={() => void handleSynthesizeNarration()}
                      className="inline-flex items-center gap-1.5 rounded-md bg-stone-900 px-3 py-2 text-xs font-medium text-white hover:bg-stone-800 disabled:opacity-50"
                    >
                      {busyAction === 'narration' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Volume2 className="h-3.5 w-3.5" />}
                      Synthesize Narration
                    </button>
                    <button
                      type="button"
                      onClick={handleBrowserSpeechPreview}
                      className="inline-flex items-center gap-1.5 rounded-md border border-stone-300 bg-white px-3 py-2 text-xs font-medium text-stone-700 hover:bg-stone-100"
                    >
                      <Volume2 className="h-3.5 w-3.5" />
                      {speakingPreview ? 'Stop Browser Preview' : 'Browser Speech Preview'}
                    </button>
                  </div>

                  {providerAvailability?.tts && !providerAvailability.tts.configured && (
                    <div className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-[11px] text-amber-950">
                      <strong>TTS Narration Unavailable:</strong> {providerAvailability.tts.note}
                    </div>
                  )}

                  {narrationBlobUrl && activeProduction.audio?.narration_audio_ready && (
                    <div className="rounded-md border border-emerald-200 bg-white p-3 space-y-2">
                      <div className="text-xs font-medium text-emerald-900">
                        Real TTS Narration Audio ({activeProduction.audio.narration_provider_id}, voice: {activeProduction.audio.narrator_voice}, {activeProduction.audio.narration_duration_seconds}s)
                      </div>
                      <audio controls src={narrationBlobUrl} className="w-full" />
                      {activeProduction.audio.scene_timings && activeProduction.audio.scene_timings.length > 0 && (
                        <div className="flex flex-wrap gap-1.5 text-[10px] text-emerald-900">
                          {activeProduction.audio.scene_timings.map((t) => (
                            <span key={t.scene_number} className="rounded border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 font-mono">
                              S{t.scene_number}: {t.start_seconds}s–{t.end_seconds}s ({t.duration_seconds}s)
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>

                {/* Ambient Background Bed WAV Section (Explicitly NOT Narration) */}
                <div className="rounded-lg border border-stone-200 bg-white p-4 space-y-3">
                  <div>
                    <h3 className="text-xs font-semibold text-stone-900">
                      Ambient Background Bed WAV (NOT Narration)
                    </h3>
                    <p className="text-[11px] text-stone-600">
                      Synthesized locally via FFmpeg for background atmosphere only. Ducked under narration when real TTS audio is present.
                    </p>
                  </div>

                  <div className="grid gap-3 md:grid-cols-4">
                    <div>
                      <label className="block text-xs font-medium text-stone-700">Cue Label</label>
                      <input
                        type="text"
                        value={narratorVoice}
                        onChange={(e) => setNarratorVoice(e.target.value)}
                        disabled={!canWrite}
                        className="mt-1 w-full rounded border border-stone-300 px-2.5 py-1.5 text-xs"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-stone-700">Ambient Bed Preset</label>
                      <select
                        value={bgmPreset}
                        onChange={(e) => setBgmPreset(e.target.value as BgmPreset)}
                        disabled={!canWrite}
                        className="mt-1 w-full rounded border border-stone-300 bg-white px-2.5 py-1.5 text-xs"
                      >
                        {BGM_OPTIONS.map((o) => (
                          <option key={o.id} value={o.id}>
                            {o.label}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-stone-700">
                        Ambient Volume ({Math.round(bgmVolume * 100)}%)
                      </label>
                      <input
                        type="range"
                        min={0.05}
                        max={1}
                        step={0.05}
                        value={bgmVolume}
                        onChange={(e) => setBgmVolume(Number(e.target.value))}
                        className="mt-2 w-full"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-stone-700">
                        Ducking ({Math.round(duckingLevel * 100)}%)
                      </label>
                      <input
                        type="range"
                        min={0.05}
                        max={0.8}
                        step={0.05}
                        value={duckingLevel}
                        onChange={(e) => setDuckingLevel(Number(e.target.value))}
                        className="mt-2 w-full"
                      />
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={!canWrite || busyAction !== null}
                      onClick={() => void handleGenerateAudio()}
                      className="inline-flex items-center gap-1.5 rounded-md border border-stone-300 bg-stone-50 px-3 py-2 text-xs font-medium text-stone-900 hover:bg-stone-100 disabled:opacity-50"
                    >
                      {busyAction === 'audio' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <FileAudio className="h-3.5 w-3.5" />}
                      Synthesize Ambient WAV &amp; Cue Sheet
                    </button>
                    {activeProduction.audio?.ambient_wav_ready && (
                      <button
                        type="button"
                        onClick={() =>
                          void downloadAuthenticatedAsset(
                            `/api/productions/${encodeURIComponent(activeProduction.id)}/media/ambient.wav`,
                            `${activeProduction.id}-ambient.wav`,
                          )
                        }
                        className="inline-flex items-center gap-1.5 rounded-md border border-stone-300 bg-white px-3 py-2 text-xs font-medium text-stone-700 hover:bg-stone-100"
                      >
                        <Download className="h-3.5 w-3.5" />
                        Download Ambient WAV
                      </button>
                    )}
                  </div>

                  {audioBlobUrl && (
                    <div className="rounded-md border border-stone-200 bg-stone-50 p-3">
                      <div className="mb-1.5 text-xs font-medium text-stone-700">
                        Ambient Bed Preview ({activeProduction.audio?.bgm_preset}, {Math.round((activeProduction.audio?.ambient_wav_bytes ?? 0) / 1024)} KB) — Background Only
                      </div>
                      <audio controls src={audioBlobUrl} className="w-full" />
                    </div>
                  )}
                </div>

                {activeProduction.audio && (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead>
                        <tr className="border-b border-stone-200 text-stone-500 uppercase">
                          <th className="py-2 pr-3">Time</th>
                          <th className="py-2 pr-3">Speaker</th>
                          <th className="py-2 pr-3">Line</th>
                          <th className="py-2">Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-stone-100">
                        {activeProduction.audio.cue_sheet.map((cue) => (
                          <tr key={cue.id}>
                            <td className="py-2 pr-3 font-mono text-[11px] text-stone-600">
                              {cue.start_seconds}s–{cue.end_seconds}s
                            </td>
                            <td className="py-2 pr-3 font-medium text-stone-900">{cue.speaker}</td>
                            <td className="py-2 pr-3 text-stone-700">{cue.text}</td>
                            <td className="py-2">
                              <span
                                className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${
                                  cue.is_simulated
                                    ? 'bg-amber-100 text-amber-900'
                                    : 'bg-emerald-100 text-emerald-900'
                                }`}
                              >
                                {cue.is_simulated ? 'cue only' : 'narration synced'}
                              </span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}

            {/* TAB 6: VISUAL SCENES & ASSET LIBRARY (authenticated img blobs — no dangerouslySetInnerHTML) */}
            {activeTab === 'visuals' && (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-xs text-stone-600">
                    Layered faceless-storytelling scene illustrations saved in the Reusable Asset Library ({libraryAssets.length} asset(s)). Uses consistent character silhouettes when no AI image API is configured.
                  </p>
                  <button
                    type="button"
                    disabled={!canWrite || busyAction !== null}
                    onClick={() => void handleGenerateVisuals()}
                    className="inline-flex items-center gap-1.5 rounded-md bg-stone-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-stone-800 disabled:opacity-50"
                  >
                    {busyAction === 'visuals' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ImageIcon className="h-3.5 w-3.5" />}
                    Regenerate Scene Visuals
                  </button>
                </div>

                {providerAvailability?.imageGen && !providerAvailability.imageGen.configured && (
                  <div className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-[11px] text-amber-950">
                    <strong>External AI Image Provider Unavailable:</strong> {providerAvailability.imageGen.note}
                  </div>
                )}

                {activeProduction.visuals?.provider_error && (
                  <div className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-[11px] text-amber-950">
                    <strong>Fallback Notice:</strong> {activeProduction.visuals.provider_error}
                  </div>
                )}

                {!activeProduction.visuals ? (
                  <p className="py-6 text-center text-xs text-stone-500">No scene visuals generated yet.</p>
                ) : (
                  <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                    {activeProduction.visuals.frames.map((frame) => {
                      const imgUrl = frame.asset_id ? assetBlobUrls[frame.asset_id] : null;
                      return (
                        <div key={frame.scene_number} className="overflow-hidden rounded-lg border border-stone-200 bg-white flex flex-col">
                          <div
                            className="relative flex items-center justify-center overflow-hidden"
                            style={{
                              background: `linear-gradient(135deg, ${frame.bg_start}, ${frame.bg_end})`,
                              minHeight: frame.aspect_ratio === '16:9' ? '150px' : '220px',
                            }}
                          >
                            {imgUrl ? (
                              <img
                                src={imgUrl}
                                alt={`Scene ${frame.scene_number} visual illustration`}
                                className="max-h-72 w-full object-contain"
                              />
                            ) : (
                              <div className="p-4 text-center text-white text-xs opacity-80">
                                Scene {frame.scene_number} • {frame.mood}
                              </div>
                            )}
                            <span
                              className={`absolute top-2 right-2 rounded px-1.5 py-0.5 text-[9px] font-semibold uppercase ${
                                frame.is_ai_generated
                                  ? 'bg-blue-100 text-blue-900'
                                  : 'bg-amber-100 text-amber-950'
                              }`}
                            >
                              {frame.is_ai_generated ? 'AI Generated' : 'Local Illustration'}
                            </span>
                          </div>
                          <div className="p-3 space-y-2 text-xs flex-1 flex flex-col justify-between">
                            <div className="space-y-1">
                              <div className="flex items-center justify-between gap-2 font-semibold text-stone-900">
                                <span>Scene {frame.scene_number}</span>
                                <span className="font-normal text-[11px] text-stone-500">{frame.shot_type}</span>
                              </div>
                              {frame.character_appearance_snapshot && (
                                <p className="text-[11px] text-stone-600">
                                  <strong>Characters:</strong> {frame.character_appearance_snapshot}
                                </p>
                              )}
                            </div>

                            <div className="space-y-1.5 pt-2 border-t border-stone-100">
                              {canWrite && libraryAssets.length > 0 && (
                                <div className="flex items-center gap-1.5">
                                  <select
                                    aria-label={`Assign library asset to Scene ${frame.scene_number}`}
                                    value={assignChoiceByScene[frame.scene_number] ?? ''}
                                    onChange={(e) =>
                                      setAssignChoiceByScene((prev) => ({
                                        ...prev,
                                        [frame.scene_number]: e.target.value,
                                      }))
                                    }
                                    className="min-w-0 flex-1 rounded border border-stone-300 bg-white px-2 py-1 text-[11px]"
                                  >
                                    <option value="">Swap from Library...</option>
                                    {libraryAssets.map((ast) => (
                                      <option key={ast.id} value={ast.id}>
                                        {ast.title} ({ast.asset_source})
                                      </option>
                                    ))}
                                  </select>
                                  <button
                                    type="button"
                                    disabled={!assignChoiceByScene[frame.scene_number] || busyAction !== null}
                                    onClick={() => void handleAssignLibraryAsset(frame.scene_number)}
                                    className="shrink-0 rounded border border-stone-300 bg-stone-50 px-2 py-1 text-[11px] font-medium text-stone-800 hover:bg-stone-100 disabled:opacity-50"
                                  >
                                    Assign
                                  </button>
                                </div>
                              )}
                              <div className="flex items-center justify-between">
                                <span className="text-[10px] font-mono text-stone-500">
                                  {frame.asset_id ? frame.asset_id.slice(0, 12) : 'legacy svg'}
                                </span>
                                <button
                                  type="button"
                                  onClick={() =>
                                    void downloadAuthenticatedAsset(
                                      frame.asset_id
                                        ? `/api/assets/${encodeURIComponent(frame.asset_id)}/file`
                                        : `/api/productions/${encodeURIComponent(activeProduction.id)}/media/scene/${frame.scene_number}.svg`,
                                      `${activeProduction.id}-scene-${frame.scene_number}.${frame.mime_type === 'image/png' ? 'png' : 'svg'}`,
                                    )
                                  }
                                  className="inline-flex items-center gap-1 font-medium text-stone-800 hover:underline"
                                >
                                  <Download className="h-3 w-3" />
                                  {frame.mime_type === 'image/png' ? 'PNG' : 'SVG'}
                                </button>
                              </div>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {/* TAB 7: RENDER & EXPORT */}
            {activeTab === 'render' && (
              <div className="space-y-4">
                <div className="grid gap-3 md:grid-cols-4">
                  <label className="flex items-center gap-2 text-xs font-medium text-stone-700">
                    <input
                      type="checkbox"
                      checked={wmEnabled}
                      onChange={(e) => setWmEnabled(e.target.checked)}
                      disabled={!canWrite}
                    />
                    Enable Brand Watermark
                  </label>
                  <div>
                    <label className="block text-xs font-medium text-stone-700">Watermark Text</label>
                    <input
                      type="text"
                      value={wmText}
                      onChange={(e) => setWmText(e.target.value)}
                      disabled={!canWrite || !wmEnabled}
                      className="mt-1 w-full rounded border border-stone-300 px-2.5 py-1.5 text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-stone-700">Watermark Position</label>
                    <select
                      value={wmPos}
                      onChange={(e) => setWmPos(e.target.value as WatermarkPosition)}
                      disabled={!canWrite || !wmEnabled}
                      className="mt-1 w-full rounded border border-stone-300 bg-white px-2.5 py-1.5 text-xs"
                    >
                      <option value="top-left">Top Left</option>
                      <option value="top-right">Top Right</option>
                      <option value="bottom-left">Bottom Left</option>
                      <option value="bottom-right">Bottom Right</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-stone-700">
                      Opacity ({Math.round(wmOpacity * 100)}%)
                    </label>
                    <input
                      type="range"
                      min={0.1}
                      max={1}
                      step={0.05}
                      value={wmOpacity}
                      disabled={!canWrite || !wmEnabled}
                      onChange={(e) => setWmOpacity(Number(e.target.value))}
                      className="mt-2 w-full"
                    />
                  </div>
                </div>

                {(providerAvailability?.tts?.configured === false || providerAvailability?.imageGen?.configured === false) && (
                  <div className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-[11px] text-amber-950 space-y-0.5">
                    {providerAvailability?.tts?.configured === false && (
                      <p>
                        <strong>Narration Provider Missing:</strong> Configure <code className="font-mono">ELEVENLABS_API_KEY</code> or <code className="font-mono">OPENAI_API_KEY</code> on the server to unlock completed narrated videos.
                      </p>
                    )}
                    {providerAvailability?.imageGen?.configured === false && (
                      <p>
                        <strong>AI Image Provider Missing:</strong> Configure <code className="font-mono">IMAGE_GEN_API_KEY</code> on the server for AI-generated scene PNGs (currently using local SVG illustration fallback).
                      </p>
                    )}
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-2">
                  <select
                    aria-label="Output resolution profile"
                    value={renderProfile}
                    onChange={(e) => setRenderProfile(e.target.value as 'full_hd' | 'preview')}
                    disabled={!canWrite}
                    className="rounded-md border border-stone-300 bg-white px-2.5 py-2 text-xs text-stone-700"
                  >
                    <option value="full_hd">Quality: Full HD (1080×1920)</option>
                    <option value="preview">Quality: Fast Preview (360×640)</option>
                  </select>
                  <select
                    aria-label="Scene transition style"
                    value={renderTransition}
                    onChange={(e) => setRenderTransition(e.target.value as 'cut' | 'fade')}
                    disabled={!canWrite}
                    className="rounded-md border border-stone-300 bg-white px-2.5 py-2 text-xs text-stone-700"
                  >
                    <option value="fade">Transition: Fade</option>
                    <option value="cut">Transition: Cut</option>
                  </select>
                  <label className="inline-flex items-center gap-1.5 rounded-md border border-stone-300 bg-white px-2.5 py-2 text-xs text-stone-700">
                    <input
                      type="checkbox"
                      checked={enableMotion}
                      onChange={(e) => setEnableMotion(e.target.checked)}
                      disabled={!canWrite}
                    />
                    Ken Burns Motion
                  </label>
                  <button
                    type="button"
                    disabled={!canWrite || busyAction !== null}
                    onClick={() => void handleComposeFullVideo()}
                    className="inline-flex items-center gap-1.5 rounded-md bg-stone-900 px-3 py-2 text-xs font-medium text-white hover:bg-stone-800 disabled:opacity-50"
                  >
                    {busyAction === 'compose' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
                    Compose Full Video (10-Step)
                  </button>
                  <button
                    type="button"
                    disabled={!canWrite || busyAction !== null}
                    onClick={() => void handleRenderVideo()}
                    className="inline-flex items-center gap-1.5 rounded-md border border-stone-300 bg-white px-3 py-2 text-xs font-medium text-stone-800 hover:bg-stone-100 disabled:opacity-50"
                  >
                    {busyAction === 'render' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Film className="h-3.5 w-3.5" />}
                    Render MP4 &amp; Run QC
                  </button>
                  {activeProduction.render.mp4_artifact_ready && (
                    <button
                      type="button"
                      onClick={() =>
                        void downloadAuthenticatedAsset(
                          `/api/productions/${encodeURIComponent(activeProduction.id)}/media/video.mp4`,
                          `${activeProduction.id}.mp4`,
                        )
                      }
                      className="inline-flex items-center gap-1.5 rounded-md border border-stone-300 bg-white px-3 py-2 text-xs font-medium text-stone-800 hover:bg-stone-100"
                    >
                      <Download className="h-3.5 w-3.5" />
                      Download MP4
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() =>
                      void downloadAuthenticatedAsset(
                        `/api/productions/${encodeURIComponent(activeProduction.id)}/media/subtitles.srt`,
                        `${activeProduction.id}.srt`,
                      )
                    }
                    className="inline-flex items-center gap-1.5 rounded-md border border-stone-300 bg-white px-2.5 py-2 text-xs font-medium text-stone-700 hover:bg-stone-100"
                  >
                    SRT
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      void downloadAuthenticatedAsset(
                        `/api/productions/${encodeURIComponent(activeProduction.id)}/media/subtitles.vtt`,
                        `${activeProduction.id}.vtt`,
                      )
                    }
                    className="inline-flex items-center gap-1.5 rounded-md border border-stone-300 bg-white px-2.5 py-2 text-xs font-medium text-stone-700 hover:bg-stone-100"
                  >
                    VTT
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      void downloadAuthenticatedAsset(
                        `/api/productions/${encodeURIComponent(activeProduction.id)}/media/bundle.json`,
                        `${activeProduction.id}-bundle.json`,
                      )
                    }
                    className="inline-flex items-center gap-1.5 rounded-md border border-stone-300 bg-white px-2.5 py-2 text-xs font-medium text-stone-700 hover:bg-stone-100"
                  >
                    JSON Bundle
                  </button>
                </div>

                {activeProduction.render.error_message && (
                  <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">
                    {activeProduction.render.error_message}
                  </div>
                )}

                <div className="grid gap-4 lg:grid-cols-2">
                  <div className="rounded-lg border border-stone-200 bg-stone-50 p-3">
                    <div className="mb-2 flex items-center justify-between text-xs">
                      <span className="font-semibold text-stone-900">
                        {activeProduction.render.mp4_artifact_ready
                          ? activeProduction.render.render_kind === 'completed_narrated_mp4'
                            ? `Completed Narrated Story MP4 (${activeProduction.render.scene_frames_assembled} scenes)`
                            : activeProduction.render.visual_assembly_mode === 'scene_image_sequence'
                              ? `Scene Image Preview MP4 (${activeProduction.render.scene_frames_assembled} AI PNGs)`
                              : activeProduction.render.visual_assembly_mode === 'scene_svg_sequence'
                                ? `Storyboard Preview MP4 (${activeProduction.render.scene_frames_assembled} SVG fallback scenes)`
                                : 'Placeholder Card Preview MP4 (single card)'
                          : 'Package Only (no MP4 rendered)'}
                      </span>
                      <span className="font-mono text-[11px] text-stone-600">
                        {activeProduction.render.resolution} • {activeProduction.render.codec}
                      </span>
                    </div>
                    {videoBlobUrl ? (
                      <video controls playsInline src={videoBlobUrl} className="max-h-96 w-full rounded bg-black" />
                    ) : (
                      <div className="flex h-48 items-center justify-center rounded border border-dashed border-stone-300 px-4 text-center text-xs text-stone-500">
                        {activeProduction.render.encoding_mode === 'local_package_only' && activeProduction.render.rendered_at
                          ? 'FFmpeg is unavailable in this runtime, so no MP4 was generated. Download the SRT, VTT, SVG storyboards, or JSON bundle and use the recipe.'
                          : 'Click "Compose Full Video (10-Step)" or "Render MP4 & Run QC" to assemble a playable MP4.'}
                      </div>
                    )}
                    <div className="mt-2 space-y-1 text-[11px] text-amber-900">
                      <p>
                        <strong>Visuals:</strong>{' '}
                        {activeProduction.render.mp4_artifact_ready
                          ? activeProduction.render.visual_assembly_mode === 'scene_image_sequence'
                            ? `${activeProduction.render.scene_frames_assembled} AI-generated scene PNG frame(s) assembled.`
                            : activeProduction.render.visual_assembly_mode === 'scene_svg_sequence'
                              ? `${activeProduction.render.scene_frames_assembled} local SVG fallback illustration(s) assembled — NOT AI-generated imagery.`
                              : 'Single fallback placeholder card — NOT AI-generated imagery.'
                          : 'No MP4 video rendered yet.'}
                      </p>
                      <p>
                        <strong>Audio:</strong>{' '}
                        {activeProduction.render.narration_mixed_in
                          ? 'Real TTS voiceover narration mixed with ducked ambient background bed.'
                          : 'Ambient background bed only — no TTS voiceover narration synthesized.'}
                      </p>
                      <p>
                        <strong>Motion &amp; Output:</strong>{' '}
                        {activeProduction.render.motion_applied ? 'Ken Burns zoom/pan active' : 'Static frames'}
                        {activeProduction.render.transitions_applied ? ` • ${activeProduction.render.transition_style ?? 'fade'} transitions` : ''}
                        {activeProduction.render.verified_width && activeProduction.render.verified_height
                          ? ` • Verified ${activeProduction.render.verified_width}×${activeProduction.render.verified_height}`
                          : ''}
                        {activeProduction.render.has_audio_stream ? ' • Audio stream verified' : ''}
                      </p>
                      <p>
                        <strong>Stage State:</strong>{' '}
                        <span className="font-mono">{activeProduction.production_stage_state ?? 'draft_script'}</span>
                        {activeProduction.render.verified_mp4 ? ' • Verified MP4 integrity' : ''}
                      </p>
                    </div>
                  </div>

                  <div className="space-y-2 rounded-lg border border-stone-200 bg-stone-50 p-3">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold text-stone-900">FFmpeg Scene-Assembly Recipe (1080p)</span>
                      <button
                        type="button"
                        onClick={() => void handleCopyText(activeProduction.render.ffmpeg_recipe, 'FFmpeg recipe')}
                        className="inline-flex items-center gap-1 rounded border border-stone-300 bg-white px-2 py-1 text-[11px] font-medium text-stone-700 hover:bg-stone-100"
                      >
                        <Copy className="h-3 w-3" />
                        Copy
                      </button>
                    </div>
                    <pre className="overflow-x-auto rounded border border-stone-200 bg-white p-2.5 text-[11px] text-stone-700 whitespace-pre-wrap">
                      {activeProduction.render.ffmpeg_recipe}
                    </pre>
                    <div className="text-[11px] text-stone-600">
                      Subtitles: <strong>{activeProduction.render.subtitle_cue_count} cues</strong> • Peak CPS:{' '}
                      <strong>{activeProduction.render.max_subtitle_cps}</strong> • Burned into MP4:{' '}
                      <strong>{activeProduction.render.subtitles_burned_in ? 'yes' : 'no'}</strong>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* TAB 8-9: QC & HUMAN APPROVAL */}
            {activeTab === 'qc' && (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <ShieldCheck className="h-4 w-4 text-stone-800" />
                    <span className="text-xs font-semibold text-stone-900">
                      10-Point Automated QC &amp; Human Approval Gate
                    </span>
                  </div>
                  <button
                    type="button"
                    disabled={!canWrite || busyAction !== null}
                    onClick={() => void handleRunQc()}
                    className="inline-flex items-center gap-1.5 rounded-md border border-stone-300 bg-white px-3 py-1.5 text-xs font-medium text-stone-700 hover:bg-stone-100 disabled:opacity-50"
                  >
                    {busyAction === 'qc' && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                    Re-run QC Checks
                  </button>
                </div>

                {activeProduction.approval.invalidation_reason && (
                  <div className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-950">
                    <strong>Approval invalidated:</strong> {activeProduction.approval.invalidation_reason}
                  </div>
                )}

                {activeProduction.qc && (
                  <div className="grid gap-2 md:grid-cols-2">
                    {activeProduction.qc.checks.map((c) => (
                      <div
                        key={c.id}
                        className={`rounded-md border px-3 py-2 text-xs ${
                          c.status === 'fail'
                            ? 'border-red-200 bg-red-50 text-red-900'
                            : c.status === 'warn'
                              ? 'border-amber-200 bg-amber-50 text-amber-950'
                              : 'border-emerald-200 bg-emerald-50 text-emerald-900'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2 font-semibold">
                          <span>{c.label}</span>
                          <span className="uppercase text-[10px]">
                            {c.status}
                            {c.blocking ? ' (blocking)' : ''}
                          </span>
                        </div>
                        <p className="mt-0.5 text-[11px] opacity-90">{c.message}</p>
                      </div>
                    ))}
                  </div>
                )}

                {activeProduction.production_readiness && (
                  <div
                    className={`rounded-lg border px-4 py-3 text-xs space-y-1.5 ${
                      activeProduction.production_readiness.is_production_ready
                        ? 'border-emerald-300 bg-emerald-50 text-emerald-950'
                        : 'border-amber-300 bg-amber-50 text-amber-950'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <strong>Production-Readiness Gate</strong>
                      <span className="rounded bg-white/80 px-2 py-0.5 font-mono text-[10px] font-semibold uppercase">
                        {activeProduction.production_readiness.readiness_status.replace(/_/g, ' ')}
                      </span>
                    </div>
                    {activeProduction.production_readiness.blockers.length > 0 && (
                      <ul className="list-disc pl-5 text-[11px] space-y-0.5">
                        {activeProduction.production_readiness.blockers.map((b, i) => (
                          <li key={i}>{b}</li>
                        ))}
                      </ul>
                    )}
                    {activeProduction.production_readiness.is_production_ready && (
                      <p className="text-[11px]">
                        All strict completion criteria met (real narration, complete visuals, valid subtitles, verified MP4, passing QC).
                      </p>
                    )}
                  </div>
                )}

                <div className="rounded-lg border border-stone-200 bg-stone-50 p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-stone-900">Human Approval Decision (ADMIN required)</span>
                    <div className="flex items-center gap-2">
                      {activeProduction.approval.approval_scope && (
                        <span className="rounded bg-stone-200 px-1.5 py-0.5 font-mono text-[10px] text-stone-800">
                          scope: {activeProduction.approval.approval_scope}
                        </span>
                      )}
                      <ApprovalBadge status={activeProduction.approval.status} />
                    </div>
                  </div>
                  <textarea
                    rows={2}
                    placeholder="Optional reviewer notes (editorial, factual, audio/visual checks)..."
                    value={approvalNotes}
                    onChange={(e) => setApprovalNotes(e.target.value)}
                    disabled={!canApprove}
                    className="w-full rounded border border-stone-300 bg-white px-2.5 py-1.5 text-xs disabled:bg-stone-100"
                  />
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={!canApprove || busyAction !== null}
                      onClick={() => void handleReviewApproval('approved', 'storyboard_preview')}
                      className="inline-flex items-center gap-1.5 rounded-md border border-emerald-600 bg-white px-3 py-1.5 text-xs font-medium text-emerald-800 hover:bg-emerald-50 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      Approve Storyboard Preview
                    </button>
                    <button
                      type="button"
                      disabled={
                        !canApprove ||
                        !activeProduction.production_readiness?.is_production_ready ||
                        busyAction !== null
                      }
                      onClick={() => void handleReviewApproval('approved', 'completed_production')}
                      className="inline-flex items-center gap-1.5 rounded-md bg-emerald-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-800 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      Approve Completed Production
                    </button>
                    <button
                      type="button"
                      disabled={!canApprove || busyAction !== null}
                      onClick={() => void handleReviewApproval('rejected')}
                      className="inline-flex items-center gap-1.5 rounded-md border border-red-300 bg-white px-3 py-1.5 text-xs font-medium text-red-700 hover:bg-red-50 disabled:opacity-50"
                    >
                      <XCircle className="h-3.5 w-3.5" />
                      Reject
                    </button>
                    <button
                      type="button"
                      disabled={!canApprove || busyAction !== null}
                      onClick={() => void handleReviewApproval('pending')}
                      className="inline-flex items-center gap-1.5 rounded-md border border-stone-300 bg-white px-3 py-1.5 text-xs font-medium text-stone-700 hover:bg-stone-100 disabled:opacity-50"
                    >
                      Return to Pending
                    </button>
                  </div>
                  {!canApprove && (
                    <p className="text-[11px] text-stone-600">
                      Only ADMIN users can approve or reject productions for publishing.
                    </p>
                  )}
                </div>

                {activeProduction.approval.history.length > 0 && (
                  <div className="space-y-1.5 text-xs">
                    <h4 className="font-semibold text-stone-700">Approval History</h4>
                    {activeProduction.approval.history.map((h) => (
                      <div key={h.id} className="rounded border border-stone-200 bg-white px-3 py-2 text-[11px] text-stone-700">
                        <strong>{h.from_status}</strong> → <strong>{h.to_status}</strong> by {h.actor.userId} ({h.actor.role}) • script v{h.script_revision}
                        {h.notes ? ` — ${h.notes}` : ''}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* TAB 10: MULTI-PLATFORM PUBLISHING */}
            {activeTab === 'publishing' && (
              <div className="space-y-4">
                {activeProduction.approval.status !== 'approved' && (
                  <div className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-950">
                    <strong>Publishing Gate Locked:</strong> Approve this production package in the <em>8–9. QC &amp; Approval</em> tab before staging or publishing to any platform.
                  </div>
                )}

                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  {PLATFORMS.map((p) => {
                    const adapter = adapters?.[p.id];
                    return (
                      <div key={p.id} className="flex flex-col justify-between rounded-lg border border-stone-200 bg-stone-50 p-3">
                        <div>
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-semibold text-stone-900">{p.label}</span>
                            <span className="rounded border border-amber-300 bg-amber-50 px-1.5 py-0.5 text-[10px] font-medium text-amber-900">
                              {adapter?.credentialsConfigured ? 'Key Set (Manual Gate)' : 'Awaiting Creds'}
                            </span>
                          </div>
                          <p className="mt-1 text-[11px] text-stone-600">{p.limit} • {adapter?.description ?? 'Manual-upload fallback kit ready.'}</p>
                        </div>
                        <div className="mt-3 flex flex-wrap gap-1.5">
                          <button
                            type="button"
                            disabled={!canPublish || activeProduction.approval.status !== 'approved' || busyAction !== null}
                            onClick={() => void handleCreatePublish(p.id, 'manual_upload')}
                            className="rounded bg-stone-900 px-2.5 py-1.5 text-[11px] font-medium text-white hover:bg-stone-800 disabled:opacity-50"
                          >
                            Manual Kit
                          </button>
                          <button
                            type="button"
                            disabled={!canPublish || activeProduction.approval.status !== 'approved' || busyAction !== null}
                            onClick={() => void handleCreatePublish(p.id, 'auto_api', false)}
                            className="rounded border border-stone-300 bg-white px-2.5 py-1.5 text-[11px] font-medium text-stone-700 hover:bg-stone-100 disabled:opacity-50"
                          >
                            Try Auto API
                          </button>
                          <button
                            type="button"
                            disabled={!canPublish || activeProduction.approval.status !== 'approved' || busyAction !== null}
                            onClick={() => void handleCreatePublish(p.id, 'auto_api', true)}
                            className="rounded border border-stone-300 bg-white px-2.5 py-1.5 text-[11px] font-medium text-stone-700 hover:bg-stone-100 disabled:opacity-50"
                          >
                            Dry Run
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>

                {productionPublishRecords.length > 0 && (
                  <div className="space-y-3">
                    <h4 className="text-xs font-semibold text-stone-800 uppercase tracking-wide">
                      Publish Queue &amp; Manual-Upload Kits
                    </h4>
                    {productionPublishRecords.map((rec) => (
                      <div key={rec.id} className="rounded-lg border border-stone-200 bg-white p-3 space-y-2 text-xs">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-2">
                            <strong className="uppercase text-stone-900">{rec.platform}</strong>
                            <span className="rounded bg-stone-100 px-1.5 py-0.5 text-[10px] font-medium text-stone-700">
                              {rec.status}
                            </span>
                            {rec.simulated && (
                              <span className="rounded bg-purple-100 px-1.5 py-0.5 text-[10px] font-medium text-purple-900">
                                simulated dry run
                              </span>
                            )}
                            {rec.is_live_published && (
                              <span className="rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-medium text-emerald-900">
                                live URL confirmed
                              </span>
                            )}
                          </div>
                          <span className="text-[11px] text-stone-500">Attempt #{rec.attempt_count}</span>
                        </div>

                        {rec.last_error && (
                          <div className="rounded border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-[11px] text-amber-950">
                            {rec.last_error}
                          </div>
                        )}

                        <div className="rounded border border-stone-200 bg-stone-50 p-2.5 space-y-1.5">
                          <div className="flex items-center justify-between">
                            <span className="font-medium text-stone-800">{rec.manual_kit.title}</span>
                            <button
                              type="button"
                              onClick={() => void handleCopyText(rec.manual_kit.caption, `${rec.platform} caption`)}
                              className="inline-flex items-center gap-1 rounded border border-stone-300 bg-white px-2 py-0.5 text-[11px] text-stone-700 hover:bg-stone-100"
                            >
                              <Copy className="h-3 w-3" />
                              Copy Caption
                            </button>
                          </div>
                          <pre className="whitespace-pre-wrap text-[11px] text-stone-700">{rec.manual_kit.caption}</pre>
                          <ul className="list-disc pl-4 text-[11px] text-stone-600">
                            {rec.manual_kit.checklist.map((item, idx) => (
                              <li key={idx}>{item}</li>
                            ))}
                          </ul>
                        </div>

                        {rec.published_url ? (
                          <div className="text-[11px] text-emerald-800">
                            Confirmed live URL: <code className="underline">{rec.published_url}</code>
                          </div>
                        ) : (
                          canPublish && (
                            <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                              <input
                                type="url"
                                placeholder="https://... paste live URL after manual upload"
                                value={confirmUrlByRecord[rec.id] ?? ''}
                                onChange={(e) =>
                                  setConfirmUrlByRecord((prev) => ({ ...prev, [rec.id]: e.target.value }))
                                }
                                className="flex-1 rounded border border-stone-300 px-2.5 py-1.5 text-xs"
                              />
                              <button
                                type="button"
                                onClick={() => void handleConfirmManualUpload(rec.id)}
                                disabled={busyAction !== null}
                                className="rounded bg-emerald-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-800 disabled:opacity-50"
                              >
                                Confirm Manual Upload
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleRetryPublish(rec.id)}
                                disabled={busyAction !== null}
                                className="rounded border border-stone-300 bg-white px-3 py-1.5 text-xs font-medium text-stone-700 hover:bg-stone-100 disabled:opacity-50"
                              >
                                Retry
                              </button>
                            </div>
                          )
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        </>
      )}
    </section>
  );
}

function ApprovalBadge({ status }: { status: string }) {
  if (status === 'approved') {
    return (
      <span className="inline-flex items-center gap-1 rounded bg-emerald-100 px-2 py-0.5 text-[11px] font-semibold text-emerald-900">
        <CheckCircle2 className="h-3 w-3" />
        Approved
      </span>
    );
  }
  if (status === 'rejected') {
    return (
      <span className="inline-flex items-center gap-1 rounded bg-red-100 px-2 py-0.5 text-[11px] font-semibold text-red-900">
        <XCircle className="h-3 w-3" />
        Rejected
      </span>
    );
  }
  if (status === 'invalidated') {
    return (
      <span className="inline-flex items-center gap-1 rounded bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-900">
        <AlertTriangle className="h-3 w-3" />
        Invalidated
      </span>
    );
  }
  return (
    <span className="rounded bg-stone-200 px-2 py-0.5 text-[11px] font-semibold text-stone-700">
      Pending Review
    </span>
  );
}

function StageStateBadge({ state }: { state?: ProductionStageState }) {
  if (state === 'completed_narrated_video') {
    return (
      <span className="rounded bg-emerald-100 px-2 py-0.5 text-[11px] font-semibold text-emerald-900">
        Completed Narrated Video
      </span>
    );
  }
  if (state === 'storyboard_preview') {
    return (
      <span className="rounded bg-blue-100 px-2 py-0.5 text-[11px] font-semibold text-blue-900">
        Storyboard Preview
      </span>
    );
  }
  return (
    <span className="rounded bg-stone-200 px-2 py-0.5 text-[11px] font-semibold text-stone-700">
      Draft Script
    </span>
  );
}

function QcBadge({ status, score }: { status: string; score: number }) {
  const tone =
    status === 'pass'
      ? 'bg-emerald-100 text-emerald-900'
      : status === 'pass_with_warnings'
        ? 'bg-amber-100 text-amber-900'
        : 'bg-red-100 text-red-900';
  return (
    <span className={`rounded px-2 py-0.5 text-[11px] font-semibold ${tone}`}>
      QC {score}/100 ({status.replace(/_/g, ' ')})
    </span>
  );
}
