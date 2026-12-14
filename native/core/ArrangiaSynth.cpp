#include "ArrangiaSynth.h"

#include <algorithm>
#include <cmath>
#include <cstdint>
#include <limits>
#include <stdexcept>
#include <vector>

namespace arrangia {
namespace {

constexpr float pi = 3.14159265358979323846f;
constexpr int tableSize = 2048;
constexpr int tableStride = tableSize + 1;
constexpr int tableBands = 4;
constexpr int toneCount = 6;
constexpr float previewCalibration = 4.0f;
constexpr float stereoBalanceScale = 1.4142135623730950488f;
constexpr std::size_t internalLatencyStride = kMaxInternalLatencySamples + 1;
constexpr int polyphony[kMusicianCount] = {28, 8, 32, 32, 20, 8};

float bounded(float value, float low, float high, float fallback) noexcept {
    return std::isfinite(value) ? std::max(low, std::min(high, value)) : fallback;
}
float zap(float value) noexcept { return std::abs(value) < 1.0e-20f ? 0.0f : value; }
float db(float value) noexcept { return std::pow(10.0f, value * 0.05f); }
float coefficient(float cutoff, double rate) noexcept {
    return 1.0f - std::exp(-2.0f * pi * std::min(cutoff, static_cast<float>(rate * .44)) / static_cast<float>(rate));
}
float noise(std::uint32_t& seed) noexcept {
    seed ^= seed << 13; seed ^= seed >> 17; seed ^= seed << 5;
    return static_cast<float>(seed >> 8) * (1.0f / 8388608.0f) - 1.0f;
}

// Original harmonic profiles used by the browser audition engine. Missing
// partials are zero. Four mip levels remove upper partials near Nyquist.
constexpr float harmonics[5][toneCount][8] = {
    { // Bass
      {1,.30f,.12f,.07f,.035f,0,0,0}, {1,.17f,.08f,.045f,0,0,0,0},
      {1,.25f,.055f,.02f,0,0,0,0}, {1,.48f,.24f,.12f,.07f,.045f,0,0},
      {1,.38f,.20f,.14f,.09f,.055f,0,0}, {1,.035f,.02f,0,0,0,0,0} },
    { // Piano / electric keys
      {1,.58f,.31f,.18f,.10f,.065f,.04f,0}, {1,.46f,.22f,.10f,.065f,0,0,0},
      {1,.13f,.32f,.045f,.12f,0,0,0}, {1,.11f,.26f,.07f,.16f,.025f,.04f,0},
      {1,.25f,.08f,.025f,0,0,0,0}, {1,.65f,.40f,.28f,.18f,.12f,.08f,0} },
    { // Guitar-inspired plucked strings
      {1,.62f,.35f,.22f,.14f,.09f,.065f,.045f}, {1,.33f,.13f,.06f,.025f,0,0,0},
      {1,.50f,.20f,.23f,.06f,.07f,0,0}, {1,.40f,.16f,.07f,.025f,0,0,0},
      {1,.28f,.11f,.045f,.02f,0,0,0}, {1,.60f,.40f,.28f,.21f,.16f,.11f,0} },
    { // Organ / keys
      {1,.72f,.24f,.32f,.13f,.12f,.07f,.055f}, {1,.43f,.14f,.44f,.04f,.13f,0,0},
      {1,.61f,.22f,.37f,.10f,.10f,0,0}, {1,.19f,.07f,.03f,0,0,0,0},
      {1,.83f,.40f,.48f,.19f,.20f,.12f,0}, {1,.28f,.14f,.075f,.035f,0,0,0} },
    { // Lead
      {1,.38f,.16f,.09f,.06f,0,0,0}, {1,.015f,.07f,.01f,0,0,0,0},
      {1,0,.22f,0,.08f,0,.035f,0}, {1,0,.33f,0,.20f,0,.14f,0},
      {1,.50f,.333f,.25f,.20f,.166f,.14f,.125f}, {1,.02f,.06f,0,0,0,0,0} }
};

struct DelayLine {
    std::vector<float> buffer;
    std::size_t position = 0;
    float filter = 0.0f;

