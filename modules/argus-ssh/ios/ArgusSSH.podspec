require 'json'
package = JSON.parse(File.read(File.join(__dir__, '../../../package.json')))

Pod::Spec.new do |s|
  s.name = 'ArgusSSH'
  s.version = package['version']
  s.summary = 'SSH transport for Argus'
  s.license = { :type => package['license'] }
  s.author = 'Argus contributors'
  s.homepage = package['homepage'] || 'file:../../../README.md'
  s.source = { :path => '.' }
  s.platforms = { :ios => '16.4' }
  s.swift_version = '5.9'
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.source_files = 'ArgusSSHModule.swift'
  s.vendored_frameworks = 'ArgusTransport.xcframework'
  s.pod_target_xcconfig = { 'DEFINES_MODULE' => 'YES' }
end
