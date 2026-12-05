# LOOPVX Session Notes as a VST3 / AU plugin (JUCE). The same checklist as the Max for Live device and the app panel:
# 5 categories x 8 rows (checkbox + text), project info, six skins. No audio processing at all: the plugin passes the signal through.
cmake_minimum_required(VERSION 3.22)
project(LoopvxSessionNotes VERSION 1.0.0 LANGUAGES C CXX)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
if(APPLE)
  set(CMAKE_OSX_DEPLOYMENT_TARGET "11.0" CACHE STRING "")
  set(CMAKE_OSX_ARCHITECTURES "arm64;x86_64" CACHE STRING "")
endif()

include(FetchContent)
FetchContent_Declare(JUCE
  GIT_REPOSITORY https://github.com/juce-framework/JUCE.git
  GIT_TAG 8.0.15
  GIT_SHALLOW TRUE)
FetchContent_MakeAvailable(JUCE)

if(APPLE)
  set(SN_FORMATS VST3 AU Standalone)
elseif(WIN32)
  set(SN_FORMATS VST3 Standalone)
else()
  set(SN_FORMATS VST3)
endif()

juce_add_plugin(SessionNotes
  COMPANY_NAME "LOOPVX"
  PLUGIN_MANUFACTURER_CODE Lpvx
  PLUGIN_CODE Snts
  PRODUCT_NAME "LOOPVX Session Notes"
  BUNDLE_ID com.loopvx.sessionnotes
  FORMATS ${SN_FORMATS}
  IS_SYNTH FALSE
  NEEDS_MIDI_INPUT FALSE
  NEEDS_MIDI_OUTPUT FALSE
  IS_MIDI_EFFECT FALSE
  EDITOR_WANTS_KEYBOARD_FOCUS TRUE
  COPY_PLUGIN_AFTER_BUILD FALSE
  VST3_CATEGORIES Tools Fx
  AU_MAIN_TYPE kAudioUnitType_Effect)

target_sources(SessionNotes PRIVATE
  Source/Model.cpp
  Source/PluginProcessor.cpp
  Source/PluginEditor.cpp)

target_compile_definitions(SessionNotes PUBLIC
  JUCE_WEB_BROWSER=0
  JUCE_USE_CURL=0
  JUCE_VST3_CAN_REPLACE_VST2=0
  JUCE_DISPLAY_SPLASH_SCREEN=0
  JUCE_REPORT_APP_USAGE=0)

target_link_libraries(SessionNotes PRIVATE
  juce::juce_audio_plugin_client
  juce::juce_audio_processors
  juce::juce_gui_basics
  PUBLIC
  juce::juce_recommended_config_flags
  juce::juce_recommended_warning_flags)

# the model's tests (state, repair, JSON), run by ctest
juce_add_console_app(SessionNotesTests PRODUCT_NAME "SessionNotesTests")
target_sources(SessionNotesTests PRIVATE Tests/ModelTests.cpp Source/Model.cpp)
target_compile_definitions(SessionNotesTests PRIVATE JUCE_WEB_BROWSER=0 JUCE_USE_CURL=0 JUCE_UNIT_TESTS=1)
target_link_libraries(SessionNotesTests PRIVATE juce::juce_core juce::juce_recommended_config_flags juce::juce_recommended_warning_flags)
enable_testing()
add_test(NAME model COMMAND SessionNotesTests)
