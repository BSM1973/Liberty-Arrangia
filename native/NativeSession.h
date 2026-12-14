#pragma once

#include <juce_audio_processors/juce_audio_processors.h>
#include <array>
#include <cstdint>
#include <memory>
#include <vector>

namespace arrangia_native {

constexpr int musicianCount = 6;
constexpr int maxBars = 64;
constexpr int maxScoreNotes = 32768;
constexpr int maxSessionBytes = 8 * 1024 * 1024;
extern const std::array<const char*, musicianCount> musicianIds;

enum class ParameterKind { number, integer, boolean, choice };

struct ParameterDefinition
{
    juce::String path;
    juce::String name;
    ParameterKind kind = ParameterKind::number;
    float minimum = 0.0f, maximum = 1.0f, initial = 0.0f;
    juce::StringArray choices;
};

const std::vector<ParameterDefinition>& parameterDefinitions();
juce::AudioProcessorValueTreeState::ParameterLayout createParameterLayout();
juce::var getPath (const juce::var&, const juce::String&);
void setPath (juce::var&, const juce::String&, const juce::var&);
float parameterFromState (const ParameterDefinition&, const juce::var&);
juce::var parameterToState (const ParameterDefinition&, float);

// Every allocation and JSON operation in this module runs outside processBlock.
bool validateSession (const juce::var&, juce::var& validated, juce::String& error);

struct ScoreEvent
{
    double beat = 0.0;
    float velocity = 0.0f;
    std::uint16_t noteId = 0;
    std::uint8_t musician = 0, note = 0;
    bool on = false;
};

struct NativeScore
{
    double beatsPerBar = 4.0, totalBeats = 4.0;
    int numBars = 1;
    int numerator = 4, denominator = 4;
    std::array<std::array<bool, musicianCount>, maxBars> masks {};
    std::vector<ScoreEvent> events;
};

std::unique_ptr<NativeScore> compileScore (const juce::var&, juce::String& error);

} // namespace arrangia_native
