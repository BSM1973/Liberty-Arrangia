#include "../core/ArrangiaSynth.h"

#include <algorithm>
#include <array>
#include <atomic>
#include <cmath>
#include <cstdlib>
#include <cstring>
#include <iostream>
#include <limits>
#include <new>
#include <stdexcept>
#include <string>
#include <vector>

namespace {
std::atomic<bool> allocationGuard{false};
std::atomic<std::size_t> guardedAllocations{0};
void* allocate(std::size_t size) {
    if (allocationGuard.load(std::memory_order_relaxed)) guardedAllocations.fetch_add(1, std::memory_order_relaxed);
    if (void* pointer = std::malloc(size ? size : 1)) return pointer;
    throw std::bad_alloc();
}
}
void* operator new(std::size_t size) { return allocate(size); }
void* operator new[](std::size_t size) { return allocate(size); }
void operator delete(void* pointer) noexcept { std::free(pointer); }
void operator delete[](void* pointer) noexcept { std::free(pointer); }
void operator delete(void* pointer, std::size_t) noexcept { std::free(pointer); }
void operator delete[](void* pointer, std::size_t) noexcept { std::free(pointer); }

namespace {
using arrangia::Synth;
using arrangia::SynthParameters;

void require(bool condition, const char* message) {
    if (!condition) throw std::runtime_error(message);
}
struct Audio {
    std::vector<float> left, right;
    double rate = 48000;
};
struct Stats { double rms = 0, peak = 0; };
Stats stats(const std::vector<float>& audio, std::size_t from = 0, std::size_t to = 0) {
    if (!to || to > audio.size()) to = audio.size();
    Stats result;
    if (from >= to) return result;
    double energy = 0;
    for (std::size_t i = from; i < to; ++i) {
        require(std::isfinite(audio[i]), "DSP produced a non-finite sample");
        result.peak = std::max(result.peak, std::abs(static_cast<double>(audio[i])));
        energy += static_cast<double>(audio[i]) * audio[i];
    }
    result.rms = std::sqrt(energy / static_cast<double>(to - from));
    return result;
}
double difference(const std::vector<float>& a, const std::vector<float>& b) {
    require(a.size() == b.size(), "Mismatching comparison lengths");
    double energy = 0;
    for (std::size_t i = 0; i < a.size(); ++i) { const double d = a[i] - b[i]; energy += d * d; }
    return std::sqrt(energy / std::max<std::size_t>(1, a.size()));
}
SynthParameters dryParameters(int musician = -1) {
    SynthParameters p;
    p.master.volume = -3; p.master.limiter = true;
    p.effects.reverb = p.effects.delay = p.effects.chorus = 0;
    for (int id = 0; id < arrangia::kMusicianCount; ++id) {
        auto& m = p.musicians[static_cast<std::size_t>(id)];
        m.enabled = musician < 0 || musician == id;
        m.pan = 0; m.level = .7f; m.reverb = m.delay = 0;
    }
    return p;
}
Audio renderNote(Synth& synth, const SynthParameters& parameters, int musician, int note,
                 double length = .65, double gate = .24, int block = 127, float velocity = .7f) {
    synth.reset(); synth.setParameters(parameters);
    Audio audio; audio.rate = synth.sampleRate();
    const auto count = static_cast<std::size_t>(std::llround(length * audio.rate));
    const auto off = static_cast<std::size_t>(std::llround(gate * audio.rate));
    audio.left.assign(count, 0); audio.right.assign(count, 0);
    synth.noteOn(musician, note, velocity);
    bool released = false;
    for (std::size_t position = 0; position < count;) {
        if (!released && position >= off) { synth.noteOff(musician, note); released = true; }
        auto n = std::min<std::size_t>(static_cast<std::size_t>(block), count - position);
        if (!released && position < off) n = std::min(n, off - position);
        synth.render(audio.left.data() + position, audio.right.data() + position, static_cast<int>(n));
        position += n;
    }
    return audio;
}

void silenceAndAdditiveOutput() {
    Synth synth;
    std::array<float, 511> l{}, r{};
    l.fill(.125f); r.fill(-.25f);
    synth.render(l.data(), r.data(), static_cast<int>(l.size()));
    require(std::all_of(l.begin(), l.end(), [](float x) { return x == .125f; }), "Unprepared render changed caller buffer");
    synth.prepare(48000, 127);
    require(synth.isPrepared() && synth.sampleRate() == 48000, "Preparation state is wrong");
    synth.render(l.data(), r.data(), static_cast<int>(l.size()));
    require(std::all_of(l.begin(), l.end(), [](float x) { return x == .125f; }), "Silent render overwrote its additive left buffer");
    require(std::all_of(r.begin(), r.end(), [](float x) { return x == -.25f; }), "Silent render overwrote its additive right buffer");
    require(synth.diagnostics().activeVoices == 0, "Empty synth reported active voices");
    auto p = dryParameters(1);
    synth.reset(); synth.setParameters(p); synth.noteOn(1, 45, .7f);
    std::array<float, 511> generatedL{}, generatedR{};
    synth.render(generatedL.data(), generatedR.data(), static_cast<int>(generatedL.size()));
    synth.reset(); synth.setParameters(p); synth.noteOn(1, 45, .7f);
    synth.render(l.data(), r.data(), static_cast<int>(l.size()));
    for (std::size_t i = 0; i < l.size(); ++i) {
        require(std::abs(l[i] - (.125f + generatedL[i])) < 1.0e-7f, "render is not additive");
        require(std::abs(r[i] - (-.25f + generatedR[i])) < 1.0e-7f, "render is not additive in right channel");
    }
}

void everyMusicianAndToneProducesDistinctAudio() {
    Synth synth; synth.prepare(48000, 256);
    constexpr int notes[6] = {36, 45, 60, 60, 60, 69};
    double smallestRms = 1;
    for (int musician = 0; musician < arrangia::kMusicianCount; ++musician) {
        std::array<std::vector<float>, 6> tones;
        auto p = dryParameters(musician);
        for (int tone = 0; tone < 6; ++tone) {
            p.musicians[static_cast<std::size_t>(musician)].tone = tone;
            auto audio = renderNote(synth, p, musician, notes[musician], .35, .22);
            const auto measured = stats(audio.left);
            require(measured.rms > .001, "A musician/tone is silent or negligibly quiet");
            require(measured.peak <= .97001, "Default limited note clipped");
            smallestRms = std::min(smallestRms, measured.rms);
            tones[static_cast<std::size_t>(tone)] = std::move(audio.left);
        }
        for (std::size_t first = 0; first < tones.size(); ++first) {
            for (std::size_t second = first + 1; second < tones.size(); ++second) {
                require(difference(tones[first], tones[second]) > .0002, "Two tone profiles produced effectively identical audio");
            }
        }
    }
    // Verify every synthesized GM percussion family, not only the kick.
    constexpr int drumNotes[7] = {36, 38, 42, 46, 39, 45, 49};
    const auto p = dryParameters(0);
    for (const int note : drumNotes) {
        auto audio = renderNote(synth, p, 0, note, .4, .05);
        require(stats(audio.left).rms > .0005, "A percussion voice is silent");
    }
    std::cout << "  smallest single-tone RMS: " << smallestRms << '\n';
}

double frequencyFromCrossings(const std::vector<float>& samples, double rate) {
    const auto from = static_cast<std::size_t>(rate * .12);
    const auto to = std::min(samples.size(), static_cast<std::size_t>(rate * .48));
    double first = -1, last = -1;
    int count = 0;
    for (std::size_t i = from + 1; i < to; ++i) {
        if (samples[i - 1] <= 0 && samples[i] > 0) {
            const double cross = static_cast<double>(i - 1) - samples[i - 1] / static_cast<double>(samples[i] - samples[i - 1]);
            if (first < 0) first = cross;
            last = cross; ++count;
        }
    }
    require(count > 8 && last > first, "Not enough tonal cycles for pitch verification");
    return static_cast<double>(count - 1) * rate / (last - first);
}
void pitchAndOctave() {
    Synth synth; synth.prepare(48000, 256);
    auto p = dryParameters(5); p.musicians[5].tone = 1;
    const auto a = renderNote(synth, p, 5, 69, .6, .55);
    const auto upper = renderNote(synth, p, 5, 81, .6, .55);
    const double first = frequencyFromCrossings(a.left, a.rate);
    const double second = frequencyFromCrossings(upper.left, upper.rate);
    require(std::abs(first - 440) < 2.5, "A4 oscillator pitch is inaccurate");
    require(std::abs(second - 880) < 5, "A5 oscillator pitch is inaccurate");
    require(std::abs(second / first - 2) < .008, "Octave transposition did not double frequency");
    std::cout << "  measured A4/A5: " << first << " / " << second << " Hz\n";
}

void noteOffPanicAndGates() {
    Synth synth; synth.prepare(48000, 128);
    for (int id = 1; id < arrangia::kMusicianCount; ++id) {
        auto p = dryParameters(id); p.musicians[static_cast<std::size_t>(id)].release = .08f;
        const auto audio = renderNote(synth, p, id, 60, .75, .15);
        require(stats(audio.left, static_cast<std::size_t>(.6 * audio.rate)).peak < 1.0e-8, "A released pitched voice remains stuck");
        require(synth.diagnostics().activeVoices == 0, "Note-off did not retire the pitched voice");
    }
    auto p = dryParameters(2);
    p.effects.reverb = p.effects.delay = p.effects.chorus = 1;
    p.effects.feedback = .8f; p.effects.delayTime = .12f;
    p.musicians[2].reverb = p.musicians[2].delay = 1;
    synth.reset(); synth.setParameters(p); synth.noteOn(2, 60, .8f);
    std::array<float, 512> l{}, r{};
    for (int block = 0; block < 30; ++block) { l.fill(0); r.fill(0); synth.render(l.data(), r.data(), 512); }
    require(synth.diagnostics().peakLeft > .0001, "FX test did not excite the synth");
    synth.allNotesOff(-1); l.fill(0); r.fill(0); synth.render(l.data(), r.data(), 512);
    require(std::all_of(l.begin(), l.end(), [](float x) { return x == 0; }), "Global panic left a reverb/delay/filter tail");
    require(std::all_of(r.begin(), r.end(), [](float x) { return x == 0; }), "Global panic left a stereo tail");
    synth.noteOn(2, 60, .8f); synth.render(l.data(), r.data(), 512);
    p.musicians[2].enabled = false; synth.setParameters(p); l.fill(0); r.fill(0); synth.render(l.data(), r.data(), 512);
    require(synth.diagnostics().activeVoices == 0 && stats(std::vector<float>(l.begin(), l.end())).peak == 0, "Disabling a part left audio playing");
    p.musicians[2].enabled = true; p.master.bandEnabled = true; synth.setParameters(p); synth.noteOn(2, 60, .8f);
    synth.render(l.data(), r.data(), 512);
    p.master.bandEnabled = false; synth.setParameters(p); l.fill(0); r.fill(0); synth.render(l.data(), r.data(), 512);
    require(std::all_of(l.begin(), l.end(), [](float x) { return x == 0; }), "Band off did not silence output");
}

void gainPanAndWidth() {
    Synth synth; synth.prepare(48000, 128);
    auto p = dryParameters(5); p.musicians[5].tone = 1; p.master.limiter = false;
    const auto reference = renderNote(synth, p, 5, 69, .45, .4);
    const double referenceRms = stats(reference.left).rms;
    p.musicians[5].level *= .5f;
    const auto quiet = renderNote(synth, p, 5, 69, .45, .4);
    require(std::abs(stats(quiet.left).rms / referenceRms - .5) < .005, "Channel fader is not linear amplitude");
    p.musicians[5].level *= 2; p.master.volume -= 6;
    const auto minusSix = renderNote(synth, p, 5, 69, .45, .4);
    require(std::abs(stats(minusSix.left).rms / referenceRms - std::pow(10.0, -.3)) < .005, "Master dB volume is wrong");
    p.master.trim = 6;
    const auto compensated = renderNote(synth, p, 5, 69, .45, .4);
    require(difference(compensated.left, reference.left) < 1.0e-7, "Output trim does not compensate master dB gain");
    p.musicians[5].pan = -1;
    const auto hardLeft = renderNote(synth, p, 5, 69, .45, .4);
    require(stats(hardLeft.left).rms > .01 && stats(hardLeft.right).peak < 1.0e-8, "Hard-left pan leaked into right channel");
    p.musicians[5].pan = 1;
    const auto hardRight = renderNote(synth, p, 5, 69, .45, .4);
    require(stats(hardRight.right).rms > .01 && stats(hardRight.left).peak < 1.0e-8, "Hard-right pan leaked into left channel");
    p.master.width = 0;
    const auto mono = renderNote(synth, p, 5, 69, .45, .4);
    require(difference(mono.left, mono.right) < 1.0e-8, "Width zero did not create a mono signal");
}

void effectsAndMasterProcessingAreAudible() {
    Synth synth; synth.prepare(48000, 128);
    auto p = dryParameters(2); p.musicians[2].release = .02f;
    const auto dry = renderNote(synth, p, 2, 60, 1.0, .08);
    auto wet = p; wet.effects.reverb = 1; wet.musicians[2].reverb = 1;
    const auto reverb = renderNote(synth, wet, 2, 60, 1.0, .08);
    require(stats(reverb.left, 12000, 30000).rms > .00005, "Reverb has no audible tail");
    require(difference(reverb.left, dry.left) > .0001, "Reverb control had no effect");
    wet = p; wet.effects.delay = 1; wet.effects.delayTime = .12f; wet.effects.feedback = .5f; wet.musicians[2].delay = 1;
    const auto delay = renderNote(synth, wet, 2, 60, 1.0, .08);
    require(stats(delay.left, 6000, 12000).rms > .001, "Delay did not produce its echo");
    wet = p; wet.effects.chorus = 1;
    const auto chorus = renderNote(synth, wet, 2, 60, 1.0, .08);
    require(difference(chorus.left, dry.left) > .0005, "Chorus control had no audible effect");
    require(difference(chorus.left, chorus.right) > .0001, "Chorus was not stereo");
    p = dryParameters(5); p.musicians[5].tone = 4; p.musicians[5].level = 1; p.master.limiter = false;
    const auto clean = renderNote(synth, p, 5, 60, .5, .45);
    auto processed = p; processed.master.tone = 0;
    require(difference(renderNote(synth, processed, 5, 60, .5, .45).left, clean.left) > .001, "Master tone was ineffective");
    processed = p; processed.master.saturation = 1;
    require(difference(renderNote(synth, processed, 5, 60, .5, .45).left, clean.left) > .001, "Bus saturation was ineffective");
    processed = p; processed.master.compression = 1;
    require(stats(renderNote(synth, processed, 5, 60, .5, .45).left).rms < stats(clean.left).rms * .7, "Bus compression did not reduce the hot signal");
}

void defaultEnsembleHasUsefulLevel() {
    Synth synth; synth.prepare(48000, 256);
    SynthParameters p; synth.setParameters(p); synth.reset();
    synth.noteOn(0, 36, .52f); synth.noteOn(0, 42, .35f); synth.noteOn(0, 49, .35f);
    synth.noteOn(1, 36, .49f);
    for (int note : {60,64,67}) synth.noteOn(2, note, .44f);
    for (int note : {48,55,60,64,67}) synth.noteOn(3, note, .40f);
    for (int note : {48,52,55,60}) synth.noteOn(4, note, .35f);
    synth.noteOn(5, 72, .42f);
    std::vector<float> l(24000, 0), r(24000, 0);
    for (std::size_t position = 0; position < l.size();) {
        const auto n = std::min<std::size_t>(256, l.size() - position);
        synth.render(l.data() + position, r.data() + position, static_cast<int>(n)); position += n;
    }
    const auto left = stats(l), right = stats(r);
    require(left.rms > .025 && right.rms > .025, "Default ensemble is too quiet");
    require(left.peak <= .97001 && right.peak <= .97001, "Default ensemble exceeds limited output");
    std::cout << "  default ensemble RMS L/R: " << left.rms << " / " << right.rms
              << "; peak L/R: " << left.peak << " / " << right.peak << '\n';
}

void sampleRatesBlocksAndFiniteTails() {
    constexpr std::array<int, 8> blocks{1, 7, 31, 64, 127, 256, 511, 1024};
    for (const double rate : {44100.0, 48000.0, 96000.0}) {
        Synth synth; synth.prepare(rate, 1024);
        SynthParameters p;
        p.master.volume = 6; p.master.trim = 12; p.master.width = 2; p.master.saturation = 1; p.master.compression = 1;
        p.effects.reverb = p.effects.delay = p.effects.chorus = 1; p.effects.feedback = .95f; p.effects.delayTime = .0137f;
        for (int id = 0; id < 6; ++id) {
            p.musicians[static_cast<std::size_t>(id)].tone = id;
            p.musicians[static_cast<std::size_t>(id)].reverb = p.musicians[static_cast<std::size_t>(id)].delay = 1;
        }
        synth.setParameters(p); synth.reset();
        for (int id = 0; id < 6; ++id) for (int note : {36,48,60,67}) synth.noteOn(id, note, 1);
        std::array<float, 1024> l{}, r{};
        int samples = 0, block = 0;
        while (samples < static_cast<int>(rate * 2)) {
            const int n = std::min(blocks[static_cast<std::size_t>(block++ % 8)], static_cast<int>(rate * 2) - samples);
            l.fill(0); r.fill(0); synth.render(l.data(), r.data(), n);
            for (int i = 0; i < n; ++i) {
                require(std::isfinite(l[static_cast<std::size_t>(i)]) && std::isfinite(r[static_cast<std::size_t>(i)]), "Unstable DSP at a supported sample rate");
                require(std::abs(l[static_cast<std::size_t>(i)]) <= .97001f && std::abs(r[static_cast<std::size_t>(i)]) <= .97001f, "Limiter failed on dense hot input");
            }
            samples += n;
        }
        synth.allNotesOff(); l.fill(0); r.fill(0); synth.render(l.data(), r.data(), 1024);
        require(std::all_of(l.begin(), l.end(), [](float sample) { return sample == 0; }), "Panic did not silence a supported sample rate");
        auto dry = dryParameters(3);
        const auto one = renderNote(synth, dry, 3, 60, .25, .16, 1);
        const auto irregular = renderNote(synth, dry, 3, 60, .25, .16, 511);
        require(difference(one.left, irregular.left) < 1.0e-8, "Rendering depends on host block boundaries");
    }
}

Audio externalSignal(const SynthParameters& parameters, int count = 8192, int pulseFrames = -1,
                     int latency = 0, bool invalidSample = false) {
    Synth synth; synth.prepare(48000, 127); synth.setParameters(parameters); synth.reset();
    synth.setInternalLatencySamples(latency);
    std::vector<float> inputLeft(static_cast<std::size_t>(count), .2f), inputRight(static_cast<std::size_t>(count), -.1f);
    if (pulseFrames >= 0) {
        std::fill(inputLeft.begin() + pulseFrames, inputLeft.end(), 0);
        std::fill(inputRight.begin() + pulseFrames, inputRight.end(), 0);
    }
    if (invalidSample) { inputLeft[0] = std::numeric_limits<float>::quiet_NaN(); inputRight[1] = std::numeric_limits<float>::infinity(); }
    Audio result; result.left.resize(inputLeft.size()); result.right.resize(inputRight.size());
    for (int position = 0; position < count;) {
        const int frames = std::min(127, count - position);
        std::array<const float*, arrangia::kMusicianCount> left{}, right{};
        left[2] = inputLeft.data() + position; right[2] = inputRight.data() + position;
        synth.renderWithExternal(result.left.data() + position, result.right.data() + position, frames, left, right);
        position += frames;
    }
    return result;
}

void externalStereoCalibrationControlsAndEffects() {
    auto p = dryParameters(2); p.musicians[2].level = 1; p.master.volume = 0; p.master.limiter = false;
    auto unity = externalSignal(p);
    require(std::abs(unity.left.back() - .2f) < 1.0e-6f && std::abs(unity.right.back() + .1f) < 1.0e-6f,
            "Hosted stereo audio was collapsed, panned down at centre, or received oscillator calibration");
    auto dark = p; dark.musicians[2].toneAmount = 0;
    const auto darkAudio = externalSignal(dark);
    require(std::memcmp(unity.left.data(), darkAudio.left.data(), unity.left.size() * sizeof(float)) == 0,
            "Internal instrument tone filter changed hosted audio");
    auto quieter = p; quieter.musicians[2].level = .5f;
    const auto quietAudio = externalSignal(quieter);
    require(std::abs(quietAudio.left.back() - .1f) < 1.0e-6f, "Hosted audio bypassed its musician fader");
    quieter = p; quieter.master.volume = -6;
    require(std::abs(externalSignal(quieter).left.back() / unity.left.back() - std::pow(10.0, -.3)) < 1.0e-5,
            "Hosted audio bypassed the master volume");
    auto pan = p; pan.musicians[2].pan = -1;
    const auto left = externalSignal(pan);
    require(stats(left.right).peak == 0 && std::abs(left.left.back() - .2f) < 1.0e-6f, "Hosted left stereo balance is incorrect");
    pan.musicians[2].pan = 1;
    const auto right = externalSignal(pan);
    require(stats(right.left).peak == 0 && std::abs(right.right.back() + .1f) < 1.0e-6f, "Hosted right stereo balance is incorrect");
    auto muted = p; muted.musicians[2].enabled = false;
    require(stats(externalSignal(muted).left).peak == 0, "Muted/unsoloed musician leaked hosted audio");
    muted = p; muted.master.bandEnabled = false;
    require(stats(externalSignal(muted).left).peak == 0, "Band-off leaked hosted audio");
    auto wet = p; wet.effects.delay = 1; wet.effects.delayTime = .02f; wet.effects.feedback = .4f; wet.musicians[2].delay = 1;
    const auto dryPulse = externalSignal(p, 8192, 64), wetPulse = externalSignal(wet, 8192, 64);
    require(stats(dryPulse.left, 960, 1920).peak < 1.0e-9 && stats(wetPulse.left, 960, 1920).peak > .01,
            "Hosted audio did not feed the shared post-fader delay send");
    wet = p; wet.effects.reverb = 1; wet.musicians[2].reverb = 1;
    require(stats(externalSignal(wet, 8192, 64).left, 2000, 7000).rms > .00001, "Hosted reverb send is silent");
    const auto finite = externalSignal(p, 8192, -1, 0, true);
    require(stats(finite.left).peak < 1 && stats(finite.right).peak < 1, "Invalid plug-in sample poisoned the shared bus");
}

void nullExternalIsBitIdentical() {
    Synth original, external; original.prepare(48000, 256); external.prepare(48000, 256);
    SynthParameters parameters;
    original.setParameters(parameters); external.setParameters(parameters);
    for (int part = 0; part < arrangia::kMusicianCount; ++part) {
        original.noteOn(part, part == 0 ? 36 : 60, .4f); external.noteOn(part, part == 0 ? 36 : 60, .4f);
    }
    std::array<float, 256> leftA{}, rightA{}, leftB{}, rightB{};
    const std::array<const float*, arrangia::kMusicianCount> empty{};
    for (int block = 0; block < 96; ++block) {
        leftA.fill(0); rightA.fill(0); leftB.fill(0); rightB.fill(0);
        if (block == 20) {
            parameters.master.volume = -12; parameters.musicians[2].pan = .5f;
            original.setParameters(parameters); external.setParameters(parameters);
        }
        original.render(leftA.data(), rightA.data(), 256);
        external.renderWithExternal(leftB.data(), rightB.data(), 256, empty, empty);
        require(std::memcmp(leftA.data(), leftB.data(), sizeof(leftA)) == 0 &&
                std::memcmp(rightA.data(), rightB.data(), sizeof(rightA)) == 0,
                "Null external inputs changed the internal audio bits");
    }
}

void internalLatencyIsExactAndDoesNotDelayHostedAudio() {
    auto p = dryParameters(5); p.master.limiter = false; p.master.volume = -12;
    Synth plain, delayed; plain.prepare(48000, 511); delayed.prepare(48000, 511);
    delayed.setInternalLatencySamples(137);
    const auto reference = renderNote(plain, p, 5, 69, .6, .3, 127);
    const auto shifted = renderNote(delayed, p, 5, 69, .6, .3, 511);
    require(stats(shifted.left, 0, 137).peak == 0, "Internal latency emitted audio too early");
    require(std::memcmp(reference.left.data(), shifted.left.data() + 137, (reference.left.size() - 137) * sizeof(float)) == 0,
            "Internal latency is not an exact sample delay before the mix");
    auto externalParameters = dryParameters(2); externalParameters.master.limiter = false;
    const auto externalZero = externalSignal(externalParameters), externalDelayed = externalSignal(externalParameters, 8192, -1, 137);
    require(std::memcmp(externalZero.left.data(), externalDelayed.left.data(), externalZero.left.size() * sizeof(float)) == 0,
            "The synth delayed already-aligned hosted audio a second time");
    delayed.setInternalLatencySamples(-20); require(delayed.internalLatencySamples() == 0, "Negative latency was not clamped");
    delayed.setInternalLatencySamples(1000000);
    require(delayed.internalLatencySamples() == arrangia::kMaxInternalLatencySamples, "Latency escaped the preallocated capacity");
    delayed.setInternalLatencySamples(512); delayed.reset(); delayed.setParameters(p); delayed.noteOn(5, 69, .6f);
    std::array<float, 256> left{}, right{};
    delayed.render(left.data(), right.data(), 256); delayed.allNotesOff(5);
    delayed.render(left.data(), right.data(), 256); delayed.render(left.data(), right.data(), 256);
    require(std::all_of(left.begin(), left.end(), [](float value) { return value == 0; }), "A panic left notes queued in the internal latency history");

    plain.reset(); plain.setParameters(p); plain.noteOn(5, 69, .6f);
    for (int i = 0; i < 16; ++i) { left.fill(0); right.fill(0); plain.render(left.data(), right.data(), 256); }
    plain.setInternalLatencySamples(137); left.fill(0); right.fill(0); plain.render(left.data(), right.data(), 256);
    require(stats(std::vector<float>(left.begin(), left.end())).rms > .001,
            "Changing latency discarded the existing history and inserted a silent gap");
    require(std::isfinite(plain.diagnostics().rmsLeft), "Latency change produced a non-finite result");
}

void boundedVoicesAndNoRealtimeAllocations() {
    Synth synth; synth.prepare(48000, 256);
    SynthParameters p; synth.setParameters(p);
    std::array<float, 256> l{}, r{};
    std::array<const float*, arrangia::kMusicianCount> hostedLeft{}, hostedRight{};
    std::array<float, 256> hosted{}; hosted.fill(.01f);
    hostedLeft[2] = hosted.data(); hostedRight[2] = hosted.data();
    // Warm up all DSP branches before measuring language-runtime allocations.
    for (int id = 0; id < 6; ++id) synth.noteOn(id, 60, .8f);
    synth.render(l.data(), r.data(), 256); synth.reset();
    guardedAllocations.store(0, std::memory_order_relaxed); allocationGuard.store(true, std::memory_order_relaxed);
    bool finiteOutput = true, boundedPool = true;
    for (int round = 0; round < 6; ++round) {
        p.effects.delayTime = .02f + static_cast<float>(round) * .17f;
        p.master.compression = static_cast<float>(round) * .15f;
        p.master.saturation = static_cast<float>(round) * .16f;
        synth.setParameters(p);
        for (int id = 0; id < 6; ++id) for (int note = 24; note < 96; ++note) synth.noteOn(id, note, .5f);
        l.fill(0); r.fill(0); synth.render(l.data(), r.data(), 256);
        const auto diagnostic = synth.diagnostics();
        boundedPool = boundedPool && diagnostic.activeVoices > 0 && diagnostic.activeVoices <= arrangia::kMaxVoices;
        for (std::size_t i = 0; i < l.size(); ++i) finiteOutput = finiteOutput && std::isfinite(l[i]) && std::isfinite(r[i]);
        for (int id = 0; id < 6; ++id) synth.noteOff(id, 60);
        synth.allNotesOff(2); synth.allNotesOff(-1); synth.reset();
        synth.setInternalLatencySamples(round * 37);
        synth.renderWithExternal(l.data(), r.data(), 256, hostedLeft, hostedRight);
    }
    p.musicians[1].level = std::numeric_limits<float>::quiet_NaN();
    p.master.trim = std::numeric_limits<float>::infinity();
    p.effects.feedback = std::numeric_limits<float>::infinity();
    synth.setParameters(p); synth.noteOn(-1, 60, 1); synth.noteOn(6, 60, 1); synth.noteOn(1, 128, 1);
    synth.noteOn(1, 60, std::numeric_limits<float>::quiet_NaN());
    synth.noteOn(1, 60, .5f); l.fill(0); r.fill(0); synth.render(l.data(), r.data(), 256);
    for (std::size_t i = 0; i < l.size(); ++i) finiteOutput = finiteOutput && std::isfinite(l[i]) && std::isfinite(r[i]);
    allocationGuard.store(false, std::memory_order_relaxed);
    require(guardedAllocations.load(std::memory_order_relaxed) == 0, "A realtime DSP operation allocated memory");
    require(boundedPool, "Polyphony escaped the fixed voice pool");
    require(finiteOutput, "Voice pressure/invalid parameter handling produced a non-finite sample");
    std::cout << "  guarded realtime C++ allocations: " << guardedAllocations.load() << '\n';
}

} // namespace

