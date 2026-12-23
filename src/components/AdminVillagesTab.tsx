import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CloudVillageRecord,
  deleteCloudVillage,
  loadCachedCloudVillages,
  parseVillageVoterJsonInput,
  saveCloudVillage,
  syncCloudVillagesWithCache,
} from '../lib/cloudVillageStore';
import {
  convertToBengaliNumbers,
  normalizeBengaliText,
  resolveVillagePollingCenter,
  resolveVillageWardNo,
} from '../lib/bengaliUtils';
import { formatBengaliDateTime } from '../lib/sessionUtils';
import { Voter } from '../types';

interface AdminVillagesTabProps {
  currentUserEmail: string;
  allVillageNames: string[];
  bundledVillageNames: string[];
  onVillagesChanged: () => void;
  onShowNotice: (msg: string) => void;
  onOpenControlsTab?: () => void;
}

type UploadMode = 'add_new' | 'replace_existing';
type JsonInputMode = 'single' | 'split';

export const AdminVillagesTab: React.FC<AdminVillagesTabProps> = ({
  currentUserEmail,
  allVillageNames,
  bundledVillageNames,
  onVillagesChanged,
  onShowNotice,
  onOpenControlsTab,
}) => {
  const [uploadMode, setUploadMode] = useState<UploadMode>('add_new');
  const [jsonInputMode, setJsonInputMode] = useState<JsonInputMode>('single');

  const [villageName, setVillageName] = useState('');
  const [selectedReplaceVillage, setSelectedReplaceVillage] = useState(
    allVillageNames[0] || ''
  );
  const [wardNo, setWardNo] = useState('');
  const [pollingCenter, setPollingCenter] = useState('');
  const [autoDetectInfo, setAutoDetectInfo] = useState<{
    village?: string;
    ward?: string;
    center?: string;
    matchedExisting: boolean;
  } | null>(null);

  // Uploaded file states
  const [maleFileName, setMaleFileName] = useState('');
  const [femaleFileName, setFemaleFileName] = useState('');
  const [singleFileName, setSingleFileName] = useState('');
  const [maleVoters, setMaleVoters] = useState<Voter[]>([]);
  const [femaleVoters, setFemaleVoters] = useState<Voter[]>([]);
  const [singleVoters, setSingleVoters] = useState<Voter[]>([]);
  const [parseError, setParseError] = useState<string | null>(null);

  const [isSaving, setIsSaving] = useState(false);
  const [saveWarning, setSaveWarning] = useState<string | null>(null);

  const [cloudVillages, setCloudVillages] = useState<Record<string, CloudVillageRecord>>({});
  const [loadingCloudList, setLoadingCloudList] = useState(true);
  const [confirmDeleteKey, setConfirmDeleteKey] = useState<string | null>(null);
  const [deletingKey, setDeletingKey] = useState<string | null>(null);

  const maleInputRef = useRef<HTMLInputElement | null>(null);
  const femaleInputRef = useRef<HTMLInputElement | null>(null);
  const singleInputRef = useRef<HTMLInputElement | null>(null);

  const bundledSet = useMemo(() => new Set(bundledVillageNames), [bundledVillageNames]);

  const findExistingVillageMatch = useCallback(
    (candidateName: string): string | null => {
      const targetNorm = normalizeBengaliText(candidateName || '').trim();
      if (!targetNorm) return null;
      for (const existing of allVillageNames) {
        if (normalizeBengaliText(existing).trim() === targetNorm) {
          return existing;
        }
      }
      return null;
    },
    [allVillageNames]
  );

  const prefillMetaForExistingVillage = useCallback(
    (target: string) => {
      if (!target) return;
      const existingCloud = Object.values(cloudVillages).find((c) => c.name === target);
      setWardNo(existingCloud?.wardNo || resolveVillageWardNo(target) || '');
      setPollingCenter(
        existingCloud?.pollingCenter || resolveVillagePollingCenter(target) || ''
      );
    },
    [cloudVillages]
  );

  const refreshCloudList = useCallback(async (syncRemote = true) => {
    setLoadingCloudList(true);
    try {
      const local = await loadCachedCloudVillages();
      setCloudVillages(local);
      if (syncRemote) {
        const synced = await syncCloudVillagesWithCache(5000);
        setCloudVillages(synced);
      }
    } finally {
      setLoadingCloudList(false);
    }
  }, []);

  useEffect(() => {
    refreshCloudList(true);
  }, [refreshCloudList]);

  const resetFileSelections = () => {
    setMaleFileName('');
    setFemaleFileName('');
    setSingleFileName('');
    setMaleVoters([]);
    setFemaleVoters([]);
    setSingleVoters([]);
    setAutoDetectInfo(null);
    setParseError(null);
    setSaveWarning(null);
    if (maleInputRef.current) maleInputRef.current.value = '';
    if (femaleInputRef.current) femaleInputRef.current.value = '';
    if (singleInputRef.current) singleInputRef.current.value = '';
  };

  const activeVillageName =
    uploadMode === 'replace_existing' ? selectedReplaceVillage.trim() : villageName.trim();

  const combinedPreviewVoters = useMemo(() => {
    return jsonInputMode === 'split'
      ? [...maleVoters, ...femaleVoters]
      : singleVoters;
  }, [jsonInputMode, maleVoters, femaleVoters, singleVoters]);

  const previewStats = useMemo(() => {
    let males = 0;
    let females = 0;
    let migrated = 0;
    for (const v of combinedPreviewVoters) {
      if (v._isMigrated) migrated++;
      if (v.gender === 'মহিলা') females++;
      else males++;
    }
    return {
      total: combinedPreviewVoters.length,
      males,
      females,
      migrated,
    };
  }, [combinedPreviewVoters]);

  const handleJsonFilePick = (
    file: File | undefined,
    slot: 'male' | 'female' | 'single'
  ) => {
    if (!file) return;
    setParseError(null);
    setSaveWarning(null);

    const reader = new FileReader();
    reader.onload = () => {
      const text = typeof reader.result === 'string' ? reader.result : '';
      // Parse directly from JSON first so embedded villageName/wardNo/pollingCenter are auto-detected cleanly
      const result = parseVillageVoterJsonInput(text, {
        fallbackGender:
          slot === 'male' ? 'পুরুষ' : slot === 'female' ? 'মহিলা' : undefined,
      });

      if (!result.success) {
        setParseError(`"${file.name}" পড়া যায়নি: ${result.error}`);
        return;
      }

      const detectedVillage = result.detectedVillageName?.trim() || '';
      const matchedExisting = detectedVillage ? findExistingVillageMatch(detectedVillage) : null;
      const resolvedVillage = matchedExisting || detectedVillage || activeVillageName;

      // Auto-select Replace vs Add New mode based on JSON villageName
      if (detectedVillage) {
        if (matchedExisting) {
          setUploadMode('replace_existing');
          setSelectedReplaceVillage(matchedExisting);
        } else {
          setUploadMode('add_new');
          setVillageName(detectedVillage);
        }
      }

      // Auto-fill wardNo from JSON, falling back to known village metadata if JSON didn't include it
      const existingCloud = resolvedVillage
        ? Object.values(cloudVillages).find((c) => c.name === resolvedVillage)
        : undefined;
      const resolvedWard =
        result.detectedWardNo ||
        existingCloud?.wardNo ||
        (resolvedVillage ? resolveVillageWardNo(resolvedVillage) : '') ||
        wardNo.trim();
      const resolvedCenter =
        result.detectedPollingCenter ||
        existingCloud?.pollingCenter ||
        (resolvedVillage ? resolveVillagePollingCenter(resolvedVillage) : '') ||
        pollingCenter.trim();

      if (resolvedWard) setWardNo(resolvedWard);
      if (resolvedCenter) setPollingCenter(resolvedCenter);

      if (detectedVillage || result.detectedWardNo || result.detectedPollingCenter) {
        setAutoDetectInfo({
          village: resolvedVillage || undefined,
          ward: resolvedWard || undefined,
          center: resolvedCenter || undefined,
          matchedExisting: Boolean(matchedExisting),
        });
      }

      if (slot === 'male') {
        setMaleFileName(file.name);
        setMaleVoters(result.voters);
      } else if (slot === 'female') {
        setFemaleFileName(file.name);
        setFemaleVoters(result.voters);
      } else {
        setSingleFileName(file.name);
        setSingleVoters(result.voters);
      }
    };
    reader.onerror = () => {
      setParseError(`"${file.name}" ফাইলটি রিড করতে সমস্যা হয়েছে।`);
    };
    reader.readAsText(file, 'utf-8');
  };

  const handleSaveVillage = async (e: React.FormEvent) => {
    e.preventDefault();
    setParseError(null);
    setSaveWarning(null);

    if (!activeVillageName) {
      setParseError('দয়া করে গ্রামের নাম লিখুন বা নির্বাচন করুন।');
      return;
    }
    if (combinedPreviewVoters.length === 0) {
      setParseError('দয়া করে অন্তত একটি বৈধ JSON ফাইল সিলেক্ট করুন।');
      return;
    }

    setIsSaving(true);
    try {
      const res = await saveCloudVillage({
        villageName: activeVillageName,
        wardNo: wardNo.trim() || undefined,
        pollingCenter: pollingCenter.trim() || undefined,
        voters: combinedPreviewVoters,
        updatedBy: currentUserEmail,
      });

      if (!res.success) {
        setParseError(res.error || 'গ্রাম সেভ করা যায়নি।');
        return;
      }

      if (!res.cloudSynced && res.error) {
        setSaveWarning(res.error);
      }

      await refreshCloudList(false);
      onVillagesChanged();

      const actionWord =
        uploadMode === 'replace_existing' ? 'রিপ্লেস' : 'যুক্ত';
      onShowNotice(
        res.cloudSynced
          ? `✅ "${activeVillageName}" (${convertToBengaliNumbers(
              combinedPreviewVoters.length
            )} জন ভোটার) সফলভাবে ক্লাউডে ${actionWord} হয়েছে!`
          : `⚠️ "${activeVillageName}" লোকাল প্রিভিউতে ${actionWord} হয়েছে (ক্লাউড সিঙ্ক বাকি)।`
      );

      resetFileSelections();
      if (uploadMode === 'add_new') {
        setVillageName('');
        setWardNo('');
        setPollingCenter('');
      }
    } finally {
      setIsSaving(false);
    }
  };

  const handleDeleteCloudVillage = async (rec: CloudVillageRecord) => {
    setDeletingKey(rec.key);
    try {
      const res = await deleteCloudVillage(rec.key);
      await refreshCloudList(false);
      onVillagesChanged();
      setConfirmDeleteKey(null);
      const isBundled = bundledSet.has(rec.name);
      onShowNotice(
        isBundled
          ? `↩️ "${rec.name}"-এর ক্লাউড রিপ্লেসমেন্ট মুছে মূল অ্যাপের ডাটা ফিরিয়ে আনা হয়েছে।`
          : `🗑️ নতুন গ্রাম "${rec.name}" তালিকা থেকে মুছে ফেলা হয়েছে।`
      );
      if (!res.cloudSynced && res.error) {
        setSaveWarning(`লোকাল থেকে মুছেছে, তবে ক্লাউড ডিলিট ত্রুটি: ${res.error}`);
      }
    } finally {
      setDeletingKey(null);
    }
  };

  const handleDownloadBackupJson = (rec: CloudVillageRecord) => {
    const payload = {
      name: rec.name,
      wardNo: rec.wardNo || '',
      pollingCenter: rec.pollingCenter || '',
      updatedAt: rec.updatedAt,
      voters: rec.voters,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: 'application/json;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${rec.name}_voters.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    onShowNotice(`⬇️ "${rec.name}"-এর JSON ব্যাকআপ ডাউনলোড হয়েছে!`);
  };

  const handleQuickReplaceFromList = (rec: CloudVillageRecord) => {
    setUploadMode('replace_existing');
    setSelectedReplaceVillage(rec.name);
    setWardNo(rec.wardNo || '');
    setPollingCenter(rec.pollingCenter || '');
    resetFileSelections();
  };

  const cloudList = useMemo(
    () => Object.values(cloudVillages).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0)),
    [cloudVillages]
  );

  return (
    <div className="space-y-4">
      {/* JSON Upload & Auto-Detect Card */}
      <div className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 shadow-xs space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          <div>
            <h4 className="font-extrabold text-slate-900 text-sm sm:text-base flex items-center gap-2">
              <span>🏡</span>
              <span>JSON ফাইল দিয়ে গ্রাম যুক্ত ও রিপ্লেস</span>
            </h4>
            <p className="text-[11px] text-slate-500 mt-0.5">
              শুধু JSON ফাইল সিলেক্ট করুন — গ্রাম, ওয়ার্ড, কেন্দ্র ও নতুন/রিপ্লেস সব অটো বসে যাবে।
            </p>
          </div>
        </div>

        <form onSubmit={handleSaveVillage} className="space-y-3.5">
          {/* Step 1: JSON File Picker (Primary — Single Combined JSON by default) */}
          <div className="space-y-2">
            <div className="flex items-center justify-between flex-wrap gap-2">
              <label className="text-xs font-extrabold text-slate-800">
                ১. ভোটার JSON ফাইল নির্বাচন করুন
              </label>
              <div className="inline-flex rounded-lg border border-slate-200 overflow-hidden text-[11px] font-bold">
                <button
                  type="button"
                  onClick={() => {
                    setJsonInputMode('single');
                    setMaleFileName('');
                    setFemaleFileName('');
                    setMaleVoters([]);
                    setFemaleVoters([]);
                    setParseError(null);
                  }}
                  className={`px-2.5 py-1 cursor-pointer transition ${
                    jsonInputMode === 'single'
                      ? 'bg-slate-900 text-white'
                      : 'bg-white text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  একটি JSON ফাইল
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setJsonInputMode('split');
                    setSingleFileName('');
                    setSingleVoters([]);
                    setParseError(null);
                  }}
                  className={`px-2.5 py-1 cursor-pointer transition ${
                    jsonInputMode === 'split'
                      ? 'bg-slate-900 text-white'
                      : 'bg-white text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  পুরুষ + মহিলা আলাদা
                </button>
              </div>
            </div>

            {jsonInputMode === 'single' ? (
              <div className="border-2 border-dashed border-indigo-300 bg-indigo-50/40 rounded-xl p-3.5 space-y-2">
                <div className="flex items-center justify-between flex-wrap gap-1.5">
                  <span className="text-xs font-extrabold text-indigo-950">
                    📦 সম্পূর্ণ গ্রামের JSON ফাইল (পুরুষ + মহিলা একসাথে)
                  </span>
                  {singleVoters.length > 0 && (
                    <span className="text-[10px] font-extrabold px-2 py-0.5 rounded-full bg-indigo-600 text-white">
                      {convertToBengaliNumbers(singleVoters.length)} জন ভোটার
                    </span>
                  )}
                </div>
                <input
                  ref={singleInputRef}
                  type="file"
                  accept=".json,application/json"
                  onChange={(e) => handleJsonFilePick(e.target.files?.[0], 'single')}
                  className="w-full text-xs file:mr-2.5 file:py-2 file:px-3.5 file:rounded-xl file:border-0 file:text-xs file:font-extrabold file:bg-indigo-600 file:text-white hover:file:bg-indigo-700 cursor-pointer"
                />
                {singleFileName ? (
                  <p className="text-[11px] text-indigo-900 font-bold truncate">
                    📄 নির্বাচিত ফাইল: {singleFileName}
                  </p>
                ) : (
                  <p className="text-[10px] text-slate-500">
                    ফাইলের ভেতরে গ্রাম, ওয়ার্ড বা ভোটকেন্দ্রের তথ্য থাকলে নিচে স্বয়ংক্রিয়ভাবে বসে যাবে।
                  </p>
                )}
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="border-2 border-dashed border-sky-200 bg-sky-50/40 rounded-xl p-3 space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-extrabold text-sky-900">
                      👨 পুরুষ ভোটার JSON (`male.json`)
                    </span>
                    {maleVoters.length > 0 && (
                      <span className="text-[10px] font-extrabold px-2 py-0.5 rounded-full bg-sky-600 text-white">
                        {convertToBengaliNumbers(maleVoters.length)} জন
                      </span>
                    )}
                  </div>
                  <input
                    ref={maleInputRef}
                    type="file"
                    accept=".json,application/json"
                    onChange={(e) => handleJsonFilePick(e.target.files?.[0], 'male')}
                    className="w-full text-[11px] file:mr-2 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:text-[11px] file:font-bold file:bg-sky-600 file:text-white hover:file:bg-sky-700 cursor-pointer"
                  />
                  {maleFileName && (
                    <p className="text-[10px] text-sky-800 font-semibold truncate">
                      📄 {maleFileName}
                    </p>
                  )}
                </div>

                <div className="border-2 border-dashed border-rose-200 bg-rose-50/40 rounded-xl p-3 space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-extrabold text-rose-900">
                      👩 মহিলা ভোটার JSON (`female.json`)
                    </span>
                    {femaleVoters.length > 0 && (
                      <span className="text-[10px] font-extrabold px-2 py-0.5 rounded-full bg-rose-600 text-white">
                        {convertToBengaliNumbers(femaleVoters.length)} জন
                      </span>
                    )}
                  </div>
                  <input
                    ref={femaleInputRef}
                    type="file"
                    accept=".json,application/json"
                    onChange={(e) => handleJsonFilePick(e.target.files?.[0], 'female')}
                    className="w-full text-[11px] file:mr-2 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:text-[11px] file:font-bold file:bg-rose-600 file:text-white hover:file:bg-rose-700 cursor-pointer"
                  />
                  {femaleFileName && (
                    <p className="text-[10px] text-rose-800 font-semibold truncate">
                      📄 {femaleFileName}
                    </p>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Auto-Detected Banner */}
          {autoDetectInfo && (
            <div
              className={`p-3 rounded-xl border text-xs font-bold flex flex-wrap items-center justify-between gap-2 ${
                autoDetectInfo.matchedExisting
                  ? 'bg-indigo-50 border-indigo-200 text-indigo-900'
                  : 'bg-emerald-50 border-emerald-200 text-emerald-900'
              }`}
            >
              <span>
                ✨ JSON থেকে অটো বসেছে:
                {autoDetectInfo.village ? ` গ্রাম "${autoDetectInfo.village}"` : ''}
                {autoDetectInfo.ward ? ` • ওয়ার্ড ${autoDetectInfo.ward}` : ''}
                {autoDetectInfo.center ? ` • কেন্দ্র: ${autoDetectInfo.center}` : ''}
              </span>
              <span
                className={`text-[10px] font-extrabold px-2 py-0.5 rounded-full ${
                  autoDetectInfo.matchedExisting
                    ? 'bg-indigo-600 text-white'
                    : 'bg-emerald-600 text-white'
                }`}
              >
                {autoDetectInfo.matchedExisting
                  ? '🔄 পুরনো গ্রাম রিপ্লেস হবে'
                  : '➕ নতুন গ্রাম হিসেবে যুক্ত হবে'}
              </span>
            </div>
          )}

          {/* Add New vs Replace Existing Toggle (auto-switched on JSON pick, manually overridable) */}
          <div className="grid grid-cols-2 gap-2 p-1 bg-slate-100 rounded-xl">
            <button
              type="button"
              onClick={() => {
                setUploadMode('add_new');
              }}
              className={`py-2 px-3 rounded-lg text-xs font-extrabold transition cursor-pointer ${
                uploadMode === 'add_new'
                  ? 'bg-emerald-600 text-white shadow-xs'
                  : 'text-slate-700 hover:bg-white/70'
              }`}
            >
              ➕ নতুন গ্রাম যুক্ত করুন
            </button>
            <button
              type="button"
              onClick={() => {
                setUploadMode('replace_existing');
                const target = selectedReplaceVillage || allVillageNames[0] || '';
                if (target) {
                  setSelectedReplaceVillage(target);
                  if (!wardNo.trim() && !pollingCenter.trim()) {
                    prefillMetaForExistingVillage(target);
                  }
                }
              }}
              className={`py-2 px-3 rounded-lg text-xs font-extrabold transition cursor-pointer ${
                uploadMode === 'replace_existing'
                  ? 'bg-indigo-600 text-white shadow-xs'
                  : 'text-slate-700 hover:bg-white/70'
              }`}
            >
              🔄 পুরনো গ্রাম রিপ্লেস করুন
            </button>
          </div>

          {/* Village Name / Selector + Ward + Polling Center (Auto-filled from JSON, editable if needed) */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            {uploadMode === 'add_new' ? (
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  গ্রামের নাম (অটো বসবে) <span className="text-red-500">*</span>
                </label>
                <input
                  type="text"
                  value={villageName}
                  onChange={(e) => setVillageName(e.target.value)}
                  placeholder="JSON থেকে অটো বসবে"
                  className="w-full px-3 py-2 text-xs rounded-xl border border-slate-300 focus:border-emerald-500 focus:outline-none font-bold"
                />
              </div>
            ) : (
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  যে গ্রামটি রিপ্লেস হবে <span className="text-red-500">*</span>
                </label>
                <select
                  value={selectedReplaceVillage}
                  onChange={(e) => {
                    const next = e.target.value;
                    setSelectedReplaceVillage(next);
                    prefillMetaForExistingVillage(next);
                  }}
                  className="w-full px-3 py-2 text-xs rounded-xl border border-slate-300 focus:border-indigo-500 focus:outline-none font-bold bg-white"
                >
                  {allVillageNames.map((vn) => (
                    <option key={vn} value={vn}>
                      {vn}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                ওয়ার্ড নং (অটো বসবে)
              </label>
              <input
                type="text"
                value={wardNo}
                onChange={(e) => setWardNo(e.target.value)}
                placeholder="যেমন: ০৬"
                className="w-full px-3 py-2 text-xs rounded-xl border border-slate-300 focus:border-emerald-500 focus:outline-none font-bold"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                ভোটকেন্দ্রের নাম (অটো বসবে)
              </label>
              <input
                type="text"
                value={pollingCenter}
                onChange={(e) => setPollingCenter(e.target.value)}
                placeholder="JSON বা অ্যাপ থেকে অটো বসবে"
                className="w-full px-3 py-2 text-xs rounded-xl border border-slate-300 focus:border-emerald-500 focus:outline-none"
              />
            </div>
          </div>

          {/* Live Validation Error */}
          {parseError && (
            <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-800 text-xs font-bold">
              ❌ {parseError}
            </div>
          )}

          {/* Cloud Sync Warning */}
          {saveWarning && (
            <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs font-semibold flex flex-wrap items-center justify-between gap-2">
              <span>⚠️ {saveWarning}</span>
              {onOpenControlsTab && (
                <button
                  type="button"
                  onClick={onOpenControlsTab}
                  className="px-2.5 py-1 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-[11px] font-bold cursor-pointer"
                >
                  Firebase Rules দেখুন →
                </button>
              )}
            </div>
          )}

          {/* Live Parsed Preview Box */}
          {combinedPreviewVoters.length > 0 && (
            <div className="bg-emerald-50/70 border border-emerald-200 rounded-xl p-3.5 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs font-extrabold text-emerald-950">
                  ✅ যাচাইকৃত প্রিভিউ — {activeVillageName || '(গ্রামের নাম লিখুন)'}
                  {wardNo ? ` (ওয়ার্ড ${wardNo})` : ''}
                </div>
                <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-bold">
                  <span className="px-2 py-0.5 rounded-full bg-emerald-700 text-white">
                    মোট: {convertToBengaliNumbers(previewStats.total)}
                  </span>
                  <span className="px-2 py-0.5 rounded-full bg-sky-100 text-sky-900">
                    পুরুষ: {convertToBengaliNumbers(previewStats.males)}
                  </span>
                  <span className="px-2 py-0.5 rounded-full bg-rose-100 text-rose-900">
                    মহিলা: {convertToBengaliNumbers(previewStats.females)}
                  </span>
                  {previewStats.migrated > 0 && (
                    <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-900">
                      মাইগ্রেট: {convertToBengaliNumbers(previewStats.migrated)}
                    </span>
                  )}
                </div>
              </div>

              <div className="bg-white rounded-lg border border-emerald-200/80 divide-y divide-slate-100 text-[11px]">
                {combinedPreviewVoters.slice(0, 3).map((v, i) => (
                  <div key={i} className="px-2.5 py-1.5 flex flex-wrap items-center justify-between gap-1">
                    <span className="font-bold text-slate-900">
                      {v.serialNo || convertToBengaliNumbers(i + 1)}. {v.name || '-'} ({v.gender})
                    </span>
                    <span className="text-slate-500">
                      পিতা: {v.fatherName || '-'} • আইডি: {v.voterId || '-'}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Action Buttons */}
          <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
            {combinedPreviewVoters.length > 0 && (
              <button
                type="button"
                onClick={resetFileSelections}
                className="px-3.5 py-2 rounded-xl border border-slate-300 text-slate-700 hover:bg-slate-50 text-xs font-bold cursor-pointer"
              >
                রিসেট
              </button>
            )}
            <button
              type="submit"
              disabled={isSaving || combinedPreviewVoters.length === 0 || !activeVillageName}
              className={`px-4 py-2.5 rounded-xl text-white text-xs font-extrabold shadow-xs transition cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
                uploadMode === 'replace_existing'
                  ? 'bg-indigo-600 hover:bg-indigo-700'
                  : 'bg-emerald-600 hover:bg-emerald-700'
              }`}
            >
              {isSaving
                ? '⏳ ক্লাউডে আপলোড হচ্ছে...'
                : uploadMode === 'replace_existing'
                ? '🔄 গ্রাম রিপ্লেস ও লাইভ করুন'
                : '☁️ নতুন গ্রাম সেভ ও লাইভ করুন'}
            </button>
          </div>
        </form>
      </div>

      {/* Cloud Managed Villages List */}
      <div className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 shadow-xs space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h4 className="font-extrabold text-slate-900 text-sm flex items-center gap-1.5">
              <span>☁️</span>
              <span>
                ক্লাউডে যুক্ত / রিপ্লেস করা গ্রামসমূহ ({convertToBengaliNumbers(cloudList.length)})
              </span>
            </h4>
            <p className="text-[11px] text-slate-500">
              এই গ্রামগুলো Firebase থেকে সকল ইউজারের অ্যাপে অটোমেটিক সিঙ্ক ও অফলাইন সেভ হয়।
            </p>
          </div>
          <button
            type="button"
            onClick={() => refreshCloudList(true)}
            disabled={loadingCloudList}
            className="px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold cursor-pointer disabled:opacity-60"
          >
            {loadingCloudList ? '⏳...' : '🔄 রিফ্রেশ'}
          </button>
        </div>

        {cloudList.length === 0 ? (
          <div className="p-6 rounded-xl bg-slate-50 border border-dashed border-slate-200 text-center text-xs text-slate-500 font-semibold">
            এখনও অ্যাডমিন প্যানেল থেকে কোনো গ্রাম JSON আপলোড করা হয়নি।
          </div>
        ) : (
          <div className="space-y-2.5">
            {cloudList.map((rec) => {
              const isReplacingBundled = bundledSet.has(rec.name);
              const isConfirming = confirmDeleteKey === rec.key;
              return (
                <div
                  key={rec.key}
                  className="p-3.5 rounded-xl border border-slate-200 bg-slate-50/50 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div className="space-y-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-extrabold text-sm text-slate-900">{rec.name}</span>
                      {rec.wardNo && (
                        <span className="text-[10px] font-extrabold px-2 py-0.5 rounded-full bg-slate-200 text-slate-800">
                          ওয়ার্ড {rec.wardNo}
                        </span>
                      )}
                      <span
                        className={`text-[10px] font-extrabold px-2 py-0.5 rounded-full ${
                          isReplacingBundled
                            ? 'bg-indigo-100 text-indigo-800'
                            : 'bg-emerald-100 text-emerald-800'
                        }`}
                      >
                        {isReplacingBundled ? 'রিপ্লেস করা হয়েছে' : 'নতুন গ্রাম'}
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-600 font-semibold flex flex-wrap gap-x-3 gap-y-0.5">
                      <span>মোট: {convertToBengaliNumbers(rec.total)}</span>
                      <span>পুরুষ: {convertToBengaliNumbers(rec.males)}</span>
                      <span>মহিলা: {convertToBengaliNumbers(rec.females)}</span>
                      {rec.migrated > 0 && (
                        <span>মাইগ্রেট: {convertToBengaliNumbers(rec.migrated)}</span>
                      )}
                    </div>
                    {rec.pollingCenter && (
                      <div className="text-[11px] text-slate-500 truncate">
                        🏫 কেন্দ্র: {rec.pollingCenter}
                      </div>
                    )}
                    <div className="text-[10px] text-slate-400">
                      আপডেট: {formatBengaliDateTime(rec.updatedAt)}
                      {rec.updatedBy ? ` • ${rec.updatedBy}` : ''}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => handleDownloadBackupJson(rec)}
                      className="px-2.5 py-1.5 rounded-lg bg-white border border-slate-300 hover:bg-slate-100 text-slate-700 text-[11px] font-bold cursor-pointer"
                    >
                      ⬇️ ব্যাকআপ
                    </button>
                    <button
                      type="button"
                      onClick={() => handleQuickReplaceFromList(rec)}
                      className="px-2.5 py-1.5 rounded-lg bg-indigo-50 border border-indigo-200 hover:bg-indigo-100 text-indigo-800 text-[11px] font-bold cursor-pointer"
                    >
                      🔄 রিপ্লেস
                    </button>
                    {isConfirming ? (
                      <>
                        <button
                          type="button"
                          disabled={deletingKey === rec.key}
                          onClick={() => handleDeleteCloudVillage(rec)}
                          className="px-2.5 py-1.5 rounded-lg bg-red-600 hover:bg-red-700 text-white text-[11px] font-bold cursor-pointer"
                        >
                          {deletingKey === rec.key ? '...' : 'নিশ্চিত করুন'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteKey(null)}
                          className="px-2 py-1.5 rounded-lg bg-slate-200 text-slate-700 text-[11px] font-bold cursor-pointer"
                        >
                          না
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteKey(rec.key)}
                        className="px-2.5 py-1.5 rounded-lg bg-red-50 border border-red-200 hover:bg-red-100 text-red-700 text-[11px] font-bold cursor-pointer"
                      >
                        {isReplacingBundled ? '↩️ মূল ডাটা ফিরান' : '🗑️ মুছুন'}
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
