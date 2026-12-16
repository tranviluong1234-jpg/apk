export interface VoiceAcousticFeatureVector {
  pitchHz: number;
  centroidHz: number;
  zcr: number;
  bandEnergies: number[];
  capturedAt: string;
}

export interface OwnerVoiceProfile {
  enabled: boolean;
  ownerLabel: string;
  samples: VoiceAcousticFeatureVector[];
  enrolledAt: string | null;
  updatedAt: string | null;
  confidenceThreshold: number;
}

export type SpeakerMatchStatus = 'owner' | 'other' | 'unknown';

export interface SpeakerRecognitionOutcome {
  status: SpeakerMatchStatus;
  label: string;
  similarity: number | null;
}

const VOICE_PROFILE_STORAGE_KEY = 'vl_owner_voice_profile_v1';

const DEFAULT_PROFILE: OwnerVoiceProfile = {
  enabled: false,
  ownerLabel: 'Chủ nhân (Trần Vĩ Lương)',
  samples: [],
  enrolledAt: null,
  updatedAt: null,
  confidenceThreshold: 0.72,
};

export function getSavedVoiceProfile(): OwnerVoiceProfile {
  if (typeof localStorage === 'undefined') return { ...DEFAULT_PROFILE };
  try {
    const raw = localStorage.getItem(VOICE_PROFILE_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_PROFILE };
    const parsed = JSON.parse(raw) as Partial<OwnerVoiceProfile>;
    return {
      enabled: Boolean(parsed.enabled),
      ownerLabel:
        typeof parsed.ownerLabel === 'string' && parsed.ownerLabel.trim()
          ? parsed.ownerLabel.trim()
          : DEFAULT_PROFILE.ownerLabel,
      samples: Array.isArray(parsed.samples) ? parsed.samples.slice(0, 6) : [],
      enrolledAt: typeof parsed.enrolledAt === 'string' ? parsed.enrolledAt : null,
      updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : null,
      confidenceThreshold:
        typeof parsed.confidenceThreshold === 'number' &&
        Number.isFinite(parsed.confidenceThreshold)
          ? Math.max(0.55, Math.min(0.92, parsed.confidenceThreshold))
          : 0.72,
    };
  } catch {
    return { ...DEFAULT_PROFILE };
  }
}

export function saveVoiceProfile(profile: OwnerVoiceProfile): OwnerVoiceProfile {
  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.setItem(VOICE_PROFILE_STORAGE_KEY, JSON.stringify(profile));
    } catch {
      // Ignore storage failure
    }
  }
  return profile;
}

export function setVoiceProfileEnabled(enabled: boolean): OwnerVoiceProfile {
  const current = getSavedVoiceProfile();
  return saveVoiceProfile({
    ...current,
    enabled,
    updatedAt: new Date().toISOString(),
  });
}

export function clearVoiceProfileSamples(): OwnerVoiceProfile {
  const current = getSavedVoiceProfile();
  return saveVoiceProfile({
    ...current,
    samples: [],
    enrolledAt: null,
    updatedAt: new Date().toISOString(),
  });
}

export function computeFeatureSimilarity(
  a: VoiceAcousticFeatureVector,
  b: VoiceAcousticFeatureVector
): number {
  const pitchDiff = Math.abs(a.pitchHz - b.pitchHz) / Math.max(85, Math.max(a.pitchHz, b.pitchHz));
  const pitchSim = Math.max(0, 1 - pitchDiff * 1.4);

  const centDiff =
    Math.abs(a.centroidHz - b.centroidHz) / Math.max(400, Math.max(a.centroidHz, b.centroidHz));
  const centSim = Math.max(0, 1 - centDiff);

  const zcrDiff = Math.abs(a.zcr - b.zcr) / Math.max(0.05, Math.max(a.zcr, b.zcr));
  const zcrSim = Math.max(0, 1 - zcrDiff * 0.8);

  let dot = 0;
  let normA = 0;
  let normB = 0;
  const len = Math.min(a.bandEnergies.length, b.bandEnergies.length);
  for (let i = 0; i < len; i++) {
    const va = a.bandEnergies[i] || 0;
    const vb = b.bandEnergies[i] || 0;
    dot += va * vb;
    normA += va * va;
    normB += vb * vb;
  }
  const cosSim =
    normA > 0 && normB > 0 ? Math.max(0, Math.min(1, dot / (Math.sqrt(normA) * Math.sqrt(normB)))) : 0.75;

  return Math.max(0, Math.min(1, cosSim * 0.48 + pitchSim * 0.24 + centSim * 0.18 + zcrSim * 0.1));
}

export function identifySpeakerLocally(
  sample: VoiceAcousticFeatureVector | null,
  profile: OwnerVoiceProfile = getSavedVoiceProfile()
): SpeakerRecognitionOutcome {
  if (!profile.enabled || profile.samples.length === 0 || !sample) {
    return {
      status: 'unknown',
      label: 'Chưa xác định',
      similarity: null,
    };
  }
  const scores = profile.samples.map((s) => computeFeatureSimilarity(sample, s));
  const best = Math.max(...scores);
  if (best >= profile.confidenceThreshold) {
    return {
      status: 'owner',
      label: 'Chủ nhân',
      similarity: Number(best.toFixed(2)),
    };
  }
  return {
    status: 'other',
    label: 'Người khác',
    similarity: Number(best.toFixed(2)),
  };
}

/**
 * Records a short local acoustic voiceprint from the device microphone using Web Audio API.
 * Strictly local — zero audio bytes or features leave the device.
 */
