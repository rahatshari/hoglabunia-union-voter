import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  ArrowUpDown,
  Bookmark,
  CheckCircle2,
  ChevronDown,
  Cloud,
  Copy,
  Download,
  Filter,
  Globe,
  Heart,
  LayoutGrid,
  List,
  MapPin,
  Mic,
  Pin,
  Printer,
  Search,
  Share2,
  StickyNote,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { SupportTagType, Voter, VoterAnnotation, VoterViewMode } from '../types';
import { convertToBengaliNumbers, convertToEnglishNumbers } from '../lib/bengaliUtils';
import { scoreBengaliFuzzyMatch } from '../lib/bengaliSearchUtils';
import { SECURE_RTDB_RULES_JSON } from '../lib/cloudStore';
import {
  FAVORITE_VILLAGES_EVENT,
  loadFavoriteVillages,
  sortWithFavoriteVillagesFirst,
  toggleFavoriteVillage,
} from '../lib/favoriteVillagesStore';
import { safeLocalGet, safeLocalSet } from '../lib/safeStorage';
import {
  addToSlipQueue,
  clearSlipQueue,
  getVoterUniqueKey,
  isVoterInSlipQueue,
  toggleVoterInSlipQueue,
} from '../lib/voterSlipUtils';
import {
  SUPPORT_TAGS_META,
  downloadVotersCsv,
  formatVoterShareText,
  toggleVoterStarred,
  toggleVoterSupporter,
  toggleVoterVoted,
} from '../lib/voterTrackerStore';
import { rankVoiceAlternatives } from '../lib/voiceSearchUtils';
import { VoiceSearchModal } from './VoiceSearchModal';
import { VoterCard } from './VoterCard';
import { VoterDetailTab } from './VoterDetailSheet';

interface SavedVotersScreenProps {
  villagesData: Record<string, Voter[]>;
  annotationsMap: Record<string, VoterAnnotation>;
  slipQueue: Voter[];
  allowSlipPrint?: boolean;
  isAdmin?: boolean;
  sharedRulesNeeded?: boolean;
  sharedSyncSource?: 'firebase' | 'server' | 'local';
  onAnnotationsChanged: () => void;
  onSlipQueueChanged: () => void;
  onBackHome: () => void;
  onOpenSlipModal: (voter?: Voter | null) => void;
  onOpenVoterDetail: (voter: Voter, tab?: VoterDetailTab) => void;
  showToast: (msg: string) => void;
}

type HubSection = 'starred' | 'supporter' | 'voted' | 'tagged' | 'queue';
type VillageGroupingMode = 'combined' | 'separate';
type SavedGenderFilter = 'all' | 'পুরুষ' | 'মহিলা';
type SavedVoteStatusFilter = 'all' | 'unvoted' | 'voted';
type SavedSortMode = 'serial' | 'recent' | 'name';

const SAVED_GROUPING_STORAGE_KEY = 'voter_saved_hub_grouping_v1';

function hasAnyAnnotation(ann?: VoterAnnotation): boolean {
  if (!ann) return false;
  return Boolean(
    ann.starred ||
      ann.voted ||
      ann.supportTag ||
      (ann.note && ann.note.trim()) ||
      (ann.phone && ann.phone.trim())
  );
}

function parseSerialNumeric(serialNo?: string): number {
  if (!serialNo) return 999999;
  const eng = convertToEnglishNumbers(String(serialNo)).replace(/\D/g, '');
  const n = parseInt(eng, 10);
  return Number.isFinite(n) ? n : 999999;
}

