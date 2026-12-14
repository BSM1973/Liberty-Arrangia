#include "NativeSession.h"
#include <algorithm>
#include <cmath>

namespace arrangia_native {

const std::array<const char*, musicianCount> musicianIds { "drums", "bass", "piano", "guitar", "organ", "lead" };

const std::vector<ParameterDefinition>& parameterDefinitions()
{
    static const auto definitions = []
    {
        std::vector<ParameterDefinition> result;
        auto numeric = [&] (const juce::String& path, const juce::String& name, float low, float high, float value,
                            ParameterKind kind = ParameterKind::number)
        { result.push_back ({ path, name, kind, low, high, value, {} }); };
        auto boolean = [&] (const juce::String& path, const juce::String& name, bool value)
        { numeric (path, name, 0.0f, 1.0f, value ? 1.0f : 0.0f, ParameterKind::boolean); };
        auto choice = [&] (const juce::String& path, const juce::String& name, juce::StringArray values, int initial)
        { result.push_back ({ path, name, ParameterKind::choice, 0.0f, static_cast<float> (values.size() - 1), static_cast<float> (initial), std::move (values) }); };
        numeric ("bpm", "Standalone tempo", 20.0f, 300.0f, 116.0f);
        choice ("selectedMusician", "Keyboard musician", { "drums", "bass", "piano", "guitar", "organ", "lead" }, 2);
        boolean ("bandEnabled", "Band enabled", true);
        boolean ("sendInternal", "Send internal parts as MIDI", false);
        numeric ("transpose", "Global transpose", -24.0f, 24.0f, 0.0f, ParameterKind::integer);
        numeric ("master.volume", "Master volume", -60.0f, 6.0f, -3.0f);
        numeric ("master.trim", "Output trim", -24.0f, 12.0f, 0.0f);
        numeric ("master.width", "Stereo width", 0.0f, 2.0f, 1.0f);
        numeric ("master.tone", "Master tone", 0.0f, 1.0f, 0.65f);
        numeric ("master.compression", "Bus compression", 0.0f, 1.0f, 0.0f);
        numeric ("master.saturation", "Bus saturation", 0.0f, 1.0f, 0.0f);
        boolean ("master.limiter", "Master limiter", true);
        numeric ("effects.reverb", "Reverb return", 0.0f, 1.0f, 0.18f);
        numeric ("effects.delay", "Delay return", 0.0f, 1.0f, 0.12f);
        numeric ("effects.delayTime", "Delay time", 0.01f, 2.0f, 0.280f);
        numeric ("effects.feedback", "Delay feedback", 0.0f, 0.95f, 0.22f);
        numeric ("effects.chorus", "Chorus", 0.0f, 1.0f, 0.08f);
        const std::array<juce::StringArray, musicianCount> tones {{
            { "Studio Acoustic", "Brush Kit", "Vintage Dry", "Modern Punch", "Analog Electronic", "Lo-Fi Dust" },
            { "Finger", "Upright-inspired", "Fretless", "Pick", "Slap", "Analog Sub" },
            { "Concert Grand-inspired", "Studio Upright-inspired", "Warm Electric", "Tine Electric", "Felt-inspired", "Bright Keys" },
            { "Steel String-inspired", "Nylon String-inspired", "Clean Electric", "Muted Rhythm", "Warm Jazz", "Driven Electric" },
            { "Gospel", "Jazz Drawbars", "Soul Rotary", "Soft Harmonics", "Bright Rock", "Warm Pad" },
            { "Warm Analog", "Sine Flute", "Triangle Reed", "Soft Pulse", "Bright Saw", "Copper Bell" }
        }};
        constexpr float levels[] { 0.70f, 0.65f, 0.64f, 0.42f, 0.38f, 0.42f };
        constexpr float pans[] { 0.0f, 0.0f, -0.18f, 0.28f, -0.24f, 0.13f };
        constexpr int channels[] { 10, 2, 3, 4, 5, 6 };
        for (int i = 0; i < musicianCount; ++i)
        {
            const auto prefix = "musicians." + juce::String (musicianIds[static_cast<std::size_t> (i)]) + ".";
            const auto title = juce::String (musicianIds[static_cast<std::size_t> (i)]).toUpperCase() + " ";
            choice (prefix + "tone", title + "tone", tones[static_cast<std::size_t> (i)], 0);
            choice (prefix + "source", title + "source", { "internal", "external", "both" }, 0);
            numeric (prefix + "level", title + "level", 0.0f, 1.0f, levels[i]);
            numeric (prefix + "pan", title + "pan", -1.0f, 1.0f, pans[i]);
            boolean (prefix + "mute", title + "mute", false);
            boolean (prefix + "solo", title + "solo", false);
            numeric (prefix + "toneAmount", title + "brightness", 0.0f, 1.0f, 0.58f);
            numeric (prefix + "attack", title + "attack", 0.001f, 2.0f, 0.01f);
            numeric (prefix + "decay", title + "decay", 0.01f, 5.0f, 0.72f);
            numeric (prefix + "release", title + "release", 0.01f, 10.0f, 0.3f);
            numeric (prefix + "reverb", title + "reverb send", 0.0f, 1.0f, 0.2f);
            numeric (prefix + "delay", title + "delay send", 0.0f, 1.0f, 0.08f);
            numeric (prefix + "midiChannel", title + "MIDI channel", 1.0f, 16.0f, static_cast<float> (channels[i]), ParameterKind::integer);
            numeric (prefix + "octave", title + "MIDI octave", -3.0f, 3.0f, 0.0f, ParameterKind::integer);
            numeric (prefix + "velocity", title + "MIDI velocity", 0.0f, 2.0f, 1.0f);
            numeric (prefix + "minNote", title + "lowest MIDI note", 0.0f, 127.0f, i == 0 ? 35.0f : (i == 1 ? 28.0f : 48.0f), ParameterKind::integer);
            numeric (prefix + "maxNote", title + "highest MIDI note", 0.0f, 127.0f, i == 0 ? 81.0f : (i == 1 ? 67.0f : 108.0f), ParameterKind::integer);
        }
        return result;
    }();
    return definitions;
}

juce::AudioProcessorValueTreeState::ParameterLayout createParameterLayout()
{
    juce::AudioProcessorValueTreeState::ParameterLayout layout;
    for (const auto& d : parameterDefinitions())
    {
        const juce::ParameterID id { d.path, 1 };
        if (d.kind == ParameterKind::boolean)
            layout.add (std::make_unique<juce::AudioParameterBool> (id, d.name, d.initial > 0.5f));
        else if (d.kind == ParameterKind::integer)
            layout.add (std::make_unique<juce::AudioParameterInt> (id, d.name, static_cast<int> (d.minimum), static_cast<int> (d.maximum), static_cast<int> (d.initial)));
        else if (d.kind == ParameterKind::choice)
            layout.add (std::make_unique<juce::AudioParameterChoice> (id, d.name, d.choices, static_cast<int> (d.initial)));
        else
            layout.add (std::make_unique<juce::AudioParameterFloat> (id, d.name, juce::NormalisableRange<float> (d.minimum, d.maximum), d.initial));
    }
    return layout;
}

juce::var getPath (const juce::var& value, const juce::String& path)
{
    auto current = value;
    for (const auto& part : juce::StringArray::fromTokens (path, ".", ""))
        current = current.getProperty (juce::Identifier (part), juce::var());
    return current;
}

void setPath (juce::var& value, const juce::String& path, const juce::var& replacement)
{
    const auto parts = juce::StringArray::fromTokens (path, ".", "");
    auto current = value;
    for (int i = 0; i < parts.size(); ++i)
    {
        auto* object = current.getDynamicObject();
        if (object == nullptr) return;
        const juce::Identifier key (parts[i]);
        if (i == parts.size() - 1) { object->setProperty (key, replacement); return; }
        auto next = object->getProperty (key);
        if (! next.isObject()) { next = juce::var (new juce::DynamicObject()); object->setProperty (key, next); }
        current = next;
    }
}

float parameterFromState (const ParameterDefinition& d, const juce::var& state)
{
    const auto value = getPath (state, d.path);
    if (value.isVoid() || value.isUndefined()) return d.initial;
    if (d.kind == ParameterKind::choice)
    {
        const int index = d.choices.indexOf (value.toString());
        return index >= 0 ? static_cast<float> (index) : d.initial;
    }
    if (d.kind == ParameterKind::boolean) return static_cast<bool> (value) ? 1.0f : 0.0f;
    const auto number = static_cast<double> (value);
    if (! std::isfinite (number)) return d.initial;
    const auto bounded = juce::jlimit (d.minimum, d.maximum, static_cast<float> (number));
    return d.kind == ParameterKind::integer ? std::round (bounded) : bounded;
}

juce::var parameterToState (const ParameterDefinition& d, float value)
{
    if (d.kind == ParameterKind::choice)
        return d.choices[juce::jlimit (0, d.choices.size() - 1, static_cast<int> (std::lround (value)))];
    if (d.kind == ParameterKind::boolean) return value > 0.5f;
    if (d.kind == ParameterKind::integer) return static_cast<int> (std::lround (value));
    return static_cast<double> (value);
}

bool validateSession (const juce::var& input, juce::var& validated, juce::String& error)
{
    if (! input.isObject() || static_cast<int> (input.getProperty ("version", 0)) != 1)
    { error = "The session must be an ARRANGIA version 1 object."; return false; }
    const auto* bars = input["bars"].getArray();
    if (bars == nullptr || bars->isEmpty() || bars->size() > maxBars)
    { error = "An arrangement must contain between 1 and 64 bars."; return false; }
    if (! input["musicians"].isObject())
    { error = "The session contains no musician settings."; return false; }
    for (const auto* id : musicianIds)
        if (! input["musicians"][id].isObject())
        { error = "The session is missing musician " + juce::String (id) + "."; return false; }
    for (const auto& bar : *bars)
        if (! bar.isObject() || ! bar["chord"].isString() || bar["chord"].toString().length() > 64)
        { error = "The session contains an invalid chord bar."; return false; }
    // The full UI snapshot is retained, including style, pattern, and preset data.
    // Native parameters are canonicalized before they can reach the audio thread.
    if (juce::JSON::toString (input, true).getNumBytesAsUTF8() > maxSessionBytes)
    { error = "The session exceeds the eight-megabyte state limit."; return false; }
    validated = input.clone();
    for (const auto& definition : parameterDefinitions())
        setPath (validated, definition.path, parameterToState (definition, parameterFromState (definition, input)));
    error.clear();
    return true;
}

std::unique_ptr<NativeScore> compileScore (const juce::var& input, juce::String& error)
{
    auto fail = [&] (const juce::String& message) -> std::unique_ptr<NativeScore> { error = message; return {}; };
    if (! input.isObject() || static_cast<int> (input.getProperty ("version", 0)) != 1)
        return fail ("The native score must be version 1.");
    if (juce::JSON::toString (input, true).getNumBytesAsUTF8() > maxSessionBytes)
        return fail ("The native score exceeds the eight-megabyte state limit.");
    const auto beats = static_cast<double> (input["beatsPerBar"]);
    const auto* bars = input["bars"].getArray();
    if (! std::isfinite (beats) || beats < 0.25 || beats > 16.0 || bars == nullptr || bars->isEmpty() || bars->size() > maxBars)
        return fail ("The native score has invalid timing or bar count.");
    auto result = std::make_unique<NativeScore>();
    result->beatsPerBar = beats;
    if (input.hasProperty ("timeSignature"))
    {
        const auto numerator = static_cast<double> (input["timeSignature"]["numerator"]);
        const auto denominator = static_cast<double> (input["timeSignature"]["denominator"]);
        if (! std::isfinite (numerator) || ! std::isfinite (denominator)
            || numerator < 1.0 || numerator > 64.0 || numerator != std::floor (numerator)
            || (denominator != 2.0 && denominator != 4.0 && denominator != 8.0 && denominator != 16.0)
            || std::abs (numerator * 4.0 / denominator - beats) > 0.000001)
            return fail ("The native score time signature does not match its bar length.");
        result->numerator = static_cast<int> (numerator);
        result->denominator = static_cast<int> (denominator);
    }
    else
    {
        // Legacy scores did not carry their meter. Preserve their exact length.
        result->denominator = beats == std::floor (beats) ? 4 : 16;
        result->numerator = static_cast<int> (std::lround (beats * result->denominator / 4.0));
    }
    result->numBars = bars->size();
    result->totalBeats = beats * static_cast<double> (bars->size());
    int noteCount = 0;
    for (int barIndex = 0; barIndex < bars->size(); ++barIndex)
    {
        const auto& bar = bars->getReference (barIndex);
        const auto* mask = bar["musicians"].getArray();
        const auto* events = bar["events"].getArray();
        if (mask == nullptr || mask->size() != musicianCount || events == nullptr || events->size() > 2048)
            return fail ("A native score bar has invalid musicians or too many events.");
        for (int i = 0; i < musicianCount; ++i)
        {
            if (! mask->getReference (i).isBool()) return fail ("A section musician mask must contain six booleans.");
            result->masks[static_cast<std::size_t> (barIndex)][static_cast<std::size_t> (i)] = static_cast<bool> (mask->getReference (i));
        }
        for (const auto& event : *events)
        {
            if (++noteCount > maxScoreNotes) return fail ("The native score exceeds its 32768-note limit.");
            const double beat = static_cast<double> (event["beat"]);
            const double duration = static_cast<double> (event["duration"]);
            const double musician = static_cast<double> (event["musician"]);
            const double note = static_cast<double> (event["note"]);
            const double velocity = static_cast<double> (event["velocity"]);
            if (! event.isObject() || ! event.hasProperty ("beat") || ! event.hasProperty ("duration")
                || ! event.hasProperty ("musician") || ! event.hasProperty ("note") || ! event.hasProperty ("velocity")
                || ! std::isfinite (beat) || beat < 0.0 || beat >= beats
                || ! std::isfinite (duration) || duration <= 0.0 || beat + duration > beats + 0.000001
                || ! std::isfinite (musician) || musician < 0.0 || musician >= musicianCount || musician != std::floor (musician)
                || ! std::isfinite (note) || note < 0.0 || note > 127.0 || note != std::floor (note)
                || ! std::isfinite (velocity) || velocity <= 0.0 || velocity > 1.0)
                return fail ("A native score event has invalid note, duration, or velocity.");
            const auto start = static_cast<double> (barIndex) * beats + beat;
            const auto end = static_cast<double> (barIndex) * beats + std::min (beats, beat + duration);
            ScoreEvent on { start, static_cast<float> (velocity), static_cast<std::uint16_t> (noteCount - 1),
                            static_cast<std::uint8_t> (musician), static_cast<std::uint8_t> (note), true };
            auto off = on; off.on = false; off.beat = end;
            result->events.push_back (on); result->events.push_back (off);
        }
    }
    std::sort (result->events.begin(), result->events.end(), [] (const ScoreEvent& a, const ScoreEvent& b)
    {
        if (a.beat != b.beat) return a.beat < b.beat;
        if (a.on != b.on) return ! a.on;
        return a.noteId < b.noteId;
    });
    error.clear();
    return result;
}

} // namespace arrangia_native
