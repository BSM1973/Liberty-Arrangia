cmake_minimum_required(VERSION 3.22)

project(ARRANGIA VERSION 0.5.0 LANGUAGES C CXX)

include(CTest)
option(ARRANGIA_CORE_ONLY "Build the portable synth and its tests without JUCE" OFF)
set(ARRANGIA_JUCE_SOURCE_DIR "" CACHE PATH "An existing checkout of the pinned JUCE revision")
set(ARRANGIA_JUCE_REVISION "e929d107f59a7d14d826236bbe66fcc4ee46fdc8")

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)

add_library(ArrangiaSynth STATIC
    native/core/ArrangiaSynth.cpp
    native/core/ArrangiaSynth.h)
target_include_directories(ArrangiaSynth PUBLIC native/core)
target_compile_features(ArrangiaSynth PUBLIC cxx_std_17)
set_target_properties(ArrangiaSynth PROPERTIES POSITION_INDEPENDENT_CODE ON)

if(BUILD_TESTING)
    add_executable(ArrangiaSynthTests native/tests/SynthTests.cpp)
    target_link_libraries(ArrangiaSynthTests PRIVATE ArrangiaSynth)
    add_test(NAME ArrangiaSynthTests COMMAND ArrangiaSynthTests)
    set_tests_properties(ArrangiaSynthTests PROPERTIES TIMEOUT 90)
endif()

if(ARRANGIA_CORE_ONLY)
    message(STATUS "ARRANGIA: portable synthesis core only; JUCE and UI assets are not required")
    return()
endif()

if(NOT APPLE AND NOT WIN32)
    message(FATAL_ERROR
        "The native editor targets macOS and Windows. Use -DARRANGIA_CORE_ONLY=ON "
        "to compile and test the portable synthesis core on this system.")
endif()

foreach(asset dist/ARRANGIA.html native/generated/default_session.json)
    if(NOT EXISTS "${CMAKE_CURRENT_SOURCE_DIR}/${asset}")
        message(FATAL_ERROR "Missing ${asset}. Run npm run native:prepare before configuring CMake.")
    endif()
endforeach()

if(ARRANGIA_JUCE_SOURCE_DIR)
    if(NOT EXISTS "${ARRANGIA_JUCE_SOURCE_DIR}/CMakeLists.txt")
        message(FATAL_ERROR "ARRANGIA_JUCE_SOURCE_DIR must point to a JUCE source checkout.")
    endif()
    find_package(Git QUIET)
    if(Git_FOUND AND EXISTS "${ARRANGIA_JUCE_SOURCE_DIR}/.git")
        execute_process(COMMAND "${GIT_EXECUTABLE}" -C "${ARRANGIA_JUCE_SOURCE_DIR}" rev-parse HEAD
            OUTPUT_VARIABLE juce_checkout_revision OUTPUT_STRIP_TRAILING_WHITESPACE
            RESULT_VARIABLE juce_revision_result)
        if(NOT juce_revision_result EQUAL 0 OR NOT juce_checkout_revision STREQUAL ARRANGIA_JUCE_REVISION)
            message(FATAL_ERROR "Use the pinned JUCE revision ${ARRANGIA_JUCE_REVISION}; found ${juce_checkout_revision}.")
        endif()
    endif()
    add_subdirectory("${ARRANGIA_JUCE_SOURCE_DIR}" "${CMAKE_BINARY_DIR}/JUCE" EXCLUDE_FROM_ALL)
else()
    include(FetchContent)
    FetchContent_Declare(JUCE
        GIT_REPOSITORY https://github.com/juce-framework/JUCE.git
        GIT_TAG ${ARRANGIA_JUCE_REVISION}
        GIT_PROGRESS TRUE)
    FetchContent_MakeAvailable(JUCE)
endif()

set(arrangia_formats VST3 Standalone)
set(arrangia_needs_webview2 FALSE)
if(APPLE)
    list(PREPEND arrangia_formats AU)
endif()
if(WIN32)
    set(arrangia_needs_webview2 TRUE)
endif()

juce_add_binary_data(ArrangiaEmbeddedAssets
    HEADER_NAME ArrangiaAssets.h
    NAMESPACE ArrangiaAssets
    SOURCES
        dist/ARRANGIA.html
        native/generated/default_session.json)
set_target_properties(ArrangiaEmbeddedAssets PROPERTIES POSITION_INDEPENDENT_CODE ON)