    void prepare(std::size_t length) { buffer.assign(std::max<std::size_t>(length, 2), 0.0f); position = 0; filter = 0; }
    void clear() noexcept { std::fill(buffer.begin(), buffer.end(), 0.0f); position = 0; filter = 0; }
    float comb(float input) noexcept {
        const float output = buffer[position];
        filter = zap(output * .65f + filter * .35f);
        buffer[position] = zap(input + filter * .79f);
        if (++position == buffer.size()) position = 0;
        return output;
    }
    float allpass(float input) noexcept {
        const float delayed = buffer[position];
        const float output = delayed - input;
        buffer[position] = zap(input + delayed * .5f);
        if (++position == buffer.size()) position = 0;
        return output;
    }
};

enum class EnvelopeStage : std::uint8_t { Attack, Decay, Sustain, Release };
enum class Drum : std::uint8_t { Kick, Snare, ClosedHat, OpenHat, Clap, Tom, Cymbal };

Drum drumFor(int note) noexcept {
    switch (note) {
        case 35: case 36: return Drum::Kick;
        case 38: case 40: return Drum::Snare;
        case 42: case 44: return Drum::ClosedHat;
        case 46: return Drum::OpenHat;
        case 39: return Drum::Clap;
        case 41: case 43: case 45: case 47: case 48: case 50: return Drum::Tom;
        default: return Drum::Cymbal;
    }
}

struct Voice {
    bool active = false;
    int musician = 0, note = 0, tone = 0, band = 0;
    Drum drum = Drum::Kick;
    EnvelopeStage stage = EnvelopeStage::Attack;
    std::uint64_t serial = 0, age = 0, life = 0;
    std::uint32_t random = 1439;
    float velocity = 0, amplitude = 0, envelope = 0, attackStep = 1;
    float decayCoefficient = .99f, releaseCoefficient = .99f, sustain = 0;
    float phase = 0, phase2 = 0, phase3 = 0, phase4 = 0;
    float increment = 0, extraIncrement = 0, lowIncrement = 0;
    float filterCoefficient = .5f, low1 = 0, low2 = 0;
    float noiseLow = 0, noiseHigh = 0, noiseCoefficientLow = .1f, noiseCoefficientHigh = .5f;
    float pitchEnvelope = 1, pitchDecay = .99f, pitchStart = 0, pitchEnd = 0;
    float lastSample = 0, stealResidual = 0, stealFade = 0;
};

struct ChannelMix {
    float level = 0, left = .70710678f, right = .70710678f;
    float reverb = 0, delay = 0, tone = .5f;
};

} // namespace

struct Synth::Impl {
    SynthParameters parameters{};
    bool prepared = false, renderedSinceReset = false;
    double rate = 48000.0;
    int maximumBlock = 512;
    float inverseRate = 1.0f / 48000.0f, smoothing = .0026f;
    std::uint64_t serial = 0;
    std::array<Voice, kMaxVoices> voices{};
    std::vector<float> tables;
    std::array<float, tableStride> sine{};
    std::array<ChannelMix, kMusicianCount> targetChannels{}, channels{};
    std::array<float, kMusicianCount> channelFilter1{}, channelFilter2{};
    std::vector<float> internalLatencyHistory;
    std::size_t internalLatencyPosition = 0;
    int internalLatency = 0;
    std::array<DelayLine, 4> reverbLeft{}, reverbRight{};
    std::array<DelayLine, 2> allpassLeft{}, allpassRight{};
    std::vector<float> delayLeft, delayRight, chorusLeft, chorusRight;
    std::size_t delayPosition = 0, chorusPosition = 0;
    float delayFilterLeft = 0, delayFilterRight = 0, echoDamping = .5f;
    float chorusPhaseLeft = 0, chorusPhaseRight = .25f, rotaryPhase = 0;
    float currentGain = 1, targetGain = 1, currentWidth = 1, targetWidth = 1;
    float currentTone = .7f, targetTone = .7f, masterFilterL1 = 0, masterFilterL2 = 0, masterFilterR1 = 0, masterFilterR2 = 0;
    float currentReverb = .18f, targetReverb = .18f, currentDelay = .12f, targetDelay = .12f;
    float currentDelaySamples = 13440, targetDelaySamples = 13440;
    float currentFeedback = .22f, targetFeedback = .22f, currentChorus = .08f, targetChorus = .08f;
    float currentSaturation = 0, targetSaturation = 0, currentCompression = 0, targetCompression = 0;
    float compressorEnvelope = 0, compressorGain = 1, limiterGain = 1;
    float compressorAttack = .002f, compressorRelease = .0001f, limiterRelease = .00025f;
    SynthDiagnostics meters{};

    float sineAt(float phase) const noexcept {
        const float position = phase * static_cast<float>(tableSize);
        const int index = std::min(tableSize - 1, static_cast<int>(position));
        const float fraction = position - static_cast<float>(index);
        return sine[static_cast<std::size_t>(index)] + fraction * (sine[static_cast<std::size_t>(index + 1)] - sine[static_cast<std::size_t>(index)]);
    }
    float oscillator(float& phase, float increment) const noexcept {
        const float output = sineAt(phase);
        phase += std::min(increment, .44f);
        if (phase >= 1.0f) phase -= 1.0f;
        return output;
    }
    float wave(Voice& voice, float increment) const noexcept {
        const std::size_t profile = static_cast<std::size_t>((voice.musician - 1) * toneCount + voice.tone);
        const float* table = tables.data() + (profile * tableBands + static_cast<std::size_t>(voice.band)) * tableStride;
        const float position = voice.phase * static_cast<float>(tableSize);
        const int index = std::min(tableSize - 1, static_cast<int>(position));
        const float fraction = position - static_cast<float>(index);
        const float output = table[index] + fraction * (table[index + 1] - table[index]);
        voice.phase += increment;
        if (voice.phase >= 1.0f) voice.phase -= 1.0f;
        return output;
    }

