import { lastWord, rhymeKey, rhymeOf, rhymeScheme, rhymeScore } from '../api/_lib/rhyme';

// Karl: "the best lyrics rhyme at the end of the line, 4 lines" (his examples rhyme Gewalt / Halt / kalt, verlier / erfrier,
// schallern / ballern, sacken / Hakken). The lines below are own test lines on those rhyme words.
describe('end rhymes', () => {
  it('finds the rhyme key on the last stressed vowel', () => {
    expect(lastWord('In meiner Hand nur Gewalt;')).toBe('gewalt');
    expect(rhymeKey('Gewalt')).toBe('alt');
    expect(rhymeKey('kalt')).toBe('alt');
    expect(rhymeKey('schallern')).toBe(rhymeKey('ballern'));
    expect(rhymeKey('sacken')).toBe(rhymeKey('Hakken'));
    expect(rhymeKey('verlier')).toBe(rhymeKey('erfrier'));
    expect(rhymeKey('heat')).toBe(rhymeKey('feet'));
  });

  it('tells rhymes, near rhymes and none apart', () => {
    expect(rhymeOf('Der Bass ist laut', 'auf meiner Haut')).toBe(1);
    expect(rhymeOf('ganz ohne Halt', 'die Halle ist kalt')).toBe(1);
    expect(rhymeOf('in der Nacht', 'die Halle lacht')).toBe(1);
    expect(rhymeOf('in der Nacht', 'ganz ohne Halt')).toBe(0.5);
    expect(rhymeOf('in der Nacht', 'Dunkelheit')).toBe(0);
    expect(rhymeOf('wir sind am Ballern', 'die Boxen schallern')).toBe(1);
  });

  it('reads the scheme of a block and scores it', () => {
    const aaab = ['Im Kopf nur Gewalt;', 'Im Blick kein Halt;', 'Die Luft so kalt;', 'Und dann Dunkelheit.'];
    expect(rhymeScheme(aaab)).toBe('AAAB');
    expect(rhymeScore(aaab)).toBeCloseTo(0.75);
    const aabb = ['Die Boxen schallern,', 'wir gehen ballern,', 'erst mal sacken,', 'alle am Hakken.'];
    expect(rhymeScheme(aabb)).toBe('AABB');
    expect(rhymeScore(aabb)).toBe(1);
    const none = ['Ich gehe heim', 'Der Kick ist hart', 'Wir sind wach', 'Hände hoch'];
    expect(rhymeScore(none)).toBeLessThan(0.5);
    expect(rhymeScore(['ich verlier', 'ich erfrier'])).toBe(1);
  });
});
