Pod::Spec.new do |s|
  s.name           = 'LoopvxMidi'
  s.version        = '1.0.0'
  s.summary        = 'MIDI output for LOOPVX (CoreMIDI)'
  s.description    = 'Lists the MIDI destinations, sends timed messages to one and shows the Bluetooth MIDI picker.'
  s.author         = 'LOOPVX'
  s.homepage       = 'https://loopvx-native.vercel.app'
  s.license        = 'MIT'
  s.platforms      = { :ios => '16.4' }
  s.swift_version  = '5.9'
  s.source         = { git: '' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'
  s.frameworks = 'CoreMIDI', 'CoreAudioKit'

  s.source_files = "**/*.{h,m,swift}"
  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES'
  }
end