    void prepare(double sampleRate, int maxBlockSize) {
        if (!std::isfinite(sampleRate) || sampleRate < 8000 || sampleRate > 384000) throw std::invalid_argument("Unsupported ARRANGIA sample rate");
        rate = sampleRate; inverseRate = 1.0f / static_cast<float>(rate); maximumBlock = std::max(1, maxBlockSize);
        smoothing = 1.0f - std::exp(-1.0f / (.008f * static_cast<float>(rate)));
        compressorAttack = 1.0f - std::exp(-1.0f / (.008f * static_cast<float>(rate)));
        compressorRelease = 1.0f - std::exp(-1.0f / (.18f * static_cast<float>(rate)));
        limiterRelease = 1.0f - std::exp(-1.0f / (.08f * static_cast<float>(rate)));
        echoDamping = coefficient(6200, rate);
        for (int i = 0; i <= tableSize; ++i) sine[static_cast<std::size_t>(i)] = std::sin(2.0f * pi * static_cast<float>(i) / tableSize);
        tables.resize(static_cast<std::size_t>(5 * toneCount * tableBands * tableStride));
        for (int musician = 0; musician < 5; ++musician) {
            for (int tone = 0; tone < toneCount; ++tone) {
                float normalisation = 1.0f;
                for (int band = 0; band < tableBands; ++band) {
                    float* table = tables.data() + static_cast<std::size_t>(((musician * toneCount + tone) * tableBands + band) * tableStride);
                    const int partials = 8 >> band;
                    float peak = 0;
                    for (int i = 0; i < tableSize; ++i) {
                        float value = 0;
                        for (int partial = 0; partial < partials; ++partial) {
                            value += harmonics[musician][tone][partial] * std::sin(2.0f * pi * static_cast<float>((partial + 1) * i) / tableSize);
                        }
                        table[i] = value; peak = std::max(peak, std::abs(value));
                    }
                    if (band == 0) normalisation = std::max(peak, .001f);
                    for (int i = 0; i < tableSize; ++i) table[i] /= normalisation;
                    table[tableSize] = table[0];
                }
            }
        }
        constexpr int combLengths[4] = {1116, 1188, 1277, 1356};
        constexpr int allpassLengths[2] = {225, 556};
        for (std::size_t i = 0; i < reverbLeft.size(); ++i) {
            reverbLeft[i].prepare(static_cast<std::size_t>(std::llround(combLengths[i] * rate / 44100.0)));
            reverbRight[i].prepare(static_cast<std::size_t>(std::llround((combLengths[i] + 23) * rate / 44100.0)));
        }
        for (std::size_t i = 0; i < allpassLeft.size(); ++i) {
            allpassLeft[i].prepare(static_cast<std::size_t>(std::llround(allpassLengths[i] * rate / 44100.0)));
            allpassRight[i].prepare(static_cast<std::size_t>(std::llround((allpassLengths[i] + 23) * rate / 44100.0)));
        }
        delayLeft.assign(static_cast<std::size_t>(std::ceil(rate * 2.1)) + 4, 0);
        delayRight.assign(delayLeft.size(), 0);
        chorusLeft.assign(static_cast<std::size_t>(std::ceil(rate * .05)) + 4, 0);
        chorusRight.assign(chorusLeft.size(), 0);
        internalLatencyHistory.assign(internalLatencyStride * kMusicianCount, 0);
        prepared = true;
        setParameters(parameters);
        reset();
    }

    void clearEffects() noexcept {
        for (auto& line : reverbLeft) line.clear();
        for (auto& line : reverbRight) line.clear();
        for (auto& line : allpassLeft) line.clear();
        for (auto& line : allpassRight) line.clear();
        std::fill(delayLeft.begin(), delayLeft.end(), 0.0f); std::fill(delayRight.begin(), delayRight.end(), 0.0f);
        std::fill(chorusLeft.begin(), chorusLeft.end(), 0.0f); std::fill(chorusRight.begin(), chorusRight.end(), 0.0f);
        delayPosition = chorusPosition = 0;
        delayFilterLeft = delayFilterRight = 0;
        masterFilterL1 = masterFilterL2 = masterFilterR1 = masterFilterR2 = 0;
        compressorEnvelope = 0; compressorGain = limiterGain = 1;
    }
    void allNotesOff(int musician) noexcept {
        if (musician < -1 || musician >= kMusicianCount) return;
        for (auto& voice : voices) if (musician == -1 || voice.musician == musician) voice.active = false;
        if (musician == -1) {
            clearEffects(); channelFilter1.fill(0); channelFilter2.fill(0); meters = {};
            std::fill(internalLatencyHistory.begin(), internalLatencyHistory.end(), 0);
            internalLatencyPosition = 0;
        } else {
            channelFilter1[static_cast<std::size_t>(musician)] = 0;
            channelFilter2[static_cast<std::size_t>(musician)] = 0;
            if (!internalLatencyHistory.empty()) {
                const auto begin = internalLatencyHistory.begin() + static_cast<std::ptrdiff_t>(musician) * static_cast<std::ptrdiff_t>(internalLatencyStride);
                std::fill(begin, begin + static_cast<std::ptrdiff_t>(internalLatencyStride), 0);
            }
        }
    }
    void reset() noexcept {
        voices.fill(Voice{}); clearEffects(); channelFilter1.fill(0); channelFilter2.fill(0);
        std::fill(internalLatencyHistory.begin(), internalLatencyHistory.end(), 0);
        internalLatencyPosition = 0;
        serial = 0; chorusPhaseLeft = 0; chorusPhaseRight = .25f; rotaryPhase = 0;
        channels = targetChannels;
        currentGain = targetGain; currentWidth = targetWidth; currentTone = targetTone;
        currentReverb = targetReverb; currentDelay = targetDelay; currentDelaySamples = targetDelaySamples;
        currentFeedback = targetFeedback; currentChorus = targetChorus;
        currentSaturation = targetSaturation; currentCompression = targetCompression;
        meters = {}; renderedSinceReset = false;
    }
    void setParameters(const SynthParameters& input) noexcept {
        SynthParameters next = input;
        bool clearReturns = false;
        for (int id = 0; id < kMusicianCount; ++id) {
            const auto index = static_cast<std::size_t>(id);
            auto& m = next.musicians[index];
            m.level = bounded(m.level, 0, 1, .6f); m.pan = bounded(m.pan, -1, 1, 0);
            m.toneAmount = bounded(m.toneAmount, 0, 1, .58f);
            m.attack = bounded(m.attack, .001f, 2, .01f); m.decay = bounded(m.decay, .01f, 5, .72f); m.release = bounded(m.release, .01f, 10, .3f);
            m.reverb = bounded(m.reverb, 0, 1, .2f); m.delay = bounded(m.delay, 0, 1, .08f); m.tone = std::max(0, std::min(5, m.tone));
            if ((parameters.musicians[index].enabled && !m.enabled) || (parameters.musicians[index].level > 0 && m.level == 0)) {
                allNotesOff(id); clearReturns = true;
            }
            auto& target = targetChannels[index];
            target.level = m.enabled ? m.level : 0;
            const float angle = (m.pan + 1) * pi * .25f;
            target.left = m.pan >= 1 ? 0 : std::cos(angle);
            target.right = m.pan <= -1 ? 0 : std::sin(angle);
            target.reverb = m.reverb; target.delay = m.delay;
            float cutoff = id == 1 ? 350 + m.toneAmount * 6200 : 650 + std::pow(m.toneAmount, .8f) * 14500;
            if (id == 0 && m.tone == 5) cutoff *= .46f;
            target.tone = coefficient(cutoff, rate);
        }
        auto& m = next.master;
        m.volume = bounded(m.volume, -60, 6, -3); m.trim = bounded(m.trim, -24, 12, 0);
        m.width = bounded(m.width, 0, 2, 1); m.tone = bounded(m.tone, 0, 1, .65f);
        m.compression = bounded(m.compression, 0, 1, 0); m.saturation = bounded(m.saturation, 0, 1, 0);
        auto& fx = next.effects;
        fx.reverb = bounded(fx.reverb, 0, 1, .18f); fx.delay = bounded(fx.delay, 0, 1, .12f);
        fx.delayTime = bounded(fx.delayTime, .01f, 2, .28f); fx.feedback = bounded(fx.feedback, 0, .95f, .22f); fx.chorus = bounded(fx.chorus, 0, 1, .08f);
        if (parameters.master.bandEnabled && !m.bandEnabled) allNotesOff(-1);
        parameters = next;
        targetGain = db(m.volume + m.trim); targetWidth = m.width;
        targetTone = coefficient(900 + std::pow(m.tone, .75f) * 17000, rate);
        targetCompression = m.compression; targetSaturation = m.saturation;
        targetReverb = fx.reverb; targetDelay = fx.delay; targetDelaySamples = fx.delayTime * static_cast<float>(rate);
        targetFeedback = fx.feedback; targetChorus = fx.chorus;
        if (clearReturns) clearEffects();
        if (!renderedSinceReset) {
            channels = targetChannels; currentGain = targetGain; currentWidth = targetWidth; currentTone = targetTone;
            currentCompression = targetCompression; currentSaturation = targetSaturation;
            currentReverb = targetReverb; currentDelay = targetDelay; currentDelaySamples = targetDelaySamples;
            currentFeedback = targetFeedback; currentChorus = targetChorus;
        }
    }