int main() {
    const std::array<std::pair<const char*, void (*)()>, 12> tests{{
        {"silence and additive output", silenceAndAdditiveOutput},
        {"six musicians and 36 distinct tones", everyMusicianAndToneProducesDistinctAudio},
        {"pitch and octave transposition", pitchAndOctave},
        {"note release, panic and gates", noteOffPanicAndGates},
        {"gain, stereo pan and width", gainPanAndWidth},
        {"audible effects and master processing", effectsAndMasterProcessingAreAudible},
        {"default ensemble calibration", defaultEnsembleHasUsefulLevel},
        {"sample rates, block sizes and finite tails", sampleRatesBlocksAndFiniteTails},
        {"external stereo calibration, controls and sends", externalStereoCalibrationControlsAndEffects},
        {"null external input bit identity", nullExternalIsBitIdentical},
        {"internal latency and hosted alignment", internalLatencyIsExactAndDoesNotDelayHostedAudio},
        {"bounded voices and no realtime allocations", boundedVoicesAndNoRealtimeAllocations}
    }};
    int failed = 0;
    for (const auto& test : tests) {
        try { test.second(); std::cout << "PASS " << test.first << '\n'; }
        catch (const std::exception& error) { ++failed; std::cerr << "FAIL " << test.first << ": " << error.what() << '\n'; }
    }
    std::cout << (tests.size() - static_cast<std::size_t>(failed)) << '/' << tests.size() << " native DSP test groups passed\n";
    return failed ? 1 : 0;
}
