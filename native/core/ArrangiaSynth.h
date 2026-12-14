#pragma once

#include <array>
#include <memory>

namespace arrangia {

constexpr int kMusicianCount = 6;
constexpr int kMaxVoices = 128;
constexpr int kMaxInternalLatencySamples = 65536;
enum class Musician : int { Drums = 0, Bass, Piano, Guitar, Organ, Lead };

struct MusicianSettings {
    float level = 0.6f;
    float pan = 0.0f;          // -1 .. +1, equal-power stereo pan
    float toneAmount = 0.58f; // 0 .. 1
    float attack = 0.01f;     // seconds
    float decay = 0.72f;      // seconds
    float release = 0.3f;     // seconds
    float reverb = 0.2f;      // post-fader send, 0 .. 1
    float delay = 0.08f;      // post-fader send, 0 .. 1
    int tone = 0;             // six profiles per musician, 0 .. 5
    bool enabled = true;     // processor combines mute/solo/source/section
};

struct MasterSettings {
    float volume = -3.0f;    // dB, -60 .. +6
    float trim = 0.0f;       // dB, -24 .. +12
    float width = 1.0f;      // 0 = mono, 1 = normal, 2 = expanded
    float tone = 0.65f;
    float compression = 0.0f;
    float saturation = 0.0f;
    bool limiter = true;
    bool bandEnabled = true;
};

struct EffectsSettings {
    float reverb = 0.18f;
    float delay = 0.12f;
    float delayTime = 0.280f; // seconds, 0.01 .. 2
    float feedback = 0.22f;  // 0 .. 0.95
    float chorus = 0.08f;
};

struct SynthParameters {
    std::array<MusicianSettings, kMusicianCount> musicians{};
    MasterSettings master{};
    EffectsSettings effects{};

    SynthParameters() noexcept {
        constexpr float levels[kMusicianCount] = {0.70f, 0.65f, 0.64f, 0.42f, 0.38f, 0.42f};
        constexpr float pans[kMusicianCount] = {0.0f, 0.0f, -0.18f, 0.28f, -0.24f, 0.13f};
        for (int i = 0; i < kMusicianCount; ++i) {
            musicians[static_cast<std::size_t>(i)].level = levels[i];
            musicians[static_cast<std::size_t>(i)].pan = pans[i];
        }
    }
};
using Parameters = SynthParameters;

struct SynthDiagnostics {
    float peakLeft = 0.0f;
    float peakRight = 0.0f;
    float rmsLeft = 0.0f;
    float rmsRight = 0.0f;
    std::array<float, kMusicianCount> activity{};
    int activeVoices = 0;
    bool clipped = false;    // input to the final protection exceeded full scale
};

/**
 * Six-part native DSP, independent of JUCE.
 *
 * Construct/prepare off the audio thread. All other methods perform bounded
 * work without allocating or taking locks. Call them on one audio thread;
 * the owner is responsible for transferring UI parameters to that thread.
 * render ADDS the synthesized stereo signal to the supplied buffers.
 */
class Synth final {
public:
    Synth();
    ~Synth();
    Synth(const Synth&) = delete;
    Synth& operator=(const Synth&) = delete;

    void prepare(double sampleRate, int maxBlockSize);
    void reset() noexcept;
    void setParameters(const SynthParameters& parameters) noexcept;
    void noteOn(int musician, int note, float velocity) noexcept;
    void noteOff(int musician, int note) noexcept;
    // Global panic also clears effects/filter tails. Per-part panic only cuts
    // that part; shared effect tails can remain until a global reset/panic.
    void allNotesOff(int musician = -1) noexcept;
    void render(float* left, float* right, int numSamples) noexcept;
    // Audio from hosted instruments is already aligned by the rack. Null input
    // pointers are silent; stereo inputs use a unity-centre balance control.
    // Inputs join the channel fader/sends before shared effects and the master,
    // without the internal oscillator calibration or instrument tone filter.
    void renderWithExternal(float* left, float* right, int numSamples,
                            const std::array<const float*, kMusicianCount>& externalLeft,
                            const std::array<const float*, kMusicianCount>& externalRight) noexcept;
    // Delays only the six internal synth parts, before their filters/mix. The
    // history is preallocated by prepare and retained across delay changes.
    void setInternalLatencySamples(int numSamples) noexcept;
    int internalLatencySamples() const noexcept;

    // Measurements describe this Synth's contribution in the last render call.
    SynthDiagnostics diagnostics() const noexcept;
    bool isPrepared() const noexcept;
    double sampleRate() const noexcept;

private:
    struct Impl;
    std::unique_ptr<Impl> impl_;
};

} // namespace arrangia