export const SavedVotersScreen: React.FC<SavedVotersScreenProps> = ({
  villagesData,
  annotationsMap,
  slipQueue,
  allowSlipPrint = true,
  isAdmin = false,
  sharedRulesNeeded = false,
  sharedSyncSource = 'local',
  onAnnotationsChanged,
  onSlipQueueChanged,
  onBackHome,
  onOpenSlipModal,
  onOpenVoterDetail,
  showToast,
}) => {
  const [section, setSection] = useState<HubSection>('starred');
  const [villageGroupingMode, setVillageGroupingMode] = useState<VillageGroupingMode>(() => {
    const stored = safeLocalGet(SAVED_GROUPING_STORAGE_KEY);
    return stored === 'separate' ? 'separate' : 'combined';
  });
  const [selectedVillage, setSelectedVillage] = useState<string>('');
  const [onlyVillagesWithSaved, setOnlyVillagesWithSaved] = useState<boolean>(false);
  const [tagFilter, setTagFilter] = useState<SupportTagType>('');
  const [genderFilter, setGenderFilter] = useState<SavedGenderFilter>('all');
  const [voteStatusFilter, setVoteStatusFilter] = useState<SavedVoteStatusFilter>('all');
  const [sortMode, setSortMode] = useState<SavedSortMode>('serial');
  const [query, setQuery] = useState('');
  const [isVoiceListening, setIsVoiceListening] = useState(false);
  const [viewMode, setViewMode] = useState<VoterViewMode>('card');
  const [visibleLimit, setVisibleLimit] = useState<number>(120);
  const [collapsedVillages, setCollapsedVillages] = useState<Record<string, boolean>>({});
  const [favoriteVillages, setFavoriteVillages] = useState<string[]>(() =>
    loadFavoriteVillages()
  );

  const favoriteSet = useMemo(() => new Set(favoriteVillages), [favoriteVillages]);

  useEffect(() => {
    const syncFavs = () => setFavoriteVillages(loadFavoriteVillages());
    window.addEventListener(FAVORITE_VILLAGES_EVENT, syncFavs);
    return () => window.removeEventListener(FAVORITE_VILLAGES_EVENT, syncFavs);
  }, []);

  const handleChangeGroupingMode = (mode: VillageGroupingMode) => {
    setVillageGroupingMode(mode);
    safeLocalSet(SAVED_GROUPING_STORAGE_KEY, mode);
  };

  const handleToggleFavoriteVillage = (e: React.MouseEvent, vName: string) => {
    e.stopPropagation();
    const res = toggleFavoriteVillage(vName);
    setFavoriteVillages(res.favorites);
    showToast(
      res.isFavorite
        ? `📌 "${vName}" ফেভারিট হিসেবে সবসময় সামনে থাকবে!`
        : `"${vName}" ফেভারিট তালিকা থেকে সরানো হয়েছে।`
    );
  };

  const rawVillageNames = useMemo(() => Object.keys(villagesData), [villagesData]);

  // Activity presence per village (used only for smart ordering & subtle dot indicator, never showing counts on tabs)
  const perVillageActivity = useMemo(() => {
    const map: Record<string, { hasSaved: boolean; hasInSection: Record<HubSection, boolean> }> =
      {};

    for (const vName of rawVillageNames) {
      const list = villagesData[vName] || [];
      let hasStarred = false;
      let hasSupporter = false;
      let hasVoted = false;
      let hasTagged = false;

      for (const v of list) {
        const ann = annotationsMap[getVoterUniqueKey(v)];
        if (!hasAnyAnnotation(ann)) continue;
        if (ann?.starred) hasStarred = true;
        if (ann?.supportTag === 'supporter') hasSupporter = true;
        if (ann?.voted) hasVoted = true;
        if (
          ann?.supportTag ||
          (ann?.note && ann.note.trim()) ||
          (ann?.phone && ann.phone.trim())
        ) {
          hasTagged = true;
        }
      }

      const hasQueue = slipQueue.some((qv) => qv.villageName === vName);
      map[vName] = {
        hasSaved: hasStarred || hasSupporter || hasVoted || hasTagged || hasQueue,
        hasInSection: {
          starred: hasStarred,
          supporter: hasSupporter,
          voted: hasVoted,
          tagged: hasTagged,
          queue: hasQueue,
        },
      };
    }
    return map;
  }, [villagesData, rawVillageNames, annotationsMap, slipQueue]);

  // Always keep Pinned / Favorite villages at the very front, followed by villages with saved data!
  const orderedVillageNames = useMemo(() => {
    const withDataFirst = [...rawVillageNames].sort((a, b) => {
      const aHas = perVillageActivity[a]?.hasSaved ? 1 : 0;
      const bHas = perVillageActivity[b]?.hasSaved ? 1 : 0;
      return bHas - aHas;
    });
    return sortWithFavoriteVillagesFirst(withDataFirst, (v) => v, favoriteVillages, true);
  }, [rawVillageNames, perVillageActivity, favoriteVillages]);

  const displayedVillageChips = useMemo(() => {
    if (!onlyVillagesWithSaved) return orderedVillageNames;
    const filtered = orderedVillageNames.filter(
      (vn) => favoriteSet.has(vn) || perVillageActivity[vn]?.hasSaved
    );
    return filtered.length > 0 ? filtered : orderedVillageNames;
  }, [orderedVillageNames, onlyVillagesWithSaved, favoriteSet, perVillageActivity]);

  // Keep selectedVillage valid & prioritize favorite villages or villages with saved entries
  useEffect(() => {
    if (orderedVillageNames.length === 0) {
      setSelectedVillage('');
      return;
    }
    if (selectedVillage && orderedVillageNames.includes(selectedVillage)) {
      return;
    }
    const favWithData = orderedVillageNames.find(
      (vn) => favoriteSet.has(vn) && perVillageActivity[vn]?.hasInSection[section]
    );
    const anyFav = orderedVillageNames.find((vn) => favoriteSet.has(vn));
    const firstWithSectionData = orderedVillageNames.find(
      (vn) => perVillageActivity[vn]?.hasInSection[section]
    );
    const firstWithAnyData = orderedVillageNames.find((vn) => perVillageActivity[vn]?.hasSaved);
    setSelectedVillage(
      favWithData || firstWithSectionData || anyFav || firstWithAnyData || orderedVillageNames[0]
    );
  }, [orderedVillageNames, selectedVillage, favoriteSet, perVillageActivity, section]);

  // Reset pagination slice when filters change
  useEffect(() => {
    setVisibleLimit(120);
  }, [section, villageGroupingMode, selectedVillage, genderFilter, voteStatusFilter, tagFilter, query]);

  // Scoped voters depending on Village Separation ('separate') vs Combined ('combined')
  const scopedVoters = useMemo(() => {
    if (villageGroupingMode === 'separate') {
      if (!selectedVillage) return [];
      return villagesData[selectedVillage] || [];
    }
    // Concatenate villages in favorite-first order!
    const all: Voter[] = [];
    for (const vn of orderedVillageNames) {
      const list = villagesData[vn];
      if (list && list.length > 0) {
        for (let i = 0; i < list.length; i++) all.push(list[i]);
      }
    }
    return all;
  }, [villagesData, villageGroupingMode, selectedVillage, orderedVillageNames]);

  const scopedSlipQueue = useMemo(() => {
    if (villageGroupingMode === 'separate') {
      if (!selectedVillage) return [];
      return slipQueue.filter((v) => v.villageName === selectedVillage);
    }
    return sortWithFavoriteVillagesFirst(
      slipQueue,
      (v) => v.villageName || '',
      favoriteVillages,
      true
    );
  }, [slipQueue, villageGroupingMode, selectedVillage, favoriteVillages]);

  const categorized = useMemo(() => {
    const starred: Voter[] = [];
    const supporter: Voter[] = [];
    const voted: Voter[] = [];
    const tagged: Voter[] = [];

    for (const v of scopedVoters) {
      const ann = annotationsMap[getVoterUniqueKey(v)];
      if (!ann) continue;
      if (ann.starred) starred.push(v);
      if (ann.supportTag === 'supporter') supporter.push(v);
      if (ann.voted) voted.push(v);
      if (
        ann.supportTag ||
        (ann.note && ann.note.trim()) ||
        (ann.phone && ann.phone.trim())
      ) {
        tagged.push(v);
      }
    }

    return { starred, supporter, voted, tagged };
  }, [scopedVoters, annotationsMap]);

  const activeList = useMemo(() => {
    let base: Voter[] = [];
    if (section === 'starred') base = categorized.starred;
    else if (section === 'supporter') base = categorized.supporter;
    else if (section === 'voted') base = categorized.voted;
    else if (section === 'tagged') {
      base = tagFilter
        ? categorized.tagged.filter(
            (v) => annotationsMap[getVoterUniqueKey(v)]?.supportTag === tagFilter
          )
        : categorized.tagged;
    } else {
      base = scopedSlipQueue;
    }

    // 1. Gender quick filter
    if (genderFilter !== 'all') {
      base = base.filter((v) => (v._gender || v.gender) === genderFilter);
    }

    // 2. Election-day vote status filter (e.g. unvoted supporters!)
    if (section !== 'voted' && voteStatusFilter !== 'all') {
      base = base.filter((v) => {
        const isVoted = Boolean(annotationsMap[getVoterUniqueKey(v)]?.voted);
        return voteStatusFilter === 'voted' ? isVoted : !isVoted;
      });
    }

    // 3. Bengali phonetic/fuzzy & numeric search
    const qTrim = query.trim();
    let matched = base;
    if (qTrim) {
      const qLower = qTrim.toLowerCase();
      const qEngDigits = convertToEnglishNumbers(qTrim).replace(/\D/g, '');
      matched = base.filter((v) => {
        const ann = annotationsMap[getVoterUniqueKey(v)];
        if (qEngDigits) {
          const serialEng = convertToEnglishNumbers(v.serialNo || '').replace(/\D/g, '');
          const nidEng = convertToEnglishNumbers(v.voterId || '').replace(/\D/g, '');
          const phoneEng = convertToEnglishNumbers(ann?.phone || '').replace(/\D/g, '');
          if (
            serialEng === qEngDigits ||
            nidEng.includes(qEngDigits) ||
            (phoneEng && phoneEng.includes(qEngDigits))
          ) {
            return true;
          }
        }
        return (
          scoreBengaliFuzzyMatch(v.name || '', qTrim) > 0 ||
          scoreBengaliFuzzyMatch(v.fatherName || '', qTrim) > 0 ||
          scoreBengaliFuzzyMatch(v.motherName || '', qTrim) > 0 ||
          scoreBengaliFuzzyMatch(v.villageName || '', qTrim) > 0 ||
          (ann?.note || '').toLowerCase().includes(qLower) ||
          (ann?.updatedBy || '').toLowerCase().includes(qLower)
        );
      });
    }

    // 4. Sort while preserving village grouping cleanly
    const sorted = [...matched];
    if (sortMode === 'recent') {
      sorted.sort((a, b) => {
        const ta = annotationsMap[getVoterUniqueKey(a)]?.updatedAt || 0;
        const tb = annotationsMap[getVoterUniqueKey(b)]?.updatedAt || 0;
        return tb - ta;
      });
    } else if (sortMode === 'name') {
      sorted.sort((a, b) => (a.name || '').localeCompare(b.name || '', 'bn'));
    } else {
      sorted.sort((a, b) => parseSerialNumeric(a.serialNo) - parseSerialNumeric(b.serialNo));
    }

    return sorted;
  }, [
    section,
    categorized,
    scopedSlipQueue,
    tagFilter,
    genderFilter,
    voteStatusFilter,
    sortMode,
    annotationsMap,
    query,
  ]);

  // Group combined list by village with Favorite/Pinned villages ALWAYS at the top!
  const groupedByVillage = useMemo(() => {
    const map = new Map<string, Voter[]>();
    for (const v of activeList) {
      const vn = v.villageName || 'অন্যান্য';
      if (!map.has(vn)) map.set(vn, []);
      map.get(vn)!.push(v);
    }
    const rawGroups = Array.from(map.entries()).map(([village, voters]) => ({
      village,
      voters,
    }));
    return sortWithFavoriteVillagesFirst(
      rawGroups,
      (g) => g.village,
      favoriteVillages,
      true
    );
  }, [activeList, favoriteVillages]);

  const hasActiveSubFilters =
    genderFilter !== 'all' ||
    (section !== 'voted' && voteStatusFilter !== 'all') ||
    query.trim() !== '' ||
    (section === 'tagged' && tagFilter !== '');

  const handleResetSubFilters = () => {
    setGenderFilter('all');
    setVoteStatusFilter('all');
    setTagFilter('');
    setQuery('');
  };

  const handleCopy = (voter: Voter) => {
    const txt = formatVoterShareText(voter);
    if (navigator.clipboard && window.isSecureContext) {
      navigator.clipboard.writeText(txt).then(() => showToast('ভোটার তথ্য কপি হয়েছে!'));
    }
  };

  const handleCopyVoterId = (id: string) => {
    if (navigator.clipboard && window.isSecureContext) {
      navigator.clipboard.writeText(id).then(() => showToast('ভোটার নম্বর কপি হয়েছে!'));
    }
  };

  const handleShareOrCopyActiveList = () => {
    if (activeList.length === 0) return;
    const sectionLabels: Record<HubSection, string> = {
      starred: 'বুকমার্ককৃত ভোটার তালিকা',
      supporter: 'আমাদের সমর্থক তালিকা',
      voted: 'ভোট সম্পন্ন ভোটার তালিকা',
      tagged: 'ট্যাগ ও নোটকৃত ভোটার তালিকা',
      queue: 'প্রিন্ট কিউ তালিকা',
    };
    const scopeTitle =
      villageGroupingMode === 'separate' && selectedVillage
        ? `${selectedVillage}`
        : 'হোগলাবুনিয়া ইউনিয়ন';

    const lines = activeList.slice(0, 100).map((v, idx) => {
      const ann = annotationsMap[getVoterUniqueKey(v)];
      const status = ann?.voted ? ' [ভোট দিয়েছেন ✅]' : '';
      const vPart = villageGroupingMode === 'combined' && v.villageName ? ` (${v.villageName})` : '';
      return `${convertToBengaliNumbers(idx + 1)}. ${v.name || '-'} — ক্রমিক: ${v.serialNo || '-'}, পিতা: ${v.fatherName || '-'}${vPart}${status}`;
    });

    const summaryText = `📋 ${sectionLabels[section]} (${scopeTitle})\n${lines.join('\n')}`;

    const native = typeof window !== 'undefined' ? (window as any).AndroidNative : null;
    if (native && typeof native.shareText === 'function') {
      try {
        native.shareText(sectionLabels[section], summaryText);
        return;
      } catch {
        // fallback to clipboard
      }
    }

    if (navigator.clipboard && window.isSecureContext) {
      navigator.clipboard
        .writeText(summaryText)
        .then(() => showToast('✅ সংরক্ষিত তালিকা ক্লিপবোর্ডে কপি হয়েছে!'));
    }
  };

  const handleCopyFirebaseRules = (openConsole = false) => {
    const fallbackCopy = () => {
      const ta = document.createElement('textarea');
      ta.value = SECURE_RTDB_RULES_JSON;
      ta.style.position = 'fixed';
      document.body.appendChild(ta);
      ta.select();
      try {
        document.execCommand('copy');
      } catch {}
      document.body.removeChild(ta);
    };

    if (navigator.clipboard && window.isSecureContext) {
      navigator.clipboard.writeText(SECURE_RTDB_RULES_JSON).catch(fallbackCopy);
    } else {
      fallbackCopy();
    }

    showToast(
      '✅ Firebase Rules কপি হয়েছে! খোলা পেজে আগের কোড মুছে Paste করে Publish বাটনে চাপ দিন।'
    );

    if (openConsole) {
      window.open(
        'https://console.firebase.google.com/project/voter-ba30b/database/voter-ba30b-default-rtdb/rules',
        '_blank',
        'noopener,noreferrer'
      );
    }
  };

  const renderVoterCardItem = (voter: Voter, idx: number) => {
    const vKey = getVoterUniqueKey(voter);
    return (
      <VoterCard
        key={`${vKey}_${idx}`}
        voter={voter}
        viewMode={viewMode}
        annotation={annotationsMap[vKey]}
        allowSlipPrint={allowSlipPrint}
        onCopy={handleCopy}
        onCopyVoterId={handleCopyVoterId}
        onPrint={(v) => onOpenSlipModal(v)}
        isQueued={isVoterInSlipQueue(voter, slipQueue)}
        onToggleQueue={(v) => {
          toggleVoterInSlipQueue(v);
          onSlipQueueChanged();
        }}
        onToggleStar={(v) => {
          toggleVoterStarred(v);
          onAnnotationsChanged();
        }}
        onToggleSupporter={(v) => {
          toggleVoterSupporter(v);
          onAnnotationsChanged();
        }}
        onToggleVoted={(v) => {
          toggleVoterVoted(v);
          onAnnotationsChanged();
        }}
        onOpenDetail={onOpenVoterDetail}
      />
    );
  };

  return (
    <div className="space-y-3.5 sm:space-y-4 animate-slide-down">
      {/* 1. Clean M3 Top Bar */}
      <div className="m3-card-elevated p-4 sm:p-5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={onBackHome}
            className="m3-icon-btn-tonal shrink-0"
            title="হোমে ফিরুন"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h1 className="text-base sm:text-lg font-black tracking-tight">
                সংরক্ষিত ভোটার ও সমর্থক হাব
              </h1>
              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-emerald-500/15 text-emerald-700 border border-emerald-500/30">
                <Cloud className="w-3 h-3" />
                <span>
                  {sharedSyncSource === 'firebase'
                    ? 'লাইভ ক্লাউড সিঙ্ক'
                    : 'টিম শেয়ার্ড মোড'}
                </span>
              </span>
            </div>
            <p className="text-xs text-[var(--md-on-surface-variant)] mt-0.5">
              বুকমার্ক, আমাদের সমর্থক ও ভোট সম্পন্ন ভোটারদের সহজ ব্যবস্থাপনা — ফেভারিট গ্রাম সবসময় সামনে থাকে
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5 sm:gap-2">
          <button
            type="button"
            onClick={() => setViewMode((m) => (m === 'card' ? 'compact' : 'card'))}
            className="m3-icon-btn-tonal"
            title={viewMode === 'card' ? 'কমপ্যাক্ট তালিকা ভিউ' : 'বিস্তারিত কার্ড ভিউ'}
          >
            {viewMode === 'card' ? (
              <List className="w-4 h-4" />
            ) : (
              <LayoutGrid className="w-4 h-4" />
            )}
          </button>

          {activeList.length > 0 && (
            <>
              <button
                type="button"
                onClick={handleShareOrCopyActiveList}
                className="m3-btn-tonal h-9 px-3 text-xs inline-flex items-center gap-1.5"
                title="তালিকা কপি বা শেয়ার করুন"
              >
                <Share2 className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">তালিকা শেয়ার</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  const suffix =
                    villageGroupingMode === 'separate' && selectedVillage
                      ? `${selectedVillage}_${section}`
                      : `all_villages_${section}`;
                  downloadVotersCsv(activeList, suffix);
                  showToast('CSV ফাইল ডাউনলোড শুরু হয়েছে!');
                }}
                className="m3-btn-primary-tonal h-9 px-3.5 text-xs inline-flex items-center gap-1.5"
              >
                <Download className="w-3.5 h-3.5" />
                <span>CSV</span>
              </button>
            </>
          )}
        </div>
      </div>

      {/* Admin Helper if Firebase RTDB shared_annotations rule hasn't been published yet */}
      {isAdmin && sharedRulesNeeded && (
        <div className="m3-card-outlined border-amber-300 bg-amber-50/80 text-amber-950 p-3.5 rounded-2xl flex flex-wrap items-center justify-between gap-2.5 text-xs">
          <div className="space-y-0.5 max-w-2xl">
            <div className="font-black">
              ⚡ ফায়ারবেস ক্লাউডে সকল মোবাইলের লাইভ বুকমার্ক শেয়ারিং সক্রিয় করতে Rules আপডেট করুন
            </div>
            <p className="text-[11px] opacity-85">
              নিচের বাটনে ক্লিক করে নতুন Rules কপি করুন এবং Firebase Console → Realtime Database → Rules এ পেস্ট করে Publish দিন।
            </p>
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            <button
              type="button"
              onClick={() => handleCopyFirebaseRules(false)}
              className="px-3 py-2 rounded-xl bg-white hover:bg-amber-100 text-amber-900 border border-amber-300 font-bold text-xs inline-flex items-center gap-1.5 cursor-pointer shrink-0"
            >
              <Copy className="w-3.5 h-3.5" />
              <span>Rules কপি করুন</span>
            </button>
            <button
              type="button"
              onClick={() => handleCopyFirebaseRules(true)}
              className="px-3 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-bold text-xs inline-flex items-center gap-1.5 cursor-pointer shrink-0"
            >
              <Copy className="w-3.5 h-3.5" />
              <span>কপি করে Rules পেজ খুলুন ↗</span>
            </button>
          </div>
        </div>
      )}

      {/* 2. Category Selector Tabs (Clean & clutter-free — strictly NO badge numbers per user preference!) */}
      <div
        className={`grid grid-cols-2 ${
          allowSlipPrint ? 'sm:grid-cols-5' : 'sm:grid-cols-4'
        } gap-2`}
      >
        {[
          {
            id: 'starred' as HubSection,
            title: 'বুকমার্ককৃত',
            icon: Bookmark,
            accent: 'text-amber-600',
          },
          {
            id: 'supporter' as HubSection,
            title: 'আমাদের সমর্থক',
            icon: Heart,
            accent: 'text-teal-600',
          },
          {
            id: 'voted' as HubSection,
            title: 'ভোট দিয়েছেন',
            icon: CheckCircle2,
            accent: 'text-emerald-600',
          },
          {
            id: 'tagged' as HubSection,
            title: 'ট্যাগ ও নোট',
            icon: StickyNote,
            accent: 'text-[var(--md-primary)]',
          },
          ...(allowSlipPrint
            ? [
                {
                  id: 'queue' as HubSection,
                  title: 'প্রিন্ট কিউ',
                  icon: Users,
                  accent: 'text-sky-600',
                },
              ]
            : []),
        ].map((item) => {
          const Icon = item.icon;
          const active = section === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setSection(item.id)}
              className={`px-3.5 py-3 rounded-2xl text-left transition cursor-pointer border flex items-center gap-2.5 ${
                active
                  ? 'm3-tonal-container border-[var(--md-primary)] ring-1 ring-[var(--md-primary)]/40 shadow-xs'
                  : 'm3-card-elevated hover:border-[var(--md-primary)]/40'
              }`}
            >
              <Icon className={`w-4 h-4 shrink-0 ${active ? '' : item.accent}`} />
              <span className="text-xs font-extrabold block truncate">{item.title}</span>
            </button>
          );
        })}
      </div>

      {/* Sub-filter chips for Tagged tab */}
      {section === 'tagged' && (
        <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-0.5">
          <button
            type="button"
            onClick={() => setTagFilter('')}
            className={`m3-chip ${tagFilter === '' ? 'm3-chip-selected' : ''}`}
          >
            সকল নোট ও ট্যাগ
          </button>
          {SUPPORT_TAGS_META.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTagFilter(t.id)}
              className={`m3-chip ${tagFilter === t.id ? 'm3-chip-selected' : ''}`}
            >
              {t.label}
            </button>
          ))}
        </div>
      )}

      {/* 3. Village View Mode + Favorite-First Village Bar */}
      <div className="m3-card-elevated p-3.5 sm:p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-xs sm:text-sm font-black">গ্রাম ফিল্টার ও ফেভারিট:</span>
            {favoriteVillages.length > 0 && (
              <span className="text-[10px] font-extrabold px-2 py-0.5 rounded-full bg-amber-400/20 text-amber-800 border border-amber-400/40">
                📌 ফেভারিট গ্রাম সামনে রাখা হয়েছে
              </span>
            )}
          </div>

          <div className="inline-flex rounded-2xl p-1 bg-[var(--md-surface-container-high)] gap-1">
            <button
              type="button"
              onClick={() => handleChangeGroupingMode('combined')}
              className={`px-3 py-1.5 rounded-xl text-xs font-extrabold inline-flex items-center gap-1.5 transition cursor-pointer ${
                villageGroupingMode === 'combined'
                  ? 'bg-[var(--md-primary)] text-[var(--md-on-primary)] shadow-xs'
                  : 'text-[var(--md-on-surface-variant)] hover:text-[var(--md-on-surface)]'
              }`}
            >
              <Globe className="w-3.5 h-3.5" />
              <span>সব গ্রাম একসাথে</span>
            </button>

            <button
              type="button"
              onClick={() => handleChangeGroupingMode('separate')}
              className={`px-3 py-1.5 rounded-xl text-xs font-extrabold inline-flex items-center gap-1.5 transition cursor-pointer ${
                villageGroupingMode === 'separate'
                  ? 'bg-[var(--md-primary)] text-[var(--md-on-primary)] shadow-xs'
                  : 'text-[var(--md-on-surface-variant)] hover:text-[var(--md-on-surface)]'
              }`}
            >
              <MapPin className="w-3.5 h-3.5" />
              <span>গ্রাম অনুযায়ী আলাদা</span>
            </button>
          </div>
        </div>

        {/* Horizontal Village Chips with Favorite Pin Toggle (always keeps favorite villages at front!) */}
        {orderedVillageNames.length > 0 && (
          <div className="pt-2 border-t border-[var(--md-outline-variant)]/50 space-y-2">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <span className="text-[11px] font-bold text-[var(--md-on-surface-variant)]">
                {villageGroupingMode === 'separate'
                  ? '📍 গ্রাম বেছে নিন (📌 চাপলে সেই গ্রাম সবসময় সামনে থাকবে):'
                  : '📌 যেকোনো গ্রাম ফেভারিট (পিন) করলে সবসময় সবার উপরে দেখাবে:'}
              </span>
              {villageGroupingMode === 'separate' && (
                <button
                  type="button"
                  onClick={() => setOnlyVillagesWithSaved((v) => !v)}
                  className={`text-[11px] font-extrabold px-2.5 py-1 rounded-full border transition cursor-pointer inline-flex items-center gap-1 ${
                    onlyVillagesWithSaved
                      ? 'm3-tonal-container border-[var(--md-primary)]'
                      : 'bg-[var(--md-surface-container-low)] border-[var(--md-outline-variant)] text-[var(--md-on-surface-variant)]'
                  }`}
                >
                  <Filter className="w-3 h-3" />
                  <span>{onlyVillagesWithSaved ? 'সংরক্ষিত গ্রাম' : 'সব গ্রাম'}</span>
                </button>
              )}
            </div>

            <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1">
              {displayedVillageChips.map((vName) => {
                const isSelected =
                  villageGroupingMode === 'separate' && selectedVillage === vName;
                const isFav = favoriteSet.has(vName);
                const hasSectionActivity = Boolean(
                  perVillageActivity[vName]?.hasInSection[section]
                );

                return (
                  <div
                    key={vName}
                    onClick={() => {
                      if (villageGroupingMode !== 'separate') {
                        handleChangeGroupingMode('separate');
                      }
                      setSelectedVillage(vName);
                    }}
                    className={`pl-3 pr-1.5 py-1.5 rounded-2xl text-xs font-extrabold shrink-0 inline-flex items-center gap-1.5 border transition cursor-pointer ${
                      isSelected
                        ? 'm3-tonal-container border-[var(--md-primary)] ring-1 ring-[var(--md-primary)] shadow-2xs'
                        : isFav
                        ? 'bg-amber-400/12 border-amber-400/60 hover:border-amber-500'
                        : 'bg-[var(--md-surface-container-low)] border-[var(--md-outline-variant)] hover:border-[var(--md-primary)]/50'
                    }`}
                  >
                    {hasSectionActivity && (
                      <span
                        className="w-2 h-2 rounded-full bg-emerald-500 shrink-0"
                        title="এই গ্রামে সংরক্ষিত ভোটার রয়েছে"
                      />
                    )}
                    <span>{vName}</span>
                    <button
                      type="button"
                      onClick={(e) => handleToggleFavoriteVillage(e, vName)}
                      aria-label={`${vName} ফেভারিট করুন`}
                      title={
                        isFav
                          ? 'ফেভারিট থেকে সরান'
                          : 'ফেভারিট হিসেবে সবসময় সামনে রাখুন'
                      }
                      className={`w-6 h-6 rounded-full inline-flex items-center justify-center transition cursor-pointer ${
                        isFav
                          ? 'bg-amber-400/30 text-amber-700'
                          : 'hover:bg-amber-400/20 text-[var(--md-on-surface-variant)] hover:text-amber-700'
                      }`}
                    >
                      <Pin className={`w-3 h-3 -rotate-45 ${isFav ? 'fill-current' : ''}`} />
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* 4. Smart Phonetic Search + Quick Gender / Vote Status / Sort Filters + Batch Print */}
      <div className="m3-card-elevated p-3.5 space-y-2.5">
        <div className="flex flex-col sm:flex-row gap-2.5 items-stretch sm:items-center">
          <div className="m3-search-bar flex-1 !min-h-[2.75rem]">
            <Search className="w-4 h-4 text-[var(--md-primary)] shrink-0" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={
                villageGroupingMode === 'separate' && selectedVillage
                  ? `"${selectedVillage}" গ্রামে নাম, পিতা, ক্রমিক বা নোটে খুঁজুন...`
                  : 'সংরক্ষিত তালিকায় নাম, পিতা, ক্রমিক বা নোটে খুঁজুন...'
              }
              className="w-full bg-transparent text-xs sm:text-sm font-medium focus:outline-none"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery('')}
                className="m3-icon-btn !w-7 !h-7"
              >
                <X className="w-4 h-4" />
              </button>
            )}
            <button
              type="button"
              onClick={() => setIsVoiceListening(true)}
              className="w-8 h-8 rounded-full flex items-center justify-center shrink-0 bg-[var(--md-primary-container)]/70 hover:bg-[var(--md-primary-container)] text-[var(--md-on-primary-container)] transition cursor-pointer"
              title="স্মার্ট বাংলা ভয়েস সার্চ"
            >
              <Mic className="w-3.5 h-3.5" />
            </button>
          </div>

          {allowSlipPrint && section === 'queue' && scopedSlipQueue.length > 0 && (
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => {
                  clearSlipQueue();
                  onSlipQueueChanged();
                  showToast('প্রিন্ট কিউ খালি করা হয়েছে');
                }}
                className="m3-btn-outlined h-10 px-3.5 text-xs inline-flex items-center gap-1.5 text-[var(--md-error)]"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>খালি করুন</span>
              </button>
              <button
                type="button"
                onClick={() => onOpenSlipModal(scopedSlipQueue[0])}
                className="m3-btn-filled h-10 px-4 text-xs inline-flex items-center gap-1.5"
              >
                <Printer className="w-4 h-4" />
                <span>একসাথে স্লিপ প্রিন্ট</span>
              </button>
            </div>
          )}

          {allowSlipPrint &&
            section !== 'queue' &&
            activeList.length > 0 &&
            activeList.length <= 40 && (
              <button
                type="button"
                onClick={() => {
                  addToSlipQueue(activeList);
                  onSlipQueueChanged();
                  showToast(
                    `${convertToBengaliNumbers(activeList.length)} জন ভোটার প্রিন্ট কিউতে যুক্ত হয়েছে!`
                  );
                }}
                className="m3-btn-tonal h-10 px-3.5 text-xs inline-flex items-center justify-center gap-1.5 shrink-0"
              >
                <Printer className="w-3.5 h-3.5" />
                <span>সবাইকে প্রিন্ট কিউতে নিন</span>
              </button>
            )}
        </div>

        {/* User-Friendly Quick Filter Row: Gender + Election-Day Unvoted/Voted + Sort */}
        <div className="flex items-center justify-between gap-2 flex-wrap pt-0.5">
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
            {/* Gender Filter Pills */}
            {(
              [
                ['all', 'সবাই'],
                ['পুরুষ', 'পুরুষ'],
                ['মহিলা', 'মহিলা'],
              ] as [SavedGenderFilter, string][]
            ).map(([gKey, gLabel]) => (
              <button
                key={gKey}
                type="button"
                onClick={() => setGenderFilter(gKey)}
                className={`h-7.5 px-2.5 rounded-full text-[11px] font-extrabold transition cursor-pointer shrink-0 ${
                  genderFilter === gKey
                    ? 'bg-[var(--md-primary)] text-[var(--md-on-primary)]'
                    : 'bg-[var(--md-surface-container-high)] text-[var(--md-on-surface-variant)] hover:bg-[var(--md-surface-container-highest)]'
                }`}
              >
                {gLabel}
              </button>
            ))}

            {/* Election-Day Vote Status Filter (e.g. Unvoted Supporters!) */}
            {section !== 'voted' && (
              <>
                <span className="text-[var(--md-outline-variant)] px-0.5">|</span>
                {(
                  [
                    ['all', 'সব ভোট অবস্থা'],
                    ['unvoted', '⏳ এখনো ভোট দেননি'],
                    ['voted', '✅ ভোট দিয়েছেন'],
                  ] as [SavedVoteStatusFilter, string][]
                ).map(([vsKey, vsLabel]) => (
                  <button
                    key={vsKey}
                    type="button"
                    onClick={() => setVoteStatusFilter(vsKey)}
                    className={`h-7.5 px-2.5 rounded-full text-[11px] font-extrabold transition cursor-pointer shrink-0 ${
                      voteStatusFilter === vsKey
                        ? 'm3-tonal-container ring-1 ring-[var(--md-primary)]'
                        : 'bg-[var(--md-surface-container-high)] text-[var(--md-on-surface-variant)] hover:bg-[var(--md-surface-container-highest)]'
                    }`}
                  >
                    {vsLabel}
                  </button>
                ))}
              </>
            )}

            {hasActiveSubFilters && (
              <button
                type="button"
                onClick={handleResetSubFilters}
                className="h-7.5 px-2.5 rounded-full text-[11px] font-extrabold text-[var(--md-error)] bg-[var(--md-error-container)]/40 hover:bg-[var(--md-error-container)]/70 cursor-pointer shrink-0"
              >
                রিসেট ✕
              </button>
            )}
          </div>

          {/* Sort Mode Selector */}
          <button
            type="button"
            onClick={() =>
              setSortMode((prev) =>
                prev === 'serial' ? 'recent' : prev === 'recent' ? 'name' : 'serial'
              )
            }
            className="h-7.5 px-2.5 rounded-full text-[11px] font-extrabold bg-[var(--md-surface-container-high)] hover:bg-[var(--md-surface-container-highest)] text-[var(--md-on-surface)] inline-flex items-center gap-1 cursor-pointer shrink-0"
            title="তালিকা সাজানোর ধরন বদলান"
          >
            <ArrowUpDown className="w-3 h-3 text-[var(--md-primary)]" />
            <span>
              {sortMode === 'serial'
                ? 'ক্রমিক অনুযায়ী'
                : sortMode === 'recent'
                ? 'নতুন যুক্ত আগে'
                : 'নাম অনুযায়ী'}
            </span>
          </button>
        </div>
      </div>

      {/* 5. Voters List (Single village in 'separate' mode, or collapsible Favorite-first village groups in 'combined' mode) */}
      {activeList.length === 0 ? (
        <div className="m3-card-outlined p-8 sm:p-10 text-center space-y-3">
          <div className="w-12 h-12 rounded-2xl m3-tonal-container flex items-center justify-center mx-auto">
            <Bookmark className="w-6 h-6" />
          </div>
          <div className="space-y-1">
            <h3 className="text-sm sm:text-base font-extrabold">
              {hasActiveSubFilters
                ? 'নির্বাচিত ফিল্টার বা সার্চে কোনো সংরক্ষিত ভোটার পাওয়া যায়নি'
                : villageGroupingMode === 'separate' && selectedVillage
                ? `"${selectedVillage}" গ্রামে এই বিভাগে এখনো কোনো ভোটার সংরক্ষিত নেই`
                : 'এই বিভাগে এখনো কোনো ভোটার সংরক্ষিত নেই'}
            </h3>
            <p className="text-xs text-[var(--md-on-surface-variant)] max-w-md mx-auto leading-relaxed">
              ভোটার তালিকা থেকে বুকমার্ক (⭐), আমাদের সমর্থক (💚) অথবা ভোট সম্পন্ন (✅) বাটনে ট্যাপ করলেই ভোটার এখানে স্বয়ংক্রিয়ভাবে সংরক্ষিত হবে।
            </p>
          </div>

          <div className="flex items-center justify-center gap-2 flex-wrap pt-1">
            {hasActiveSubFilters && (
              <button
                type="button"
                onClick={handleResetSubFilters}
                className="m3-btn-tonal h-9 px-4 text-xs"
              >
                ফিল্টার রিসেট করুন
              </button>
            )}
            {villageGroupingMode === 'separate' && (
              <button
                type="button"
                onClick={() => handleChangeGroupingMode('combined')}
                className="m3-btn-primary-tonal h-9 px-4 text-xs inline-flex items-center gap-1.5"
              >
                <Globe className="w-3.5 h-3.5" />
                <span>সব গ্রামের সংরক্ষিত তালিকা দেখুন</span>
              </button>
            )}
            <button
              type="button"
              onClick={onBackHome}
              className="m3-btn-outlined h-9 px-4 text-xs"
            >
              হোম পেজে যান
            </button>
          </div>
        </div>
      ) : villageGroupingMode === 'separate' ? (
        <div className="space-y-2.5">
          <div className="px-3.5 py-2.5 rounded-2xl m3-tonal-container text-xs font-black flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5">
              {favoriteSet.has(selectedVillage) ? (
                <Pin className="w-4 h-4 text-amber-600 fill-current -rotate-45" />
              ) : (
                <MapPin className="w-4 h-4" />
              )}
              <span>নির্বাচিত গ্রাম: {selectedVillage}</span>
              {favoriteSet.has(selectedVillage) && (
                <span className="text-[10px] px-2 py-0.5 rounded-full bg-amber-400/25 text-amber-900 font-extrabold">
                  ফেভারিট
                </span>
              )}
            </span>

            {selectedVillage && (
              <button
                type="button"
                onClick={(e) => handleToggleFavoriteVillage(e, selectedVillage)}
                className="px-2.5 py-1 rounded-xl bg-white/70 hover:bg-white text-[11px] font-extrabold inline-flex items-center gap-1 cursor-pointer transition"
              >
                <Pin
                  className={`w-3 h-3 -rotate-45 ${
                    favoriteSet.has(selectedVillage) ? 'fill-current text-amber-600' : ''
                  }`}
                />
                <span>
                  {favoriteSet.has(selectedVillage) ? 'ফেভারিট করা' : 'ফেভারিট করুন'}
                </span>
              </button>
            )}
          </div>

          <div className="flex flex-col gap-2.5">
            {activeList.slice(0, visibleLimit).map((voter, idx) => renderVoterCardItem(voter, idx))}
          </div>

          {activeList.length > visibleLimit && (
            <div className="text-center pt-2">
              <button
                type="button"
                onClick={() => setVisibleLimit((prev) => prev + 120)}
                className="m3-btn-tonal h-10 px-5 text-xs"
              >
                আরও ভোটার দেখান
              </button>
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-4">
          {groupedByVillage.map((group) => {
            const isFav = favoriteSet.has(group.village);
            const isCollapsed = Boolean(collapsedVillages[group.village]);
            return (
              <div key={group.village} className="space-y-2.5">
                <div
                  onClick={() =>
                    setCollapsedVillages((prev) => ({
                      ...prev,
                      [group.village]: !prev[group.village],
                    }))
                  }
                  className={`px-3.5 py-2.5 rounded-2xl text-xs font-black flex items-center justify-between gap-2 cursor-pointer transition ${
                    isFav
                      ? 'bg-amber-400/20 text-[var(--md-on-surface)] border border-amber-400/50'
                      : 'm3-secondary-container'
                  }`}
                >
                  <div className="flex items-center gap-2 min-w-0">
                    {isFav ? (
                      <Pin className="w-4 h-4 text-amber-600 fill-current -rotate-45 shrink-0" />
                    ) : (
                      <MapPin className="w-4 h-4 shrink-0" />
                    )}
                    <span className="truncate">গ্রাম: {group.village}</span>
                    {isFav && (
                      <span className="text-[10px] px-2 py-0.5 rounded-full bg-amber-400/30 text-amber-900 font-extrabold shrink-0">
                        📌 ফেভারিট
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={(e) => handleToggleFavoriteVillage(e, group.village)}
                      title={
                        isFav
                          ? 'ফেভারিট থেকে সরান'
                          : 'এই গ্রামটি ফেভারিট করে সবসময় উপরে রাখুন'
                      }
                      className={`px-2 py-1 rounded-xl text-[11px] font-extrabold inline-flex items-center gap-1 transition cursor-pointer ${
                        isFav
                          ? 'bg-amber-400/35 text-amber-950'
                          : 'bg-black/5 hover:bg-amber-400/20'
                      }`}
                    >
                      <Pin className={`w-3 h-3 -rotate-45 ${isFav ? 'fill-current' : ''}`} />
                      <span className="hidden sm:inline">
                        {isFav ? 'ফেভারিট' : 'পিন করুন'}
                      </span>
                    </button>
                    <ChevronDown
                      className={`w-4 h-4 transition-transform ${
                        isCollapsed ? '-rotate-90' : ''
                      }`}
                    />
                  </div>
                </div>

                {!isCollapsed && (
                  <div className="flex flex-col gap-2.5">
                    {group.voters
                      .slice(0, visibleLimit)
                      .map((voter, idx) => renderVoterCardItem(voter, idx))}

                    {group.voters.length > visibleLimit && (
                      <div className="text-center pt-1">
                        <button
                          type="button"
                          onClick={() => setVisibleLimit((prev) => prev + 120)}
                          className="m3-btn-tonal h-9 px-4 text-xs"
                        >
                          আরও ভোটার দেখান
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      <VoiceSearchModal
        isOpen={isVoiceListening}
        activeField="name"
        scopeLabel={
          villageGroupingMode === 'separate' && selectedVillage
            ? `সংরক্ষিত • ${selectedVillage}`
            : 'সংরক্ষিত ভোটার'
        }
        onClose={() => setIsVoiceListening(false)}
        onResult={(primary, alternatives) => {
          const { best } = rankVoiceAlternatives(
            alternatives.length > 0 ? alternatives : [primary],
            {
              voters: scopedVoters,
              villagesData,
              defaultField: 'name',
              villageNames: orderedVillageNames,
            }
          );
          if (best.villageName && orderedVillageNames.includes(best.villageName)) {
            setSelectedVillage(best.villageName);
          }
          if (best.gender === 'পুরুষ' || best.gender === 'মহিলা') {
            setGenderFilter(best.gender);
          }
          setQuery(best.query);
          showToast(`🎙️ ${best.summaryHint}`);
        }}
      />
    </div>
  );
};
