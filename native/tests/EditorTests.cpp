#include "PluginProcessor.h"
#include "PluginEditor.h"
#include <juce_gui_extra/juce_gui_extra.h>
#include <algorithm>
#include <array>
#include <cmath>
#include <cstdlib>
#include <functional>
#include <iostream>
#include <memory>
#include <stdexcept>

#if JUCE_WINDOWS
 #ifndef NOMINMAX
  #define NOMINMAX
 #endif
 #include <windows.h>
#endif

namespace {

constexpr double totalTimeoutMs = 180000.0;
constexpr double evaluationTimeoutMs = 25000.0;
constexpr const char* restoredName = "ARRANGIA native editor restoration";
constexpr std::array<const char*, 8> tabs { "compose", "arrange", "band", "performance", "styles", "presets", "mixer", "settings" };
#if JUCE_WINDOWS
constexpr const char* backendName = "WebView2";
constexpr const char* nativeBackendFlag = "nativeWebView2";
#elif JUCE_MAC
constexpr const char* backendName = "WKWebView";
constexpr const char* nativeBackendFlag = "nativeWKWebView";
#else
constexpr const char* backendName = "unsupported";
constexpr const char* nativeBackendFlag = "unsupported";
#endif

juce::var object() { return juce::var (new juce::DynamicObject()); }
void put (juce::var& value, const juce::Identifier& key, const juce::var& replacement)
{ value.getDynamicObject()->setProperty (key, replacement); }

juce::var rectangle (juce::Rectangle<int> r)
{
    auto result = object();
    put (result, "x", r.getX()); put (result, "y", r.getY());
    put (result, "width", r.getWidth()); put (result, "height", r.getHeight());
    return result;
}

juce::WebBrowserComponent* findBrowser (juce::Component& component)
{
    if (auto* browser = dynamic_cast<juce::WebBrowserComponent*> (&component)) return browser;
    for (auto* child : component.getChildren())
        if (auto* browser = findBrowser (*child)) return browser;
    return nullptr;
}

juce::String findLabels (const juce::Component& component)
{
    juce::String text;
    if (const auto* label = dynamic_cast<const juce::Label*> (&component)) text += label->getText() + " ";
    for (const auto* child : component.getChildren()) text += findLabels (*child);
    return text.trim();
}

float parameter (const ArrangiaAudioProcessor& processor, const juce::String& name)
{
    const auto* value = processor.parameters.getRawParameterValue (name);
    if (value == nullptr) throw std::runtime_error (("Missing parameter " + name).toStdString());
    return value->load();
}

void setParameter (ArrangiaAudioProcessor& processor, const juce::String& name, float value)
{
    auto* p = processor.parameters.getParameter (name);
    if (p == nullptr) throw std::runtime_error (("Missing parameter " + name).toStdString());
    p->setValueNotifyingHost (p->convertTo0to1 (value));
}

// Every inspection executes in the real WKWebView/WebView2 document. There is
// no emulated __JUCE__ backend and no testing hook in the production editor.
const juce::String snapshotScript = R"JS(
const root = document.getElementById('arrangia');
const A = globalThis.Arrangia;
if (!root || !A || !A.store || !A.nativeHost) return {ready:false,documentState:document.readyState};
if (!globalThis.__arrangiaEditorTestErrors) {
  globalThis.__arrangiaEditorTestErrors=[];
  addEventListener('error', event => globalThis.__arrangiaEditorTestErrors.push(String(event.message)));
  addEventListener('unhandledrejection', event => globalThis.__arrangiaEditorTestErrors.push(String(event.reason)));
}
const state=A.store.getState();
const session=document.querySelector('select[data-bind="presetId"]');
const visible=element=>{
  if(!element||element.disabled)return false;
  const r=element.getBoundingClientRect(),s=getComputedStyle(element);
  return r.width>0&&r.height>0&&r.left>=-2&&r.top>=-2&&r.right<=document.documentElement.clientWidth+2&&r.bottom<=innerHeight+2&&
    s.display!=='none'&&s.visibility==='visible'&&Number(s.opacity)>0&&s.pointerEvents!=='none';
};
const pluginEntry=document.getElementById('open-instrument-browser');
const initial=globalThis.__JUCE__?.initialisationData?.arrangiaHost;
const hostConfig=Array.isArray(initial)?initial[0]:initial;
return {
  ready:document.readyState==='complete' && !root.inert && !root.hasAttribute('aria-busy') &&
        getComputedStyle(root).pointerEvents!=='none' && A.store.isEngineConnected(),
  inert:root.inert,ariaBusy:root.getAttribute('aria-busy'),
  backend:!!globalThis.__JUCE__?.backend,
  nativeWebView2:typeof globalThis.chrome?.webview?.postMessage==='function',
  nativeWKWebView:typeof globalThis.webkit?.messageHandlers?.__JUCE__?.postMessage==='function',
  standalone:A.nativeHost.standalone,
  tabs:[...document.querySelectorAll('[role="tab"]')].map(tab=>tab.dataset.value),
  disabledTabs:[...document.querySelectorAll('[role="tab"]')].filter(tab=>tab.disabled).length,
  sessionName:state.sessionName, sessionLabel:session?.selectedOptions?.[0]?.textContent,
  master:state.master.volume,transpose:state.transpose,seed:state.seed,
  selectedMusician:state.selectedMusician,activeTab:state.activeTab,
  language:A.i18n?.getLanguage(),documentLanguage:document.documentElement.lang,nativeLanguage:hostConfig?.language,
  languageButtons:[...document.querySelectorAll('[data-action="set-language"]')].map(button=>({
    code:button.dataset.value,label:button.textContent.trim(),pressed:button.getAttribute('aria-pressed')==='true',visible:visible(button)})),
  pluginEntry:{visible:visible(pluginEntry),label:pluginEntry?.textContent.trim(),ariaLabel:pluginEntry?.getAttribute('aria-label')},
  pluginHost:A.plugins?.getState(),pluginSlotButtons:document.querySelectorAll('.musician-card [data-action="plugin-dialog"]').length,
  viewport:{width:innerWidth,height:innerHeight,dpr:devicePixelRatio},
  fontsLoaded:!document.fonts || document.fonts.status==='loaded',
  userAgent:navigator.userAgent,url:location.href,
  errors:globalThis.__arrangiaEditorTestErrors
};
)JS";

