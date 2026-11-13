import type { AudioNode, BaseAudioContext, GainNode } from 'react-native-audio-api';

/**
 * Keep a tap (an analyser for a meter or a scope) in the rendered graph. The native engine (react-native-audio-api on the iPhone)
 * only processes nodes that lead to the destination, so an analyser hanging off a strip read zero there: the mixer strips showed
 * no level while the master did. A silent gain into the destination makes the renderer pull it; it adds nothing to the sound.
 */
export function keepPulled(ctx: BaseAudioContext, node: AudioNode): GainNode {
  const sink = ctx.createGain();
  sink.gain.value = 0;
  node.connect(sink);
  sink.connect(ctx.destination);
  return sink;
}
