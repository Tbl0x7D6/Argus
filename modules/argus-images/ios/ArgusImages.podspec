require 'json'
package = JSON.parse(File.read(File.join(__dir__, '../../../package.json')))

Pod::Spec.new do |s|
  s.name = 'ArgusImages'
  s.version = package['version']
  s.summary = 'Photo and paste support for the Argus composer'
  s.license = { :type => package['license'] }
  s.author = 'Argus contributors'
  s.homepage = package['homepage'] || 'file:../../../README.md'
  s.source = { :path => '.' }
  s.platforms = { :ios => '16.4' }
  s.swift_version = '5.9'
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.source_files = '*.swift'
end