class TestWindow final : public juce::DocumentWindow
{
public:
    TestWindow (juce::AudioProcessorEditor* editor, std::function<void()> closeCallback)
        : DocumentWindow ("ARRANGIA native editor verification", juce::Colour (0xff17191d), allButtons),
          onClose (std::move (closeCallback))
    {
        setUsingNativeTitleBar (true);
        setContentOwned (editor, true);
        setResizable (true, false);
        setContentComponentSize (1280, 850);
        centreWithSize (getWidth(), getHeight());
        setVisible (true);
        toFront (true);
    }
    void closeButtonPressed() override { if (onClose) onClose(); }
private:
    std::function<void()> onClose;
};

} // namespace

class ArrangiaEditorTestApplication final : public juce::JUCEApplication,
                                          private juce::Timer
{
public:
    const juce::String getApplicationName() override { return "ARRANGIA native editor tests"; }
    const juce::String getApplicationVersion() override
    {
       #ifdef JUCE_APPLICATION_VERSION_STRING
        return JUCE_APPLICATION_VERSION_STRING;
       #elif defined(JucePlugin_VersionString)
        return JucePlugin_VersionString;
       #else
        return "development";
       #endif
    }
    bool moreThanOneInstanceAllowed() override { return true; }

    void initialise (const juce::String&) override
    {
        started = juce::Time::getMillisecondCounterHiRes();
        const auto args = getCommandLineParameterArray();
        output = juce::File::getCurrentWorkingDirectory().getChildFile ("native-editor-results");
        for (int i = 0; i < args.size(); ++i)
        {
            if (args[i] == "--output" && i + 1 < args.size()) output = juce::File (args[++i]);
            else { std::cerr << "Usage: ArrangiaEditorTests --output <absolute directory>\n"; setApplicationReturnValue (2); quit(); return; }
        }
        const auto directoryResult = output.createDirectory();
        if (directoryResult.failed()) { std::cerr << directoryResult.getErrorMessage() << '\n'; setApplicationReturnValue (2); quit(); return; }
        report = object();
        put (report, "status", "running"); put (report, "applicationVersion", getApplicationVersion());
        put (report, "os", juce::SystemStats::getOperatingSystemName());
        put (report, "platform", backendName);
        put (report, "startedUtc", juce::Time::getCurrentTime().toISO8601 (true));
        put (report, "totalTimeoutMs", totalTimeoutMs);
        put (report, "checks", juce::Array<juce::var>()); put (report, "screenshots", juce::Array<juce::var>());
        put (report, "desktop", rectangle (juce::Desktop::getInstance().getDisplays().getTotalBounds (false)));
        log ("Creating the production processor and restoring native state before opening its editor.");
        try
        {
            isolateSettings();
            processor = std::make_unique<ArrangiaAudioProcessor>();
            auto state = processor->getSessionForUI();
            put (state, "sessionName", restoredName); put (state, "activeTab", "settings");
            put (state, "seed", 1776); put (state, "selectedMusician", "guitar");
            auto restore = object(); put (restore, "action", "session-restore"); put (restore, "state", state);
            processor->handleUICommand (restore);
            setParameter (*processor, "master.volume", -11.5f);
            setParameter (*processor, "transpose", 7.0f);
            openEditor();
            if (finished) return;
            setStage (Stage::handshake, "initial native handshake", 45000.0);
            startTimer (50);
        }
        catch (const std::exception& error) { fail (juce::String::fromUTF8 (error.what())); }
    }

    void shutdown() override
    {
        stopTimer();
        closeEditor();
        processor.reset();
        restoreSettingsEnvironment();
        if (settingsDirectory.isDirectory())
        {
            // This path was uniquely created by this process, never an existing
            // user's preferences or WebView profile. Windows may retain a file
            // briefly while its WebView process exits; report that explicitly.
            put (report, "temporaryProfileRemoved", settingsDirectory.deleteRecursively());
            writeReport();
        }
    }

    void systemRequestedQuit() override
    {
        if (! finished) fail ("The native test window was closed before verification completed.");
        else quit();
    }

private:
    enum class Stage { handshake, mutate, awaitMutation, awaitHostAutomation, pluginDialog, selectLayout, inspectLayout,
                       switchLanguage, awaitLanguagePersistence, writeStaleCache, close, reopen, reopenHandshake, done };

    static bool setSettingsEnvironment (const juce::String& value)
    {
       #if JUCE_WINDOWS
        return _wputenv_s (L"ARRANGIA_SETTINGS_DIRECTORY", value.toWideCharPointer()) == 0;
       #else
        return value.isEmpty() ? unsetenv ("ARRANGIA_SETTINGS_DIRECTORY") == 0
                               : setenv ("ARRANGIA_SETTINGS_DIRECTORY", value.toRawUTF8(), 1) == 0;
       #endif
    }

    void isolateSettings()
    {
        const auto candidate = juce::File::getSpecialLocation (juce::File::tempDirectory)
            .getChildFile ("arrangia-editor-tests-" + juce::Uuid().toString());
        if (candidate.exists() || candidate.createDirectory().failed())
            throw std::runtime_error ("Could not create an isolated native settings profile.");
        settingsDirectory = candidate;
        previousSettingsDirectory = juce::SystemStats::getEnvironmentVariable ("ARRANGIA_SETTINGS_DIRECTORY", {});
        if (! setSettingsEnvironment (settingsDirectory.getFullPathName()))
            throw std::runtime_error ("Could not isolate ARRANGIA's native settings environment.");
        settingsRedirected = true;
        put (report, "isolatedSettingsDirectory", settingsDirectory.getFullPathName());
        if (settingsDirectory.getChildFile ("Preferences.json").exists())
            throw std::runtime_error ("The new test profile unexpectedly contains a language preference.");
    }

    void restoreSettingsEnvironment()
    {
        if (settingsRedirected)
        {
            setSettingsEnvironment (previousSettingsDirectory);
            settingsRedirected = false;
        }
    }

    void log (const juce::String& message)
    {
        const auto line = juce::String (static_cast<int> (juce::Time::getMillisecondCounterHiRes() - started)) + " ms | " + message + "\n";
        std::cout << line << std::flush;
        output.getChildFile ("editor.log").appendText (line);
        if (report.isObject()) { put (report, "lastMessage", message); writeReport(); }
    }

    void writeReport()
    {
        put (report, "elapsedMs", juce::Time::getMillisecondCounterHiRes() - started);
        output.getChildFile ("editor-results.json").replaceWithText (juce::JSON::toString (report, false));
    }

    void record (const juce::String& name, const juce::var& evidence = {})
    {
        auto entry = object(); put (entry, "name", name); put (entry, "passed", true);
        if (! evidence.isVoid()) put (entry, "evidence", evidence);
        report["checks"].getArray()->add (entry);
        log ("PASS " + name);
    }

    void fail (const juce::String& reason)
    {
        if (finished) return;
        finished = true; stopTimer();
        put (report, "status", "failed"); put (report, "failure", reason);
        log ("FAIL " + reason);
        setApplicationReturnValue (1);
        quit();
    }

    void finish()
    {
        if (finished) return;
        finished = true; stopTimer();
        put (report, "status", "passed"); put (report, "completedUtc", juce::Time::getCurrentTime().toISO8601 (true));
        log ("All native editor checks passed. OS screenshots are reported separately from functional checks.");
        setApplicationReturnValue (0);
        quit();
    }

    void setStage (Stage next, const juce::String& name, double timeout = 15000.0, double delay = 100.0)
    {
        stage = next; stageName = name;
        const auto now = juce::Time::getMillisecondCounterHiRes();
        deadline = now + timeout; nextPoll = now + delay;
        put (report, "stage", name);
        log ("Starting " + name);
    }

    void openEditor()
    {
        log ("Calling createEditorAndMakeActive() and showing a real native window.");
        editor = processor->createEditorAndMakeActive();
        if (editor == nullptr) { fail ("The processor did not create an editor."); return; }
        window = std::make_unique<TestWindow> (editor, [this] { systemRequestedQuit(); });
        browser = findBrowser (*editor);
        if (browser == nullptr)
        {
            fail ("The production editor has no native WebBrowserComponent. " + findLabels (*editor));
            return;
        }
        if (const auto* limits = editor->getConstrainer())
        {
            if (limits->getMinimumWidth() != 960 || limits->getMinimumHeight() != 640)
                fail ("The native editor minimum size is not 960 x 640.");
        }
        else fail ("The native editor is missing its size constrainer.");
        if (! finished) fitLargeWindowToDesktop();
    }

    void fitLargeWindowToDesktop()
    {
        const auto* display = juce::Desktop::getInstance().getDisplays().getDisplayForRect (window->getScreenBounds());
        const auto frame = window->getPeer()->getFrameSizeIfPresent();
        if (display == nullptr || ! frame) { fail ("Native display or window frame bounds are unavailable."); return; }
        desktopUserArea = display->userBounds.getLargestIntegerWithin();
        nativeFrame = *frame;
        const int contentInsetWidth = window->getWidth() - editor->getWidth();
        const int contentInsetHeight = window->getHeight() - editor->getHeight();
        // Leave four desktop pixels around the frame; a 1024 x 768 runner must
        // not silently claim to have displayed the requested 1280 x 850 view.
        largeWidth = std::min (1280, desktopUserArea.getWidth() - nativeFrame.getLeftAndRight() - contentInsetWidth - 8);
        largeHeight = std::min (850, desktopUserArea.getHeight() - nativeFrame.getTopAndBottom() - contentInsetHeight - 8);
        if (largeWidth < 960 || largeHeight < 640)
        { fail ("The usable desktop cannot contain the native editor minimum of 960 x 640 plus its window frame."); return; }
        auto plan = object();
        put (plan, "requestedContent", rectangle ({ 0, 0, 1280, 850 }));
        put (plan, "largeContentToTest", rectangle ({ 0, 0, largeWidth, largeHeight }));
        put (plan, "minimumContentToTest", rectangle ({ 0, 0, 960, 640 }));
        put (plan, "desktopUserArea", rectangle (desktopUserArea));
        put (plan, "nativeFrameHorizontal", nativeFrame.getLeftAndRight());
        put (plan, "nativeFrameVertical", nativeFrame.getTopAndBottom());
        put (plan, "adaptedToDesktop", largeWidth != 1280 || largeHeight != 850);
        put (plan, "reason", largeWidth != 1280 || largeHeight != 850
             ? "The requested content size exceeds the runner's usable desktop after native frame borders. The report names only the size actually tested."
             : "The requested content size fits the native desktop.");
        put (report, "geometryPlan", plan);
        resizeWindowContent (largeWidth, largeHeight);
    }

    void resizeWindowContent (int width, int height)
    {
        window->setContentComponentSize (width, height);
        const int outerWidth = window->getWidth() + nativeFrame.getLeftAndRight();
        const int outerHeight = window->getHeight() + nativeFrame.getTopAndBottom();
        window->setTopLeftPosition (desktopUserArea.getX() + (desktopUserArea.getWidth() - outerWidth) / 2 + nativeFrame.getLeft(),
                                   desktopUserArea.getY() + (desktopUserArea.getHeight() - outerHeight) / 2 + nativeFrame.getTop());
        window->toFront (true);
    }

    void closeEditor()
    {
        browser = nullptr;
        if (processor && editor) processor->editorBeingDeleted (editor);
        editor = nullptr;
        window.reset();
    }

    void evaluate (const juce::String& body, std::function<void (const juce::var&)> callback)
    {
        if (finished || evaluating) return;
        if (browser == nullptr) { fail ("The native WebView disappeared."); return; }
        evaluating = true;
        evaluationStarted = juce::Time::getMillisecondCounterHiRes();
        const auto script = "(()=>{try{const value=(()=>{" + body
            + "})();return JSON.stringify({ok:true,value});}catch(error){return JSON.stringify({ok:false,error:String(error&&error.stack||error)});}})()";
        browser->evaluateJavascript (script, [this, callback = std::move (callback)] (juce::WebBrowserComponent::EvaluationResult result)
        {
            if (finished) return;
            evaluating = false;
            if (const auto* error = result.getError()) { fail ("Native JavaScript evaluation failed: " + error->message); return; }
            const auto* value = result.getResult();
            if (value == nullptr || ! value->isString()) { fail ("The native JavaScript evaluator returned no JSON result."); return; }
            const auto envelope = juce::JSON::parse (value->toString());
            if (! envelope.isObject() || ! static_cast<bool> (envelope["ok"]))
            { fail ("JavaScript assertion/evaluation failed: " + envelope["error"].toString()); return; }
            callback (envelope["value"]);
        });
    }

    bool checkSnapshot (const juce::var& value, bool reopening)
    {
        if (! static_cast<bool> (value["ready"])) return false;
        if (! static_cast<bool> (value["pluginHost"]["received"])) return false;
        if (! static_cast<bool> (value["pluginHost"]["supported"]) || static_cast<int> (value["pluginSlotButtons"]) != 6
            || ! value["pluginHost"]["slots"].isObject())
        { fail ("The native editor did not expose the real six-slot instrument host."); return false; }
        for (const auto* id : { "drums", "bass", "piano", "guitar", "organ", "lead" })
            if (value["pluginHost"]["slots"][id]["status"].toString() != "empty")
            { fail ("A fresh native test instance unexpectedly contains a hosted instrument."); return false; }
        const auto* actualTabs = value["tabs"].getArray();
        if (actualTabs == nullptr || actualTabs->size() != 8 || static_cast<int> (value["disabledTabs"]) != 0)
        { fail ("The restored native UI must expose eight enabled tabs."); return false; }
        for (int i = 0; i < 8; ++i)
            if (actualTabs->getReference (i).toString() != tabs[static_cast<std::size_t> (i)])
            { fail ("The native tab order is incorrect."); return false; }
        if (! static_cast<bool> (value["backend"]) || ! static_cast<bool> (value[nativeBackendFlag]))
        { fail ("The document is not running inside the required native WebView backend."); return false; }
        if (! static_cast<bool> (value["standalone"]))
        { fail ("A JUCEApplication test must identify its native transport as Standalone."); return false; }
        const juce::String expectedLanguage = reopening ? "en" : "fr";
        if (value["language"].toString() != expectedLanguage || value["documentLanguage"].toString() != expectedLanguage
            || value["nativeLanguage"].toString() != expectedLanguage)
        { put (report, "unexpectedLanguage", value); fail (reopening
            ? "The reopened native editor did not restore the saved English preference."
            : "A fresh native settings profile did not start in French."); return false; }
        const auto* languages = value["languageButtons"].getArray();
        if (languages == nullptr || languages->size() != 2)
        { fail ("The native editor must expose both FR and EN language buttons."); return false; }
        for (const auto* code : { "fr", "en" })
        {
            bool found = false;
            for (const auto& button : *languages)
                if (button["code"].toString() == code)
                    found = static_cast<bool> (button["visible"])
                        && button["label"].toString() == juce::String (code).toUpperCase()
                        && static_cast<bool> (button["pressed"]) == (expectedLanguage == code);
            if (! found) { fail ("A language button is absent, clipped, disabled or has the wrong selection state."); return false; }
        }
        const auto expectedPluginLabel = juce::String::fromUTF8 (reopening ? "Load a plug-in\xe2\x80\xa6" : "Charger un plug-in\xe2\x80\xa6");
        if (! static_cast<bool> (value["pluginEntry"]["visible"]) || value["pluginEntry"]["label"].toString() != expectedPluginLabel)
        { fail ("The native editor is missing a visible, explicitly labelled global plug-in loading button."); return false; }
        const auto expectedTranspose = reopening ? -5.0 : 7.0;
        const auto expectedMaster = reopening ? -9.0 : -11.5;
        const auto expectedSeed = reopening ? 2027 : 1776;
        if (value["sessionName"].toString() != restoredName || value["sessionLabel"].toString() != restoredName
            || std::abs (static_cast<double> (value["master"]) - expectedMaster) > 0.0001
            || std::abs (static_cast<double> (value["transpose"]) - expectedTranspose) > 0.0001
            || static_cast<int> (value["seed"]) != expectedSeed || value["selectedMusician"].toString() != "guitar"
            || value["activeTab"].toString() != "settings")
        { put (report, "unexpectedSnapshot", value); fail ("The editor became usable before the correct native session was restored."); return false; }
        if (value["errors"].size() != 0)
        { put (report, "javascriptErrors", value["errors"]); fail ("The native document reported a JavaScript error."); return false; }
        put (report, "nativeEnvironment", value);
        return true;
    }

    bool nativeStateMatches (float master, int transpose, int seed) const
    {
        const auto state = processor->getSessionForUI();
        return std::abs (parameter (*processor, "master.volume") - master) < 0.0001f
            && std::abs (parameter (*processor, "transpose") - static_cast<float> (transpose)) < 0.0001f
            && static_cast<int> (state["seed"]) == seed && state["sessionName"].toString() == restoredName;
    }

    void timerCallback() override
    {
        if (finished) return;
        const auto now = juce::Time::getMillisecondCounterHiRes();
        if (now - started > totalTimeoutMs) { fail ("The native editor test exceeded its 180-second total timeout."); return; }
        if (now > deadline) { fail ("Timed out during " + stageName + ". The native backend or handshake did not complete."); return; }
        if (evaluating)
        {
            if (now - evaluationStarted > evaluationTimeoutMs) fail ("The native evaluateJavascript callback did not return within 25 seconds.");
            return;
        }
        // Do not submit ExecuteScript before the production page has sent
        // its ready message. WebView2 may otherwise lose the initial callback.
        if (stage == Stage::handshake || stage == Stage::reopenHandshake)
        {
            const auto* nativeEditor = dynamic_cast<const ArrangiaAudioProcessorEditor*> (editor);
            if (nativeEditor == nullptr) { fail ("Unexpected native editor type."); return; }
            if (! nativeEditor->isEmbeddedPageReady()) return;
        }
        if (now < nextPoll) return;
        nextPoll = now + 100.0;
        try
        {
            switch (stage)
            {
                case Stage::handshake:
                    if (! nativeStateMatches (-11.5f, 7, 1776)) { fail ("Opening the editor overwrote restored native state."); return; }
                    evaluate (snapshotScript, [this] (const juce::var& value)
                    {
                        if (! checkSnapshot (value, false)) return;
                        record ("Native session restored before interaction; inert/aria-busy cleared; eight tabs enabled", value);
                        record ("Fresh native profile starts in French with visible FR/EN controls and explicit plug-in access", value);
                        setStage (Stage::mutate, "DOM control to native processor command");
                    });
                    break;
                case Stage::mutate:
                    evaluate (R"JS(
const root=document.getElementById('arrangia');
if(root.inert||root.hasAttribute('aria-busy'))throw new Error('UI still locked');
const transpose=document.querySelector('input[data-bind="transpose"]');
if(!transpose||transpose.disabled)throw new Error('Transpose control unavailable');
transpose.value='-5';transpose.dispatchEvent(new Event('input',{bubbles:true}));
const seed=document.querySelector('input[data-bind="seed"]');
if(!seed||seed.disabled)throw new Error('Seed control unavailable');
seed.value='2027';seed.dispatchEvent(new Event('change',{bubbles:true}));
return {transpose:Arrangia.store.getState().transpose,seed:Arrangia.store.getState().seed};
)JS", [this] (const juce::var& value)
                    {
                        if (static_cast<int> (value["transpose"]) != -5 || static_cast<int> (value["seed"]) != 2027)
                        { fail ("The real DOM control handlers did not update their UI state."); return; }
                        setStage (Stage::awaitMutation, "native acknowledgement of DOM edits");
                    });
                    break;
                case Stage::awaitMutation:
                    if (! nativeStateMatches (-11.5f, -5, 2027)) break;
                    record ("Real DOM input/change events reach native APVTS and session state");
                    setParameter (*processor, "master.volume", -9.0f);
                    setStage (Stage::awaitHostAutomation, "native host automation back to the editor");
                    break;
                case Stage::awaitHostAutomation:
                    evaluate (snapshotScript, [this] (const juce::var& value)
                    {
                        if (! static_cast<bool> (value["ready"]) || std::abs (static_cast<double> (value["master"]) + 9.0) > 0.0001) return;
                        if (static_cast<int> (value["transpose"]) != -5 || static_cast<int> (value["seed"]) != 2027)
                        { fail ("A stale native echo overwrote newer DOM edits."); return; }
                        record ("Native automation returns through the production WebView bridge", value);
                        setStage (Stage::pluginDialog, "hosted instrument chooser in the real native WebView");
                    });
                    break;
                case Stage::pluginDialog:
                    evaluate (R"JS(
const button=document.querySelector('.musician-card [data-action="plugin-dialog"][data-value="piano"]');
if(!button||button.disabled)throw new Error('Piano plug-in chooser unavailable');
button.click();
const dialog=document.querySelector('.plugin-dialog');
if(!dialog)throw new Error('Native plug-in chooser did not open');
const state=Arrangia.plugins.getState();
if(!state.received||!state.supported||!state.formats.includes('VST3'))throw new Error('Native plug-in host capabilities missing');
const result={formats:state.formats,slots:Object.keys(state.slots),title:dialog.querySelector('h2')?.textContent};
dialog.querySelector('[data-action="close-dialog"]').click();
const globalButton=document.getElementById('open-instrument-browser');
if(!globalButton||globalButton.disabled)throw new Error('Global plug-in loading button unavailable');
globalButton.click();
const globalDialog=document.querySelector('.plugin-dialog');
if(!globalDialog)throw new Error('Global plug-in loading button did not open the chooser');
if(globalDialog.querySelector('#plugin-musician')?.value!=='guitar')throw new Error('Global chooser did not target the selected musician');
if(globalDialog.querySelector('h2')?.textContent.trim()!=='Charger un instrument externe')throw new Error('Global chooser title is not in French');
result.globalTitle=globalDialog.querySelector('h2').textContent;
globalDialog.querySelector('[data-action="close-dialog"]').click();
return result;
)JS", [this] (const juce::var& value)
                    {
                        record ("Six instrument slots and global plug-in access open the real native chooser in French", value);
                        layoutIndex = 0;
                        setStage (Stage::selectLayout, "eight-tab layout checks at the reported native desktop size");
                    });
                    break;
                case Stage::selectLayout: selectLayout(); break;
                case Stage::inspectLayout: inspectLayout(); break;
                case Stage::switchLanguage:
                    sessionBeforeLanguageSwitch = juce::JSON::toString (processor->getSessionForUI(), true);
                    evaluate (R"JS(
const A=Arrangia,before=A.store.serialize();
if(A.i18n.getLanguage()!=='fr'||document.documentElement.lang!=='fr')throw new Error('Expected French before language switch');
const english=document.querySelector('[data-action="set-language"][data-value="en"]');
if(!english||english.disabled)throw new Error('English language button unavailable');
english.click();
if(A.i18n.getLanguage()!=='en'||document.documentElement.lang!=='en')throw new Error('English button did not switch the interface');
if(document.querySelector('[data-action="set-language"][data-value="en"]')?.getAttribute('aria-pressed')!=='true')throw new Error('English language selection is not exposed');
if(document.getElementById('open-instrument-browser')?.textContent.trim()!=='Load a plug-in\u2026')throw new Error('Plugin loading button did not switch to English');
if(document.getElementById('tab-settings')?.textContent.trim()!=='SETTINGS')throw new Error('Settings tab did not switch to English');
const after=A.store.serialize();
if(before!==after)throw new Error('Language switch changed the arrangement or session settings');
return {language:A.i18n.getLanguage(),documentLanguage:document.documentElement.lang,sessionUnchanged:before===after,
  pluginLabel:document.getElementById('open-instrument-browser').textContent.trim()};
)JS", [this] (const juce::var& value)
                    {
                        record ("Visible EN button changes interface language without mutating the session", value);
                        setStage (Stage::awaitLanguagePersistence, "native language preference saved outside the song");
                    });
                    break;
                case Stage::awaitLanguagePersistence:
                {
                    if (juce::JSON::toString (processor->getSessionForUI(), true) != sessionBeforeLanguageSwitch)
                    { fail ("The native processor session changed when switching interface language."); return; }
                    const auto preferencesFile = settingsDirectory.getChildFile ("Preferences.json");
                    if (! preferencesFile.existsAsFile()) break;
                    const auto preferences = juce::JSON::parse (preferencesFile.loadFileAsString());
                    if (preferences["language"].toString() != "en") break;
                    if (static_cast<int> (preferences["version"]) != 1)
                    { fail ("The native language preference has an invalid version."); return; }
                    record ("Native language command saves English in the isolated user preference, outside session state", preferences);
                    setStage (Stage::writeStaleCache, "editor close and reopen persistence");
                    break;
                }
                case Stage::writeStaleCache:
                    evaluate (R"JS(
const result={cacheWritten:false,languageCacheWritten:false};
try {const stale=Arrangia.store.getState();stale.sessionName='WRONG browser cached session';stale.seed=9;
stale.master.volume=0;localStorage.setItem(Arrangia.STORAGE_KEY,JSON.stringify(stale));result.cacheWritten=true;}
catch(error){result.reason=String(error);}
try {localStorage.setItem(Arrangia.i18n.storageKey,'fr');result.languageCacheWritten=true;}
catch(error){result.languageReason=String(error);}
return result;
)JS", [this] (const juce::var& value)
                    {
                        put (report, "staleBrowserCacheProbe", value);
                        // Never destroy a native WebView inside its own COM/WK
                        // evaluation callback; let that callback unwind first.
                        setStage (Stage::close, "closing the native editor outside its callback");
                    });
                    break;
                case Stage::close:
                    closeEditor();
                    if (! nativeStateMatches (-9.0f, -5, 2027)) { fail ("Closing the editor changed the native session."); return; }
                    record ("Closing the native editor preserves the processor session");
                    setStage (Stage::reopen, "reopening the native editor", 45000.0, 350.0);
                    break;
                case Stage::reopen:
                    openEditor();
                    if (! finished) setStage (Stage::reopenHandshake, "native state restored after editor reopen", 45000.0);
                    break;
                case Stage::reopenHandshake:
                    if (! nativeStateMatches (-9.0f, -5, 2027)) { fail ("Reopening the editor changed native state."); return; }
                    evaluate (snapshotScript, [this] (const juce::var& value)
                    {
                        if (! checkSnapshot (value, true)) return;
                        if (juce::JSON::toString (processor->getSessionForUI(), true) != sessionBeforeLanguageSwitch)
                        { fail ("The native session changed across a language switch and editor reopen."); return; }
                        record ("Reopened native editor restores the same session and ignores stale browser cache", value);
                        record ("English persists across real WebView destruction and reopen, overriding a stale French browser preference", value);
                        setStage (Stage::done, "capturing the reopened native window", 15000.0, 500.0);
                    });
                    break;
                case Stage::done:
                    captureWindow ("reopened-settings-" + juce::String (editor->getWidth()) + "x" + juce::String (editor->getHeight()) + ".png");
                    finish();
                    break;
            }
        }
        catch (const std::exception& error) { fail (juce::String::fromUTF8 (error.what())); }
    }

    void selectLayout()
    {
        const bool compactLayout = layoutIndex >= 8;
        const int width = compactLayout ? 960 : largeWidth, height = compactLayout ? 640 : largeHeight;
        if (editor->getWidth() != width || editor->getHeight() != height)
            resizeWindowContent (width, height);
        const auto tab = juce::String (tabs[static_cast<std::size_t> (layoutIndex % 8)]);
        const auto tabJson = juce::JSON::toString (juce::var (tab), true);
        evaluate ("const tab=" + tabJson + ";const button=document.querySelector('[data-action=\"tab\"][data-value=\"'+tab+'\"]');"
                  "if(!button||button.disabled)throw new Error('Unavailable workspace '+tab);button.click();window.scrollTo(0,0);return {tab};",
                  [this, tab, width, height] (const juce::var&)
        { setStage (Stage::inspectLayout, tab + " layout at " + juce::String (width) + " x " + juce::String (height), 10000.0, 300.0); });
    }

    void inspectLayout()
    {
        const bool compactLayout = layoutIndex >= 8;
        const int width = compactLayout ? 960 : largeWidth, height = compactLayout ? 640 : largeHeight;
        auto nativeBounds = object();
        put (nativeBounds, "requestedContent", rectangle ({ 0, 0, compactLayout ? 960 : 1280, compactLayout ? 640 : 850 }));
        put (nativeBounds, "plannedContentToTest", rectangle ({ 0, 0, width, height }));
        put (nativeBounds, "editor", rectangle (editor->getLocalBounds()));
        put (nativeBounds, "browser", rectangle (browser->getBounds()));
        put (nativeBounds, "windowOnScreen", rectangle (window->getScreenBounds()));
        put (report, "lastNativeBounds", nativeBounds);
        auto expectedBrowserBounds = editor->getLocalBounds();
        if (processor->isStandalone()) expectedBrowserBounds.removeFromTop (30);
        put (nativeBounds, "expectedBrowser", rectangle (expectedBrowserBounds));
        if (editor->getWidth() < 960 || editor->getHeight() < 640
            || editor->getWidth() != width || editor->getHeight() != height
            || browser->getBounds() != expectedBrowserBounds)
        { fail ("The settled editor/browser bounds do not match the desktop-fitting target or violate the 960 x 640 minimum."); return; }
        const auto tab = juce::String (tabs[static_cast<std::size_t> (layoutIndex % 8)]);
        const auto script = "const expectedWidth=" + juce::String (browser->getWidth()) + ",expectedHeight=" + juce::String (browser->getHeight())
            + ",tab=" + juce::JSON::toString (juce::var (tab), true) + ";" + R"JS(
if(document.fonts&&document.fonts.status!=='loaded')return {waiting:true};
const issues=[];const root=document.getElementById('arrangia');
const panel=document.querySelector('#workspace-panel .main-panel');
const nav=document.querySelector('[role="tab"][aria-selected="true"]');
const rect=panel?.getBoundingClientRect();const client=document.documentElement.clientWidth;
if(Math.abs(innerWidth-expectedWidth)>2||Math.abs(innerHeight-expectedHeight)>2)issues.push('Native viewport size differs from editor content size');
if(document.documentElement.scrollWidth>client+2)issues.push('Document overflows horizontally');
if(root?.inert||root?.hasAttribute('aria-busy'))issues.push('Native UI became locked again');
if(!panel||!rect||rect.width<280||rect.height<200||rect.left<-2||rect.right>client+2)issues.push('Main panel is absent, collapsed, or clipped horizontally');
if(nav?.dataset.value!==tab||Arrangia.store.getState().activeTab!==tab)issues.push('Selected workspace does not match the clicked native tab');
for(const heading of document.querySelectorAll('#workspace-panel .panel-heading h2')){
  if(heading.scrollWidth>heading.clientWidth+2||heading.scrollHeight>heading.clientHeight+2)issues.push('Clipped panel title: '+heading.textContent);
}
if(!document.querySelector('#workspace-panel button,#workspace-panel input,#workspace-panel select'))issues.push('Workspace contains no controls');
const controlEvidence=element=>{
  if(!element)return {visible:false};
  const r=element.getBoundingClientRect(),s=getComputedStyle(element);
  const visible=!element.disabled&&r.width>0&&r.height>0&&r.left>=-2&&r.top>=-2&&r.right<=client+2&&r.bottom<=innerHeight+2&&
    s.display!=='none'&&s.visibility==='visible'&&Number(s.opacity)>0&&s.pointerEvents!=='none';
  const hit=visible?document.elementFromPoint(r.left+r.width/2,r.top+r.height/2):null;
  return {visible:visible&&!!hit&&element.contains(hit),label:element.textContent.trim(),pressed:element.getAttribute('aria-pressed'),
    bounds:{x:r.x,y:r.y,width:r.width,height:r.height}};
};
const pluginEntry=controlEvidence(document.getElementById('open-instrument-browser'));
if(!pluginEntry.visible||pluginEntry.label!=='Charger un plug-in\u2026')issues.push('Global French plug-in loading button is not visible or reachable');
const languageControls=['fr','en'].map(code=>({code,...controlEvidence(document.querySelector('[data-action="set-language"][data-value="'+code+'"]'))}));
for(const control of languageControls)if(!control.visible||control.label!==control.code.toUpperCase()||control.pressed!==(control.code==='fr'?'true':'false'))
  issues.push('Language control is not visible or has the wrong selection: '+control.code);
if(Arrangia.i18n.getLanguage()!=='fr'||document.documentElement.lang!=='fr')issues.push('Native workspace no longer uses French');
if(globalThis.__arrangiaEditorTestErrors?.length)issues.push(...globalThis.__arrangiaEditorTestErrors);
return {tab,issues,viewport:{width:innerWidth,height:innerHeight,dpr:devicePixelRatio},documentWidth:document.documentElement.scrollWidth,
  mainPanel:rect?{x:rect.x,y:rect.y,width:rect.width,height:rect.height}:null,
  title:panel?.querySelector('h2')?.textContent,font:getComputedStyle(document.body).fontFamily,pluginEntry,languageControls};
)JS";
        evaluate (script, [this, tab, width, height, nativeBounds] (const juce::var& value)
        {
            if (static_cast<bool> (value["waiting"])) return;
            auto evidence = value.clone(); put (evidence, "nativeBounds", nativeBounds);
            if (value["issues"].size() != 0)
            { put (report, "layoutFailure", evidence); fail ("Native layout failure for " + tab + ": " + juce::JSON::toString (value["issues"], true)); return; }
            record (tab + " native layout " + juce::String (width) + " x " + juce::String (height), evidence);
            if (layoutIndex == 0 || layoutIndex == 15)
                captureWindow (tab + "-" + juce::String (width) + "x" + juce::String (height) + ".png");
            ++layoutIndex;
            if (layoutIndex == 16) setStage (Stage::switchLanguage, "switching the real native interface from French to English");
            else setStage (Stage::selectLayout, "selecting next native workspace");
        });
    }

    void captureWindow (const juce::String& name)
    {
        auto evidence = object();
        put (evidence, "filename", name);
        put (evidence, "status", "unavailable");
        if (! window || ! window->getPeer()) { put (evidence, "reason", "No native window peer."); addCapture (evidence); return; }
        const auto bounds = window->getScreenBounds();
        const auto desktop = juce::Desktop::getInstance().getDisplays().getTotalBounds (false);
        const auto visible = bounds.getIntersection (desktop);
        put (evidence, "windowBounds", rectangle (bounds)); put (evidence, "captureBounds", rectangle (visible));
        put (evidence, "clippedToDesktop", visible != bounds);
        const auto target = output.getChildFile (name);
        target.deleteFile();
        juce::Image captured;
       #if JUCE_MAC
        put (evidence, "backend", "macOS screencapture of desktop rectangle");
        juce::ChildProcess command;
        const auto region = "-R" + juce::String (visible.getX()) + "," + juce::String (visible.getY()) + ","
                          + juce::String (visible.getWidth()) + "," + juce::String (visible.getHeight());
        if (visible.isEmpty() || ! command.start ({ "/usr/sbin/screencapture", "-x", region, target.getFullPathName() }))
            put (evidence, "reason", "The macOS desktop capture command could not start.");
        else if (! command.waitForProcessToFinish (10000))
        { command.kill(); put (evidence, "reason", "macOS desktop capture timed out; screen-recording permission may be unavailable."); }
        else if (command.getExitCode() != 0)
            put (evidence, "reason", "macOS capture was unavailable: " + command.readAllProcessOutput().trim());
        else captured = juce::ImageFileFormat::loadFrom (target);
       #elif JUCE_WINDOWS
        put (evidence, "backend", "Windows desktop BitBlt including native WebView");
        RECT nativeBounds {};
        const auto hwnd = static_cast<HWND> (window->getPeer()->getNativeHandle());
        if (! GetWindowRect (hwnd, &nativeBounds))
            put (evidence, "reason", "GetWindowRect failed.");
        else
        {
            const juce::Rectangle<int> screen (GetSystemMetrics (SM_XVIRTUALSCREEN), GetSystemMetrics (SM_YVIRTUALSCREEN),
                                               GetSystemMetrics (SM_CXVIRTUALSCREEN), GetSystemMetrics (SM_CYVIRTUALSCREEN));
            const juce::Rectangle<int> nativeRect (nativeBounds.left, nativeBounds.top,
                                                   nativeBounds.right - nativeBounds.left, nativeBounds.bottom - nativeBounds.top);
            const auto clipped = nativeRect.getIntersection (screen);
            put (evidence, "captureBoundsPixels", rectangle (clipped)); put (evidence, "clippedToDesktop", clipped != nativeRect);
            HDC screenDc = GetDC (nullptr);
            HDC memoryDc = screenDc != nullptr ? CreateCompatibleDC (screenDc) : nullptr;
            BITMAPINFO info {}; info.bmiHeader.biSize = sizeof (BITMAPINFOHEADER);
            info.bmiHeader.biWidth = clipped.getWidth(); info.bmiHeader.biHeight = -clipped.getHeight();
            info.bmiHeader.biPlanes = 1; info.bmiHeader.biBitCount = 32; info.bmiHeader.biCompression = BI_RGB;
            void* pixels = nullptr;
            HBITMAP bitmap = memoryDc != nullptr && ! clipped.isEmpty() ? CreateDIBSection (screenDc, &info, DIB_RGB_COLORS, &pixels, nullptr, 0) : nullptr;
            HGDIOBJ previous = bitmap != nullptr ? SelectObject (memoryDc, bitmap) : nullptr;
            if (bitmap != nullptr && pixels != nullptr && BitBlt (memoryDc, 0, 0, clipped.getWidth(), clipped.getHeight(),
                                                                screenDc, clipped.getX(), clipped.getY(), SRCCOPY | CAPTUREBLT))
            {
                captured = juce::Image (juce::Image::RGB, clipped.getWidth(), clipped.getHeight(), false);
                juce::Image::BitmapData destination (captured, juce::Image::BitmapData::writeOnly);
                const auto* bytes = static_cast<const juce::uint8*> (pixels);
                for (int y = 0; y < clipped.getHeight(); ++y)
                    for (int x = 0; x < clipped.getWidth(); ++x)
                    {
                        const auto pixel = static_cast<std::size_t> (y * clipped.getWidth() + x) * 4;
                        destination.setPixelColour (x, y, juce::Colour (bytes[pixel + 2], bytes[pixel + 1], bytes[pixel]));
                    }
                if (auto stream = target.createOutputStream()) juce::PNGImageFormat().writeImageToStream (captured, *stream);
            }
            else put (evidence, "reason", "The runner has no capturable interactive desktop, or BitBlt failed.");
            if (previous != nullptr) SelectObject (memoryDc, previous);
            if (bitmap != nullptr) DeleteObject (bitmap);
            if (memoryDc != nullptr) DeleteDC (memoryDc);
            if (screenDc != nullptr) ReleaseDC (nullptr, screenDc);
        }
       #else
        put (evidence, "reason", "This test targets the supported macOS and Windows native WebViews.");
       #endif
        if (captured.isValid())
        {
            int copper = 0, bright = 0;
            for (int y = 0; y < captured.getHeight(); y += 3)
                for (int x = 0; x < captured.getWidth(); x += 3)
                {
                    const auto c = captured.getPixelAt (x, y);
                    if (c.getRed() > 125 && c.getGreen() > 65 && c.getGreen() < 205
                        && c.getRed() > c.getGreen() * 1.1 && c.getBlue() < c.getGreen() * 0.9) ++copper;
                    if (c.getRed() > 180 && c.getGreen() > 175 && c.getBlue() > 165) ++bright;
                }
            put (evidence, "imageWidth", captured.getWidth()); put (evidence, "imageHeight", captured.getHeight());
            put (evidence, "copperSamples", copper); put (evidence, "brightTextSamples", bright);
            if (copper >= 30 && bright >= 60)
            { put (evidence, "status", "captured-native-window"); put (evidence, "reason", "OS capture contains the interface's copper controls and light text; no JUCE-only snapshot was used."); }
            else
            { put (evidence, "status", "webview-content-not-verified"); put (evidence, "reason", "Capture exists, but native web content could not be distinguished from an empty/background window. Do not treat it as a rendering validation."); }
        }
        else if (! evidence.hasProperty ("reason")) put (evidence, "reason", "No valid image was returned by the OS capture mechanism.");
        addCapture (evidence);
    }

    void addCapture (const juce::var& evidence)
    {
        report["screenshots"].getArray()->add (evidence);
        log ("OS capture " + evidence["filename"].toString() + ": " + evidence["status"].toString());
    }

    juce::File output, settingsDirectory;
    juce::var report;
    std::unique_ptr<ArrangiaAudioProcessor> processor;
    std::unique_ptr<TestWindow> window;
    juce::AudioProcessorEditor* editor = nullptr;
    juce::Component::SafePointer<juce::WebBrowserComponent> browser;
    Stage stage = Stage::handshake;
    juce::String stageName, previousSettingsDirectory, sessionBeforeLanguageSwitch;
    double started = 0.0, deadline = 0.0, nextPoll = 0.0, evaluationStarted = 0.0;
    bool finished = false, evaluating = false, settingsRedirected = false;
    int layoutIndex = 0, largeWidth = 1280, largeHeight = 850;
    juce::Rectangle<int> desktopUserArea;
    juce::BorderSize<int> nativeFrame;
};

START_JUCE_APPLICATION (ArrangiaEditorTestApplication)

#if JucePlugin_Build_Standalone && JUCE_USE_CUSTOM_PLUGIN_STANDALONE_APP
// This independent test app has no JUCE Standalone wrapper to supply its entry point.
JUCE_MAIN_FUNCTION_DEFINITION
#endif