export async function captureLocalVoiceFeatureSample(
  durationMs = 2400
): Promise<{ ok: boolean; feature?: VoiceAcousticFeatureVector; error?: string }> {
  if (
    typeof navigator === 'undefined' ||
    !navigator.mediaDevices ||
    typeof navigator.mediaDevices.getUserMedia !== 'function'
  ) {
    return {
      ok: false,
      error: 'Thiết bị hoặc WebView không cho phép ghi âm cục bộ để lấy mẫu giọng nói.',
    };
  }

  let stream: MediaStream | null = null;
  let audioCtx: AudioContext | null = null;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: false,
      },
    });
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) {
      return { ok: false, error: 'Trình duyệt chưa hỗ trợ AudioContext.' };
    }
    audioCtx = new AudioCtx();
    const src = audioCtx.createMediaStreamSource(stream);
    const analyser = audioCtx.createAnalyser();
    analyser.fftSize = 2048;
    src.connect(analyser);

    const freqData = new Float32Array(analyser.frequencyBinCount);
    const timeData = new Float32Array(analyser.fftSize);
    const sampleRate = audioCtx.sampleRate || 44100;

    let framesCollected = 0;
    let pitchSum = 0;
    let centroidSum = 0;
    let zcrSum = 0;
    const bandAccum = new Array<number>(8).fill(0);

    const startedAt = Date.now();
    while (Date.now() - startedAt < durationMs) {
      await new Promise((r) => window.setTimeout(r, 90));
      analyser.getFloatTimeDomainData(timeData);
      analyser.getFloatFrequencyData(freqData);

      let rms = 0;
      let crossings = 0;
      for (let i = 0; i < timeData.length; i++) {
        rms += timeData[i] * timeData[i];
        if (i > 0 && ((timeData[i - 1] >= 0 && timeData[i] < 0) || (timeData[i - 1] < 0 && timeData[i] >= 0))) {
          crossings++;
        }
      }
      rms = Math.sqrt(rms / timeData.length);
      if (rms < 0.008) continue; // Ignore silent frames

      // Estimate fundamental peak bin within 75Hz..450Hz human voice range
      const binHz = sampleRate / analyser.fftSize;
      const minBin = Math.max(1, Math.floor(75 / binHz));
      const maxBin = Math.min(freqData.length - 1, Math.ceil(450 / binHz));
      let bestBin = minBin;
      let bestDb = -200;
      for (let b = minBin; b <= maxBin; b++) {
        if (freqData[b] > bestDb) {
          bestDb = freqData[b];
          bestBin = b;
        }
      }

      // Spectral centroid & 8 log-band energies (100Hz..4000Hz)
      let weightedFreq = 0;
      let magSum = 0;
      const bandMaxBin = Math.min(freqData.length - 1, Math.ceil(4000 / binHz));
      const bandWidth = Math.max(1, Math.floor(bandMaxBin / 8));
      for (let b = 2; b <= bandMaxBin; b++) {
        const mag = Math.pow(10, Math.max(-100, freqData[b]) / 20);
        weightedFreq += b * binHz * mag;
        magSum += mag;
        const bandIdx = Math.min(7, Math.floor((b - 2) / bandWidth));
        bandAccum[bandIdx] += mag;
      }

      framesCollected++;
      pitchSum += bestBin * binHz;
      centroidSum += magSum > 0 ? weightedFreq / magSum : 600;
      zcrSum += crossings / timeData.length;
    }

    if (framesCollected < 2) {
      return {
        ok: false,
        error: 'Chưa thu đủ giọng nói rõ ràng. Anh hãy nói to câu "OK trợ lý" gần micro hơn nhé.',
      };
    }

    const totalBand = bandAccum.reduce((s, v) => s + v, 0) || 1;
    const normalizedBands = bandAccum.map((v) => Number((v / totalBand).toFixed(4)));
    const feature: VoiceAcousticFeatureVector = {
      pitchHz: Math.round(pitchSum / framesCollected),
      centroidHz: Math.round(centroidSum / framesCollected),
      zcr: Number((zcrSum / framesCollected).toFixed(4)),
      bandEnergies: normalizedBands,
      capturedAt: new Date().toISOString(),
    };

    return { ok: true, feature };
  } catch (err) {
    return {
      ok: false,
      error:
        err instanceof Error && err.message
          ? `Không mở được Micro: ${err.message}`
          : 'Không truy cập được Micro để học giọng nói.',
    };
  } finally {
    if (stream) {
      stream.getTracks().forEach((t) => {
        try {
          t.stop();
        } catch {
          // Ignore
        }
      });
    }
    if (audioCtx) {
      void audioCtx.close().catch(() => {});
    }
  }
}

export async function enrollOwnerVoiceSample(replaceExisting = false): Promise<{
  ok: boolean;
  profile: OwnerVoiceProfile;
  message: string;
}> {
  const capture = await captureLocalVoiceFeatureSample(2500);
  const current = getSavedVoiceProfile();
  if (!capture.ok || !capture.feature) {
    return {
      ok: false,
      profile: current,
      message: capture.error || 'Chưa thu được mẫu giọng nói.',
    };
  }
  const nextSamples = replaceExisting
    ? [capture.feature]
    : [...current.samples, capture.feature].slice(-5);
  const nowIso = new Date().toISOString();
  const updated = saveVoiceProfile({
    ...current,
    enabled: true,
    samples: nextSamples,
    enrolledAt: current.enrolledAt || nowIso,
    updatedAt: nowIso,
  });
  return {
    ok: true,
    profile: updated,
    message: `Đã lưu mẫu giọng nói cục bộ (${nextSamples.length} mẫu). Hồ sơ không tải lên máy chủ.`,
  };
}