    Voice& allocate(int musician) noexcept {
        int owned = 0;
        Voice* free = nullptr;
        Voice* oldest = nullptr;
        Voice* quietest = nullptr;
        float quietness = std::numeric_limits<float>::max();
        for (auto& voice : voices) {
            if (!voice.active) { if (!free) free = &voice; continue; }
            if (voice.musician == musician) {
                ++owned;
                if (!oldest || voice.serial < oldest->serial) oldest = &voice;
            }
            const float weight = voice.envelope * voice.amplitude * (voice.stage == EnvelopeStage::Release ? .25f : 1.0f);
            if (weight < quietness) { quietness = weight; quietest = &voice; }
        }
        if (owned >= polyphony[musician] && oldest) return *oldest;
        if (free) return *free;
        return quietest ? *quietest : voices[0];
    }

    void noteOn(int musician, int note, float velocity) noexcept {
        if (!prepared || musician < 0 || musician >= kMusicianCount || note < 0 || note > 127 || !std::isfinite(velocity)) return;
        if (velocity <= 0) { noteOff(musician, note); return; }
        const auto& m = parameters.musicians[static_cast<std::size_t>(musician)];
        if (!parameters.master.bandEnabled || !m.enabled || m.level <= 0) return;
        auto& voice = allocate(musician);
        const float residual = voice.active ? voice.lastSample : 0;
        voice = Voice{}; voice.active = true; voice.musician = musician; voice.note = note; voice.tone = m.tone;
        voice.velocity = std::min(velocity, 1.0f); voice.serial = ++serial;
        voice.random = static_cast<std::uint32_t>(1439u ^ (static_cast<std::uint32_t>(serial) * 747796405u) ^ (static_cast<unsigned>(note) * 2891336453u));
        if (!voice.random) voice.random = 1439;
        voice.stealResidual = residual; voice.stealFade = residual != 0 ? 1.0f : 0.0f;
        if (musician == 0) {
            voice.drum = drumFor(note);
            constexpr float pitchScales[toneCount] = {1,.94f,.90f,1.08f,.82f,.96f};
            constexpr float decayScales[toneCount] = {1,1.35f,.62f,.85f,1.1f,.72f};
            const float pitch = pitchScales[m.tone];
            const float decay = bounded((.38f + m.decay * .88f) * decayScales[m.tone], .25f, 3.4f, 1);
            const float release = m.release * .07f;
            float length = .2f, peak = .3f;
            float attack = bounded(m.attack * .24f, .001f, .025f, .0024f);
            switch (voice.drum) {
                case Drum::Kick:
                    length = .23f * decay + release; peak = .44f;
                    voice.pitchStart = 146 * pitch; voice.pitchEnd = 48 * pitch;
                    voice.pitchDecay = std::exp(-1.0f / (.025f * decay * static_cast<float>(rate)));
                    voice.noiseCoefficientLow = coefficient(1900, rate);
                    break;
                case Drum::Snare:
                    length = .16f * decay + release; peak = m.tone == 1 ? .23f : .31f;
                    voice.increment = 180 * pitch * inverseRate;
                    voice.noiseCoefficientLow = coefficient(m.tone == 1 ? 650 : 1100, rate);
                    voice.noiseCoefficientHigh = coefficient(m.tone == 1 ? 3200 : 5400, rate);
                    break;
                case Drum::ClosedHat: case Drum::OpenHat:
                    length = (voice.drum == Drum::ClosedHat ? .055f : .29f) * decay + release * .35f;
                    peak = voice.drum == Drum::ClosedHat ? .105f : .095f;
                    voice.increment = std::min(7100 * pitch * inverseRate, .44f);
                    voice.noiseCoefficientLow = coefficient(6500 * pitch, rate);
                    break;
                case Drum::Clap:
                    length = .17f * decay + release; peak = .26f; attack = std::min(attack, .002f);
                    voice.noiseCoefficientLow = coefficient(800, rate); voice.noiseCoefficientHigh = coefficient(3800, rate);
                    break;
                case Drum::Tom:
                    length = .26f * decay + release; peak = .30f;
                    voice.pitchStart = 165 * pitch * std::pow(2.0f, static_cast<float>(note - 45) / 24);
                    voice.pitchEnd = voice.pitchStart * (78.0f / 165.0f);
                    voice.pitchDecay = std::exp(-1.0f / (.045f * static_cast<float>(rate)));
                    voice.extraIncrement = 250 * pitch * inverseRate;
                    break;
                case Drum::Cymbal:
                    length = .72f * decay + release; peak = .075f;
                    voice.increment = std::min(2870 * pitch * inverseRate, .44f);
                    voice.extraIncrement = std::min(4490 * pitch * inverseRate, .44f);
                    voice.lowIncrement = std::min(6190 * pitch * inverseRate, .44f);
                    voice.noiseCoefficientLow = coefficient(3900, rate);
                    break;
            }
            length = bounded(length, .025f, 4, .2f);
            voice.life = static_cast<std::uint64_t>(std::ceil(length * rate));
            voice.attackStep = 1.0f / std::max(1.0f, attack * static_cast<float>(rate));
            voice.decayCoefficient = std::exp(std::log(.00003f) / std::max(1.0f, (length - attack) * static_cast<float>(rate)));
            voice.amplitude = peak * voice.velocity * (m.tone == 1 ? .8f : 1.0f);
            return;
        }
        const float hz = std::min(440.0f * std::pow(2.0f, static_cast<float>(note - 69) / 12.0f), static_cast<float>(rate * .43));
        voice.increment = hz * inverseRate;
        const float maxHarmonics = static_cast<float>(rate * .44) / (hz * 1.004f);
        voice.band = maxHarmonics >= 8 ? 0 : maxHarmonics >= 4 ? 1 : maxHarmonics >= 2 ? 2 : 3;
        constexpr float amplitudes[5] = {.235f, .108f, .094f, .064f, .142f};
        constexpr float attackScales[5] = {.55f, .38f, .27f, 1.4f, 1.0f};
        constexpr float decayScales[5] = {.82f, 1.0f, .60f, .30f, .65f};
        constexpr float releaseScales[5] = {.55f, 1.0f, .75f, 1.0f, 1.0f};
        float attack = m.attack * attackScales[musician - 1];
        if ((musician == 1 && m.tone == 2) || (musician == 4 && m.tone == 5)) attack = std::max(attack, .035f);
        attack = bounded(attack, .001f, 1.8f, .01f);
        float decay = m.decay * decayScales[musician - 1];
        if (musician == 3 && m.tone == 3) decay *= .26f;
        if (musician == 2 && m.tone == 4) decay *= .65f;
        voice.amplitude = amplitudes[musician - 1] * voice.velocity;
        voice.attackStep = 1.0f / std::max(1.0f, attack * static_cast<float>(rate));
        voice.decayCoefficient = std::exp(-1.7f / std::max(1.0f, decay * static_cast<float>(rate)));
        voice.releaseCoefficient = std::exp(std::log(.00001f) / std::max(1.0f, m.release * releaseScales[musician - 1] * static_cast<float>(rate)));
        voice.sustain = musician == 4 ? .88f : musician == 5 ? .60f : 0.0f;
        const float cutoff = musician == 1 ? 1000 + m.toneAmount * 5500 : (musician == 4 ? 2100 : 1700) + m.toneAmount * (musician == 4 ? 10000 : 9000);
        voice.filterCoefficient = coefficient(cutoff * (.72f + voice.velocity * .28f), rate);
        const float ratio = musician == 2 ? (m.tone == 3 ? 2.71f : 2.003f) : musician == 4 ? .5f : musician == 5 && m.tone == 5 ? 2.76f : musician == 1 && m.tone == 4 ? 4.0f : .997f;
        voice.extraIncrement = hz * ratio * inverseRate < .44f ? hz * ratio * inverseRate : 0;
    }

