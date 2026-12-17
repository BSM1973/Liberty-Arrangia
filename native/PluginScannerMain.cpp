#include <juce_audio_processors/juce_audio_processors.h>
#include <juce_events/juce_events.h>

// One candidate per process. The parent owns the timeout and quarantine.
int main (int argc, char** argv)
{
    if (argc != 4) return 2;
    juce::ScopedJuceInitialiser_GUI initialise;
    juce::AudioPluginFormatManager formats;
    juce::addDefaultFormatsToManager (formats);
    const auto formatName = juce::String::fromUTF8 (argv[1]);
    const auto identifier = juce::String::fromUTF8 (argv[2]);
    const juce::File output (juce::String::fromUTF8 (argv[3]));
    juce::OwnedArray<juce::PluginDescription> found;
    for (auto* format : formats.getFormats())
    {
        if (format->getName() != formatName) continue;
        format->findAllTypesForFile (found, identifier);
        juce::XmlElement result ("SCANRESULT");
        for (auto* description : found)
            result.addChildElement (description->createXml().release());
        return output.replaceWithText (result.toString()) ? 0 : 3;
    }
    return 4;
}