juce_add_plugin(ARRANGIA
    VERSION ${PROJECT_VERSION}
    COMPANY_NAME "Liberty Music Software"
    BUNDLE_ID "com.libertymusicsoftware.arrangia"
    PLUGIN_MANUFACTURER_CODE Lbms
    PLUGIN_CODE Arng
    PRODUCT_NAME "ARRANGIA"
    ICON_BIG "${CMAKE_CURRENT_SOURCE_DIR}/assets/ARRANGIA-icon.svg"
    ICON_SMALL "${CMAKE_CURRENT_SOURCE_DIR}/assets/ARRANGIA-icon.svg"
    DESCRIPTION "ARRANGIA intelligent virtual band"
    IS_SYNTH TRUE
    NEEDS_MIDI_INPUT TRUE
    NEEDS_MIDI_OUTPUT TRUE
    IS_MIDI_EFFECT FALSE
    EDITOR_WANTS_KEYBOARD_FOCUS TRUE
    COPY_PLUGIN_AFTER_BUILD FALSE
    NEEDS_WEB_BROWSER TRUE
    NEEDS_WEBVIEW2 ${arrangia_needs_webview2}
    NEEDS_CURL FALSE
    FORMATS ${arrangia_formats}
    VST3_CATEGORIES Instrument Synth)

target_sources(ARRANGIA PRIVATE
    native/PluginProcessor.cpp
    native/PluginProcessor.h
    native/NativeSession.cpp
    native/NativeSession.h
    native/PluginEditor.cpp
    native/PluginEditor.h
    native/HostedInstrumentRack.cpp
    native/HostedInstrumentRack.h)
target_include_directories(ARRANGIA PUBLIC native)
target_compile_definitions(ARRANGIA PUBLIC
    JUCE_WEB_BROWSER=1
    JUCE_USE_CURL=0
    JUCE_VST3_CAN_REPLACE_VST2=0
    JUCE_PLUGINHOST_VST3=1
    JUCE_PLUGINHOST_VST=0
    JUCE_PLUGINHOST_AU=$<BOOL:${APPLE}>
    $<$<PLATFORM_ID:Windows>:JUCE_USE_WIN_WEBVIEW2_WITH_STATIC_LINKING=1>)
target_link_libraries(ARRANGIA
    PRIVATE
        ArrangiaSynth
        ArrangiaEmbeddedAssets
        juce::juce_audio_utils
        juce::juce_gui_extra
    PUBLIC
        juce::juce_recommended_config_flags
        juce::juce_recommended_warning_flags)

juce_add_console_app(ArrangiaPluginScanner
    PRODUCT_NAME "ArrangiaPluginScanner"
    NEEDS_CURL FALSE
    NEEDS_WEB_BROWSER FALSE)
target_sources(ArrangiaPluginScanner PRIVATE native/PluginScannerMain.cpp)
target_compile_definitions(ArrangiaPluginScanner PRIVATE
    JUCE_PLUGINHOST_VST3=1 JUCE_PLUGINHOST_VST=0
    JUCE_PLUGINHOST_AU=$<BOOL:${APPLE}> JUCE_WEB_BROWSER=0 JUCE_USE_CURL=0)
target_link_libraries(ArrangiaPluginScanner PRIVATE
    juce::juce_audio_processors juce::juce_recommended_config_flags)
if(APPLE)
    target_link_libraries(ArrangiaPluginScanner PRIVATE "-framework CoreAudioKit")
endif()
add_dependencies(ARRANGIA_Standalone ArrangiaPluginScanner)
add_custom_command(TARGET ARRANGIA_Standalone POST_BUILD
    COMMAND ${CMAKE_COMMAND} -E copy_if_different
        "$<TARGET_FILE:ArrangiaPluginScanner>"
        "$<TARGET_FILE_DIR:ARRANGIA_Standalone>/$<TARGET_FILE_NAME:ArrangiaPluginScanner>")