    void noteOff(int musician, int note) noexcept {
        if (musician < 0 || musician >= kMusicianCount || note < 0 || note > 127) return;
        // Percussion is one-shot. Global panic/transport stop still cuts it.
        if (musician == 0) return;
        for (auto& voice : voices) {
            if (voice.active && voice.musician == musician && voice.note == note) voice.stage = EnvelopeStage::Release;
        }
    }

    float processVoice(Voice& v) noexcept {
        if (v.stage == EnvelopeStage::Attack) {
            v.envelope += v.attackStep;
            if (v.envelope >= 1) { v.envelope = 1; v.stage = EnvelopeStage::Decay; }
        } else if (v.stage == EnvelopeStage::Release) {
            v.envelope *= v.releaseCoefficient;
        } else if (v.stage == EnvelopeStage::Decay) {
            v.envelope = v.sustain + (v.envelope - v.sustain) * v.decayCoefficient;
            if (v.sustain > 0 && std::abs(v.envelope - v.sustain) < .00001f) v.stage = EnvelopeStage::Sustain;
        }
        if (v.envelope < .000001f && v.stage != EnvelopeStage::Attack) { v.active = false; return 0; }
        float sample = 0;
        if (v.musician == 0) {
            if (v.age >= v.life) { v.active = false; return 0; }
            const float white = noise(v.random);
            v.noiseLow = zap(v.noiseLow + v.noiseCoefficientLow * (white - v.noiseLow));
            switch (v.drum) {
                case Drum::Kick:
                    sample = oscillator(v.phase, (v.pitchEnd + (v.pitchStart - v.pitchEnd) * v.pitchEnvelope) * inverseRate)
                        + v.noiseLow * (v.tone == 4 ? .012f : .026f) * std::max(0.0f, 1.0f - static_cast<float>(v.age) * inverseRate / .008f);
                    v.pitchEnvelope *= v.pitchDecay;
                    break;
                case Drum::Snare:
                    v.noiseHigh = zap(v.noiseHigh + v.noiseCoefficientHigh * (white - v.noiseHigh));
                    sample = (v.noiseHigh - v.noiseLow) * 1.7f + oscillator(v.phase, v.increment) * .28f + oscillator(v.phase2, v.increment * 3) * .035f;
                    break;
                case Drum::ClosedHat: case Drum::OpenHat:
                    sample = white - v.noiseLow + oscillator(v.phase, v.increment) * .15f;
                    break;
                case Drum::Clap:
                    if (v.age == static_cast<std::uint64_t>(rate * .016)) v.envelope = .8f;
                    if (v.age == static_cast<std::uint64_t>(rate * .032)) v.envelope = .7f;
                    v.noiseHigh = zap(v.noiseHigh + v.noiseCoefficientHigh * (white - v.noiseHigh));
                    sample = (v.noiseHigh - v.noiseLow) * 1.9f;
                    break;
                case Drum::Tom:
                    sample = oscillator(v.phase, (v.pitchEnd + (v.pitchStart - v.pitchEnd) * v.pitchEnvelope) * inverseRate)
                        + oscillator(v.phase2, v.extraIncrement) * .09f;
                    v.pitchEnvelope *= v.pitchDecay;
                    break;
                case Drum::Cymbal:
                    sample = (white - v.noiseLow) * .85f + oscillator(v.phase, v.increment) * .11f
                        + oscillator(v.phase2, v.extraIncrement) * .11f + oscillator(v.phase3, v.lowIncrement) * .11f;
                    break;
            }
        } else {
            const float vibrato = v.musician == 5 ? 1 + sineAt(rotaryPhase) * .0018f : 1;
            sample = wave(v, v.increment * vibrato);
            if (v.extraIncrement > 0) {
                const float extra = oscillator(v.phase2, v.extraIncrement);
                if (v.musician == 2) sample += extra * (v.tone == 3 ? .21f : .11f);
                else if (v.musician == 4) sample += extra * (v.tone == 3 ? .10f : .24f);
                else if (v.musician == 5 && v.tone == 5) sample += extra * .32f;
                else if (v.musician == 1 && v.tone == 4) sample += extra * .12f;
                else if (v.musician == 3 && v.tone == 5) sample += extra * .18f;
            }
            if (v.musician == 3 || (v.musician == 1 && v.tone == 4)) {
                const float transient = std::max(0.0f, 1.0f - static_cast<float>(v.age) * inverseRate / .009f);
                sample += noise(v.random) * transient * (v.musician == 3 ? .035f : .07f);
            }
            if (v.musician == 4) sample *= 1 + sineAt(rotaryPhase) * (v.tone == 2 ? .11f : .055f);
            const float c = v.filterCoefficient * (v.musician == 4 ? .97f : .38f + .62f * v.envelope);
            v.low1 = zap(v.low1 + c * (sample - v.low1));
            v.low2 = zap(v.low2 + c * (v.low1 - v.low2));
            sample = v.low2;
        }
        sample *= v.amplitude * v.envelope;
        if (v.stealFade > 0) {
            sample += v.stealResidual * v.stealFade;
            v.stealFade = std::max(0.0f, v.stealFade - inverseRate * 200);
        }
        ++v.age;
        v.lastSample = std::isfinite(sample) ? sample : 0;
        return v.lastSample;
    }

