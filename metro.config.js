const { getDefaultConfig } = require('expo/metro-config');
const config = getDefaultConfig(__dirname);
config.resolver.blockList = [
  ...[config.resolver.blockList ?? []].flat(),
  /[/\\]\.local-signing[/\\]/,
  /[/\\]dist[/\\](?:android|ios)[/\\]/,
  /[/\\]modules[/\\]argus-ssh[/\\]rust[/\\]target[/\\]/,
];
module.exports = config;