if(BUILD_TESTING)
    # Link the same shared processor implementation as the plugin wrappers.
    # No editor or audio device is opened by this console test executable.
    add_executable(ArrangiaProcessorTests native/tests/ProcessorTests.cpp)
    target_include_directories(ArrangiaProcessorTests PRIVATE "${JUCE_MODULES_DIR}")
    target_compile_definitions(ArrangiaProcessorTests PRIVATE
        JUCE_GLOBAL_MODULE_SETTINGS_INCLUDED=1
        JucePlugin_Build_Standalone=0)
    target_link_libraries(ArrangiaProcessorTests PRIVATE ARRANGIA ArrangiaEmbeddedAssets)
    add_test(NAME ArrangiaProcessorTests COMMAND ArrangiaProcessorTests)
    set_tests_properties(ArrangiaProcessorTests PROPERTIES TIMEOUT 90)

    # Compile a separate JUCE host. Linking ARRANGIA here would only test its
    # shared implementation again, rather than loading the packaged VST3.
    juce_add_console_app(ArrangiaPluginHostTests
        PRODUCT_NAME "ArrangiaPluginHostTests"
        COMPANY_NAME "Liberty Music Software"
        NEEDS_CURL FALSE
        NEEDS_WEB_BROWSER FALSE)
    target_sources(ArrangiaPluginHostTests PRIVATE native/tests/PluginHostTests.cpp)
    target_compile_definitions(ArrangiaPluginHostTests PRIVATE
        JUCE_PLUGINHOST_VST3=1
        JUCE_PLUGINHOST_VST=0
        JUCE_PLUGINHOST_AU=0
        JUCE_WEB_BROWSER=0
        JUCE_USE_CURL=0)
    target_link_libraries(ArrangiaPluginHostTests PRIVATE
        juce::juce_audio_processors
        juce::juce_recommended_config_flags
        juce::juce_recommended_warning_flags)
    add_dependencies(ArrangiaPluginHostTests ARRANGIA_VST3)
    add_test(NAME ArrangiaPluginHostTests COMMAND ArrangiaPluginHostTests
        --plugin "$<GENEX_EVAL:$<TARGET_PROPERTY:ARRANGIA_VST3,JUCE_PLUGIN_ARTEFACT_FILE>>"
        --output "${CMAKE_BINARY_DIR}/vst3-results.json")
    set_tests_properties(ArrangiaPluginHostTests PROPERTIES TIMEOUT 120)

    # A real native application supplies the event loop and desktop window that
    # WKWebView/WebView2 require. Reuse the production editor and JUCE modules.
    juce_add_gui_app(ArrangiaEditorTests
        PRODUCT_NAME "ArrangiaEditorTests"
        COMPANY_NAME "Liberty Music Software"
        BUNDLE_ID "com.libertymusicsoftware.arrangia.editor-tests"
        NEEDS_WEB_BROWSER TRUE
        NEEDS_WEBVIEW2 ${arrangia_needs_webview2}
        NEEDS_CURL FALSE)
    target_sources(ArrangiaEditorTests PRIVATE native/tests/EditorTests.cpp)
    target_include_directories(ArrangiaEditorTests PRIVATE "${JUCE_MODULES_DIR}")
    # ARRANGIA exports JUCE_STANDALONE_APPLICATION=JucePlugin_Build_Standalone.
    # Avoid a second spelling of that macro from juce_add_gui_app.
    get_target_property(arrangia_editor_test_definitions ArrangiaEditorTests COMPILE_DEFINITIONS)
    list(REMOVE_ITEM arrangia_editor_test_definitions JUCE_STANDALONE_APPLICATION=1)
    set_property(TARGET ArrangiaEditorTests PROPERTY COMPILE_DEFINITIONS "${arrangia_editor_test_definitions}")
    target_compile_definitions(ArrangiaEditorTests PRIVATE
        JUCE_GLOBAL_MODULE_SETTINGS_INCLUDED=1
        JucePlugin_Build_Standalone=1
        JUCE_USE_CUSTOM_PLUGIN_STANDALONE_APP=1)
    target_link_libraries(ArrangiaEditorTests PRIVATE ARRANGIA ArrangiaEmbeddedAssets)
    add_test(NAME ArrangiaEditorTests COMMAND ArrangiaEditorTests
        --output "${CMAKE_BINARY_DIR}/editor-evidence")
    set_tests_properties(ArrangiaEditorTests PROPERTIES TIMEOUT 210 RUN_SERIAL TRUE)

    # A real, deterministic third-party instrument exercises the host boundary.
    # It is kept out of the ARRANGIA product bundles and installer inputs.
    set(arrangia_fixture_formats VST3)
    if(APPLE)
        list(APPEND arrangia_fixture_formats AU)
    endif()
    juce_add_plugin(ArrangiaHostedFixture
        VERSION ${PROJECT_VERSION}
        COMPANY_NAME "Liberty Music Software"
        BUNDLE_ID "com.libertymusicsoftware.arrangia.hosted-fixture"
        PLUGIN_MANUFACTURER_CODE Lbms
        PLUGIN_CODE Afxt
        PRODUCT_NAME "ARRANGIA Hosted Fixture"
        DESCRIPTION "Deterministic instrument for native hosting tests only"
        IS_SYNTH TRUE
        NEEDS_MIDI_INPUT TRUE
        NEEDS_MIDI_OUTPUT TRUE
        IS_MIDI_EFFECT FALSE
        COPY_PLUGIN_AFTER_BUILD FALSE
        NEEDS_WEB_BROWSER FALSE
        NEEDS_CURL FALSE
        FORMATS ${arrangia_fixture_formats}
        VST3_CATEGORIES Instrument Synth)
    target_sources(ArrangiaHostedFixture PRIVATE native/tests/fixture/HostedFixture.cpp)
    target_compile_definitions(ArrangiaHostedFixture PUBLIC
        JUCE_WEB_BROWSER=0 JUCE_USE_CURL=0 JUCE_VST3_CAN_REPLACE_VST2=0
        JUCE_PLUGINHOST_VST3=0 JUCE_PLUGINHOST_VST=0 JUCE_PLUGINHOST_AU=0)
    target_link_libraries(ArrangiaHostedFixture PRIVATE juce::juce_audio_utils
        PUBLIC juce::juce_recommended_config_flags juce::juce_recommended_warning_flags)

    juce_add_gui_app(ArrangiaHostedInstrumentTests
        PRODUCT_NAME "ArrangiaHostedInstrumentTests"
        COMPANY_NAME "Liberty Music Software"
        BUNDLE_ID "com.libertymusicsoftware.arrangia.hosted-tests"
        NEEDS_WEB_BROWSER TRUE
        NEEDS_WEBVIEW2 ${arrangia_needs_webview2}
        NEEDS_CURL FALSE)
    target_sources(ArrangiaHostedInstrumentTests PRIVATE native/tests/HostedInstrumentTests.cpp)
    target_include_directories(ArrangiaHostedInstrumentTests PRIVATE "${JUCE_MODULES_DIR}")
    get_target_property(arrangia_hosted_test_definitions ArrangiaHostedInstrumentTests COMPILE_DEFINITIONS)
    list(REMOVE_ITEM arrangia_hosted_test_definitions JUCE_STANDALONE_APPLICATION=1)
    set_property(TARGET ArrangiaHostedInstrumentTests PROPERTY COMPILE_DEFINITIONS "${arrangia_hosted_test_definitions}")
    target_compile_definitions(ArrangiaHostedInstrumentTests PRIVATE
        JUCE_GLOBAL_MODULE_SETTINGS_INCLUDED=1
        JucePlugin_Build_Standalone=1
        JUCE_USE_CUSTOM_PLUGIN_STANDALONE_APP=1)
    target_link_libraries(ArrangiaHostedInstrumentTests PRIVATE ARRANGIA ArrangiaEmbeddedAssets)
    add_dependencies(ArrangiaHostedInstrumentTests ArrangiaHostedFixture_VST3 ArrangiaPluginScanner)
    add_custom_command(TARGET ArrangiaHostedInstrumentTests POST_BUILD
        COMMAND ${CMAKE_COMMAND} -E copy_if_different
            "$<TARGET_FILE:ArrangiaPluginScanner>"
            "$<TARGET_FILE_DIR:ArrangiaHostedInstrumentTests>/$<TARGET_FILE_NAME:ArrangiaPluginScanner>")
    set(arrangia_hosted_test_arguments
        --fixture-vst3 "$<GENEX_EVAL:$<TARGET_PROPERTY:ArrangiaHostedFixture_VST3,JUCE_PLUGIN_ARTEFACT_FILE>>"
        --output "${CMAKE_BINARY_DIR}/hosted-evidence")
    if(APPLE)
        add_dependencies(ArrangiaHostedInstrumentTests ArrangiaHostedFixture_AU)
        list(APPEND arrangia_hosted_test_arguments
            --fixture-au "$<GENEX_EVAL:$<TARGET_PROPERTY:ArrangiaHostedFixture_AU,JUCE_PLUGIN_ARTEFACT_FILE>>")
    endif()
    add_test(NAME ArrangiaHostedInstrumentTests COMMAND ArrangiaHostedInstrumentTests ${arrangia_hosted_test_arguments})
    set_tests_properties(ArrangiaHostedInstrumentTests PROPERTIES TIMEOUT 240 RUN_SERIAL TRUE)
endif()