    float readDelay(const std::vector<float>& buffer, std::size_t write, float delay) const noexcept {
        const float length = static_cast<float>(buffer.size());
        float position = static_cast<float>(write) - std::max(1.0f, std::min(length - 2, delay));
        if (position < 0) position += length;
        if (position >= length) position -= length; // float rounding at the circular seam
        const auto index = static_cast<std::size_t>(position);
        const auto next = index + 1 < buffer.size() ? index + 1 : 0;
        const float fraction = position - static_cast<float>(index);
        return buffer[index] + fraction * (buffer[next] - buffer[index]);
    }

    void render(float* left, float* right, int count,
                const std::array<const float*, kMusicianCount>* externalLeft = nullptr,
                const std::array<const float*, kMusicianCount>* externalRight = nullptr) noexcept {
        if (!left || !right || count <= 0) return;
        meters = {};
        if (!prepared || !parameters.master.bandEnabled) return;
        double energyLeft = 0, energyRight = 0;
        for (int frame = 0; frame < count; ++frame) {
            std::array<float, kMusicianCount> parts{};
            for (auto& voice : voices) if (voice.active) parts[static_cast<std::size_t>(voice.musician)] += processVoice(voice);
            const auto delayedPosition = (internalLatencyPosition + internalLatencyStride - static_cast<std::size_t>(internalLatency)) % internalLatencyStride;
            for (std::size_t id = 0; id < parts.size(); ++id) {
                auto* history = internalLatencyHistory.data() + id * internalLatencyStride;
                history[internalLatencyPosition] = parts[id];
                if (internalLatency != 0) parts[id] = history[delayedPosition];
            }
            if (++internalLatencyPosition == internalLatencyStride) internalLatencyPosition = 0;
            float dryLeft = 0, dryRight = 0, sendReverbLeft = 0, sendReverbRight = 0, sendDelayLeft = 0, sendDelayRight = 0;
            for (std::size_t id = 0; id < channels.size(); ++id) {
                auto& mix = channels[id]; const auto& target = targetChannels[id];
                mix.level += smoothing * (target.level - mix.level); mix.left += smoothing * (target.left - mix.left); mix.right += smoothing * (target.right - mix.right);
                mix.reverb += smoothing * (target.reverb - mix.reverb); mix.delay += smoothing * (target.delay - mix.delay); mix.tone += smoothing * (target.tone - mix.tone);
                channelFilter1[id] = zap(channelFilter1[id] + mix.tone * (parts[id] - channelFilter1[id]));
                channelFilter2[id] = zap(channelFilter2[id] + mix.tone * (channelFilter1[id] - channelFilter2[id]));
                const float sample = channelFilter2[id] * mix.level;
                float l = sample * mix.left, r = sample * mix.right;
                float activity = std::abs(sample) * previewCalibration;
                if (externalLeft != nullptr && externalRight != nullptr && parameters.musicians[id].enabled && parameters.musicians[id].level > 0) {
                    // This bus's existing calibration remains after the FX. Put
                    // hosted audio in the reciprocal units, so its dry signal
                    // and effect returns receive unity calibration, not x4.
                    const float rawL = (*externalLeft)[id] != nullptr ? (*externalLeft)[id][frame] : 0;
                    const float rawR = (*externalRight)[id] != nullptr ? (*externalRight)[id][frame] : 0;
                    const float hostedL = bounded(rawL, -64, 64, 0) * mix.level * std::min(1.0f, mix.left * stereoBalanceScale);
                    const float hostedR = bounded(rawR, -64, 64, 0) * mix.level * std::min(1.0f, mix.right * stereoBalanceScale);
                    l += hostedL / previewCalibration; r += hostedR / previewCalibration;
                    activity += std::max(std::abs(hostedL), std::abs(hostedR));
                }
                dryLeft += l; dryRight += r;
                sendReverbLeft += l * mix.reverb; sendReverbRight += r * mix.reverb;
                sendDelayLeft += l * mix.delay; sendDelayRight += r * mix.delay;
                meters.activity[id] = std::max(meters.activity[id], std::min(1.0f, activity));
            }
            currentGain += smoothing * (targetGain - currentGain); currentWidth += smoothing * (targetWidth - currentWidth); currentTone += smoothing * (targetTone - currentTone);
            currentReverb += smoothing * (targetReverb - currentReverb); currentDelay += smoothing * (targetDelay - currentDelay);
            currentDelaySamples += smoothing * (targetDelaySamples - currentDelaySamples);
            currentFeedback += smoothing * (targetFeedback - currentFeedback); currentChorus += smoothing * (targetChorus - currentChorus);
            currentSaturation += smoothing * (targetSaturation - currentSaturation); currentCompression += smoothing * (targetCompression - currentCompression);
            float reverbL = 0, reverbR = 0;
            for (std::size_t i = 0; i < reverbLeft.size(); ++i) {
                reverbL += reverbLeft[i].comb((sendReverbLeft + sendReverbRight * .2f) * .33f);
                reverbR += reverbRight[i].comb((sendReverbRight + sendReverbLeft * .2f) * .33f);
            }
            reverbL *= .25f; reverbR *= .25f;
            for (std::size_t i = 0; i < allpassLeft.size(); ++i) { reverbL = allpassLeft[i].allpass(reverbL); reverbR = allpassRight[i].allpass(reverbR); }
            const float echoL = readDelay(delayLeft, delayPosition, currentDelaySamples);
            const float echoR = readDelay(delayRight, delayPosition, currentDelaySamples);
            delayFilterLeft = zap(delayFilterLeft + echoDamping * (echoL - delayFilterLeft));
            delayFilterRight = zap(delayFilterRight + echoDamping * (echoR - delayFilterRight));
            delayLeft[delayPosition] = zap(std::max(-8.0f, std::min(8.0f, sendDelayLeft + currentFeedback * (.85f * delayFilterLeft + .15f * delayFilterRight))));
            delayRight[delayPosition] = zap(std::max(-8.0f, std::min(8.0f, sendDelayRight + currentFeedback * (.85f * delayFilterRight + .15f * delayFilterLeft))));
            if (++delayPosition == delayLeft.size()) delayPosition = 0;
            chorusLeft[chorusPosition] = dryLeft; chorusRight[chorusPosition] = dryRight;
            const float chorusL = readDelay(chorusLeft, chorusPosition, (.013f + .0028f * sineAt(chorusPhaseLeft)) * static_cast<float>(rate));
            const float chorusR = readDelay(chorusRight, chorusPosition, (.019f + .0028f * sineAt(chorusPhaseRight)) * static_cast<float>(rate));
            if (++chorusPosition == chorusLeft.size()) chorusPosition = 0;
            chorusPhaseLeft += .27f * inverseRate; if (chorusPhaseLeft >= 1) chorusPhaseLeft -= 1;
            chorusPhaseRight += .31f * inverseRate; if (chorusPhaseRight >= 1) chorusPhaseRight -= 1;
            rotaryPhase += 4.8f * inverseRate; if (rotaryPhase >= 1) rotaryPhase -= 1;
            float l = previewCalibration * (dryLeft + reverbL * currentReverb * .68f + echoL * currentDelay * .65f + chorusL * currentChorus * .45f);
            float r = previewCalibration * (dryRight + reverbR * currentReverb * .68f + echoR * currentDelay * .65f + chorusR * currentChorus * .45f);
            masterFilterL1 = zap(masterFilterL1 + currentTone * (l - masterFilterL1)); masterFilterL2 = zap(masterFilterL2 + currentTone * (masterFilterL1 - masterFilterL2));
            masterFilterR1 = zap(masterFilterR1 + currentTone * (r - masterFilterR1)); masterFilterR2 = zap(masterFilterR2 + currentTone * (masterFilterR1 - masterFilterR2));
            l = masterFilterL2; r = masterFilterR2;
            if (currentSaturation > .00001f) {
                const float drive = 1 + currentSaturation * 5, scale = 1.0f / std::sqrt(drive);
                l = std::tanh(l * drive) * scale; r = std::tanh(r * drive) * scale;
            }
            const float detected = std::max(std::abs(l), std::abs(r));
            compressorEnvelope += (detected > compressorEnvelope ? compressorAttack : compressorRelease) * (detected - compressorEnvelope);
            float desired = 1;
            if (currentCompression > .00001f) {
                const float threshold = db(-12 - currentCompression * 22);
                if (compressorEnvelope > threshold) desired = std::pow(compressorEnvelope / threshold, 1.0f / (1 + currentCompression * 7) - 1.0f);
            }
            compressorGain += (desired < compressorGain ? compressorAttack : compressorRelease) * (desired - compressorGain);
            l *= compressorGain; r *= compressorGain;
            const float mid = (l + r) * .5f, side = (l - r) * .5f * currentWidth;
            l = (mid + side) * currentGain; r = (mid - side) * currentGain;
            const float peak = std::max(std::abs(l), std::abs(r));
            meters.clipped = meters.clipped || peak > 1;
            if (parameters.master.limiter) {
                const float wanted = peak > .97f ? .97f / peak : 1;
                limiterGain = wanted < limiterGain ? wanted : limiterGain + limiterRelease * (wanted - limiterGain);
                l *= limiterGain; r *= limiterGain;
            } else limiterGain = 1;
            if (!std::isfinite(l)) l = 0;
            if (!std::isfinite(r)) r = 0;
            left[frame] += l; right[frame] += r;
            meters.peakLeft = std::max(meters.peakLeft, std::abs(l)); meters.peakRight = std::max(meters.peakRight, std::abs(r));
            energyLeft += static_cast<double>(l) * l; energyRight += static_cast<double>(r) * r;
        }
        meters.rmsLeft = static_cast<float>(std::sqrt(energyLeft / count)); meters.rmsRight = static_cast<float>(std::sqrt(energyRight / count));
        for (const auto& voice : voices) if (voice.active) ++meters.activeVoices;
        renderedSinceReset = true;
    }
};

Synth::Synth() : impl_(std::make_unique<Impl>()) {}
Synth::~Synth() = default;
void Synth::prepare(double rate, int block) { impl_->prepare(rate, block); }
void Synth::reset() noexcept { impl_->reset(); }
void Synth::setParameters(const SynthParameters& parameters) noexcept { impl_->setParameters(parameters); }
void Synth::noteOn(int musician, int note, float velocity) noexcept { impl_->noteOn(musician, note, velocity); }
void Synth::noteOff(int musician, int note) noexcept { impl_->noteOff(musician, note); }
void Synth::allNotesOff(int musician) noexcept { impl_->allNotesOff(musician); }
void Synth::render(float* left, float* right, int count) noexcept { impl_->render(left, right, count); }
void Synth::renderWithExternal(float* left, float* right, int count,
                              const std::array<const float*, kMusicianCount>& externalLeft,
                              const std::array<const float*, kMusicianCount>& externalRight) noexcept {
    const bool present = std::any_of(externalLeft.begin(), externalLeft.end(), [](const float* value) { return value != nullptr; })
                      || std::any_of(externalRight.begin(), externalRight.end(), [](const float* value) { return value != nullptr; });
    impl_->render(left, right, count, present ? &externalLeft : nullptr, present ? &externalRight : nullptr);
}
void Synth::setInternalLatencySamples(int count) noexcept { impl_->internalLatency = std::max(0, std::min(kMaxInternalLatencySamples, count)); }
int Synth::internalLatencySamples() const noexcept { return impl_->internalLatency; }
SynthDiagnostics Synth::diagnostics() const noexcept { return impl_->meters; }
bool Synth::isPrepared() const noexcept { return impl_->prepared; }
double Synth::sampleRate() const noexcept { return impl_->prepared ? impl_->rate : 0; }

} // namespace arrangia
